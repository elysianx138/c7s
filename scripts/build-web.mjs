import { readFileSync, writeFileSync } from 'node:fs'

// Keep the unpacked extension self-contained. Only the adapter differs at runtime.
const read = name => readFileSync(new URL('../extension/dashboard.' + name, import.meta.url), 'utf8')
const files = {
  'index.html': read('html')
    .replace(/^[ \t]*<link rel="icon".*\r?\n/m, '')
    .replace('href="dashboard.css"', 'href="styles.css"')
    .replace('src="dashboard.js"', 'src="app.js"')
    .replace('导出与备份恢复', '导出本地数据或复盘卡片'),
  'app.js': read('js'),
  'styles.css': read('css'),
}

for (const [name, content] of Object.entries(files)) {
  const path = new URL('../web/' + name, import.meta.url)
  if (process.argv.includes('--check')) {
    const normalize = text => text.replaceAll('\r\n', '\n')
    if (normalize(readFileSync(path, 'utf8')) !== normalize(content)) {
      throw new Error(`web/${name} is stale. Run npm run build:web`)
    }
  }
  else writeFileSync(path, content)
}
