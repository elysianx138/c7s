# c7s

> **c7s** (*Creator Analytics* — inspired by `a7s.ai` & `k8s`): 面向 AI 时代现代创作者 / 独立开发者 / 一人公司（OPC）的 **100% Local-First 纯本地内容数据底座**。
>
> *A local-first, zero-cloud, privacy-respecting creator analytics extension & dashboard for WeChat Official Account (with local AI/MCP workflow export).*

---

## 为什么做 c7s？

用 AI 辅助创作（Claude / ChatGPT / Cursor）、用 Markdown 排版（如 Obsidian / Doocs）写公众号已经很快了，但发出去之后的数据闭环依然很割裂：
- 每天要进微信后台点五层菜单，看不到**真实跨日增量**，也看不到**哪篇老文昨晚悄悄进了推荐池起量**；
- 传统云端运营 SaaS 又重又贵，还要求授权登录态，隐私与账号风控焦虑极高；
- AI 帮你写下一篇文章时，根本看不到你过去全部文章的**真实完读率、读后涨粉和流量主收益**。

**`c7s` 是一面安静、高精度、完全属于你自己的“镜子”**（不做说教式打分，只呈现客观事实、真实增量与基准线对比）：

- **零 Node.js，纯浏览器扩展开箱即用**：装完 Chrome/Edge 扩展，点「打开数据看板」直接进入独立全屏复盘页，数据 100% 存在本地浏览器存储，**零云端上传、零第三方服务器**。
- **微信公众号全量数据（零风控批量拉取）**：
  - 全量历史文章（阅读 / 点赞 / 转发 / 发布日期）
  - 批量单篇 **完读率** 与 **读后新增关注**（走官方批量接口，绝不循环刷单篇频控接口）
  - **100 粉流量主真实收益**（精确到分，含曝光量、点击量、eCPM 与每日双轴趋势图）
  - **粉丝大盘与读者画像**（总粉丝、30 日净增、性别 / 年龄 / 省级地域分布）
- **为日常复盘与流量实验而生的核心体验**：
  - **全局时间切片**（全部 / 近 30 天 / 近 7 天）与 **KPI 口径清晰分层**
  - **「阅读 × 完读率」对数分布散点图**（中性坐标基准，不做主观说教）
  - **真实跨日增量（Delta）+ 老文长尾起量捕捉**（自动标出发布超 7 天仍在涨量的 `长尾 +N` 文章）
  - **表格行内原地展开抽屉**：单篇均值对比倍率、单篇阅读走势图、本地动作归因备注（仅自己可见）、原文直达
  - **一键隐私/录屏模式（👁）**：一键模糊粉丝数与流量主收益，方便截屏、录屏与同行交流
  - **纯本地资产导出与备份**：一键导出 **极简复盘卡片 PNG**、**CSV**、**Markdown 复盘摘要（直接喂给 AI / 贴进 Obsidian）**，以及 **JSON 全量备份 / 一键导入恢复**。

---

## 30 秒快速开始（无需 Node.js）

1. 下载或克隆本仓库：
   ```bash
   git clone https://github.com/elysianx138/c7s.git
   ```
2. 打开 Chrome（`chrome://extensions/`）或 Edge（`edge://extensions/`）：
   - 开启右上角 **开发者模式（Developer mode）**；
   - 点击 **加载未打包的扩展程序（Load unpacked）**，选择仓库中的 **`extension/`** 文件夹。
3. 在浏览器中登录微信公众号后台（`https://mp.weixin.qq.com/`），点击右上角 **c7s** 图标 → **打开数据看板** → 点击顶栏 **「立即同步」**，10 秒内即可看到完整本地数据！

> **隐私与安全承诺**：`c7s` 为 MIT 开源项目，所有网络请求仅在你的浏览器内直连 `mp.weixin.qq.com` 复用当前登录态，**不上传任何 Cookie、Token 或文章数据到任何第三方服务器**。

---

- **彻底干掉「截 5 张图喂 AI」**：
  - **一键「复制给 AI」**：顶栏点击 1 秒复制专为大模型优化的高密度 Markdown 上下文，直接粘贴进 DeepSeek / 豆包 / ChatGPT / Claude（自动尊重隐私模式）。
  - **原生本地 MCP Server（`server/mcp.mjs`，零 `npm install`）**：完整实现 MCP 三大原语（**7 Tools + 3 Resources + 3 Prompts**），让 Claude / Cursor / Codex 直接调用四象限拆解、老文长尾雷达、A/B 关键词分组对照与本地原稿联动分析！

---

## 接入本地 MCP Server（Claude Desktop / Cursor / Codex）

无需 `npm install`（仅需 Node.js `>= 22`），在任意支持 MCP 的客户端配置中加入以下 5 行 JSON：

```json
{
  "mcpServers": {
    "c7s": {
      "command": "node",
      "args": ["/你的路径/c7s/server/mcp.mjs"],
      "env": {
        "C7S_DATA_FILE": "/你的路径/c7s/data/metrics.json"
      }
    }
  }
}
```

*(提示：若只使用纯浏览器扩展，可在扩展看板点「数据 ▾ → 全量数据备份 (JSON)」导出文件，并将 `C7S_DATA_FILE` 指向该路径；若同时运行了本地 Node 服务，扩展同步会自动静默双写至 `data/metrics.json`。)*

### 内置 MCP 能力一览

- **7 个分析 Tools**：`get_account_overview`、`list_articles`、`get_quadrant_breakdown`、`get_recent_movers`、`compare_groups`（两组关键词 A/B 流量实验对照）、`get_article_detail`（支持连读本地 `articles/` Markdown 原稿）、`save_article_note`
- **3 个 Resources**：`c7s://wechat/overview`、`c7s://wechat/articles`、`c7s://wechat/movers`
- **3 个 Prompts**：`morning-brief`（晨间 30 秒体检）、`topic-experiment`（选题与标题实验）、`monthly-review`（近 30 天复盘）

---

## 路线图（Roadmap）

详见产品边界与设计宪法：[docs/PRODUCT_BOUNDARY.md](./docs/PRODUCT_BOUNDARY.md)

- [x] **v1.0 Local + MCP**：零 Node.js 纯浏览器扩展一体包 + 「一键复制给 AI」+ 零依赖本地 MCP Server（7 Tools / 3 Resources / 3 Prompts），打穿微信公众号全量历史文章、批量完读率、100 粉流量主收益与曝光、读者画像、跨日增量与老文长尾捕捉、行内展开单篇抽屉、隐私模式、PNG 复盘卡片与 Markdown/CSV/JSON 本地资产导出导入
- [ ] **v1.1（按真实用户反馈排期）**：
  - 按种子用户投票接入第二个内容平台独立 Adapter（小红书 / 知乎 / 即刻 / 头条等）
  - 一键上架 Chrome Web Store / Edge Add-ons

---

## 可选：本地 Node.js 开发模式

如果你希望将公众号数据与本机 `articles/` Markdown 稿件目录联动，也可运行零依赖 Node.js（`>= 22`）服务：

```bash
node server/index.mjs
# 访问 http://127.0.0.1:8810/
```

---

## 目录结构

```text
c7s/
├── extension/       # v1.0 独立纯浏览器扩展一体包（内置完整 dashboard + local-store + 微信同步）
├── docs/            # 产品边界宪法（JTBD & GTM Boundaries）
├── server/          # 可选：零依赖本地 Node HTTP 服务与快照存储
├── web/             # 可选：Node 模式对应的前端静态页面
└── data/            # 本地个人数据与快照（已 gitignore，绝不入库）
```

## License

[MIT](./LICENSE)
