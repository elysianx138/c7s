import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve(process.argv[2] || 'pages-dist')
mkdirSync(out, { recursive: true })
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const write = (name, content) => writeFileSync(resolve(out, name), content)

// Explicit public asset allowlist. The extension mediates access to local summaries.
const html = read('web/index.html')
  .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'">`)
  .replace(/<button [^>]*id="btnCopyAi"/, '<button class="btn btn-ghost" id="btnMcp">MCP</button>\n      $&')
  .replace(/v\d+\.\d+\s+Local/, '示例数据 · Demo')
  .replace('</header>', '</header>' + read('scripts/demo-guide.html'))
const css = read('web/styles.css') + '\n' + read('scripts/demo-guide.css')
const js = read('web/app.js') + '\n' + read('scripts/demo-guide.js')
const summary = read('extension/dashboard-summary.js')
const demo = read('scripts/demo-source.js') + '\n' + read('scripts/web-connection.js')
const version = createHash('sha256').update([html, css, js, summary, demo].join('\n')).digest('hex').slice(0, 12)
const asset = name => name + '?v=' + version
write('index.html', html.replace('styles.css', asset('styles.css')).replace('app.js', asset('app.js')))
write('styles.css', css)
write('app.js', js.replace('./dashboard-source.js', asset('./dashboard-source.js')))
write('dashboard-summary.js', summary)
write('dashboard-source.js', demo.replace('../extension/dashboard-summary.js', asset('./dashboard-summary.js')))
write('.nojekyll', '')
