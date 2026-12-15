"""Check PyPI advisories for the Python packages staged in the Windows installer."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen


def check(package):
    name = package["name"]
    version = package["version"]
    public_version = version.split("+", 1)[0]
    report = {"name": name, "version": version, "pypi_version": public_version}
    url = f"https://pypi.org/pypi/{quote(name, safe='')}/{quote(public_version, safe='')}/json"
    try:
        # The host is fixed and both variable path segments are percent encoded.
        with urlopen(url, timeout=15) as response:  # nosec B310
            release = json.load(response)
    except HTTPError as error:
        report["unavailable"] = f"HTTP {error.code}"
        error.close()
        return report
    except (OSError, ValueError) as error:
        report["unavailable"] = type(error).__name__
        return report
    report["advisories"] = [
        {"id": item["id"], "aliases": item.get("aliases", []), "fixed_in": item.get("fixed_in", [])}
        for item in release["vulnerabilities"] if not item.get("withdrawn")
    ]
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    packages = json.loads(args.inventory.read_text(encoding="utf-8"))["packages"]
    with ThreadPoolExecutor(max_workers=8) as workers:
        results = list(workers.map(check, packages))
    affected = [item for item in results if item.get("advisories")]
    unavailable = [item for item in results if "unavailable" in item]
    args.output.write_text(json.dumps({
        "source": "PyPI version-specific advisory database. Native libraries are outside this check.",
        "packages": results,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"PyPI advisory coverage: {len(results) - len(unavailable)}/{len(results)} packages, "
          f"{len(affected)} affected packages")
    for item in affected:
        print(f"{item['name']} {item['version']}: " + ", ".join(a["id"] for a in item["advisories"]))
    for item in unavailable:
        print(f"Unavailable: {item['name']} {item['version']} ({item['unavailable']})")
    if affected:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
