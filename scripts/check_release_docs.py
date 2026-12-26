"""Check that the release documentation matches the installer version."""

import argparse
import plistlib
import re
from pathlib import Path


def release_errors(root, tag=None):
    installer = (root / "windows/SinwaDtype.iss").read_text(encoding="utf-8-sig")
    match = re.search(r'^#define\s+AppVersion\s+"(\d+\.\d+\.\d+)"\s*$', installer, re.M)
    if not match:
        return ['windows/SinwaDtype.iss must declare AppVersion as a quoted version such as "0.1.21".']
    version = match[1]
    with (root / "macos/Info.plist").open("rb") as stream:
        mac_version = plistlib.load(stream).get("CFBundleShortVersionString")
    errors = []
    runtime = root / "sinwa/__init__.py"
    if runtime.exists() and f'__version__ = "{version}"' not in runtime.read_text(encoding="utf-8"):
        errors.append(f"About must show the installer version {version}.")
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

    site = root / "site"
    home = (site / "index.html").read_text(encoding="utf-8") if (site / "index.html").is_file() else ""
    demo = "assets/sinwa-demo-th.mp4"
    if f'src="{demo}"' not in home or f'href="{demo}"' not in home:
        errors.append(f"Use {demo} for both playback and download on the home page.")
    if 'poster="assets/reel.jpg"' not in home:
        errors.append(f"Update the demo poster for {version}.")
    for name in ("index.html", "guide.html", "about.html"):
        path = site / name
        if not path.is_file():
            continue
        content = path.read_text(encoding="utf-8")
        for asset in set(re.findall(r'(?:src|href|poster)="(assets/[^"]+)"', content)):
            if not (site / asset).is_file() or not (site / asset).stat().st_size:
                errors.append(f"site/{name} refers to missing or empty {asset}.")
        for branch in set(re.findall(r'codex/(\d+\.\d+\.\d+)-preview', content)):
            if branch != version:
                errors.append(f"site/{name} links to the {branch} preview branch, expected {version}.")
    readme = root / "README.md"
    if readme.is_file() and demo not in readme.read_text(encoding="utf-8"):
        errors.append(f"Update the README video link to {demo}.")
    if tag is not None:
        if not re.fullmatch(rf"v{re.escape(version)}-preview[.][1-9][0-9]*", tag):
            errors.append(f"Preview tag {tag} does not match installer version {version}.")
        base = f"https://github.com/codecoo/sinwa-dtype/releases/download/{tag}/"
        for path in ("README.md", "site/index.html"):
            content = (root / path).read_text(encoding="utf-8")
            for asset in (f"SinwaDtype-{version}-macOS.zip", f"SinwaDtype-{version}-Windows-x64-online.zip"):
                if base + asset not in content:
                    errors.append(f"{path} must link to {asset} for {tag}.")
        notes = root / "docs/RELEASE_NOTES.md"
        if not notes.is_file() or notes.read_text(encoding="utf-8").splitlines()[0:1] != [f"## {version} Preview"]:
            errors.append(f"docs/RELEASE_NOTES.md must describe {version} Preview.")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag")
    args = parser.parse_args()
    problems = release_errors(Path(__file__).resolve().parents[1], args.tag)
    if problems:
        raise SystemExit("\n".join(problems))
    print("Installer, README, platform guides, release notes, website versions, and demo assets match.")
