"""Inventory license metadata and notices for the staged Python runtime."""

import argparse
import json
import re
from importlib.metadata import distributions
from pathlib import Path


def license_inventory(site_packages):
    packages = []
    seen = set()
    for package in distributions(path=[str(site_packages)]):
        metadata = package.metadata
        normalized = re.sub(r"[-_.]+", "-", metadata["Name"]).lower()
        if normalized in seen:
            raise ValueError(f"Multiple staged distributions for {normalized}.")
        seen.add(normalized)
        license_files = []
        declared_files = metadata.get_all("License-File") or []
        for file in package.files or ():
            # RECORD paths outside site-packages are not part of this inventory.
            if ".." in file.parts or not package.locate_file(file).is_file():
                continue
            if (file.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "COPYRIGHT"))
                    or "licenses" in file.parts):
                license_files.append(file.as_posix())
        legacy_license = (metadata.get("License") or "").strip().splitlines()
        packages.append({
            "name": metadata["Name"],
            "version": package.version,
            "license_expression": metadata.get("License-Expression"),
            "license_summary": legacy_license[0][:250] if legacy_license else None,
            "license_classifiers": [value for value in metadata.get_all("Classifier") or []
                                    if value.startswith("License ::")],
            "declared_license_files": declared_files,
            "notice_paths_relative_to_site_packages": sorted(set(license_files)),
            "project_urls": metadata.get_all("Project-URL") or [],
        })
    return sorted(packages, key=lambda package: package["name"].casefold())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site_packages", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not args.site_packages.is_dir():
        parser.error("The staged site-packages directory does not exist.")
    packages = license_inventory(args.site_packages)
    if not packages:
        parser.error("No Python distributions were found in the staged runtime.")
    args.output.write_text(json.dumps({
        "scope": "Staged Python distributions. Review wheel notices and native libraries separately.",
        "packages": packages,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
