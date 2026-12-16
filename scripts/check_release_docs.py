"""Check that the release documentation matches the installer version."""

import plistlib
import re
from pathlib import Path


def release_errors(root):
    installer = (root / "windows/SinwaDtype.iss").read_text(encoding="utf-8-sig")
    match = re.search(r'^#define\s+AppVersion\s+"(\d+\.\d+\.\d+)"\s*$', installer, re.M)
    if not match:
        return ['windows/SinwaDtype.iss must declare AppVersion as a quoted version such as "0.1.20".']
    version = match[1]
    with (root / "macos/Info.plist").open("rb") as stream:
        mac_version = plistlib.load(stream).get("CFBundleShortVersionString")
    errors = []
    if mac_version != version:
        errors.append(f"macos/Info.plist declares {mac_version}, expected {version}.")

    preview = rf"({re.escape(version)} Preview)"
    markers = {
        "README.md": r"^## (\d+\.\d+\.\d+ Preview)$",
        "windows/README.md": r"^# Sinwa Dtype (\d+\.\d+\.\d+) · Windows Preview$",
        "macos/README.md": r"^# Sinwa Dtype (\d+\.\d+\.\d+) · macOS Preview$",
        "docs/RELEASE_VERIFICATION.md": r"^## (\d+\.\d+\.\d+ Preview)\b",
    }
    for name, pattern in markers.items():
        path = root / name
        content = path.read_text(encoding="utf-8-sig") if path.is_file() else ""
        found = re.search(pattern, content, re.M)
        expected = version if name in ("windows/README.md", "macos/README.md") else f"{version} Preview"
        if not found or found[1] != expected:
            actual = found[1] if found else "missing version heading"
            errors.append(f"{name} shows {actual}, expected {expected} in its current release heading.")

    for name in ("index.html", "guide.html", "about.html"):
        path = root / "site" / name
        content = path.read_text(encoding="utf-8-sig") if path.is_file() else ""
        if (content.count("<strong data-release-preview>") != 1
                or not re.search(rf"<strong data-release-preview>{preview}</strong>", content)):
            errors.append(f"site/{name} must show {version} Preview in its single release version label.")
    return errors


if __name__ == "__main__":
    problems = release_errors(Path(__file__).resolve().parents[1])
    if problems:
        raise SystemExit("\n".join(problems))
    print("Installer, README, platform guides, release notes, and website versions match.")
