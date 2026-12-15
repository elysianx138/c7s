# c7s Review Playbook（Ship / Show / Ask）

面向单人高频直推 + AI 辅助开发节奏的极简变更分级规范：既保证低风险改动零阻塞直推，又把权限、微信接口与 MCP 协议回归锁死在门禁内。

## 1. 变更分级（Ship / Show / Ask）

| 级别 | 适用改动范围 | 必须执行的检查 | 合并方式 |
| :--- | :--- | :--- | :--- |
| **Ship** | 文档措辞、CSS 样式、非破坏性 UI 文案调整 | 本地 `pre-commit`（自动跑 ~1.7s `node --test tests/c7s.test.mjs`） | 绿灯后直接推送 `main` |
| **Show** | 看板新图表、导出格式优化、测试覆盖扩展 | 本地 `pre-commit` + 推送后查看 GitHub Actions `CI` 绿灯 | 推送 `main`，异步自检或留存记录 |
| **Ask** | 涉及以下任意一项高危改动：<br>1. `extension/manifest.json` 权限或宿主域名<br>2. `extension/background.js` 微信请求/分页/单位换算<br>3. `extension/local-store.js` 或 `server/store.mjs` 存储结构<br>4. `server/mcp.mjs` JSON-RPC 协议或工具契约 | 本地 `pre-commit` + **先用无上下文 AI 审一遍 `git diff`**（外部贡献者必须提 PR 等 `CI` + Owner Approve） | 完成 Diff 审计后再推送 / 合并 |

## 2. 高危改动 AI 独立自审提示词（直接复制）

在推送 **Ask** 级别改动前，运行 `git diff` 并把差异贴给一个全新的 AI 会话（不要给它看开发过程对话），附上这段检查指令：

> 请以安全与代码健康审查员视角严格审计以下 `git diff`，只关注真实缺陷与不变量违背：
> 1. **权限与外联**：`extension/manifest.json` 与 `extension/` 代码是否新增了 `mp.weixin.qq.com` 和 `127.0.0.1` 之外的域名或权限？
> 2. **微信接口陷阱**：是否误引入了 `detailpage` 循环调用（触发 `200013` 频控）？`income` 是否按分除以 `100`？`newmasssendpage` 是否按 `list.length` 翻页？
> 3. **MCP 协议纯净度**：`server/mcp.mjs` 是否向 `stdout` 输出了任何非 JSON-RPC 内容（如 `console.log`）？
> 4. **前端安全与双端同步**：动态拼接进 `innerHTML` / `href` 的标题、备注、URL 是否经过 `escapeHtml` 与协议校验？`extension/dashboard.js` 与 `web/app.js` 是否出现逻辑漂移？
> 5. **隐私卫生**：改动是否夹带 `data/`、`local-logs/` 或本机绝对路径？
>
> 输出分级结论：`BLOCK`（必须修改，指出具体文件与行号）/ `WARN` / `LGTM`。
