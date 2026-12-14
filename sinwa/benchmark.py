"""Measure local speech recognition accuracy and latency against reference text."""

import argparse
import json
import time
import unicodedata
import wave
from pathlib import Path

from .asr_addons import ENGINES, WHISPER_LANGUAGES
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


def measure(manifest, *, engine="paxa", language=None, metrics_only=False):
    if engine not in ENGINES or (language is not None and
                                 (engine != "whisper" or language not in WHISPER_LANGUAGES)):
        raise ValueError("Choose a supported engine. A forced language is available only for Whisper.")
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
    load_seconds = None
    if engine == "paxa":
        started = time.perf_counter()
        asr_model()
        load_seconds = round(time.perf_counter() - started, 3)
    results = []
    totals = {"edits": 0, "reference_characters": 0, "audio_seconds": 0.0, "processing_seconds": 0.0}
    for case, path, duration, reference in prepared:
        stages = {}
        expected = case.get("expected_speakers")
        separate = case.get("separate", False) or expected is not None

        def progress(stage):
            stages[stage] = time.perf_counter()

        started = time.perf_counter()
        result = transcribe(str(path), boost=case.get("boost"), separate=separate, progress=progress,
                            expected_speakers=expected, engine=engine, language=language)
        elapsed = time.perf_counter() - started
        speakers = sorted({row["speaker"] for row in result["rows"] if row["speaker"] != "ไม่ระบุ"})
        edits = edit_distance(reference, characters(result["text"]))
        entry = {
            "id": case.get("id", path.name),
            "audio_seconds": round(duration, 3),
            "processing_seconds": round(elapsed, 3),
            "real_time_factor": round(elapsed / duration, 4),
            "cer": round(edits / len(reference), 4),
            "edits": edits,
            "reference_characters": len(reference),
            "speaker_count": len(speakers) if separate else None,
            "expected_speakers": expected,
        }
        if "loading_asr" in stages and "transcribing" in stages:
            entry["asr_load_seconds"] = round(stages["transcribing"] - stages["loading_asr"], 3)
        if "language" in result:
            entry["recognized_language"] = result["language"]
        if "warnings" in result:
            entry["warnings"] = result["warnings"]
        if not metrics_only:
            entry.update(reference=case["reference"], transcript=result["text"])
        results.append(entry)
        totals["edits"] += edits
        totals["reference_characters"] += len(reference)
        totals["audio_seconds"] += duration
        totals["processing_seconds"] += elapsed
    return {
        "engine": engine, "language": language, "asr_load_seconds": load_seconds,
        "aggregate": {
            **totals,
            "audio_seconds": round(totals["audio_seconds"], 3),
            "processing_seconds": round(totals["processing_seconds"], 3),
            "cer": round(totals["edits"] / totals["reference_characters"], 4),
            "real_time_factor": round(totals["processing_seconds"] / totals["audio_seconds"], 4),
        },
        "cases": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--engine", choices=ENGINES, default="paxa")
    parser.add_argument("--language", choices=WHISPER_LANGUAGES, help="Force Whisper's language.")
    parser.add_argument("--metrics-only", action="store_true", help="Omit reference and transcript text.")
    args = parser.parse_args()
    try:
        result = measure(args.manifest, engine=args.engine, language=args.language, metrics_only=args.metrics_only)
    except (OSError, KeyError, TypeError, ValueError, wave.Error) as error:
        parser.exit(1, f"{error}\n")
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {args.output}")


if __name__ == "__main__":
    main()
