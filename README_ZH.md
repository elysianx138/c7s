<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img alt="c7s — Creator Analytics for the AI Agent Era" src="./docs/assets/banner-light.svg" width="840" />
</picture>

<p>
  <strong>微信生态（公众号 / 贴图号 / 视频号）+ 𝕏 (Twitter) 纯本地数据看板浏览器扩展 + 零依赖本地 MCP Server</strong><br />
  <sub>Local-first Chrome / Edge Manifest V3 analytics extension and zero-dependency stdio MCP server for WeChat Ecosystem &amp; X (Twitter).</sub>
</p>

<p>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-07C160?style=flat-square" />
  <img alt="Local-First" src="https://img.shields.io/badge/Storage-100%25%20Local--First-0F172A?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-Zero%20npm%20install-3B82F6?style=flat-square" />
  <img alt="MCP Server" src="https://img.shields.io/badge/MCP-7%20Tools%20%C2%B7%204%20Resources%20%C2%B7%203%20Prompts-10B981?style=flat-square" />
  <a href="https://glama.ai/mcp/servers/elysianx138/c7s"><img alt="Glama MCP Server" src="https://glama.ai/mcp/servers/elysianx138/c7s/badges/score.svg" /></a>
  <a href="./LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" /></a>
</p>

<p>
  <strong>中文</strong> · <a href="./README.md">English</a>
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#权限与隐私透明表">权限与隐私</a> ·
  <a href="#工程保障与数据可靠性">工程保障</a> ·
  <a href="#ai-协作与本地-mcp-server">AI 与 MCP</a> ·
  <a href="#系统架构">系统架构</a>
</p>

</div>

---

**c7s**（*Creator Analytics*）是一款面向创作者的**纯本地浏览器扩展**。安装后无需启动任何后端服务，直接在浏览器本地同步**微信公众号**与 **𝕏 (Twitter)** 的历史内容表现、读者/粉丝质量与跨日增量，提供跨平台概览与多态分析看板，并支持一键导出给大模型或通过标准 **MCP（Model Context Protocol）** 接入 AI 助手进行本地分析。

> **当前支持平台**：**微信生态** —— 公众号文章（`mp.weixin.qq.com`）、贴图号（`wechat_note` 独立子视图）、视频号（`channels.weixin.qq.com`，按需可选授权）—— 以及 **𝕏 / Twitter（`x.com`，按需可选授权）**；浏览器扩展本体**零 Node.js 依赖**，所有数据仅保存在本地浏览器的 `chrome.storage.local` 中。

---

## 界面预览

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/dashboard-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/dashboard-light.png" />
  <img alt="c7s 数据看板预览" src="./docs/assets/dashboard-light.png" width="100%" />
</picture>

---

## 快速开始

