## 风险分级（Ship / Show / Ask）

- [ ] **Ship**（文档、CSS、非破坏性文案）
- [ ] **Show**（新图表、导出优化、测试补强）
- [ ] **Ask**（涉及 `extension/manifest.json` 权限、`background.js`/适配器请求与分页、存储结构、MCP 协议）

## 目的

<!-- 一句话说明要解决的问题和动机。关联 Issue：Fixes # -->

## 改动清单 & 文件定位（Context Map）

| 文件路径 | 改动摘要 | 是否需重点审查 |
| :--- | :--- | :---: |
| `extension/...` | | 是 / 否 |

- **故意未改 / 范围外**：<!-- 例：不含版本号变更、不涉及 XX 适配器 -->
- **构建产物说明**：`web/*`、`pages-dist/*` 若由 `npm run build:web` / `build:pages` 同步生成，审查时跳过生成物，只审 `extension/` 源文件。

## 验证结果

- [ ] `node --test tests/c7s.test.mjs` 通过（贴出通过数：`X/X`）
- [ ] 如修改 `extension/` UI，已执行 `npm run build:web` 同步 `web/*`
- [ ] 实机/手动验证：<!-- 简述验证环境与结论，或注明待真实账号补测项 -->

## 审查关注点（给 Human / AI Reviewer）

<!-- 最多 3 条，指明最容易出 bug 的位置与契约；审查请使用 Conventional Comments（blocking / non-blocking），勿卡风格细节。 -->
- 
