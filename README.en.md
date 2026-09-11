# SideMark for Zotero

English | [简体中文](README.md)

> **SideMark** — a side-by-side Markdown notes editor for Zotero: read rendered notes next to your PDF, edit the source in place, with Mermaid and math out of the box.


Read and edit Markdown research notes linked to your Zotero items right inside the item pane and the **PDF reader sidebar**. Notes are plain `.md` files on disk — friendly to Obsidian, Git, and AI tools.

A Zotero 7 / 8 / 9 / 10 plugin (bootstrapped, no framework dependencies).

![SideMark: PDF and Markdown notes side by side](screenshots/sidemark-note-pane.png)
*Left: the paper PDF; right: the linked Markdown note rendered by SideMark (properties table, body, Mermaid flowchart)*

## Features

**Reading & rendering**

- A "Markdown notes" section in the item pane plus a note pane in the PDF reader — both share the same note list
- GFM tables, task lists, and syntax highlighting (highlight.js, follows light/dark theme)
- LaTeX math via KaTeX: `$...$`, `$$...$$`, `\(...\)`, `\[...\]`
- Mermaid diagrams (flowchart / mindmap / sequence …) rendered in an isolated sandbox and injected as SVG, following the system theme
- YAML frontmatter shown as a collapsible properties table (title / citekey / doi / tags …)
- Obsidian syntax: clickable `[[wikilinks]]`, `![[image]]` embeds (including `![[img|200]]` sizing)
- Relative-path images are inlined as data URIs, so rendering never depends on absolute paths
- Better Notes friendly: Zotero native notes created by Better Notes can be rendered in the pane as well

**Editing & saving**

- Read / edit modes with an optional split live preview while editing
- Manual save: a **Save** button (highlighted when there are unsaved changes) or `Ctrl+S`; nothing is written to disk automatically
- Notes are ordinary `.md` files, so changes made in Obsidian or any editor are detected — reload from disk with one click; if the file changes underneath an active editing session, the pane warns you instead of overwriting
- Closing the note pane with unsaved changes writes the file once, so edits are never lost

**Note management**

- Create notes from a customizable frontmatter template (title / authors / year / citekey / DOI / `zotero://select` back link / date / tags)
- Link existing `.md` files as Zotero linked attachments; one item can hold many notes
- Reopen a closed note pane with the icon button in the tab bar
- Image localization: copy externally referenced images into the note folder and rewrite them as relative paths
- English and Chinese UI, following Zotero's language

## Why Markdown

Plain text, single file, no lock-in: easy to version with Git, edit bidirectionally with Obsidian, and read/write directly by AI tools (LLM chats, agent workflows, RAG pipelines). SideMark keeps your research notes alive both inside Zotero and on your own file system.

## Install

- **Plugin marketplace**: Zotero Chinese community plugin market (under review; searchable once listed)
- **GitHub Releases**: download `md-notes-x.y.z.xpi`, then in Zotero: Tools → Plugins → gear icon → Install Plugin From File
- Requires Zotero 7.0+ (tested on Zotero 9.0.6 and 10.0.1, Windows x64)

## Usage

1. Open the "Markdown notes" panel in the item pane or the PDF reader sidebar
2. "+" creates a note from the template, "⚓" links an existing `.md` file
3. "Read" toggles the rendered view, "Edit" the source view; save with the Save button or `Ctrl+S`
4. After closing the note pane, reopen it with the icon button in the tab bar
5. Point Obsidian at the note folder for two-way editing; pull external changes with "↻ Reload from disk"

## Development

```bash
git clone https://github.com/wuok0618/zotero-sidemark.git
cd md-notes-zotero
python build.py        # packages dist/md-notes-<version>.xpi
node --check content/core.js   # optional syntax check
```

Layout: `bootstrap.js` (entry / lifecycle), `content/core.js` (panels & note management), `content/renderer.js` (Markdown / Mermaid rendering pipeline), `content/vendor/` (bundled marked, KaTeX, highlight.js, mermaid), `locale/` (strings), `prefs.js`, `build.py` (packaging).

Release flow: bump the version in `manifest.json` → `python build.py` → create a GitHub Release tagged `v<version>` with the xpi attached (`update.json` points at the release asset, so existing users get the update automatically).

## Changelog

### 1.0.1 (current)

- Added "MinerU: convert this PDF to MD note" — MinerU online API integration; design references [Mktero](https://github.com/tenglvjun/mktero) (MIT License)
- Added "Translate note" — LLM translation into Chinese or bilingual via any OpenAI-compatible endpoint
- Added "AI deep-read" — structured Chinese deep-read report with a Mermaid mindmap
- Added a settings pane: MinerU / LLM API configuration (Settings → SideMark)

### 1.0.0

- Initial public release: Markdown note reading / editing / management

## Acknowledgments

- [Mktero](https://github.com/tenglvjun/mktero) (MIT License) — the MinerU online integration's API design references this project
- Bundled libraries: [marked](https://github.com/markedjs/marked), [KaTeX](https://github.com/KaTeX/KaTeX), [highlight.js](https://github.com/highlightjs/highlight.js), [mermaid](https://github.com/mermaid-js/mermaid)

## License

[MIT](LICENSE)
