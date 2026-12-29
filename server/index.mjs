import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AnalyticsStore } from './store.mjs'
import { completeSyncRequest, enqueueSyncRequest, getPendingSyncRequest } from './sync-queue.mjs'

const hubRoot = fileURLToPath(new URL('../', import.meta.url))
const workspaceRoot = resolve(hubRoot, '..')
const webDir = resolve(hubRoot, 'web')
const port = Number(process.env.ANALYTICS_PORT || 8810)
const host = '127.0.0.1'

const store = new AnalyticsStore({
  articlesDir: process.env.ARTICLES_DIR || join(workspaceRoot, 'articles'),
  dataFile: process.env.ANALYTICS_DB || join(hubRoot, 'data', 'metrics.json'),
})

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

const allowedExtensionOrigins = new Set(
  String(process.env.C7S_ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(s => /^(chrome|edge|moz)-extension:\/\/[a-z0-9-]+$/i.test(s)),
)
const mirrorToken = String(process.env.C7S_MIRROR_TOKEN || '').trim()

function getAllowedCorsOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return null
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) {
    return origin
  }
  if (allowedExtensionOrigins.has(origin)) {
    return origin
  }
  return null
}

function isAuthorizedRequest(req) {
  if (!mirrorToken) return true
  const auth = String(req.headers.authorization || '')
  if (!auth.startsWith('Bearer ')) return false
  const provided = Buffer.from(auth.slice(7))
  const expected = Buffer.from(mirrorToken)
  if (provided.length !== expected.length) return false
  return timingSafeEqual(provided, expected)
}

function isAllowedHost(req) {
  const reqHost = String(req.headers.host || '').trim().toLowerCase()
  if (!reqHost) return true
  return reqHost === `127.0.0.1:${port}` || reqHost === `localhost:${port}` || reqHost === '127.0.0.1' || reqHost === 'localhost'
}

function corsHeaders(allowedOrigin) {
  if (!allowedOrigin) return {}
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  }
}

function sendJson(res, status, data, allowedOrigin = null) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...corsHeaders(allowedOrigin),
  })
  res.end(JSON.stringify(data))
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 5 * 1024 * 1024) {
        rejectBody(new Error('Request body too large'))
        req.destroy()
      }
    })
    req.on('end', () => {
      if (!raw.trim()) return resolveBody({})
      try {
        resolveBody(JSON.parse(raw))
      }
      catch {
        rejectBody(new Error('Invalid JSON body'))
      }
    })
    req.on('error', rejectBody)
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${host}:${port}`)
  const { pathname } = url
  const reqOrigin = req.headers.origin
  const allowedOrigin = getAllowedCorsOrigin(req)

  if (!isAllowedHost(req)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden host' })
  }

  if (pathname.startsWith('/api/') && reqOrigin && !allowedOrigin) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin request' })
  }

  if (req.method === 'OPTIONS') {
    if (reqOrigin && !allowedOrigin) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin request' })
    }
    res.writeHead(204, corsHeaders(allowedOrigin))
    return res.end()
  }

  if (pathname.startsWith('/api/') && pathname !== '/api/health' && !isAuthorizedRequest(req)) {
    return sendJson(res, 401, { ok: false, error: 'Unauthorized mirror request' }, allowedOrigin)
  }

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders(allowedOrigin) })
      return res.end('doocs-analytics-hub')
    }

    if (pathname === '/api/dashboard' && req.method === 'GET') {
      const platform = url.searchParams.get('platform') || 'all'
      return sendJson(res, 200, store.getDashboardSummary({ platform }), allowedOrigin)
    }

    if (pathname === '/api/articles' && req.method === 'GET') {
      return sendJson(res, 200, { articles: store.scanLocalArticles() }, allowedOrigin)
    }

    if (pathname === '/api/ingest' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const result = store.ingest(body)
      return sendJson(res, 200, result, allowedOrigin)
    }

    if (pathname === '/api/sync-request' && req.method === 'GET') {
      return sendJson(res, 200, { request: getPendingSyncRequest(store.dataFile) }, allowedOrigin)
    }

    if (pathname === '/api/sync-request' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const result = enqueueSyncRequest(store.dataFile, { platform: body.platform || 'wechat' })
      return sendJson(res, 200, result, allowedOrigin)
    }

    if (pathname === '/api/sync-result' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const result = completeSyncRequest(store.dataFile, {
        id: body.id,
        ok: body.ok,
        message: body.message,
      })
      return sendJson(res, 200, result, allowedOrigin)
    }

    if (pathname === '/api/bind' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (!body.platform || !body.platformArticleId || !body.articleSlug) {
        return sendJson(res, 400, { ok: false, error: 'Missing platform, platformArticleId, or articleSlug' }, allowedOrigin)
      }
      return sendJson(res, 200, store.bindArticle(body), allowedOrigin)
    }

    if (pathname === '/api/note' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (!body.articleSlug) {
        return sendJson(res, 400, { ok: false, error: 'Missing articleSlug' }, allowedOrigin)
      }
      return sendJson(res, 200, store.saveNote(body), allowedOrigin)
    }

    if (pathname === '/api/export' && req.method === 'GET') {
      return sendJson(res, 200, store.readDb(), allowedOrigin)
    }

    if (pathname === '/api/demo/seed' && req.method === 'POST') {
      return sendJson(res, 200, store.seedDemoData(), allowedOrigin)
    }

    if (pathname === '/api/demo/clear' && req.method === 'POST') {
      return sendJson(res, 200, store.clearDemoData(), allowedOrigin)
    }

    if (pathname === '/api/debug-schema' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const dataDir = join(hubRoot, 'data')
      mkdirSync(dataDir, { recursive: true })
      writeFileSync(join(dataDir, 'last-wechat-schema.json'), JSON.stringify(body, null, 2), 'utf8')
      return sendJson(res, 200, { ok: true }, allowedOrigin)
    }

    if (pathname === '/api/debug-capture' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const dataDir = join(hubRoot, 'data')
      mkdirSync(dataDir, { recursive: true })
      const captureFile = join(dataDir, 'last-wechat-capture.json')
      let entries = []
      if (existsSync(captureFile)) {
        try {
          const parsed = JSON.parse(readFileSync(captureFile, 'utf8'))
          if (Array.isArray(parsed)) entries = parsed
        }
        catch {}
      }
      entries = entries.filter(e => e?.urlKey !== body?.urlKey)
      entries.unshift({ at: new Date().toISOString(), ...body })
      entries = entries.slice(0, 30)
      writeFileSync(captureFile, JSON.stringify(entries, null, 2), 'utf8')
      return sendJson(res, 200, { ok: true, count: entries.length }, allowedOrigin)
    }

    // Serve static dashboard frontend
    const safePath = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '')
    const filePath = join(webDir, safePath)
    if (filePath.startsWith(webDir) && existsSync(filePath)) {
      const ext = extname(filePath)
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      })
      return res.end(readFileSync(filePath))
    }

    sendJson(res, 404, { ok: false, error: 'Not found' }, allowedOrigin)
  }
  catch (err) {
    sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) }, allowedOrigin)
  }
})

server.listen(port, host, () => {
  const authMode = mirrorToken ? 'bearer-token enabled' : 'no token (set C7S_MIRROR_TOKEN to require Bearer auth)'
  const extMode = allowedExtensionOrigins.size > 0
    ? `allowed extensions: ${[...allowedExtensionOrigins].join(', ')}`
    : 'no extension origins allowed (set C7S_ALLOWED_ORIGINS=chrome-extension://<id>)'
  console.log(`[analytics-hub] running at http://${host}:${port}/ (${authMode}; ${extMode})`)
})
