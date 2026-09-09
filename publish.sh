#!/usr/bin/env bash
# Publish SideMark for Zotero: create the GitHub repo, push, and attach the
# built xpi as a release asset.
#
# Prerequisites:
#   1. GitHub CLI:  winget install GitHub.cli   (or scoop install gh)
#   2. Login once:  gh auth login
#   3. Bump "version" in manifest.json and run:  python build.py
#
# Usage:  bash publish.sh v1.0.0
set -euo pipefail

TAG="${1:?usage: bash publish.sh v<version> (e.g. v1.0.0)}"
VERSION="${TAG#v}"
XPI="dist/sidemark-${VERSION}.xpi"

command -v gh >/dev/null || { echo "gh CLI not found. Install: winget install GitHub.cli"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Not logged in. Run: gh auth login"; exit 1; }
[ -f "$XPI" ] || { echo "$XPI not found - run: python build.py"; exit 1; }

if ! git remote get-url origin >/dev/null 2>&1; then
  gh repo create zotero-sidemark --public \
    --description "Read and edit Markdown notes linked to Zotero items in the item pane and PDF reader sidebar. KaTeX, Mermaid, GFM. Obsidian & AI friendly." \
    --source . --push
else
  git push origin HEAD
fi

if gh release view "$TAG" >/dev/null 2>&1; then
  echo "Release $TAG already exists - uploading asset only."
  gh release upload "$TAG" "$XPI" --clobber
else
  gh release create "$TAG" "$XPI" --title "$TAG" --notes-file RELEASE_NOTES.md
fi

echo "Done. Remember: update.json must list $VERSION -> the release asset URL."
