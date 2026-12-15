#!/bin/bash
# Install a native Intel runtime from conda-forge's CPython 3.12 CPU builds.
set -euo pipefail

support="$1"
prefix="$2"
requirements="$3"
torch_build=cpu_generic_py312_h4fbc919_4
libtorch_build=cpu_generic_h5884e07_4

verify() {
  "$prefix/bin/python" - "$torch_build" "$libtorch_build" <<'PY'
import json
import platform
from pathlib import Path
import sys

import torch

assert sys.version_info[:2] == (3, 12) and platform.machine() == "x86_64"
assert torch.__version__.split("+", 1)[0] == "2.15.0"
assert Path(torch.__file__).resolve().is_relative_to(Path(sys.prefix).resolve())
checks = {
    f"pytorch-2.15.0-{sys.argv[1]}": "437e0ca3e0c2b8fc9d697b974a840b51f0ee6a26e568bd471bcff20da37057d0",
    f"libtorch-2.15.0-{sys.argv[2]}": "e573e9c2e4cc171f6f765d4a2a42403d01b9d9ec073b38e43d8ab3b7f55c44eb",
}
for package, digest in checks.items():
    record = Path(sys.prefix, "conda-meta", f"{package}.json")
    assert json.loads(record.read_text(encoding="utf-8"))["sha256"] == digest, package
print(f"Verified Intel conda-forge PyTorch {torch.__version__}")
PY
}

lock="$prefix.installing"
if ! mkdir "$lock"; then
  printf '%s\n' "The Intel runtime is already being installed. If the earlier installer was interrupted, remove the empty lock directory at $lock and try again." >&2
  exit 1
fi
scratch=
created=0
cleanup() {
  status=$?
  if [[ -n "$scratch" ]]; then rm -rf "$scratch"; fi
  if (( status != 0 && created )); then rm -rf "$prefix"; fi
  rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -e "$prefix" ]]; then
  scratch=$(mktemp -d "$support/.intel-install.XXXXXX")
  archive="$scratch/micromamba.tar.bz2"
  curl --fail --silent --show-error --location --retry 2 --max-time 120 \
    https://conda.anaconda.org/conda-forge/osx-64/micromamba-2.10.0-0.tar.bz2 -o "$archive"
  printf '%s  %s\n' '17b20c4271d65c030a5c86788f5ca86eb575187209f626edabdb8c6a875c6838' "$archive" | shasum -a 256 -c
  tar -xjf "$archive" -C "$scratch" bin/micromamba
  export MAMBA_ROOT_PREFIX="$support/conda-cache"
  created=1
  "$scratch/bin/micromamba" --no-rc create --yes --prefix "$prefix" --platform osx-64 \
    --override-channels -c https://conda.anaconda.org/conda-forge \
    'python=3.12' "pytorch=2.15.0=$torch_build" "libtorch=2.15.0=$libtorch_build" \
    'pip=26.3' 'setuptools=84.1.0' 'filelock=4.3.3' 'proxy-tools=0.1.0=pyhd8ed1ab_0'
fi

verify
"$prefix/bin/python" -m pip install --only-binary=:all: -r "$requirements"
"$prefix/bin/python" -m pip check
verify
