"""Score local pyannote speaker turns against an annotated meeting (RTTM)."""

import argparse
import json
import math
import time
from pathlib import Path


def score(reference, hypothesis, start, end):
    from pyannote.core import Segment, Timeline
    from pyannote.metrics.diarization import DiarizationErrorRate

    region = Timeline([Segment(start, end)])
    components = DiarizationErrorRate(collar=0.0, skip_overlap=False)(
        reference, hypothesis, uem=region, detailed=True,
    )
    return {
        "der": round(components["diarization error rate"], 4),
        "reference_speaker_seconds": round(components["total"], 3),
        "missed_seconds": round(components["missed detection"], 3),
        "false_alarm_seconds": round(components["false alarm"], 3),
        "confusion_seconds": round(components["confusion"], 3),
        "speaker_count": len(hypothesis.crop(region).labels()),
    }


def measure(audio, rttm, *, recording=None, start=0, duration=None, expected=None, thresholds=()):
    import soundfile
    import torch
    from pyannote.core import Segment
    from pyannote.database.util import load_rttm

    from .worker import speaker_model

    if not math.isfinite(start) or start < 0 or (duration is not None and (not math.isfinite(duration) or duration <= 0)):
        raise ValueError("Use a finite start at or after zero and a positive duration.")
    if expected is not None and expected < 1:
        raise ValueError("Expected speakers must be positive.")
    references = load_rttm(rttm)
    if recording is None and len(references) == 1:
        recording = next(iter(references))
    if recording not in references:
        raise ValueError("Select a recording ID present in the RTTM with --recording.")

    with soundfile.SoundFile(audio) as source:
        rate = source.samplerate
        first = round(start * rate)
        last = min(len(source), first + round(duration * rate)) if duration is not None else len(source)
        if first >= last:
            raise ValueError("The evaluation interval is outside the audio file.")
        source.seek(first)
        samples = source.read(last - first, dtype="float32", always_2d=True)
    start, end = first / rate, last / rate
    reference = references[recording].crop(Segment(start, end))
    if not reference.labels():
        raise ValueError("The evaluation interval contains no annotated speech.")
    waveform = {"waveform": torch.from_numpy(samples.mean(axis=1)).unsqueeze(0), "sample_rate": rate}

    pipeline = speaker_model()
    baseline = pipeline.parameters(instantiated=True)
    options = {"num_speakers": expected} if expected is not None else {}
    results = []
    was_training = pipeline.training
    # pyannote's tuning mode reuses segmentation and embeddings for the same waveform.
    # Only clustering changes in this benchmark.
    pipeline.training = len(thresholds) > 1
    try:
        for index, threshold in enumerate(thresholds or (baseline["clustering"]["threshold"],)):
            if not math.isfinite(threshold) or threshold <= 0:
                raise ValueError("Clustering thresholds must be finite and positive.")
            pipeline.instantiate({**baseline, "clustering": {**baseline["clustering"], "threshold": threshold}})
            started = time.perf_counter()
            output = pipeline(waveform, **options)
            elapsed = time.perf_counter() - started
            metrics = {}
            for name, turns in (("overlap_aware", output.speaker_diarization),
                                ("exclusive", output.exclusive_speaker_diarization)):
                shifted = turns.empty()
                for segment, track, speaker in turns.itertracks(yield_label=True):
                    shifted[Segment(segment.start + start, segment.end + start), track] = speaker
                metrics[name] = score(reference, shifted, start, end)
            results.append({"threshold": threshold, "seconds": round(elapsed, 3),
                            "reused_features": index > 0, **metrics})
    finally:
        pipeline.training = was_training
        pipeline.instantiate(baseline)
    return {
        "recording": recording, "start": start, "end": end, "reference_speakers": len(reference.labels()),
        "expected_speakers": expected, "collar_seconds": 0, "score_overlapping_speech": True, "results": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("rttm", type=Path)
    parser.add_argument("--recording")
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--duration", type=float)
    parser.add_argument("--expected-speakers", type=int)
    parser.add_argument("--threshold", type=float, action="append", default=[])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        report = measure(args.audio, args.rttm, recording=args.recording, start=args.start, duration=args.duration,
                         expected=args.expected_speakers, thresholds=args.threshold)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
