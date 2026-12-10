"""Load model data on demand and process uploaded audio locally."""

import functools
import json
import os
import sys
from pathlib import Path

from .models import PYANNOTE_REPO, access_help, bundled_model
from .transcript import make_rows


@functools.cache
def asr_model():
    import poopeyasr

    local = bundled_model("paxa")
    return poopeyasr.load(str(local), weights="int8") if local else poopeyasr.load(weights="int8")


@functools.cache
def speaker_model():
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


def load_waveform(source):
    import soundfile
    import torch

    samples, rate = soundfile.read(source, dtype="float32", always_2d=True)
    return {"waveform": torch.from_numpy(samples.T.copy()), "sample_rate": rate}


def transcribe(source, boost, separate):
    result = asr_model().transcribe(source, boost=boost or None)
    turns = []
    if separate and result["words"]:
        pipeline = speaker_model()
        output = pipeline(load_waveform(source))
        turns = [
            (segment.start, segment.end, speaker)
            for segment, speaker in output.exclusive_speaker_diarization
        ]
    return {"text": result["text"], "rows": make_rows(result["words"], turns)}


if __name__ == "__main__":
    source, destination, options = sys.argv[1:]
    try:
        result = transcribe(source, **json.loads(options))
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
    Path(destination).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
