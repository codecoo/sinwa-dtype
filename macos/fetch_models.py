"""Copy or fetch the checked model assets used by Sinwa's offline runtime."""

import hashlib
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://raw.githubusercontent.com/codecoo/sinwa-dtype/b7e277d8d5b27d2630423845d087595dbfa26987/"
FILES = {
    "community-1/LICENSE.txt": ("9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411", 18657),
    "community-1/NOTICE.txt": ("72b9b06720bcb3b6f9ea032525ec0aec50235d5a1ab0dc9e9ca780da81db13b3", 478),
    "community-1/config.yaml": ("5ce2bfa9a938dc132cec1172592d65173cbb8f444ea1e4133f10f9391de155be", 444),
    "community-1/embedding/pytorch_model.bin": ("6f10ff60898a1d185fa22e1d11e0bfa8a92efec811f11bca48cb8cafebefd929", 26646242),
    "community-1/plda/plda.npz": ("9b77bcd840692710dd3496f62ecfeed8d8e5f002fd991b785079b244eab7d255", 133852),
    "community-1/plda/xvec_transform.npz": ("325f1ce8e48f7e55e9c8aa47e05d2766b7c48c4b25b8de8dd751e7a4cc5fbe8f", 134376),
    "community-1/segmentation/pytorch_model.bin": ("7ad24338d844fb95985486eb1a464e32d229f6d7a03c9abe60f978bacf3f816e", 5906507),
    "paxa/LICENSE.txt": ("28a9529c7d0bb4dc51f4bf5c116a3d16ef247a052f7591466768ddf563fd1cf5", 20138),
    "paxa/NOTICE.txt": ("04df11593a0917c06c04738bc28c4f38d3c85cdbff3139a6a73d57e70b607b4a", 181),
    "paxa/config.json": ("78358f5c3641330c906baa889367943c5d7d145d3c88a234f4112a7b24c4ca4b", 1109),
    "paxa/model.int8.safetensors": ("7eab7579fcf01491119c088eccef7d009095bb6ff877d77f99d11ffaafef001a", 56904080),
}


def verified(path, digest, size):
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest() == digest


def download(name, target, size):
    for attempt in range(5):
        try:
            # Only fixed release assets are downloaded and verified before use.
            with urllib.request.urlopen(BASE + name, timeout=60) as remote, target.open("wb") as handle:  # nosec B310
                remaining = size + 1
                while remaining:
                    block = remote.read(min(1024 * 1024, remaining))
                    if not block:
                        break
                    handle.write(block)
                    remaining -= len(block)
            return
        except urllib.error.HTTPError as error:
            if attempt == 4 or error.code not in {408, 429, 500, 502, 503, 504}:
                raise
            error.close()
        except (TimeoutError, urllib.error.URLError):
            if attempt == 4:
                raise
        delay = 2 ** (attempt + 1)
        print(f"Model host unavailable for {name}. Retrying in {delay}s.", flush=True)
        time.sleep(delay)


def checked_copy(source, destination, architecture, *, include_speakers=None):
    if include_speakers is None:
        include_speakers = architecture != "x86_64"
    for name, (digest, size) in FILES.items():
        if not include_speakers and name.startswith("community-1/"):
            continue
        target = destination / name
        if verified(target, digest, size):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as folder:
            pending = Path(folder) / target.name
            local = source / name
            if local.is_file():
                shutil.copyfile(local, pending)
            else:
                print(f"Downloading {name}", flush=True)
                download(name, pending, size)
            if not verified(pending, digest, size):
                raise SystemExit(f"Unexpected size or SHA-256 for {name}")
            pending.replace(target)


if __name__ == "__main__":
    source, destination, architecture = sys.argv[1:]
    if architecture not in {"x86_64", "arm64"}:
        raise SystemExit("Unsupported Mac architecture.")
    checked_copy(Path(source), Path(destination), architecture)
