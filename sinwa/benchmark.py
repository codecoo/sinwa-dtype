"""Measure Paxa accuracy and latency on local WAV files with reference text."""

import argparse
import json
import time
import unicodedata
import wave
from pathlib import Path

from .worker import asr_model, transcribe


def characters(text):
    text = unicodedata.normalize("NFC", text).casefold()
    return [char for char in text if not char.isspace() and not unicodedata.category(char).startswith("P")]


def edit_distance(reference, hypothesis):
    previous = list(range(len(hypothesis) + 1))
    for index, expected in enumerate(reference, 1):
        current = [index]
        for position, actual in enumerate(hypothesis, 1):
            current.append(min(
                previous[position] + 1, current[-1] + 1,
                previous[position - 1] + (actual != expected),
            ))
        previous = current
    return previous[-1]


def measure(manifest):
    cases = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(cases, list) or not cases:
        raise ValueError("Provide a non-empty list of WAV cases.")
    prepared = []
    for case in cases:
        path = manifest.parent / case["file"]
        with wave.open(str(path), "rb") as audio:
            if audio.getframerate() != 16000 or audio.getnchannels() != 1:
                raise ValueError(f"{path.name}: convert to mono 16 kHz PCM WAV first")
            duration = audio.getnframes() / audio.getframerate()
        reference = characters(case["reference"])
        if not duration or not reference:
            raise ValueError(f"{path.name}: audio and reference text are required")
        prepared.append((case, path, duration, reference))
    started = time.perf_counter()
    asr_model()
    load_seconds = time.perf_counter() - started
    results = []
    for case, path, duration, reference in prepared:
        started = time.perf_counter()
        result = transcribe(str(path), boost=case.get("boost"), separate=case.get("separate", False))
        elapsed = time.perf_counter() - started
        speakers = sorted({row["speaker"] for row in result["rows"] if row["speaker"] != "ไม่ระบุ"})
        results.append({
            "id": case.get("id", path.name),
            "audio_seconds": round(duration, 3),
            "processing_seconds": round(elapsed, 3),
            "real_time_factor": round(elapsed / duration, 4),
            "cer": round(edit_distance(reference, characters(result["text"])) / len(reference), 4),
            "speaker_count": len(speakers) if case.get("separate") else None,
            "expected_speakers": case.get("expected_speakers"),
            "reference": case["reference"],
            "transcript": result["text"],
        })
    return {"asr_load_seconds": round(load_seconds, 3), "cases": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.write_text(json.dumps(measure(args.manifest), ensure_ascii=False, indent=2) + "\n",
                           encoding="utf-8")
    print(f"Saved {args.output}")


if __name__ == "__main__":
    main()
