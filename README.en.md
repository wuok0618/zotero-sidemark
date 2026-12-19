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

**AI features** (after configuring the API in Settings → SideMark)

- MinerU conversion: parse the item's PDF online into an illustrated Markdown note and attach it to the item
- Translation: render the current note into Chinese or bilingual Chinese-English
- AI deep-read: a structured Chinese deep-read report with a Mermaid mindmap
- **AI chat**: the "AI对话" toolbar button swaps the note view for a chat panel grounded in the paper's full text (the MinerU conversion by default); replies stream in and render as Markdown, and "Save as note" writes the transcript to `<citekey>.对话.md` on the item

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
4. Click **Hide** in an empty reader pane or **×** in the note toolbar to close it. The icon in the tab bar reopens it.
5. Point Obsidian at the note folder for two-way editing; pull external changes with "↻ Reload from disk"

To use Zotero’s context pane instead of a separate column, turn off **Settings → SideMark → Open a separate notes pane in the reader** and reopen the PDF. For PDFs with a parent item, click **Markdown Notes** in the right-hand context pane. The separate pane remains enabled by default.

## Development

```bash
git clone https://github.com/wuok0618/zotero-sidemark.git
cd zotero-sidemark
python build.py        # packages dist/sidemark-<version>.xpi
node --check content/core.js   # optional syntax check
```

Layout: `bootstrap.js` (entry / lifecycle), `content/core.js` (panels & note management), `content/renderer.js` (Markdown / Mermaid rendering pipeline), `content/vendor/` (bundled marked, KaTeX, highlight.js, mermaid), `locale/` (strings), `prefs.js`, `build.py` (packaging).

Release flow: bump the version in `manifest.json` → `python build.py` → create a GitHub Release tagged `v<version>` with the xpi attached (`update.json` points at the release asset, so existing users get the update automatically).

## Changelog

### 1.1.0 (current)

- Added "AI chat": a new toolbar button (right of the AI menu) swaps the note view for a chat panel
  - The MinerU full text (`.mineru.md`) is attached as context by default (toggleable); falls back to the largest markdown
  - Streaming output (OpenAI-compatible SSE); the Send button becomes Stop while generating; history is remembered per item
  - Replies render through the full Markdown pipeline: tables / KaTeX / Mermaid / code highlighting
  - "Save as note" (bottom right): writes the transcript with frontmatter (title / tags / model / date / `zotero://select` link) as `<citekey>.对话.md` and links it to the item
- The "AI" menu is renamed "AI笔记"; chat attaches context only when a MinerU full text (`.mineru.md`) exists and prompts to convert otherwise (interaction design references [llm-for-zotero](https://github.com/yilewang/llm-for-zotero) and [zotero-AI-Butler](https://github.com/steven-jianhao-li/zotero-AI-Butler), with thanks)
- Refactor: deep read and chat share the full-text picker (`pickFullText`) and the streaming multi-turn LLM gateway (`llmChatMessages`)

### 1.0.1

- Added "MinerU: convert this PDF to MD note" — MinerU online API integration; design references [Mktero](https://github.com/tenglvjun/mktero) (MIT License)
- Added "Translate note" — LLM translation into Chinese or bilingual via any OpenAI-compatible endpoint
- Added "AI deep-read" — structured Chinese deep-read report with a Mermaid mindmap
- Added a settings pane: MinerU / LLM API configuration (Settings → SideMark)

### 1.0.0

- Initial public release: Markdown note reading / editing / management

## Acknowledgments

- [Mktero](https://github.com/tenglvjun/mktero) (MIT License) — the MinerU online integration's API design references this project
- [llm-for-zotero](https://github.com/yilewang/llm-for-zotero) and [zotero-AI-Butler](https://github.com/steven-jianhao-li/zotero-AI-Butler) — the v1.1.0 "AI chat" feature (multi-turn Q&A grounded in the paper's full text, transcript-to-MD-note) takes interaction-design cues from these two projects
- Bundled libraries: [marked](https://github.com/markedjs/marked), [KaTeX](https://github.com/KaTeX/KaTeX), [highlight.js](https://github.com/highlightjs/highlight.js), [mermaid](https://github.com/mermaid-js/mermaid)

## License

[MIT](LICENSE)
