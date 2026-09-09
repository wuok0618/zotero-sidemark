# 插件市场 / 收录指南

插件要出现在各「插件市场」里，需要被对应市场的数据源收录。本插件的更新机制（`update.json` + GitHub Release 资产）已按 Zotero 标准配置好，市场收录只与元数据有关。

## 1. Zotero 中文社区插件市场（客户端截图里的「插件市场」）

客户端里的「插件市场」默认数据源是 **zotero-chinese** 社区维护的插件索引：

- 索引仓库：<https://github.com/zotero-chinese/plugins>
- 收录列表：<https://zotero-chinese.com/plugins/>
- 投稿方式：向上述仓库提交 PR（修改 `plugins.json`），或按仓库模板提 issue

`plugins.json` 条目模板（以仓库当时的 schema 为准）：

```json
{
  "name": "SideMark for Zotero",
  "repo": "wuok0618/zotero-sidemark",
  "description": "在条目面板与 PDF 阅读器侧边栏直接阅读、编辑关联的 Markdown 文献笔记：GFM 表格、KaTeX 公式、Mermaid 图表、代码高亮。笔记为磁盘上的纯 .md 文件，Obsidian 与 AI 工具友好。",
  "author": "wuok",
  "tags": ["notes", "reader"]
}
```

说明：

- `repo` 指向 GitHub 仓库即可；市场会自动抓取 Release 的最新 xpi、star 数与发布时间
- `tags` 从市场现有标签集合里选：`notes`、`reader` 与本插件最匹配
- 前提：仓库为 public，且已有带 `.xpi` 资产的 Release（即完成 `publish.sh` 之后）

## 2. Zotero 官方插件页（zotero.org/plugins）

官方插件页采取社区推荐 + 官方审核：

1. 在 Zotero 论坛 <https://forums.zotero.org> 发帖介绍插件（类别选一般讨论/开发者）
2. 或通过仓库 <https://github.com/zotero/zotero-plugins>（官方插件索引的数据源）提交 PR 修改 `plugins.json`

## 3. 更新推送（无需市场参与）

任何新版本发布后：

1. 更新 `manifest.json` 的 `version`
2. `python build.py`
3. `bash publish.sh v<新版本>`（同时更新 `update.json` 增加一条新版本记录并提交）
4. 已安装用户会通过 Zotero 自动更新收到提示；市场用户通过市场更新
