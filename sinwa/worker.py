"""Load model data on demand and process uploaded audio locally."""

import functools
from contextlib import redirect_stdout
import json
import os
import sys
from pathlib import Path
import time

from .asr_addons import transcribe_file
from .models import PYANNOTE_REPO, access_help, bundled_model
from .transcript import little_recognized_speech, make_rows, recording_seconds


@functools.cache
def asr_model():
    import poopeyasr

    local = bundled_model("paxa")
    return poopeyasr.load(str(local), weights="int8") if local else poopeyasr.load(weights="int8")


def _load_speaker_model():
    os.environ.setdefault("PYANNOTE_METRICS_ENABLED", "0")
    from pyannote.audio import Pipeline

    try:
        local = bundled_model("community-1")
        if local:
            return Pipeline.from_pretrained(local)
        return Pipeline.from_pretrained(PYANNOTE_REPO, token=os.environ.get("HF_TOKEN"))
    except Exception as error:
        # Import only on failure so mock and cached inference paths stay lightweight.
        from huggingface_hub.errors import GatedRepoError

        if isinstance(error, GatedRepoError):
            raise RuntimeError(access_help(PYANNOTE_REPO)) from error
        raise


@functools.cache
def speaker_model():
    return _load_speaker_model()


def load_waveform(source):
    import soundfile
    import torch

    samples, rate = soundfile.read(source, dtype="float32", always_2d=True)
    return {"waveform": torch.from_numpy(samples.T.copy()), "sample_rate": rate}


class ActiveEmbeddings:
    """Keep pyannote's chunk layout but skip unused speaker slots on CPU."""

    def __init__(self, embed):
        self.embed = embed

    def __getattr__(self, name):
        return getattr(self.embed, name)

    def __call__(self, waveforms, masks=None):
        import numpy as np

        if masks is None:
            return self.embed(waveforms)
        active = masks.any(dim=1)
        if active.all():
            return self.embed(waveforms, masks=masks)
        # Empty masks are explicitly discarded by pyannote before reconstruction.
        output = np.full((len(masks), self.dimension), np.nan, dtype=np.float32)
        if active.any():
            output[active.cpu().numpy()] = self.embed(waveforms[active], masks=masks[active])
        return output


@functools.cache
def file_speaker_model():
    pipeline = _load_speaker_model()
    # Community-1 normally reprocesses 90% of every ten-second window.
    # Keep overlap for turn boundaries and restrict this tuning to file workers.
    if getattr(getattr(pipeline, "device", None), "type", "cpu") == "cpu":
        if hasattr(pipeline, "_embedding"):
            pipeline._embedding = ActiveEmbeddings(pipeline._embedding)
    return pipeline


def segmentation_stride(samples, rate):
    """Use more overlapping windows for speech with little level contrast."""
    import numpy as np

    # Compare quiet and loud 100 ms frames. Limit the scan to about 2,000
    # evenly spaced frames, including on long recordings.
    width = max(1, rate // 10)
    count = len(samples) // width
    if count < 10:
        return 0.3
    frames = samples[:count * width].reshape(count, width)[::(count + 1999) // 2000]
    power = np.mean(np.square(frames), axis=1)
    quiet, loud = np.percentile(power, [10, 90])
    # A floor above -60 dBFS and less than 20 dB of contrast can indicate
    # noise or continuous speech. Preserve the original waveform for ASR.
    return 0.2 if quiet > 1e-6 and quiet * 100 >= loud else 0.3


def speaker_turns(source, expected_speakers, progress):
    progress("loading_speakers")
    pipeline = file_speaker_model()
    progress("diarizing")
    options = {"num_speakers": expected_speakers} if expected_speakers is not None else {}
    audio = load_waveform(source)
    segmentation = getattr(pipeline, "_segmentation", None)
    # The file worker serializes jobs. Set the stride for every file so a
    # noisy meeting cannot slow down the next quiet one on the warm pipeline.
    if getattr(segmentation, "duration", None) and getattr(getattr(pipeline, "device", None), "type", "cpu") == "cpu":
        segmentation.step = segmentation.duration * segmentation_stride(
            audio["waveform"][0].numpy(), audio["sample_rate"]
        )
    output = pipeline(audio, **options)
    return [(segment.start, segment.end, speaker)
            for segment, speaker in output.exclusive_speaker_diarization]


def transcribe(source, boost, separate, progress=lambda _: None, expected_speakers=None, engine="paxa", language=None):
    warnings = []
    turns = []

    def identify():
        if expected_speakers == 1:
            return []
        try:
            result = speaker_turns(source, expected_speakers, progress)
            if not result:
                warnings.append("No speaker labels were found. You can name speakers in the transcript.")
            return result
        except Exception as error:
            print(f"Speaker diarization: {type(error).__name__}", file=sys.stderr)
            warnings.append("Speaker identification failed. You can name speakers in the transcript.")
            return []

    if engine == "paxa":
        progress("loading_asr")
        model = asr_model()
        progress("transcribing")
        result = model.transcribe(source, boost=boost or None)
        if separate and result["words"] and not little_recognized_speech(result["text"], recording_seconds(source)):
            turns = identify()
    else:
        if separate:
            turns = identify()
        result = transcribe_file(engine, source, turns, progress, language)
    progress("formatting")
    if separate and expected_speakers == 1:
        turns = [(0, float("inf"), "SPEAKER_00")]
    rows = make_rows(result["words"], turns)
    labels = {name for _, _, name in turns}
    # Keep pauses and timestamps. Fill gaps only when a single voice accounts
    # for most recognized text, without changing explicit multi-speaker jobs.
    if expected_speakers is None and len(labels) == 1:
        name = labels.pop()
        matched = sum(len(row["text"]) for row in rows if row["speaker"] == name)
        if matched >= 0.8 * sum(len(row["text"]) for row in rows):
            for row in rows:
                if row["speaker"] != name and len(row["text"]) <= 12:
                    row["speaker"] = name
    response = {"text": result["text"], "rows": rows}
    if result.get("language"):
        response["language"] = result["language"]
    if warnings:
        response["warnings"] = warnings
    return response


def transcribe_job(source, destination, options):
    started = time.monotonic()

    def progress(stage):
        Path(destination).with_name("stage").write_text(stage, encoding="ascii")

    result = transcribe(source, progress=progress, **options)
    result["processingSeconds"] = round(time.monotonic() - started, 2)
    Path(destination).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")


def serve():
    protocol = sys.stdout
    for request in sys.stdin:
        try:
            with redirect_stdout(sys.stderr):
                transcribe_job(*json.loads(request))
            reply = {"ok": True}
        except Exception as error:
            reply = {"error": f"{type(error).__name__}: {error}"[-500:]}
        print(json.dumps(reply), file=protocol, flush=True)


if __name__ == "__main__":
    # File inference is serialized. Large thread pools can dominate short CPU batches.
    for variable in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
        os.environ.setdefault(variable, str(min(2, os.cpu_count() or 1)))
    if sys.argv[1:] == ["--serve"]:
        serve()
        sys.exit(0)
    source, destination, options = sys.argv[1:]
    try:
        transcribe_job(source, destination, json.loads(options))
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
