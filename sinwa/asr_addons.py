"""Opt-in local file ASR engines. Runtime packages and weights are user-installed."""

from contextlib import contextmanager
from functools import lru_cache
import hashlib
from importlib import import_module
import os
from pathlib import Path
import runpy
import sys
import tempfile

from .models import MODEL_FILES, bundled_model
from .transcript import token_separator

LOMASUB_MODEL = "model/ggml-lomasub-open-q4_0.bin"
LOMASUB_SHA256 = "1f49ca324ccb0cd37fbcee1d3a14f84e77c66bcea3199165d8bf8d8e8a95a4dc"

ADDONS = {
    "lomasub": ("pywhispercpp", (LOMASUB_MODEL,)),
    "whisper": ("faster_whisper", ("model/model.bin", "model/config.json", "model/tokenizer.json", "model/vocabulary.txt")),
    "openthai": ("onnxruntime", ("engine.py", "model/encoder.int8.onnx", "model/encoder.int8.onnx.data",
                               "model/decoder_joint.onnx", "model/tokens.txt")),
    "openthai21": ("transformers", ("model/model.safetensors", "model/config.json",
                                   "model/generation_config.json", "model/preprocessor_config.json",
                                   "model/tokenizer.json", "model/tokenizer_config.json")),
    "gemma": ("litert_lm", ("model/gemma-4-E2B-it.litertlm",)),
}
ENGINES = ("paxa", *ADDONS)
WHISPER_LANGUAGES = ("th", "en", "zh", "ja", "ko", "vi", "id", "fr", "de", "es")
ASR_LANGUAGES = {"lomasub": ("th",), "whisper": WHISPER_LANGUAGES, "openthai21": ("th", "en")}


def addon_root():
    if os.environ.get("SINWA_ASR_DIR"):
        return Path(os.environ["SINWA_ASR_DIR"]).resolve()
    if os.name == "nt":
        return Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype" / "asr"
    return Path.home() / ".local" / "share" / "sinwa-dtype" / "asr"


@lru_cache(maxsize=4)
def _valid_lomasub(path, size, mtime_ns):
    # Recheck replaced files without hashing 103 MB every time Settings opens.
    if size != 102627514:
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == LOMASUB_SHA256


def status(engine):
    if engine not in ADDONS:
        raise ValueError("Unknown speech recognition engine.")
    root = addon_root() / engine
    package, model_files = ADDONS[engine]
    files = [*model_files, f"packages/{package}/__init__.py"]
    missing = [name for name in files if not (root / name).is_file()]
    if engine == "lomasub" and LOMASUB_MODEL not in missing:
        path = root / LOMASUB_MODEL
        try:
            info = path.stat()
            valid = _valid_lomasub(path, info.st_size, info.st_mtime_ns)
        except OSError:
            valid = False
        if not valid:
            return {"folder": str(root), "ready": False, "missing": missing, "invalid": True}
    return {"folder": str(root), "ready": not missing, "missing": missing}


def fingerprint(engine, speakers=False):
    assets = []
    root = bundled_model("paxa") if engine == "paxa" else addon_root() / engine
    if root is not None:
        names = MODEL_FILES["paxa"] if engine == "paxa" else (*ADDONS[engine][1], "packages")
        assets.extend(root / name for name in names)
    if speakers and (root := bundled_model("community-1")) is not None:
        assets.extend(root / name for name in MODEL_FILES["community-1"])
    files = [path.stat() for path in assets]
    return [(info.st_size, info.st_mtime_ns) for info in files]


@contextmanager
def decoder(root, engine):
    packages = str(root / "packages")
    if engine in ("openthai21", "lomasub"):
        # Match the NumPy already used by the bundled SciPy and PyTorch.
        import_module("numpy")
    sys.path.insert(0, packages)
    try:
        if engine == "whisper":
            from faster_whisper import WhisperModel

            yield WhisperModel(str(root / "model"), device="cpu", compute_type="int8", local_files_only=True)
        elif engine == "openthai":
            module = runpy.run_path(str(root / "engine.py"))
            yield module["OpenThaiASR"](str(root / "model"), precision="int8")
        elif engine == "openthai21":
            from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

            model_dir = str(root / "model")
            local = {"local_files_only": True, "trust_remote_code": False}
            # Both calls load user-installed files without network or remote code.
            processor = AutoProcessor.from_pretrained(model_dir, **local)  # nosec B615
            model = AutoModelForSpeechSeq2Seq.from_pretrained(  # nosec B615
                model_dir, use_safetensors=True, **local,
            )
            yield model, processor
        elif engine == "lomasub":
            from pywhispercpp.model import Model

            # The Thai checkpoint was trained without timestamp tokens or prompt carry-over.
            yield Model(str(root / LOMASUB_MODEL), language="th", no_context=True,
                        no_timestamps=True, n_max_text_ctx=0, n_threads=min(4, os.cpu_count() or 1),
                        print_progress=False, print_realtime=False, context_params={"use_gpu": False},
                        redirect_whispercpp_logs_to=None)
        elif engine == "gemma":
            import litert_lm

            with litert_lm.Engine(str(root / "model" / "gemma-4-E2B-it.litertlm"),
                                  backend=litert_lm.Backend.CPU(),
                                  audio_backend=litert_lm.Backend.CPU()) as instance:
                yield instance
    finally:
        sys.path.remove(packages)


