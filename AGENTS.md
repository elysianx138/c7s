---
description: c7s (Creator Analytics) workspace guardrails for multi-platform WeChat & X GraphQL sync, UI parity, SVG layout safety, and local-first release discipline.
---

# c7s Workspace Rules

## 1. 外部 API 与平台数据契约（绝不凭猜）
- **实证优先**：新增或修改微信（`mp.weixin.qq.com`）与 𝕏（`x.com` GraphQL）请求前，必须核对真实抓包请求体类型与响应形态；严禁臆测字段格式。
- **𝕏 GraphQL 约束**：
  - `accountOverviewDailyQuery` 的 `current_from`/`current_to`/`prev_from`/`prev_to`/`backfill_from`/`backfill_to` 必须传 **UTC 零点毫秒数字（Epoch ms）**，仅 `*_iso` 传 ISO 字符串；解析 `active_followers` / `verified_followers` 须兼容标量、嵌套对象（优先 `24h` / `last_24`）及数组。
  - `contentPageQuery` 会混返评论回复，禁止对缺省条硬编码 `postType: 'original'`，必须依据 `in_reply_to_*` 与 `@username` 前缀识别 `reply`；同步保持安全上限（默认 `90 天 / 5 页 / 200 条`，优先保留非评论）。
- **微信公众号禁区**：严禁循环调 `detailpage`（必中 `200013` 频控）；`newmasssendpage` 按 `begin += list.length` 翻页；流量主 `income` 单位为分（须 `/ 100`）；单图文 `^\d+_1$` 剥离 `_1`。

## 2. 多态 UI、状态清理与图表安全
- **复用 DOM 显式清理状态**：`extension/dashboard.*` 与 `web/*` 在切换平台（`wechat` / `x` / `overview`）时，必须显式维护 `.sensitive` 隐私类、筛选默认值（X 默认 `non_reply`）并重置表格分页 `state.page = 1`。
- **SVG 横轴防碰撞**：任何图表横轴抽稀若强制保留末位标签（`i === len - 1`），必须同时跳过 `(len - 1 - i) < step` 的前一项（避免 14 天等偶数长度序列末两位标签重叠）。
- **双端一致与客观镜子原则**：改动看板 UI 必须同步更新 `extension/dashboard.*` 与 `web/{index.html,app.js,styles.css}`；文案仅呈客观对比，不加说教打分。

## 3. 本地扩展验证、权限与版本门禁
- **按需授权不可降级**：`extension/manifest.json` 仅声明微信必选宿主权限与可选镜像 `http://127.0.0.1:8810/*`；𝕏 所需的 `cookies` 与 `https://x.com/*` 必须留在 `optional_permissions` / `optional_host_permissions`。
- **版本与门禁**：发版升版须同时更新 `package.json` 与 `extension/manifest.json`；任何提交前必须运行且全量通过 `node --test tests/c7s.test.mjs`。
- **扩展重载提醒**：只要修改了 `extension/` 下任何文件，在让用户验证前必须明确提示先去 `chrome://extensions/` 点击 c7s 卡片「刷新（↻）」，再于看板点「立即同步」。

## 4. 环境命令与发布纪律
- **PowerShell 5.1 语法**：命令串联一律使用 `;` 并检查 `$LASTEXITCODE`，禁止使用 `&&` 或 `||`。
- **隐私与分支保护**：`data/` 与 `local-logs/` 永不入库；未经用户明确确认不执行 `git commit` / `git push`；不擅自使用 `--admin` 绕过 GitHub 分支保护规则。

## 5. 分支、版本、PR 与审查契约（Codex / Gemini 通用）
- **Atomic PR 与短分支**：一个分支、一个 PR 只解决一件事并附带测试；多层大需求拆为 Stacked PRs，禁止把部署脚本、新平台适配和文案调整混进同一个 PR。
- **Conventional Commits 与 SemVer**：提交消息用 `feat:` / `fix:` / `chore:` 等前缀；功能分支**禁止**顺手修改 `package.json` 或 `extension/manifest.json` 版本号，发版统一由独立的 Release PR/commit 同步更新所有版本源（含 UI 角标）。
- **PR 描述契约**：开 PR 必须按 `.github/pull_request_template.md` 填写，顶部勾选 **Ship / Show / Ask**，给出 **Context Map**（改动文件表、故意未改项、审查重点），并注明跳过 `web/*`、`pages-dist/*` 等构建产物以免 AI 重复通读。
- **Issue 提单契约**：用 `gh issue create` 或网页提缺陷时，必须按 `.github/ISSUE_TEMPLATE/bug.md` 分节写（级别与关联 / 定位与根因 / 影响 / 复现 / 验收标准），禁止糊成单段纯文字，验收标准统一用 `- [ ]` 列表。
- **Actionable Review（抓大放小）**：审查使用 **Conventional Comments**（区分 `issue (blocking)`、`suggestion (non-blocking)`、`nitpick`），仅对 `blocking` 与高危契约卡门禁，不扣风格细节；每条需修复的发现必须附精确 `file:line` 锚点、根因与验收标准，让修复方无需重读整仓即可定位。
