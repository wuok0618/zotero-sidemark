# 插件市场 / 收录指南

## Zotero 中文社区市场（客户端「插件市场」的数据源）

> 注意：旧的 `zotero-chinese/zotero-plugins` 仓库已冻结、不再接收新插件投稿；
> 市场数据现在由 `syt2/zotero-addons-scraper` 自动构建。

收录方式（已于 v1.0.0 发布时完成，PR: https://github.com/syt2/zotero-addons-scraper/pull/231 ）：

1. Fork <https://github.com/syt2/zotero-addons-scraper>
2. 在 `addons/` 目录新增文件 `wuok0618@zotero-sidemark`，内容（可选 tags，最多两个）：

   ```json
   {"tags": ["notes", "reader"]}
   ```

3. 向上游仓库发起 PR，机器人会自动抓取本仓库的 Release 信息并入库

上架后：Zotero 插件市场「选择源」为自动/scraper 时即可搜索到 SideMark。

## Zotero 官方插件页（zotero.org/plugins）

社区推荐 + 官方审核：在 Zotero 论坛 <https://forums.zotero.org> 发帖介绍插件，
或向官方索引仓库 <https://github.com/zotero/zotero-plugins> 提交 PR。

## 版本更新（无需市场参与）

1. 更新 `manifest.json` 的 `version`
2. `python build.py`
3. `bash publish.sh v<新版本>`，并同步在 `update.json` 追加新版本记录
4. 已安装用户通过 Zotero 自动更新收到提示
