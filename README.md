<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img alt="c7s — Creator Analytics for the AI Agent Era" src="./docs/assets/banner-light.svg" width="840" />
</picture>

<p>
  <strong>微信公众号纯本地数据看板浏览器扩展 + 零依赖本地 MCP Server</strong><br />
  <sub>Local-first Chrome / Edge Manifest V3 analytics extension and zero-dependency stdio MCP server for WeChat Official Account.</sub>
</p>

<p>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-07C160?style=flat-square" />
  <img alt="Local-First" src="https://img.shields.io/badge/Storage-100%25%20Local--First-0F172A?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-Zero%20npm%20install-3B82F6?style=flat-square" />
  <img alt="MCP Server" src="https://img.shields.io/badge/MCP-7%20Tools%20%C2%B7%203%20Resources%20%C2%B7%203%20Prompts-10B981?style=flat-square" />
  <a href="./LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" /></a>
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#权限与隐私透明表">权限与隐私</a> ·
  <a href="#ai-协作与本地-mcp-server">AI 与 MCP</a> ·
  <a href="#系统架构">系统架构</a>
</p>

</div>

---

**c7s**（*Creator Analytics*）是一款面向创作者的**纯本地浏览器扩展**。安装后无需启动任何后端服务，直接在浏览器本地同步微信公众号的历史阅读、完读率、读后涨粉、流量主收益与读者画像，提供结构化复盘看板，并支持一键导出给大模型或通过标准 **MCP（Model Context Protocol）** 接入 AI 助手进行本地分析。

> **当前版本范围（v1.0.0）**：仅支持**微信公众号（`mp.weixin.qq.com`）**；浏览器扩展本体**零 Node.js 依赖**，所有数据仅保存在本地浏览器的 `chrome.storage.local` 中。

---

## 界面预览

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/dashboard-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/dashboard-light.png" />
  <img alt="c7s 数据看板预览" src="./docs/assets/dashboard-light.png" width="100%" />
</picture>

---

## 快速开始

浏览器扩展开箱即用，**无需安装 Node.js 或执行 `npm install`**。

1. **获取代码**
   ```bash
   git clone https://github.com/elysianx138/c7s.git
   ```
2. **加载浏览器扩展**
   - 打开 Chrome（`chrome://extensions/`）或 Edge（`edge://extensions/`）；
   - 开启右上角 **开发者模式（Developer mode）**；
   - 点击 **加载已打包的扩展程序（Load unpacked）**，选择仓库内的 **`extension/`** 目录。
