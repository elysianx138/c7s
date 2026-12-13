import { spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const port = Number(process.env.ANALYTICS_PORT || 8810)
const url = `http://127.0.0.1:${port}/`

let running = false
try {
  const response = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(1500) })
  running = response.ok && (await response.text()) === 'doocs-analytics-hub'
}
catch {}

if (!running) {
  mkdirSync(resolve(root, 'local-logs'), { recursive: true })
  const log = openSync(resolve(root, 'local-logs/server.log'), 'a')
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
  })
  child.unref()

  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise(r => setTimeout(r, 300))
    try {
      const response = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(1000) })
      if (response.ok && (await response.text()) === 'doocs-analytics-hub') {
        running = true
        break
      }
    }
    catch {}
  }
}

if (!running) throw new Error('Analytics Hub failed to start; see analytics-hub/local-logs/server.log')
if (!process.argv.includes('--no-browser')) {
  spawn('explorer.exe', [url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref()
}
console.log(url)
