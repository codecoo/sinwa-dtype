#!/bin/bash
# Install the desktop preview for the current macOS user.
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
  printf '%s\n' 'This installer requires macOS.' >&2
  exit 1
fi
major="$(sw_vers -productVersion | cut -d. -f1)"
if (( major < 14 )); then
  printf '%s\n' 'Sinwa Dtype requires macOS 14 Sonoma or later.' >&2
  exit 1
fi
export PATH="/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/3.12/bin:$PATH"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
support="${SINWA_MAC_SUPPORT:-$HOME/Library/Application Support/SinwaDtype}"
applications="${SINWA_MAC_APPLICATIONS:-$HOME/Applications}"
python="${SINWA_MAC_PYTHON:-$(command -v python3.12 || true)}"
ffmpeg="$(command -v ffmpeg || true)"
cpu=x86_64
if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then
  cpu=arm64
  if [[ -z "$python" ]] || ! "$python" -c 'import platform,sys; sys.exit(not (sys.version_info[:2] == (3,12) and platform.machine() == "arm64"))'; then
    printf '%s\n' 'Install native Apple Silicon Python 3.12 from python.org or Homebrew, then run the installer again.' >&2
    exit 1
  fi
fi
mkdir -p "$support" "$applications"
support="$(cd "$support" && pwd -P)"
applications="$(cd "$applications" && pwd -P)"
if [[ "$cpu" == x86_64 ]]; then
  venv="$support/python-3.12-x86_64-torch-2.15.0"
  bash "$root/macos/install-intel-runtime.sh" "$support" "$venv" "$root/macos/requirements-intel.txt"
else
  venv="$support/python-3.12-$cpu"
  "$python" -m venv "$venv"
  "$venv/bin/python" -m pip install --only-binary=torch,torchaudio,torchcodec -r "$root/macos/requirements-arm64.txt"
fi
if [[ -z "$ffmpeg" ]] || ! "$ffmpeg" -version >/dev/null 2>&1; then
  "$venv/bin/python" -m pip install --only-binary=:all: imageio-ffmpeg==0.6.0
  executable="$(env -u IMAGEIO_FFMPEG_EXE "$venv/bin/python" -c 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())')"
  ln -sfn "$executable" "$venv/bin/ffmpeg"
  ffmpeg="$venv/bin/ffmpeg"
fi
if ! "$ffmpeg" -version >/dev/null; then
  printf '%s\n' 'FFmpeg could not run. Install FFmpeg for your Mac architecture and try again.' >&2
  exit 1
fi

stage="$(mktemp -d "$applications/.sinwa-install.XXXXXX")"
destination="$applications/Sinwa Dtype.app"
backup="$stage/previous.app"
cleanup() {
  if [[ -e "$backup" && ! -e "$destination" ]]; then mv "$backup" "$destination"; fi
  rm -rf "$stage"
}
trap cleanup EXIT
app="$stage/Sinwa Dtype.app"
resources="$app/Contents/Resources"
mkdir -p "$resources" "$app/Contents/MacOS" "$stage/Sinwa.iconset"
cp "$root/macos/Info.plist" "$app/Contents/"
cp "$root/macos/launch" "$app/Contents/MacOS/SinwaDtype"
chmod +x "$app/Contents/MacOS/SinwaDtype"
cp -R "$root/sinwa" "$resources/"
find "$resources/sinwa" -name __pycache__ -type d -prune -exec rm -rf {} +
cp "$root/LICENSE" "$root/THIRD_PARTY_NOTICES.md" "$resources/"
printf '%s\n' "$support" > "$resources/support-path"
printf '%s\n' "$venv/bin/python" > "$resources/python-path"
printf '%s\n' "$(dirname "$ffmpeg")" > "$resources/ffmpeg-path"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$root/sinwa/web/brand.png" --out "$stage/Sinwa.iconset/icon_${size}x${size}.png" >/dev/null
  doubled=$((size * 2))
  sips -z "$doubled" "$doubled" "$root/sinwa/web/brand.png" --out "$stage/Sinwa.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$stage/Sinwa.iconset" -o "$resources/Sinwa.icns"
"$venv/bin/python" "$root/macos/fetch_models.py" "$root/models" "$resources/models" "$cpu"
"$app/Contents/MacOS/SinwaDtype" --check
if [[ -e "$destination" ]]; then mv "$destination" "$backup"; fi
mv "$app" "$destination"
printf '\nInstalled %s\nOpen Sinwa Dtype from Finder.\n' "$destination"
