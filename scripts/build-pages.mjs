import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve(process.argv[2] || 'pages-dist')
mkdirSync(out, { recursive: true })
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const write = (name, content) => writeFileSync(resolve(out, name), content)

// Explicit public asset allowlist. No mirror API, browser permissions or local data.
write('index.html', read('web/index.html')
  .replace('v1.1 Local', '示例数据 · Demo')
  .replace('</header>', `</header>
  <aside class="demo-notice">当前为示例数据，刷新后重置。查看真实数据请点击插件 → 打开数据看板。
    <a href="https://github.com/elysianx138/c7s#readme" target="_blank" rel="noreferrer">安装说明 ↗</a>
  </aside>`))
write('styles.css', read('web/styles.css') + `
.demo-notice { padding: 10px 16px; text-align: center; font-size: 13px; background: var(--surface); color: var(--text-muted); }
.demo-notice a { color: var(--primary); margin-left: 12px; }
`)
write('app.js', read('web/app.js'))
write('dashboard-summary.js', read('extension/dashboard-summary.js'))
write('dashboard-source.js', read('scripts/demo-source.js').replace('../extension/dashboard-summary.js', './dashboard-summary.js'))
write('.nojekyll', '')
