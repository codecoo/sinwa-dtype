"""Fetch pinned, redistributable model and media assets for the installer."""

import argparse
import hashlib
import io
import shutil
import urllib.request
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
FFMPEG_URL = (
    "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/"
    "autobuild-2026-12-09-12-43/ffmpeg-n8.1.4-6-gb017be31ff-win64-lgpl-shared-8.1.zip"
)
FFMPEG_SHA256 = "e049b54216721009e113c226bbe8f9f851fc3110d999cfe35f9dcb8099bcf15b"
PAXA_FILES = {
    "config.json": "78358f5c3641330c906baa889367943c5d7d145d3c88a234f4112a7b24c4ca4b",
    "model.int8.safetensors": "7eab7579fcf01491119c088eccef7d009095bb6ff877d77f99d11ffaafef001a",
}


def download(url, sha256=None, limit=100 * 1024 * 1024):
    if urlsplit(url).scheme != "https":
        raise ValueError("Bundle assets require HTTPS.")
    request = urllib.request.Request(url, headers={"User-Agent": "SinwaDtype build"})
    with urllib.request.urlopen(request, timeout=90) as response:  # nosec B310 - HTTPS and pinned archive digest.
        data = response.read(limit + 1)
    if len(data) > limit or (sha256 and hashlib.sha256(data).hexdigest() != sha256):
        raise SystemExit(f"Unexpected download size or SHA-256: {url}")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-source", type=Path, required=True)
    parser.add_argument("--skip-ffmpeg", action="store_true")
    args = parser.parse_args()
    for file, sha in PAXA_FILES.items():
        if hashlib.sha256((args.model_source / "paxa" / file).read_bytes()).hexdigest() != sha:
            raise SystemExit(f"Unexpected Paxa file SHA-256: {file}")
    for name in ("paxa", "community-1"):
        for notice in ("LICENSE.txt", "NOTICE.txt"):
            if not (args.model_source / name / notice).is_file():
                raise SystemExit(f"Missing model distribution notice: {name}/{notice}")
        shutil.copytree(args.model_source / name, ROOT / "models" / name, dirs_exist_ok=True)
    if not args.skip_ffmpeg:
        data = download(FFMPEG_URL, FFMPEG_SHA256)
        ffmpeg = ROOT / "windows" / "ffmpeg-x64"
        with ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                _, _, name = member.filename.partition("/")
                if name and not member.is_dir():
                    relative = PurePosixPath(name)
                    if relative.is_absolute() or ".." in relative.parts or ":" in name or "\\" in name:
                        raise ValueError("Unexpected path in the pinned FFmpeg archive.")
                    dest = ffmpeg.joinpath(*relative.parts)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(archive.read(member))
        (ffmpeg / "SINWA-SOURCE.txt").write_text(
            "FFmpeg LGPL shared build (n8.1.4-6-gb017be31ff).\n"
            f"Original distribution: {FFMPEG_URL}\n"
            f"Distribution SHA-256: {FFMPEG_SHA256}\n"
            "FFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/b017be31ff\n"
            "Build scripts at the distribution tag: "
            "https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/451e14d68f79cb7aa7916ff7f50961fc306ffb1f\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