def audio_windows(read, limit, rate, turns, *, changes_only=False):
    """Split on speaker changes when available and keep other audio for ASR."""
    bounds = (_speaker_changes(turns) if changes_only else
              (bound for start, end, _ in turns for bound in (start, end)))
    edges = sorted({0, limit, *(max(0, min(limit, round(bound * rate))) for bound in bounds)})
    boundaries = [0]
    for edge in edges[1:-1]:
        if edge - boundaries[-1] >= rate // 4 and limit - edge >= rate // 4:
            boundaries.append(edge)
    boundaries.append(limit)
    for left, right in zip(boundaries, boundaries[1:]):
        while left < right:
            end = min(left + 20 * rate, right)
            if end < right:
                # Prefer a quiet boundary in the last two seconds of the window.
                frames = range(end - 2 * rate, end, rate // 10)
                tail_start = end - 2 * rate
                tail = read(tail_start, 2 * rate)

                def energy(point):
                    offset = point - tail_start
                    return abs(tail[offset:offset + rate // 10]).mean(), -point

                end = min(frames, key=energy)
            yield left, end
            left = end


def _speaker_changes(turns):
    """Split at a change of voice, keeping pauses with the surrounding speech."""
    for (_, end, speaker), (start, _, following) in zip(turns, turns[1:]):
        if speaker != following:
            # The diarizer gives exclusive turns. Share the gap between voices.
            yield (end + start) / 2


def segment_transcript(engine, model, source, turns, language=None):
    import soundfile

    with soundfile.SoundFile(source) as waveform:
        rate = waveform.samplerate

        def read(start, count):
            waveform.seek(start)
            return waveform.read(count, dtype="float32")

        # Each whisper.cpp call incurs a full encoder pass, even on a short
        # gap. Keep the 20 s limit but avoid decoding pauses in isolation.
        for start, end in audio_windows(read, waveform.frames, rate, turns, changes_only=engine == "lomasub"):
            audio = read(start, end - start)
            if not audio.size or abs(audio).max() < 0.0001:
                continue
            if engine == "lomasub":
                text = "".join(part.text for part in model.transcribe(audio))
            elif engine == "openthai":
                text = model.transcribe(audio, lang="th-mix")["text"]
            elif engine == "openthai21":
                import torch

                recognizer, processor = model
                inputs = processor(audio, sampling_rate=rate, return_tensors="pt", return_attention_mask=True)
                with torch.inference_mode():
                    tokens = recognizer.generate(**inputs, language=language, task="transcribe")
                text = processor.batch_decode(tokens, skip_special_tokens=True)[0]
            else:
                import litert_lm

                with tempfile.TemporaryDirectory(prefix="sinwa-gemma-") as directory:
                    clip = Path(directory) / "clip.wav"
                    soundfile.write(clip, audio, rate)
                    with model.create_conversation() as conversation:
                        response = conversation.send_message(litert_lm.Contents.of(
                            litert_lm.Content.AudioFile(absolute_path=str(clip)),
                            "Transcribe the spoken words in their original languages. Return only the transcript.",
                        ))
                text = "".join(item["text"] for item in response["content"] if item["type"] == "text")
            if text.strip():
                yield {"start": start / rate, "end": end / rate, "text": text.strip()}


def transcribe_file(engine, source, turns, progress, language=None):
    if not status(engine)["ready"]:
        raise ValueError("Install the selected speech recognition add-on first.")
    root = addon_root() / engine
    progress("loading_asr")
    detected_language = None
    with decoder(root, engine) as model:
        progress("transcribing")
        if engine == "whisper":
            import soundfile

            # FFmpeg already normalized the upload to mono 16 kHz PCM.
            audio, rate = soundfile.read(source, dtype="float32")
            if rate != 16000 or audio.ndim != 1:
                raise ValueError("Whisper requires normalized 16 kHz mono audio.")
            options = {"language": language} if language else {}
            segments, info = model.transcribe(audio, word_timestamps=True, vad_filter=True, **options)
            detected_language = getattr(info, "language", None)
            words = [{"start": word.start, "end": word.end, "text": word.word.strip()}
                     for segment in segments for word in segment.words or [] if word.word.strip()]
        else:
            if engine in ("openthai21", "lomasub"):
                detected_language = language or "th"
            words = list(segment_transcript(engine, model, source, turns, detected_language))
    tokens = [word["text"] for word in words]
    if detected_language == "zh" and tokens:
        text = tokens[0] + "".join(token_separator(left, right) + right for left, right in zip(tokens, tokens[1:]))
    else:
        text = " ".join(tokens)
    result = {"text": text, "words": words}
    if detected_language:
        result["language"] = detected_language
    return result
