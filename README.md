# SideMark for Zotero

[English](README.en.md) | 简体中文

> **SideMark** —— Zotero 的侧边 Markdown 笔记编辑器：与 PDF 同屏渲染阅读、源码编辑，Mermaid 图表与 LaTeX 公式开箱即用。


在 Zotero 条目面板与 **PDF 阅读器侧边栏**中直接阅读和编辑关联的 Markdown 文献笔记。笔记是磁盘上的纯 `.md` 文件——对 Obsidian、Git 以及各类 AI 工具都友好。

一个 Zotero 7 / 8 / 9 / 10 插件（bootstrap，无框架依赖）。

![SideMark：PDF 与 Markdown 笔记同屏阅读](screenshots/sidemark-reader.png)
*左：论文 PDF；右：SideMark 渲染的关联 Markdown 笔记（属性表、正文、Mermaid 流程图）*

## 功能

**阅读与渲染**

- 条目面板「Markdown 笔记」区段 + PDF 阅读器右侧笔记窗格，两条入口共享同一份笔记列表
- GFM 表格、任务列表、代码高亮（highlight.js，明暗跟随主题）
- LaTeX 数学公式（KaTeX）：`$...$`、`$$...$$`、`\(...\)`、`\[...\]`
- Mermaid 图表（流程图 / 思维导图 / 时序图等），在隔离沙箱中渲染后注入，明暗主题跟随系统
- YAML frontmatter 显示为可折叠的属性表（title / citekey / doi / tags …）
- Obsidian 语法：`[[双向链接]]` 点击跳转、`![[图片]]` 嵌入（支持 `![[img|200]]` 尺寸）
- 相对路径图片自动以 data-URI 内嵌显示，不依赖绝对路径
- 兼容 Better Notes：Better Notes 创建的 Zotero 原生笔记也可在面板中渲染浏览

**编辑与保存**

- 阅读 / 编辑双模式，编辑时可开分屏实时预览
- 手动保存：「保存」按钮（有未保存修改时高亮提醒）或 `Ctrl+S`；不自动写盘
- 笔记是磁盘上的普通 `.md` 文件，Obsidian 等外部编辑器的改动会被感知，提供一键从磁盘重新加载；正在编辑时若文件被外部修改会明确提示，避免互相覆盖
- 关闭笔记面板时若仍有未保存的修改，会自动写盘一次以防丢失

**笔记管理**

- 新建笔记（可自定义 frontmatter 模板：标题 / 作者 / 年份 / citekey / DOI / `zotero://select` 回链 / 日期 / 标签）
- 关联已有 `.md` 文件（Zotero 链接附件）；一个条目可挂多篇笔记
- 一键在标签栏重新打开已关闭的笔记面板
- 图片本地化：把笔记引用的外部图片复制到笔记目录 `images/` 并改写为相对路径
- 中英双语界面，跟随 Zotero 语言

## 为什么是 Markdown

纯文本、单文件、无锁定格式：便于 Git 版本管理与 Obsidian 等工具的双向编辑，也便于各类 AI 工具（LLM 对话、Agent 工作流、RAG 管线）直接读写。SideMark 让文献笔记同时活在 Zotero 里和你的文件系统上。

## 安装

- **插件市场**：Zotero 中文社区插件市场（审核中；上架后可直接搜索安装）
- **GitHub Releases**：下载 `md-notes-x.y.z.xpi`，在 Zotero 中「工具 → 插件 → 右上角齿轮 → Install Plugin From File」安装
- 系统要求：Zotero 7.0 及以上（已在 Zotero 9.0.6 / 10.0.1，Windows x64 上测试）

## 使用

1. 在条目面板或 PDF 阅读器侧边栏找到「Markdown 笔记」面板
2. 「+」新建笔记（写入模板 frontmatter）或「⚓」关联已有 `.md` 文件
3. 「阅读」渲染查看，「编辑」修改源码；改完点「保存」或 `Ctrl+S`
4. 笔记面板关闭后，可用标签栏右侧的图标按钮重新打开
5. 在 Obsidian 中打开笔记所在目录即可双向编辑；外部改动通过「↻ 从磁盘重新加载」同步

## 开发

```bash
git clone https://github.com/wuok0618/zotero-sidemark.git
cd md-notes-zotero
python build.py        # 打包为 dist/md-notes-<version>.xpi
node --check content/core.js   # 可选：语法检查
```

目录结构：`bootstrap.js`（入口/生命周期）、`content/core.js`（面板与笔记管理）、`content/renderer.js`（Markdown/Mermaid 渲染管线）、`content/vendor/`（marked、KaTeX、highlight.js、mermaid 本地打包）、`locale/`（中英文案）、`prefs.js`、`build.py`（打包脚本）。

发布流程：更新 `manifest.json` 版本号 → `python build.py` → 以 `v<version>` 为 tag 创建 GitHub Release 并附上 xpi（`update.json` 指向 Release 资产，老用户会自动收到更新提示）。

## 许可

[MIT](LICENSE)