> **唯一看板入口**：打开 **[https://eidooc.com/c7s/](https://eidooc.com/c7s/)** —— 未装插件时先看示例数据；装好扩展并点击 **「已有数据？连接」** 或 **「立即同步」** 授权后，同一页面自动切换为你的本地真实数据（顶栏点击 **「MCP → 复制给 AI 配置」** 即可交给 AI 配置）。
> - **浏览器扩展（`c7s`）**：只负责数据采集、本地存储与授权门卫（以及「本地备注与备份」）。
> - **本地镜像（`127.0.0.1:8810`）**：仅作为可选的后台文件镜像供本地 MCP 读取 `data/metrics.json`，日常看数据无需打开。

### 🤖 方式零：直接交给你的 AI 助手一键安装（推荐）

把下面这段话直接发给 **Claude Code、Cursor、Codex 或 Antigravity**，AI 会自动帮你拉代码、配好零依赖本地 MCP 并算好绝对路径：

```text
请参照 https://github.com/elysianx138/c7s 的 llms.txt 帮我一键安装 c7s：
1. 将 https://github.com/elysianx138/c7s.git 克隆到本地目录（如 ~/c7s）；
2. 将零依赖 MCP 服务（server/mcp.mjs，无需 npm install）自动写入我当前客户端的 MCP 配置文件，并填好真实绝对路径的 C7S_DATA_FILE（<clone_dir>/data/metrics.json）；
3. 检查本机 Node.js 版本（>= 22）后，按需帮我后台启动本地镜像服务（node scripts/start-local.mjs --no-browser）；
4. 把 <clone_dir>/extension 的完整绝对路径发给我（如方便请直接帮我打开该文件夹），方便我在 Chrome/Edge 里一键加载。
```

> **提示**：出于浏览器安全机制，Chrome 和 Edge 不允许外部脚本静默安装本地未上架扩展，因此只需要你最后在浏览器扩展页点一下 **「加载已解压的扩展程序」** 选中 AI 给你的文件夹即可。

---

### 方式一：手动安装

浏览器扩展开箱即用，**无需安装 Node.js 或执行 `npm install`**。

1. **获取扩展（二选一）**
   - **直接下载安装包（推荐）**：前往 [GitHub Releases](https://github.com/elysianx138/c7s/releases) 下载最新 `c7s-extension-v1.3.1.zip` 并解压到本地目录；
   - **或克隆仓库**：
     ```bash
     git clone https://github.com/elysianx138/c7s.git
     ```
2. **加载浏览器扩展**
   - 打开 Chrome（`chrome://extensions/`）或 Edge（`edge://extensions/`）；
   - 开启右上角 **开发者模式（Developer mode）**；
   - 点击 **加载已打包的扩展程序（Load unpacked）**，选择解压目录（或仓库内的 **`extension/`** 目录）。
3. **同步公众号数据**
   - 在同一浏览器中登录 [微信公众号后台](https://mp.weixin.qq.com/)；
   - 点击浏览器工具栏右上角的 **c7s** 图标 → **打开网页看板**（进入 [eidooc.com/c7s](https://eidooc.com/c7s/)），按页面提示点 **「已有数据？连接」** 或 **「立即同步」** 完成一次性授权；
   - 如需离线查看、维护私有备注或导入导出 JSON 备份，展开弹窗 **「更多设置 → 本地备注与备份」**；也可开启定时自动拉取（默认关闭，可选 30 分钟 / 1 小时 / 4 小时）。
4. **同步 𝕏 (Twitter) 数据（可选）**
   - 在同一浏览器中登录 [x.com](https://x.com/)；
   - 在看板顶部切换至 **「𝕏」** 视图，点击 **「立即同步」**，按浏览器弹窗提示一次性授予按需宿主权限（`cookies` + `https://x.com/*`）即可在本地同源拉取原创帖、15 项创作者分析指标与粉丝质量数据。

---

## 核心功能

| 模块 | 能力说明 |
| :--- | :--- |
| **多平台同源同步** | **微信生态**：批量分页拉取全部历史公众号文章、完读率与读后涨粉、100 粉流量主近 30 日收益与曝光/点击/eCPM、粉丝与省市区画像；独立拆分**贴图号（`wechat_note`）**视图（复用画像但不重复计入总粉丝）；支持按需授权同步**视频号（`channels`）**内容与受众数据。<br />**𝕏 (Twitter)**：同源 GraphQL 分页拉取公开原创帖（默认 `90 天 / 5 页 / 200 条` 轻量上限保护大号，优先保留非评论内容），并为开启 Creator Analytics 的账号补充 `contentPageQuery`（15 项深度指标：曝光、书签、详情展开、主页访问、外链点击、贴内涨粉等）及 `accountOverviewDailyQuery`（蓝标粉占比、24h 活跃粉丝占比）。 |
| **跨平台与多态看板** | 提供 **概览（Overview）** 跨平台对照、**微信** 视角（支持 **文章 / 贴图号 / 视频号** 子标签切换，阅读 × 完读率四象限、`收益与曝光` / `阅读趋势` 双 Tab 图表）与 **𝕏** 视角（曝光 × 书签/互动率四象限、互动转化漏斗、默认过滤评论的 `原创/串推/引用` 主视图且支持一键切回评论）；支持 `全部` / `近 30 天` / `近 7 天` 切片、长尾起量榜与明细表格分页（`上一页 / 下一页` + `20/50/100 条/页`），看板、扩展弹窗与网页授权页均支持 **EN / 中文** 双语切换（共享 `c7s-lang`）。 |
| **单篇/单帖行内抽屉** | 点击表格任意文章或推文即可原地展开：全盘均值对比倍率、跨日走势图、仅本地保存的实验备注，以及原文直达链接。 |
| **隐私与资产导出** | 顶栏一键开启 **隐私/录屏模式（👁）** 模糊敏感金额与粉丝数（不影响公开推文互动）；支持导出 **复盘卡片（PNG）**、**明细表格（CSV）**、**复盘摘要（Markdown）** 与 **全量备份 / 导入恢复（JSON）**。 |
| **AI 协同分析** | 顶栏一键 **「复制给 AI」** 生成结构化 Markdown 上下文（自动遵循隐私模式）；也可配置零依赖本地 **MCP Server** 让 Claude / Cursor / Codex 通过 `platform: "wechat" \| "x"` 直接查询双平台数据。 |

---

## 工程保障与数据可靠性

面向长期资产沉淀与多进程 AI 协作设计，所有红线均由零依赖自动化测试与负面故障注入门禁守卫（`node --test tests/c7s.test.mjs`，**45/45 通过**）：

| 保障维度 | 实现机制 |
| :--- | :--- |
| **规范主键与历史连续性** | 严格按 `(platform, platformArticleId)` 匹配并对微信单图文 `_1` 归一化；多图文（`42` 与 `42_2`）及同名内容绝不错误合并，移除按标题模糊自动绑定，同时为历史唯一 slug 保留升级连续性并避免歧义合并。 |
| **故障关闭与部分同步保真** | 备份导入写入前逐条校验快照结构、身份键与 `metrics`；镜像 JSON 损坏直接抛错禁止覆写历史。画像/收益/X 深度分析或时间线缺失 `bookmark_count` 时保留历史有效值（显式 `0` 仍可正常更新）；分页中断在单平台与总览同步中均透传 `partial` / `truncated` 警告。 |
| **跨进程文件锁与原子写入** | 镜像 HTTP 与 MCP stdio 共享文件互斥锁（`openSync(..., 'wx')`，兼容 Windows NTFS `EPERM`/`EACCES` 退避与残留锁回收），配合 PID+时间戳唯一临时文件与原子 `renameSync`，杜绝跨进程丢更新。 |
| **显式来源白名单与可选令牌鉴权** | 本地镜像拒绝通配符 CORS 与任意未知扩展来源，仅放行本地回环与显式 `C7S_ALLOWED_ORIGINS`，并支持可选 `C7S_MIRROR_TOKEN`（`Authorization: Bearer` + `timingSafeEqual`）；通过 `no-cors` 健康探测区分「CORS 拒绝」与「镜像离线」，绝不静默丢弃镜像告警。 |
| **防乱序竞态与输出转义** | 看板拉取采用递增请求序号（`dashboardFetchSeq`）丢弃快速切换平台时的过期响应；同步日志来源、平台徽章与图表横轴日期均经 `escapeHtml` 转义渲染。 |
| **MCP 严格输入 Schema 校验** | `server/mcp.mjs` 执行必填字段、类型与 `platform` 枚举校验；`save_article_note` 缺失 `note` 会直接报错而非误清空备注（仅显式空串 `""` 清空）。 |

---

## 权限与隐私透明表

`c7s` 遵循 **100% Local-First** 原则：不设第三方云端服务器，不上传任何 Cookie、Token 或账号数据，不使用遥测统计。以下为 [`extension/manifest.json`](./extension/manifest.json) 声明的全部权限及其唯一用途：

| 声明项 | 类别 | 用途说明 |
| :--- | :--- | :--- |
| `storage` / `unlimitedStorage` | API 权限 | 在本机浏览器 `chrome.storage.local`（键名 `c7sDb`）持久化多平台快照、跨日历史与本地备注 |
| `alarms` | API 权限 | 支持用户在扩展弹窗中可选开启定时后台自动同步（默认关闭） |
| `tabs` | API 权限 | 查找当前浏览器已打开的 `mp.weixin.qq.com` 标签页以读取当前登录会话 `token` |
| `https://mp.weixin.qq.com/*` | 宿主权限 | 仅在你的本地浏览器内直接请求微信公众平台官方接口拉取你自己的后台数据（批量接口优先，避免频繁请求高风控单篇接口） |
| `cookies` + `https://x.com/*` | 可选权限（按需申请） | 仅在用户首次同步 𝕏 数据时弹窗申请，用于在本地浏览器同源读取当前 `x.com` 会话 Cookie（`ct0` / `twid`）并直连 X GraphQL 接口，绝不上传第三方 |
| `https://channels.weixin.qq.com/*` | 可选权限（按需申请） | 仅在用户首次同步微信视频号数据时弹窗申请，用于在本地浏览器直接读取你的视频号内容与受众数据 |
| `http://127.0.0.1:8810/*` | 宿主权限 | 可选：当你在本机主动启动本地 Node 镜像服务时，将同步结果静默写入本机 `data/metrics.json` 供 MCP 读取 |

---

## AI 协作与本地 MCP Server

### 方式一：一键「复制给 AI」（零额外环境）

在扩展看板顶栏点击 **「复制给 AI」**，即可将当前时间范围内的核心指标、四象限分布、近期增量与文章明细整理为高密度 Markdown 文本复制到剪贴板，直接粘贴进网页版 ChatGPT、Claude、DeepSeek 或豆包等大模型即可分析。若已开启隐私模式，敏感金额与粉丝数会自动脱敏。

### 方式二：原生本地 MCP Server（Node.js ≥ 22，零第三方依赖）

[`server/mcp.mjs`](./server/mcp.mjs) 基于 Node.js 原生模块实现标准 **stdio JSON-RPC 2.0 MCP Server**（无需 `npm install`）。可在 [Glama](https://glama.ai/mcp/servers/elysianx138/c7s) 浏览已收录的工具清单并查看质量评分。在支持 MCP 的客户端（Claude Desktop、Cursor、Codex 等）中加入以下配置：

```json
{
  "mcpServers": {
    "c7s": {
      "command": "node",
      "args": ["/path/to/c7s/server/mcp.mjs"],
      "env": {
        "C7S_DATA_FILE": "/path/to/c7s/data/metrics.json"
      }
    }
  }
}
```

> **数据文件来源（二选一）**：
> 1. **纯扩展模式**：在扩展看板右上角点击 **「数据 ▾ → 全量数据备份 (JSON)」** 导出备份文件，并将 `C7S_DATA_FILE` 指向该 JSON 路径；
> 2. **自动双写模式**：在本地运行 `node server/index.mjs`（监听 `127.0.0.1:8810`），扩展每次同步会自动静默更新 `data/metrics.json`。

<details>
<summary>展开查看完整 MCP 能力清单（7 Tools · 4 Resources · 3 Prompts）</summary>

#### 7 个 MCP Tools

（前 6 个查询类 Tool 均支持可选参数 `platform: "wechat" | "wechat_note" | "channels" | "x"`，默认 `"wechat"`）

| Tool 名称 | 说明 |
| :--- | :--- |
| `get_account_overview` | 获取指定平台（`wechat` / `x`）与时间范围（`all` / `30d` / `7d`）的账号 KPI、收益/深度互动指标、受众画像（含 X 蓝标粉占比与 24h 活跃粉丝）及跨日增量 |
| `list_articles` | 按平台、时间范围、`postType`（X 形态过滤）、关键词、排序指标（阅读/曝光、完读率、书签、详情展开、互动率、转发率、涨粉率、发布日期）检索内容列表 |
| `get_quadrant_breakdown` | 公众号按「阅读中位数 × 完读率均值」、𝕏 按「曝光中位数 × 书签率（或互动率）均值」拆分为四个象限 |
| `get_recent_movers` | 获取较上一同步日阅读/曝光增长的内容列表，支持仅筛选发布超 7 天的长尾起量条目（`longTailOnly`） |
| `compare_groups` | 基于两组标题/Hook 关键词（`groupAKeywords` / `groupBKeywords`）运行 A/B 流量指标对照 |
| `get_article_detail` | 按 slug 或标题/Hook 查询单篇详情、全盘均值对比倍率、历史快照曲线、本地备注（可选连读 Markdown 原稿或推文全文 `fullText`） |
| `save_article_note` | 为指定 `articleSlug` 写入或清空本地实验动作备注（如修改标题、更换封面或 Hook 测试记录） |

#### 4 个 MCP Resources

| Resource URI | MIME Type | 说明 |
| :--- | :--- | :--- |
| `c7s://wechat/overview` | `application/json` | 公众号账号总览、30 日收益、读者画像与跨日增量快照 |
| `c7s://wechat/articles` | `application/json` | 全部有效 tracked 公众号文章结构化指标清单 |
| `c7s://wechat/movers` | `application/json` | 公众号近期阅读增长与长尾起量文章清单 |
| `c7s://x/overview` | `application/json` | 𝕏 (Twitter) 曝光、书签、作者深度分析与粉丝质量总览 |

#### 3 个 MCP Prompts

| Prompt 名称 | 说明 |
| :--- | :--- |
| `morning-brief` | 晨间快速概览：汇总昨日新增阅读与互动、长尾起量老文及最新流量主收益与 eCPM |
| `topic-experiment` | 基于四象限分布与历史标题数据拆解选题与标题表现差异（支持可选 `focus` 参数） |
| `monthly-review` | 输出近 30 天账号增长、完读率分布、受众画像与收益表现客观复盘 |

</details>

---

## 系统架构

```mermaid
flowchart LR
  MP["微信公众号后台<br/>mp.weixin.qq.com"] -->|"复用当前登录态<br/>批量官方接口直连"| EXT["c7s 浏览器扩展<br/>extension/ (MV3)"]
  XCOM["𝕏 (Twitter)<br/>x.com"] -->|"按需授权同源 GraphQL<br/>Timeline + Creator Analytics"| EXT
  EXT -->|"主存储（无需 Node.js）"| DB[("chrome.storage.local<br/>c7sDb")]
  DB -->|"跨平台 Overview + 多态看板 / 导出"| UI["extension/dashboard.html"]
  EXT -.->|"可选静默双写<br/>127.0.0.1:8810"| NODE["本地数据镜像<br/>server/index.mjs -> data/metrics.json"]
  NODE -->|"stdio JSON-RPC 2.0"| MCP["MCP Server<br/>server/mcp.mjs"]
  MCP -->|"7 Tools · 4 Resources · 3 Prompts"| AI["Claude / Cursor / Codex"]
```

### 看板开发

两端共用 `extension/dashboard.html`、`extension/dashboard.js` 和 `extension/dashboard.css`。修改后运行 `npm run build:web` 更新 `web/index.html`、`web/app.js` 和 `web/styles.css`，全量测试会检查这些生成文件是否同步。直接加载扩展无需构建。

两端各自维护 `dashboard-source.js`，构建不会覆盖它。适配器提供 `getDashboard({ platform })`、`saveNote({ articleSlug, note })` 和 `exportData()`。扩展额外提供 `sync(platform)`、`importData(json)` 和 `onUpdate(refresh)`。Web 端仍通过本地镜像 API 读取数据。

### 目录结构

```text
c7s/
├── extension/          # Chrome / Edge MV3 独立扩展（含 popup、跨平台看板、local-store、mirror-client.js 与微信/视频号/X 同步适配）
├── server/             # 零依赖 Node.js (>=22) 服务端：MCP stdio server (mcp.mjs)、本地镜像 (index.mjs)、存储引擎 (store.mjs)
├── web/                # 可选本地 Node 服务对应的前端静态页面
├── tests/              # 零依赖自动化测试与不变量门禁（node --test tests/c7s.test.mjs）
├── scripts/            # 本地服务启动辅助脚本
├── docs/assets/        # 品牌矢量标识与自适应主题截图资产
├── llms.txt            # 面向 AI 工具的标准化项目索引文件
├── package.json        # Node 运行脚本与工程元信息（zero runtime dependencies）
└── data/               # 个人本地数据快照目录（已 gitignore，不纳入版本控制）
```

---

<details>
<summary>进阶选项：启动可选本地 Node.js 镜像服务与关联本地 Markdown 原稿</summary>

如果你需要在扩展之外持久化 `data/metrics.json` 供本地 MCP 实时读取，或希望将文章数据与本地 `articles/<slug>/article.json` 中的 Markdown 原稿联动分析（供 `get_article_detail(includeContent: true)` 读取），可运行零依赖本地 HTTP 服务（要求 Node.js `>= 22.0.0`）：

```bash
node server/index.mjs
# 默认监听 http://127.0.0.1:8810/
```

可用环境变量：
- `C7S_DATA_FILE`（或 `ANALYTICS_DB`）：自定义本地 JSON 数据文件路径，默认为 `data/metrics.json`
- `ARTICLES_DIR`：自定义本地文章原稿目录，默认为上级工作区下的 `articles/`
- `ANALYTICS_PORT`：自定义本地 HTTP 镜像端口，默认为 `8810`
- `C7S_ALLOWED_ORIGINS`：逗号分隔的显式允许扩展来源（如 `chrome-extension://<你的扩展ID>`）
- `C7S_MIRROR_TOKEN`：可选的 Bearer 鉴权令牌（除 `/api/health` 外所有 `/api/*` 接口校验，扩展端在弹窗「更多设置 → 镜像令牌」填写同值即可）

</details>

---

## License

[MIT](./LICENSE)

### GitHub Pages 演示站

运行 `npm run build:pages` 生成 `pages-dist/`。只发布该目录中的静态文件到独立的 `gh-pages` 分支。未连接时展示虚构数据，示例备注刷新后清空。

网页端在本地预览时需使用 `http://127.0.0.1:8817/`，线上入口是 `https://eidooc.com/c7s/`。点击「已有数据？连接」后在扩展窗口授权，或选择「立即同步」确认采集。再次访问时，同一浏览器配置中的网页会自动读取本地摘要。网页保存扩展 ID，扩展保存针对当前来源的授权。使用插件的「撤销网页授权」可撤销所有网页连接。仅在信任整个来源和其部署方时授权，同域不同路径并非浏览器安全隔离边界。

扩展通过 `externally_connectable` 只接受顶层看板页的只读摘要请求，含标题、历史指标、粉丝画像和收益。网页无法通过此接口触发采集、更改备注、读登录凭证或完整备份。原文链接、私有备注和 JSON 备份仍通过插件本地看板使用。点击网页顶栏「MCP → 复制给 AI 配置」，把指令发给能操作本机的 AI 助手，由它定位项目、配置客户端并验证连接。
