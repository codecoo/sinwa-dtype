"""Stage a pinned, official Windows x86 embeddable Python runtime."""

import hashlib
import io
import urllib.request
from pathlib import Path
from zipfile import ZipFile

VERSION = "3.13.12"
SHA256 = "51ec4c741212f9488d678033bd2c8a67fc27cf7d36abffee7cb9f4481c9fb52b"
ROOT = Path(__file__).resolve().parents[1]
URL = f"https://www.python.org/ftp/python/{VERSION}/python-{VERSION}-embed-win32.zip"


def main():
    with urllib.request.urlopen(URL, timeout=30) as response:
        data = response.read(20 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit("Windows x86 Python download did not match SHA-256")
    with ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(ROOT / "windows" / "runtime-x86")


if __name__ == "__main__":
    main()
