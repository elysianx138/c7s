# c7s

> **c7s** (*Creator Analytics* — inspired by `a7s.ai` & `k8s`): A local-first, privacy-respecting multi-platform creator analytics hub & browser data-sync extension.

Modern multi-platform distribution tools (such as `doocs/md` + `doocs/cose`) make **content output** fast, yet **data input** (collecting views, interactions, completion rates, and growth across platforms to guide the next article) remains slow and manual.

**c7s** closes the feedback loop:
- **Zero-dependency local hub** (Node.js >= 22, instant startup on `127.0.0.1:8810`)
- **Clean, high-signal dashboard** (KPI cards, trend line chart, 6-dimension content radar, article ranking bar chart, and unified metrics table; light & dark mode)
- **Browser MV3 sync extension** (`extension/`): reuses your logged-in browser session locally — no passwords, no third-party servers, supports one-click and `chrome.alarms` scheduled pulls
- **Agent-native local data**: stores clean structured JSON snapshots locally so AI coding/writing agents can query historical performance directly when pitching your next topic

---

## Roadmap

- [x] **v0.1**: Local analytics server (`POST /api/ingest`), Doocs-style minimal dashboard (Line / Radar / Bar charts + table), Chrome/Edge MV3 WeChat Official Account (`mp.weixin.qq.com`) sync extension with scheduled pull
- [ ] **v0.2**: Refine WeChat MP metric field alignment (views, likes, shares, favorites, completion rate, follower growth)
- [ ] **v0.3**: Add Toutiao (`mp.toutiao.com`) & Sohu (`mp.sohu.com`) adapters
- [ ] **v0.4**: Official API optional adapter + MCP server interface for AI-native topic & title feedback loops
- [ ] **v0.5**: Unified creator studio experience (distribution + analytics in one place)

---

## Quick Start

### 1. Start the Local Dashboard

Requires **Node.js >= 22** (no `npm install` needed):

```bash
node server/index.mjs
```

Or start silently in the background (Windows):

```bash
node scripts/start-local.mjs
```

Open `http://127.0.0.1:8810/` in your browser. Click **"加载示例数据"** in the top-right corner to preview all charts immediately.

### 2. Install the Chrome / Edge Sync Extension

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode** (开发者模式).
3. Click **Load unpacked** (加载未打包的扩展程序) and select the `extension/` folder.
4. Log in to WeChat Official Account (`https://mp.weixin.qq.com/`), click the **c7s** extension icon, and hit **立即同步公众号数据** (or enable scheduled pulls every 30m / 1h / 4h).

---

## Architecture

```text
c7s/
├── server/          # Zero-dependency Node HTTP API (/api/ingest, /api/dashboard) & JSON snapshot store
├── web/             # Minimal local dashboard with zero-CDN interactive SVG charts
├── extension/       # Chrome/Edge Manifest V3 extension (WeChat MP adapter + scheduled alarms)
├── scripts/         # Background launcher
└── data/            # Local personal metrics & snapshots (gitignored)
```

### Standard Ingest Protocol (`POST /api/ingest`)

Any browser extension, CLI scraper, or official API adapter can push metrics into **c7s** using the same JSON contract:

```json
{
  "platform": "wechat",
  "source": "extension",
  "capturedAt": "2026-12-13T21:10:00+08:00",
  "items": [
    {
      "platformArticleId": "123456789",
      "title": "Article Title",
      "publishedAt": "2026-12-10",
      "views": 4200,
      "likes": 180,
      "shares": 95,
      "favorites": 120,
      "comments": 24,
      "followers": 42,
      "completionRate": 0.56
    }
  ]
}
```

## License

[MIT](./LICENSE)
