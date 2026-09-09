#!/usr/bin/env python3
"""Package the SideMark for Zotero plugin into an .xpi (zip) archive."""
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).parent

def main() -> int:
    manifest = (ROOT / "manifest.json").read_text(encoding="utf-8")
    version = re.search(r'"version"\s*:\s*"([^"]+)"', manifest).group(1)
    out = ROOT / "dist" / f"sidemark-{version}.xpi"
    out.parent.mkdir(exist_ok=True)

    exclude_files = {
        "build.py",
        ".gitignore",
        "LICENSE",
        "README.md",
        "README.en.md",
        "RELEASE_NOTES.md",
        "update.json",
        "publish.sh",
    }
    exclude_dirs = {"dist", ".git", "docs", "__pycache__"}
    count = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in sorted(ROOT.rglob("*")):
            rel = p.relative_to(ROOT)
            if rel.name in exclude_files or exclude_dirs.intersection(rel.parts):
                continue
            if p.is_dir():
                continue
            zf.write(p, rel.as_posix())
            count += 1
    print(f"packed {count} files -> {out} ({out.stat().st_size/1024:.0f} KB)")
    return 0

if __name__ == "__main__":
    sys.exit(main())
