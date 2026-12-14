"""Load model data on demand and process uploaded audio locally."""

import functools
from contextlib import redirect_stdout
import json
import os
import sys
from pathlib import Path

from .asr_addons import transcribe_file
from .models import PYANNOTE_REPO, access_help, bundled_model
from .transcript import little_recognized_speech, make_rows, recording_seconds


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


def speaker_turns(source, expected_speakers, progress):
    progress("loading_speakers")
    pipeline = speaker_model()
    progress("diarizing")
    options = {"num_speakers": expected_speakers} if expected_speakers is not None else {}
    output = pipeline(load_waveform(source), **options)
    return [(segment.start, segment.end, speaker)
            for segment, speaker in output.exclusive_speaker_diarization]


def transcribe(source, boost, separate, progress=lambda _: None, expected_speakers=None, engine="paxa", language=None):
    warnings = []
    turns = []

    def identify():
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
    response = {"text": result["text"], "rows": make_rows(result["words"], turns)}
    if result.get("language"):
        response["language"] = result["language"]
    if warnings:
        response["warnings"] = warnings
    return response


def transcribe_job(source, destination, options):
    def progress(stage):
        Path(destination).with_name("stage").write_text(stage, encoding="ascii")

    result = transcribe(source, progress=progress, **options)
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
    if sys.argv[1:] == ["--serve"]:
        serve()
        sys.exit(0)
    source, destination, options = sys.argv[1:]
    try:
        transcribe_job(source, destination, json.loads(options))
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