3. **同步公众号数据**
   - 在同一浏览器中登录 [微信公众号后台](https://mp.weixin.qq.com/)；
   - 点击浏览器工具栏右上角的 **c7s** 图标 → **打开数据看板** → 点击顶栏 **「立即同步」**；
   - 也可在扩展弹窗中开启定时自动同步（默认关闭，可选 30 分钟 / 1 小时 / 4 小时）。

---

## 核心功能

| 模块 | 能力说明 |
| :--- | :--- |
| **全量数据同步** | 批量分页拉取全部历史文章（阅读 / 点赞 / 转发 / 留言 / 发布日期）、批量单篇完读率与读后新增关注、100 粉流量主近 30 日收益（精确到分，含曝光 / 点击 / eCPM）、粉丝大盘与性别 / 年龄 / 省级地域画像 |
| **多维度分析看板** | 支持 `全部` / `近 30 天` / `近 7 天` 时间切片；**阅读 × 完读率** 对数分布散点图；流量主双轴趋势图；跨日增量（Delta）与发布超过 7 天仍持续增长的 **长尾起量** 列表 |
| **单篇行内抽屉** | 点击表格任意文章行即可原地展开：全盘均值对比倍率、跨日阅读走势图、仅本地保存的动作备注，以及原文直达链接 |
| **隐私与资产导出** | 顶栏一键开启 **隐私/录屏模式（👁）** 模糊粉丝数与收益金额；支持导出 **复盘卡片（PNG）**、**明细表格（CSV）**、**复盘摘要（Markdown）** 与 **全量备份 / 导入恢复（JSON）** |
| **AI 协同分析** | 顶栏一键 **「复制给 AI」** 生成结构化 Markdown 上下文（自动遵循隐私模式）；也可配置零依赖本地 **MCP Server** 让 Claude / Cursor / Codex 直接查询数据 |

---

## 权限与隐私透明表

`c7s` 遵循 **100% Local-First** 原则：不设第三方云端服务器，不上传任何 Cookie、Token 或账号数据，不使用遥测统计。以下为 [`extension/manifest.json`](./extension/manifest.json) 声明的全部权限及其唯一用途：

| 声明项 | 类别 | 用途说明 |
| :--- | :--- | :--- |
| `storage` / `unlimitedStorage` | API 权限 | 在本机浏览器 `chrome.storage.local`（键名 `c7sDb`）持久化文章快照、跨日历史与本地备注 |
| `alarms` | API 权限 | 支持用户在扩展弹窗中可选开启定时后台自动同步（默认关闭） |
| `tabs` | API 权限 | 查找当前浏览器已打开的 `mp.weixin.qq.com` 标签页以读取当前登录会话 `token` |
| `https://mp.weixin.qq.com/*` | 宿主权限 | 仅在你的本地浏览器内直接请求微信公众平台官方接口拉取你自己的后台数据（批量接口优先，避免频繁请求高风控单篇接口） |
| `http://127.0.0.1:8810/*` | 宿主权限 | 可选：当你在本机主动启动本地 Node 镜像服务时，将同步结果静默写入本机 `data/metrics.json` 供 MCP 读取 |

---

## AI 协作与本地 MCP Server

### 方式一：一键「复制给 AI」（零额外环境）

在扩展看板顶栏点击 **「复制给 AI」**，即可将当前时间范围内的核心指标、四象限分布、近期增量与文章明细整理为高密度 Markdown 文本复制到剪贴板，直接粘贴进网页版 ChatGPT、Claude、DeepSeek 或豆包等大模型即可分析。若已开启隐私模式，敏感金额与粉丝数会自动脱敏。

### 方式二：原生本地 MCP Server（Node.js ≥ 22，零第三方依赖）

[`server/mcp.mjs`](./server/mcp.mjs) 基于 Node.js 原生模块实现标准 **stdio JSON-RPC 2.0 MCP Server**（无需 `npm install`）。在支持 MCP 的客户端（Claude Desktop、Cursor、Codex 等）中加入以下配置：

```json
{
  "mcpServers": {
    "c7s": {
      "command": "node",
      "args": ["/你的路径/analytics-hub/server/mcp.mjs"],
      "env": {
        "C7S_DATA_FILE": "/你的路径/analytics-hub/data/metrics.json"
      }
    }
  }
}
```

> **数据文件来源（二选一）**：
> 1. **纯扩展模式**：在扩展看板右上角点击 **「数据 ▾ → 全量数据备份 (JSON)」** 导出备份文件，并将 `C7S_DATA_FILE` 指向该 JSON 路径；
> 2. **自动双写模式**：在本地运行 `node server/index.mjs`（监听 `127.0.0.1:8810`），扩展每次同步会自动静默更新 `data/metrics.json`。

<details>
<summary>展开查看完整 MCP 能力清单（7 Tools · 3 Resources · 3 Prompts）</summary>

#### 7 个 MCP Tools

| Tool 名称 | 说明 |
| :--- | :--- |
| `get_account_overview` | 获取指定时间范围（`all` / `30d` / `7d`）的账号 KPI、流量主 30 日收益与 eCPM、粉丝画像及跨日增量 |
| `list_articles` | 按时间范围、关键词、最低阅读/完读率、排序指标（阅读/完读率/互动率/转发率/涨粉率/发布日期）检索文章列表 |
| `get_quadrant_breakdown` | 按中位数阅读量与平均完读率均值线，将文章客观拆分为四个象限及各自清单 |
| `get_recent_movers` | 获取较上一同步日阅读增长的文章列表，支持仅筛选发布超 7 天的长尾起量文章（`longTailOnly`） |
| `compare_groups` | 基于两组标题关键词（`groupAKeywords` / `groupBKeywords`）运行 A/B 流量指标对照（均值/中位数阅读、完读率、转发率、涨粉率） |
| `get_article_detail` | 按 slug 或标题查询单篇文章详情、全盘均值对比倍率、历史快照曲线、本地备注（可选连读绑定目录下的 Markdown 原稿） |
| `save_article_note` | 为指定 `articleSlug` 写入或清空本地实验动作备注（如修改标题、更换封面记录） |

#### 3 个 MCP Resources

| Resource URI | MIME Type | 说明 |
| :--- | :--- | :--- |
| `c7s://wechat/overview` | `application/json` | 账号总览、30 日收益、读者画像与跨日增量快照 |
| `c7s://wechat/articles` | `application/json` | 全部有效tracked文章结构化指标清单 |
| `c7s://wechat/movers` | `application/json` | 近期阅读增长与长尾起量文章清单 |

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
  EXT -->|"主存储（无需 Node.js）"| DB[("chrome.storage.local<br/>c7sDb")]
  DB -->|"独立全屏看板 / 导出 / 复制给 AI"| UI["extension/dashboard.html"]
  EXT -.->|"可选静默双写<br/>127.0.0.1:8810"| NODE["本地数据镜像<br/>server/index.mjs -> data/metrics.json"]
  NODE -->|"stdio JSON-RPC 2.0"| MCP["MCP Server<br/>server/mcp.mjs"]
  MCP -->|"7 Tools · 3 Resources · 3 Prompts"| AI["Claude / Cursor / Codex"]
```

### 目录结构

```text
analytics-hub/
├── extension/          # Chrome / Edge MV3 独立扩展（含 popup、完整数据看板、本地存储与微信同步）
├── server/             # 零依赖 Node.js (>=22) 服务端：MCP stdio server (mcp.mjs)、本地镜像 (index.mjs)、存储引擎 (store.mjs)
├── web/                # 可选本地 Node 服务对应的前端静态页面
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

</details>

---

## License

[MIT](./LICENSE)
