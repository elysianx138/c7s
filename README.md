<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img alt="c7s — Creator Analytics for the AI Agent Era" src="./docs/assets/banner-light.svg" width="840" />
</picture>

<p>
  <strong>Local-first Chrome / Edge MV3 Analytics Extension &amp; Zero-Dependency MCP Server for WeChat Ecosystem (Articles, Image Notes, Channels) &amp; 𝕏 (Twitter)</strong><br />
  <sub>Stop taking 5 dashboard screenshots to feed Claude or ChatGPT. Sync locally, spot long-tail movers, and query your real metrics directly via MCP.</sub>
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
  <strong>English</strong> · <a href="./README_ZH.md">中文</a>
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#core-capabilities">Core Capabilities</a> ·
  <a href="#permissions--privacy-transparency">Permissions &amp; Privacy</a> ·
  <a href="#engineering-guarantees">Reliability &amp; Security</a> ·
  <a href="#ai-workflow--local-mcp-server">AI &amp; MCP Server</a> ·
  <a href="#architecture">Architecture</a>
</p>

</div>

---

**c7s** (*Creator Analytics*) is a **100% local-first browser extension** built for indie hackers, AI-assisted creators, and one-person companies (OPCs). Without spinning up any cloud backend, it syncs your **𝕏 (Twitter)** and **WeChat Official Account** performance directly inside your browser, captures cross-day deltas and long-tail resurfaces, and exposes structured analytics to your AI coding or writing assistant via one-click **Copy for AI** or a zero-dependency **MCP (Model Context Protocol)** server.

> **Supported Platforms**: **WeChat Ecosystem** — Official Account Articles (`mp.weixin.qq.com`), Image Notes (`wechat_note`), and Channels (`channels.weixin.qq.com`, optional on-demand) — plus **𝕏 / Twitter (`x.com`, optional on-demand)**. The extension requires **zero Node.js setup** and persists everything locally in `chrome.storage.local`.

---

## Preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/dashboard-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/dashboard-light.png" />
  <img alt="c7s Dashboard Preview" src="./docs/assets/dashboard-light.png" width="100%" />
</picture>

---

## Quick Start

