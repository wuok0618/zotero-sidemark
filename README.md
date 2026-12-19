# SideMark for Zotero

[English](README.en.md) | 简体中文

> **SideMark** —— Zotero 的侧边 Markdown 笔记编辑器：与 PDF 同屏渲染阅读、源码编辑，Mermaid 图表与 LaTeX 公式开箱即用。


在 Zotero 条目面板与 **PDF 阅读器侧边栏**中直接阅读和编辑关联的 Markdown 文献笔记。笔记是磁盘上的纯 `.md` 文件——对 Obsidian、Git 以及各类 AI 工具都友好。

一个 Zotero 7 / 8 / 9 / 10 插件（bootstrap，无框架依赖）。

![SideMark：PDF 与 Markdown 笔记同屏阅读](screenshots/sidemark-note-pane.png)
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

**AI 功能**（设置 → SideMark 配置 API 后可用）

- MinerU 转换：把本文 PDF 在线解析为带图片的 Markdown 笔记并挂载到条目下
- 翻译：当前笔记译为中文或中英对照
- AI 精读：基于笔记全文生成结构化中文精读报告（含 Mermaid 思维图）
- **AI 对话**：工具栏「AI对话」按钮把笔记展示区切换为对话窗口，默认携带 MinerU 全文作为上下文进行多轮问答；流式输出，回复按 Markdown 渲染；右下「转为笔记」把对话历史保存为 `<citekey>.对话.md` 并挂载到条目下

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
4. 没有笔记时点击「收起」，有笔记时点击笔记工具栏的「×」即可关闭独立笔记栏。点击标签栏右侧的图标可以重新打开
5. 在 Obsidian 中打开笔记所在目录即可双向编辑；外部改动通过「↻ 从磁盘重新加载」同步

如果希望和其他工具共用右侧窗格，在「设置 → SideMark」中取消勾选「在阅读器中单独打开笔记栏」，再重新打开 PDF。对于挂在文献条目下的 PDF，点击阅读器右侧的「Markdown 笔记」图标即可编辑。默认仍会打开独立笔记栏。

## 开发

```bash
git clone https://github.com/wuok0618/zotero-sidemark.git
cd zotero-sidemark
python build.py        # 打包为 dist/sidemark-<version>.xpi
node --check content/core.js   # 可选：语法检查
```

目录结构：`bootstrap.js`（入口/生命周期）、`content/core.js`（面板与笔记管理）、`content/renderer.js`（Markdown/Mermaid 渲染管线）、`content/vendor/`（marked、KaTeX、highlight.js、mermaid 本地打包）、`locale/`（中英文案）、`prefs.js`、`build.py`（打包脚本）。

发布流程：更新 `manifest.json` 版本号 → `python build.py` → 以 `v<version>` 为 tag 创建 GitHub Release 并附上 xpi（`update.json` 指向 Release 资产，老用户会自动收到更新提示）。

## 更新记录

### 1.1.0（当前）

- 新增「AI 对话」：笔记面板工具栏新按钮（AI 菜单右侧），点击后笔记展示区切换为对话窗口
  - 默认把 MinerU 转出的全文（`.mineru.md`）作为上下文附带，可勾选关闭；无 MinerU 结果时自动选用最大的 Markdown 全文
  - 流式输出（OpenAI 兼容接口 SSE），生成中「发送」变为「停止」；对话历史按条目记忆
  - 回复经完整 Markdown 管线渲染：表格 / KaTeX 公式 / Mermaid 图 / 代码高亮
  - 右下「转为笔记」：把对话历史（含 frontmatter：标题 / 标签 / 模型 / 日期 / `zotero://select` 回链）保存为 `<citekey>.对话.md` 并挂载到条目下
- 「AI」菜单更名为「AI笔记」；对话功能仅在条目存在 MinerU 全文（`.mineru.md`）时附带上下文，否则提示先转换（交互设计参考了 [llm-for-zotero](https://github.com/yilewang/llm-for-zotero) 与 [zotero-AI-Butler](https://github.com/steven-jianhao-li/zotero-AI-Butler)，特此致谢）
- 重构：精读与对话共用全文选取（`pickFullText`）与多轮流式 LLM 网关（`llmChatMessages`）

### 1.0.1

- 新增「MinerU：将本文 PDF 转为 MD 笔记」：调用 MinerU 在线解析接口，产出带图片的 Markdown 并挂载到条目下。该功能的接口调用设计参考了 [Mktero](https://github.com/tenglvjun/mktero)（MIT License）
- 新增「翻译当前笔记」：调用 LLM 将笔记译为中文或中英对照（OpenAI 兼容接口，DeepSeek / OpenAI / 本地模型均可）
- 新增「AI 精读」：基于笔记全文生成结构化中文精读报告（含思维图）
- 新增设置面板：MinerU 与 LLM 的 API 配置（设置 → SideMark）
- 新增：编辑/保存按钮组、手动保存、关闭面板自动保存、AI 入口按钮

### 1.0.0

- 首个公开版本：Markdown 笔记阅读 / 编辑 / 管理（详见功能列表）

## 致谢

- [Mktero](https://github.com/tenglvjun/mktero)（MIT License）—— 本插件的 MinerU 在线转换集成在接口调用设计上参考了该项目
- [llm-for-zotero](https://github.com/yilewang/llm-for-zotero)、[zotero-AI-Butler](https://github.com/steven-jianhao-li/zotero-AI-Butler) —— v1.1.0「AI 对话」功能（文献全文上下文的多轮问答、对话转 MD 笔记）在交互设计上参考了这两个项目
- 内置的第三方库：[marked](https://github.com/markedjs/marked)、[KaTeX](https://github.com/KaTeX/KaTeX)、[highlight.js](https://github.com/highlightjs/highlight.js)、[mermaid](https://github.com/mermaid-js/mermaid)

## 许可

[MIT](LICENSE)
