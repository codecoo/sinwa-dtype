"""Verify the private runtime, FFmpeg, and shipped models."""

import shutil
import struct
import subprocess
import sys
from importlib import import_module

from .models import bundled_model


def check_dependencies(require_bundle=False):
    if sys.version_info[:2] != (3, 12) or struct.calcsize("P") != 8:
        raise RuntimeError("Windows native mode requires Python 3.12 x64.")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("FFmpeg is missing. Repair Sinwa Setup or add FFmpeg to PATH.")
    if require_bundle:
        for model in ("paxa", "community-1"):
            if not bundled_model(model):
                raise RuntimeError(f"Bundled {model} files are missing. Repair Sinwa Setup.")
    return ffmpeg


def main():
    ffmpeg = check_dependencies(require_bundle=True)
    version = subprocess.check_output([ffmpeg, "-version"], encoding="utf-8", errors="replace", timeout=10).splitlines()[0]
    print(f"PASS Python {sys.version.split()[0]} x64")
    print(f"PASS {version}")
    import torch
    from .worker import asr_model, speaker_model

    for module in ("tkinter", "pyannote.audio", "sounddevice", "pystray"):
        import_module(module)
    asr_model()
    speaker_model()
    print(f"PASS bundled Paxa and pyannote loaded with PyTorch {torch.__version__}")


if __name__ == "__main__":
    main()
