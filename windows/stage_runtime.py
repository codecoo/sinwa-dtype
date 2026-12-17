"""Copy only the installed runtime from CPython and the locked build environment."""

import argparse
import json
import re
import shutil
from collections import Counter
from pathlib import Path

# Do not exclude directories named "testing" or entire test packages. Some
# dependencies import their helpers in production. Keep fixtures and notices.
TEST_SUITES = {"numpy", "pandas", "scipy", "sklearn", "sympy", "networkx", "matplotlib"}
QT_RESOURCES = Path("PySide6/resources")


def omission(relative, *, packages):
    if not packages:
        if len(relative.parts) == 1 and re.fullmatch(r"python-3\.12\.\d+-amd64\.exe", relative.name):
            return "cpython_installer"
        return None
    if relative.parent == QT_RESOURCES and relative.name.endswith((".debug.pak", ".debug.bin")):
        return "qt_debug"
    if (relative.parts[0] in TEST_SUITES and "tests" in relative.parts[1:-1]
            and relative.name.startswith("test_") and relative.suffix == ".py"):
        return "upstream_test_modules"
    return None


def stage(base, packages, target):
    if target.exists():
        raise FileExistsError(target)
    counts, sizes = Counter(), Counter()

    def copy_tree(source, destination, *, site):
        def ignore(folder, names):
            directory = Path(folder)
            parent = directory.relative_to(source)
            skip = set()
            for name in names:
                relative = parent / name
                if name == "__pycache__" or name.endswith(".pyc"):
                    skip.add(name)
                    continue
                if not site and relative.as_posix() in {
                    "Lib/site-packages", "Lib/test", "Doc", "Tools", "include", "libs",
                }:
                    skip.add(name)
                    continue
                reason = omission(relative, packages=site)
                if reason and (directory / name).is_file():
                    if reason == "qt_debug":
                        release = directory / name.replace(".debug.", ".")
                        if not release.is_file() or not release.stat().st_size:
                            raise ValueError(f"Missing Qt release resource: {release.name}")
                    counts[reason] += 1
                    sizes[reason] += (directory / name).stat().st_size
                    skip.add(name)
            return skip
        shutil.copytree(source, destination, ignore=ignore)

    copy_tree(base, target, site=False)
    copy_tree(packages, target / "Lib/site-packages", site=True)
    return {"omitted_files": dict(counts), "omitted_bytes": dict(sizes)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("base", "packages", "target"):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    report = stage(args.base, args.packages, args.target)
    print(json.dumps(report, indent=2))
    (args.target / "STAGING-REPORT.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