> **Single Dashboard Entry**: Open **[https://eidooc.com/c7s/](https://eidooc.com/c7s/)** — explore synthetic demo data without installing anything; once the extension is installed and authorized via **Connect existing data** or **Sync Now**, the same page displays your local real metrics (click **MCP → Copy setup prompt** in the topbar to let your AI configure MCP automatically).
> - **Browser Extension (`c7s`)**: Handles data collection, local storage, consent gating, and offline notes/backups.
> - **Local Mirror (`127.0.0.1:8810`)**: Optional background file mirror so local MCP reads `data/metrics.json`—not required for daily viewing.

### Option 0: Ask Your AI Agent to Install It (Recommended)

Paste this prompt into **Claude Code, Cursor, Codex, or Antigravity**—your AI will clone the repo, wire up the zero-dependency MCP server automatically, and hand you the exact folder to load into Chrome/Edge:

```text
Please install and set up c7s (https://github.com/elysianx138/c7s) for me by following its llms.txt:
1. Clone https://github.com/elysianx138/c7s.git to a clean local directory (e.g. ~/c7s).
2. Register its zero-dependency MCP server (server/mcp.mjs, no npm install needed) in my client's MCP config with the exact absolute C7S_DATA_FILE path (<clone_dir>/data/metrics.json).
3. Check if Node.js >= 22 is installed; if so, optionally start the local mirror in the background (node scripts/start-local.mjs --no-browser).
4. Print the exact absolute path to <clone_dir>/extension so I can click "Load unpacked" once in Chrome/Edge.
```

> **Note**: Due to browser security policies, Chrome and Edge require you to click **Load unpacked** once to load a local extension—everything before and after that click is automated by your AI.

---

### Option 1: Manual Setup

The Chrome / Edge extension works out of the box—**no Node.js installation or `npm install` required**.

1. **Get the extension**
   - **Download release (recommended)**: Grab `c7s-extension-v1.3.1.zip` from [GitHub Releases](https://github.com/elysianx138/c7s/releases) and unzip it;
   - **Or clone this repo**:
     ```bash
     git clone https://github.com/elysianx138/c7s.git
     ```
2. **Load unpacked in Chrome or Edge**
   - Open `chrome://extensions/` or `edge://extensions/`;
   - Enable **Developer mode** in the top-right corner;
   - Click **Load unpacked** and select the unzipped folder (or the **`extension/`** directory in this repo).
3. **Sync 𝕏 (Twitter)**
   - Sign in to [x.com](https://x.com/) in the same browser;
   - Open **c7s** → **打开网页看板** ([eidooc.com/c7s](https://eidooc.com/c7s/)), click **Connect existing data** or **Sync Now** once to authorize, switch to the **𝕏** tab, and click **Sync Now** (toggle **EN** / **中文** anytime);
   - Grant the on-demand permission prompt (`cookies` + `https://x.com/*`) once to pull your original posts, 15 Creator Analytics metrics, and verified/active follower ratios locally. Offline notes and JSON backups stay under **更多设置 → 本地备注与备份** in the popup.
4. **Sync WeChat Official Account (Optional)**
   - Sign in to [WeChat MP (`mp.weixin.qq.com`)](https://mp.weixin.qq.com/) in the same browser;
   - Switch to the **WeChat** tab and click **Sync Now** (or enable optional background auto-sync every 30m / 1h / 4h in the extension popup).

---

## Core Capabilities

| Module | What It Does |
| :--- | :--- |
| **Same-Origin Multi-Platform Sync** | **WeChat Ecosystem**: Batch-first pagination across published Official Account articles (completion rate, post-read follows, 30D Ad Revenue / eCPM, demographics), separated **Image Notes (`wechat_note`)** sub-tab sharing account demographics without double counting, and optional on-demand **WeChat Channels (`channels`)** sync.<br />**𝕏 (Twitter)**: GraphQL pagination for public posts (lightweight default cap of `90D / 5 pages / 200 items` prioritizing non-replies to protect large accounts), plus `contentPageQuery` (15 Creator Analytics metrics: impressions, bookmarks, detail expands, profile visits, URL clicks, follows) and `accountOverviewDailyQuery` (verified follower share & 24h active followers). |
| **Objective Multi-View Dashboard** | Switch seamlessly between **Overview** (cross-platform side-by-side), **WeChat** (dedicated **Articles / Image Notes / Channels** sub-tabs, `Views × Completion` quadrant, dual `Revenue & Ads / Views Trend` chart), and **𝕏** (`Impressions × Bookmark Rate` quadrant, Engagement & Conversion Funnel, post-type filter hiding replies by default). Includes `All / 30D / 7D` slicing, cross-day **Movers** (long-tail >7D badges), paginated metrics table (`20/50/100`), and **EN / 中文** parity across dashboard, popup, and consent pages (shared `c7s-lang`). |
| **Inline Post / Article Drawer** | Click any row or quadrant dot to expand in place: benchmark multipliers against your own median/average, cross-day impression/view history sparkline, private local experiment notes, and direct link to the original post. |
| **Privacy Mode & Portable Exports** | One-click **Privacy / Screen-share Mode (👁)** blurs sensitive follower counts and revenue figures before screenshots or demos. Export **Summary Cards (PNG)**, **Metrics Tables (CSV)**, **Markdown Reports**, and **Full JSON Backups / Restores**. |
| **AI & Local MCP Integration** | Click **Copy for AI** to put a high-density Markdown context (honoring privacy blur) on your clipboard—zero setup. Or attach the zero-dependency **MCP Server** so Claude Desktop, Cursor, or Codex can query `platform: "x" \| "wechat"` natively. |

---

## Engineering Guarantees

Built to fail closed, never silently drop or corrupt creator history, and survive concurrent local-agent access — guarded by a **45-test zero-dependency suite including negative fault-injection gates** (`node --test tests/c7s.test.mjs`):

| Guarantee | What It Enforces |
| :--- | :--- |
| **Canonical Primary-Key Identity** | Strict `(platform, platformArticleId)` matching with WeChat single-article `_1` normalization. Multi-article siblings (`42` vs `42_2`) and duplicate titles never collide; fuzzy title auto-binding is disabled while unique legacy slugs remain continuous across upgrades. |
| **Fail-Closed Validation & Partial-Sync Preservation** | Backup imports validate snapshot shape, identity, and `metrics` before writing; corrupted mirror JSON throws instead of overwriting history. Failed sub-requests (WeChat audience/revenue, X `contentPageQuery` / `accountOverviewDailyQuery`, missing timeline `bookmark_count`) preserve prior valid metrics while explicit `0` values still update. Pagination errors surface explicit `partial` / `truncated` warnings on both single-platform and overview syncs. |
| **Cross-Process Locking & Atomic Writes** | Both mirror HTTP writes and MCP stdio mutations share an advisory file lock (`openSync(..., 'wx')` with Windows NTFS `EPERM`/`EACCES` backoff and stale-lock reclamation) plus PID-timestamp unique temp files and atomic `renameSync`. |
| **Explicit-Origin Mirror & Optional Bearer Auth** | The local loopback mirror rejects wildcard CORS and untrusted browser extensions; only loopback origins and explicit `C7S_ALLOWED_ORIGINS` are permitted, with optional `C7S_MIRROR_TOKEN` (`Authorization: Bearer`, `timingSafeEqual`). A `no-cors` health probe distinguishes CORS rejections from an offline mirror and surfaces auth warnings in the dashboard. |
| **Stale-Response Guard & Output Escaping** | Monotonic request sequencing (`dashboardFetchSeq`) drops out-of-order platform fetches on rapid tab switches. Dynamic log sources, platform badges, and chart labels are HTML-escaped before insertion. |
| **Strict MCP Schema Enforcement** | `server/mcp.mjs` validates required keys, types, and `platform` enums before execution — omitting `note` in `save_article_note` fails instead of clearing the note (only explicit `""` clears it). |

---

## Permissions & Privacy Transparency

`c7s` is **100% Local-First**: zero cloud servers, zero telemetry, and cookies/tokens never leave your browser. Below is every permission declared in [`extension/manifest.json`](./extension/manifest.json):

| Permission | Kind | Sole Purpose |
| :--- | :--- | :--- |
| `storage` / `unlimitedStorage` | API | Persist multi-platform snapshots, cross-day history, and private experiment notes in `chrome.storage.local` (`c7sDb`) |
| `alarms` | API | Optional scheduled background sync configured by the user in the extension popup (disabled by default) |
| `tabs` | API | Detect an open `mp.weixin.qq.com` tab in your browser to reuse your active MP session `token` |
| `https://mp.weixin.qq.com/*` | Host | Fetch your own WeChat MP batch analytics directly from your browser session (avoids risky per-article detail loops) |
| `cookies` + `https://x.com/*` | Optional (On-Demand) | Requested only when you click **Sync Now** on 𝕏; reads active `x.com` session cookies (`ct0` / `twid`) for same-origin GraphQL requests |
| `https://channels.weixin.qq.com/*` | Optional (On-Demand) | Requested only when you click **Sync Now** on WeChat Channels; fetches your own Channels post metrics and audience summary directly inside your browser |
| `http://127.0.0.1:8810/*` | Host | Optional: mirrors synced snapshots to your local `data/metrics.json` only if you run the local Node mirror server |

---

## AI Workflow & Local MCP Server

### Option 1: One-Click "Copy for AI" (Zero Setup)

Click **Copy for AI** in the dashboard topbar to copy a structured Markdown summary (KPIs, quadrant outliers, cross-day movers, and post breakdown) directly to your clipboard, ready to paste into ChatGPT, Claude, or DeepSeek. Privacy mode automatically redacts revenue and follower totals.

### Option 2: Native Stdio MCP Server (Node.js ≥ 22, Zero Dependencies)

[`server/mcp.mjs`](./server/mcp.mjs) implements a standard **stdio JSON-RPC 2.0 MCP Server** using only built-in Node.js modules (no `npm install`). Browse the listed tools and quality score on [Glama](https://glama.ai/mcp/servers/elysianx138/c7s). Add this to your MCP client config (Claude Desktop, Cursor, Codex, etc.):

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

> **How MCP reads your data (pick one)**:
> 1. **Extension-only**: Export a backup via **Data ▾ → Full Backup (JSON)** in the dashboard and point `C7S_DATA_FILE` to that file;
> 2. **Live local mirror**: Run `node server/index.mjs` on `127.0.0.1:8810`; every extension sync silently updates `data/metrics.json`.

<details>
<summary>Inspect all MCP capabilities (7 Tools · 4 Resources · 3 Prompts)</summary>

#### 7 MCP Tools

(The 6 query tools accept optional `platform: "wechat" | "wechat_note" | "channels" | "x"`, defaulting to `"wechat"`.)

| Tool | Description |
| :--- | :--- |
| `get_account_overview` | Account KPIs, monetization/deep analytics, audience quality (including verified & 24h active followers on 𝕏), and cross-day deltas for `all` / `30d` / `7d` |
| `list_articles` | Search & filter posts/articles by `platform`, `range`, `postType`, keyword, and sort metric (views/impressions, completion, bookmarks, detail expands, engagement, shares, follows, date) |
| `get_quadrant_breakdown` | Splits WeChat (`Median Views × Avg Completion`) or 𝕏 (`Median Impressions × Avg Bookmark/Engagement Rate`) into 4 quadrants |
| `get_recent_movers` | Posts/articles growing since the baseline snapshot, with optional `longTailOnly` filter (`> 7 days` old) |
| `compare_groups` | Objective A/B metric comparison between two title/hook keyword groups (`groupAKeywords` vs `groupBKeywords`) |
| `get_article_detail` | Single-item inspection with benchmark multipliers, snapshot history, private notes, and optional Markdown draft or tweet `fullText` |
| `save_article_note` | Save or clear a local experiment note (`articleSlug`, `note`) recording title, thumbnail, or hook changes |

#### 4 MCP Resources

| Resource URI | MIME Type | Description |
| :--- | :--- | :--- |
| `c7s://wechat/overview` | `application/json` | WeChat account KPIs, 30D revenue, demographics, and cross-day deltas |
| `c7s://wechat/articles` | `application/json` | Structured list of all tracked WeChat articles |
| `c7s://wechat/movers` | `application/json` | Recent WeChat view gainers and long-tail resurfaces |
| `c7s://x/overview` | `application/json` | 𝕏 impressions, bookmarks, Creator Analytics depth, and follower quality snapshot |

#### 3 MCP Prompts

| Prompt | Description |
| :--- | :--- |
| `morning-brief` | 30-second daily checkup: yesterday's view/impression deltas, long-tail movers, and latest monetization |
| `topic-experiment` | Compare historical topics and hook/title groups using quadrant distribution (optional `focus` arg) |
| `monthly-review` | Objective 30-day review covering growth, completion/bookmark trends, audience quality, and revenue |

</details>

---

## Architecture

```mermaid
flowchart LR
  MP["WeChat MP<br/>mp.weixin.qq.com"] -->|"Reuses active session<br/>Batch APIs first"| EXT["c7s Browser Extension<br/>extension/ (MV3)"]
  XCOM["𝕏 (Twitter)<br/>x.com"] -->|"On-demand same-origin GraphQL<br/>Timeline + Creator Analytics"| EXT
  EXT -->|"Primary store (zero Node.js)"| DB[("chrome.storage.local<br/>c7sDb")]
  DB -->|"Multi-platform Overview & Views"| UI["extension/dashboard.html"]
  EXT -.->|"Optional local mirror<br/>127.0.0.1:8810"| NODE["Local Mirror<br/>server/index.mjs -> data/metrics.json"]
  NODE -->|"stdio JSON-RPC 2.0"| MCP["MCP Server<br/>server/mcp.mjs"]
  MCP -->|"7 Tools · 4 Resources · 3 Prompts"| AI["Claude / Cursor / Codex"]
```

### Directory Structure

```text
c7s/
├── extension/          # Standalone Chrome / Edge MV3 extension (popup, dashboard, local-store, mirror-client.js, x-adapter.js, channels-adapter.js)
├── server/             # Zero-dependency Node.js (>=22) backend: MCP stdio server (mcp.mjs), local mirror (index.mjs), store (store.mjs)
├── web/                # Frontend dashboard served by the optional local Node mirror
├── tests/              # Zero-dependency automated test & security invariant gate (node --test tests/c7s.test.mjs)
├── scripts/            # Local server helper scripts
├── docs/assets/        # Brand SVGs & adaptive light/dark preview assets
├── llms.txt            # Standardized project index for AI coding tools
├── package.json        # Node scripts & project metadata (zero runtime dependencies)
└── data/               # Personal local snapshot storage (gitignored, never committed)
```

---

<details>
<summary>Advanced: Running the Optional Local Mirror Server & Linking Local Markdown Drafts</summary>

If you want `data/metrics.json` automatically updated outside the extension for live local MCP queries—or want `get_article_detail(includeContent: true)` to pair metrics with local `articles/<slug>/article.json` Markdown drafts—run the zero-dependency server (Node.js `>= 22.0.0`):

```bash
node server/index.mjs
# Listens on http://127.0.0.1:8810/
```

Environment variables:
- `C7S_DATA_FILE` (or `ANALYTICS_DB`): Path to your JSON metrics file (default: `data/metrics.json`)
- `ARTICLES_DIR`: Path to local Markdown article drafts (default: parent workspace `articles/`)
- `ANALYTICS_PORT`: Local HTTP mirror port (default: `8810`)
- `C7S_ALLOWED_ORIGINS`: Comma-separated explicit extension origins permitted to call `/api/*` (e.g. `chrome-extension://<your-extension-id>`)
- `C7S_MIRROR_TOKEN`: Optional Bearer token required on all `/api/*` endpoints except `/api/health` (configure the matching token in the extension popup under **More settings → Mirror token**)

</details>

---

## License

[MIT](./LICENSE)
