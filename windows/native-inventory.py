"""Identify the FFmpeg and Qt build payload and verify it after installation."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def native_files(windows):
    site = windows / "runtime-x64" / "Lib" / "site-packages"
    groups = {
        "ffmpeg": windows / "ffmpeg-x64" / "bin",
        "pyside6": site / "PySide6",
        "shiboken6": site / "shiboken6",
    }
    result = {}
    for name, group in groups.items():
        files = sorted(path for path in group.rglob("*")
                       if path.is_file() and path.suffix.lower() in {".dll", ".exe", ".pyd"})
        if not files:
            raise ValueError(f"Missing {name} native files under {group}.")
        result[name] = {path.relative_to(windows).as_posix(): digest(path) for path in files}
    return result


def write_inventory(windows, target):
    ffmpeg_root = windows / "ffmpeg-x64"
    ffmpeg = subprocess.run([str(ffmpeg_root / "bin" / "ffmpeg.exe"), "-buildconf"], check=True,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", timeout=30)
    inventory = {
        "native_sha256": native_files(windows),
        "ffmpeg_build_configuration": ffmpeg.stdout.strip(),
        "ffmpeg_source_notice_sha256": digest(ffmpeg_root / "SINWA-SOURCE.txt"),
        "ffmpeg_license_sha256": digest(ffmpeg_root / "LICENSE.txt"),
        "qt_wheel_pins_sha256": digest(windows / "qt-wheels.txt"),
        "qt_license_sha256": {
            f"licenses/{name}": digest(windows / "licenses" / name)
            for name in ("CHROMIUM-LICENSE.txt", "LGPL-2.1.txt", "LGPL-3.0-only.txt", "GPL-3.0-only.txt", "SOURCES.txt")
        },
    }
    target.write_text(json.dumps(inventory, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def verify_inventory(windows, expected):
    inventory = json.loads(expected.read_text(encoding="utf-8"))
    actual = native_files(windows)
    differences = []
    for group, hashes in inventory["native_sha256"].items():
        installed = actual.get(group, {})
        differences.extend(path for path in hashes.keys() | installed.keys() if hashes.get(path) != installed.get(path))
    if differences:
        raise ValueError("Installed native files differ from the staged build: " + ", ".join(sorted(differences)))
    for path, key in ((windows / "ffmpeg-x64" / "SINWA-SOURCE.txt", "ffmpeg_source_notice_sha256"),
                      (windows / "ffmpeg-x64" / "LICENSE.txt", "ffmpeg_license_sha256"),
                      (windows / "qt-wheels.txt", "qt_wheel_pins_sha256")):
        if digest(path) != inventory[key]:
            raise ValueError(f"Installed source notice or wheel lock differs: {path.name}.")
    for path, sha in inventory["qt_license_sha256"].items():
        if digest(windows / path) != sha:
            raise ValueError(f"Installed Qt license differs: {path}.")
    return sum(len(files) for files in actual.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("windows", type=Path)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    windows = args.windows.resolve()
    if args.verify:
        count = verify_inventory(windows, args.inventory)
        print(f"PASS {count} installed FFmpeg and Qt native binaries match the staged SHA-256 inventory")
    else:
        write_inventory(windows, args.inventory)


if __name__ == "__main__":
    main()
