import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AnalyticsStore } from '../server/store.mjs'
import {
  checkDocRelativeLinks,
  checkExtensionUrls,
  checkManifestPermissions,
  checkMcpStdoutPurity,
  checkNoDetailpageLoop,
  checkTrackedPrivacyHygiene,
} from './invariants.mjs'

const repoRoot = resolve(fileURLToPath(new URL('../', import.meta.url)))
const extensionDir = join(repoRoot, 'extension')

function runMcpRequests(dataFile, articlesDir, requests) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [join(repoRoot, 'server', 'mcp.mjs')], {
      cwd: repoRoot,
      env: {
        ...process.env,
        C7S_DATA_FILE: dataFile,
        ARTICLES_DIR: articlesDir,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', rejectPromise)
    child.on('close', (code) => {
      resolvePromise({ code, stdout, stderr })
    })

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`)
    }
    child.stdin.end()
  })
}

describe('1. Syntax, JSON & Zero-Dependency Parity', () => {
  it('keeps manifest.json and package.json valid, version-aligned, and zero-dependency', () => {
    const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'))
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
    assert.equal(manifest.version, pkg.version, 'extension/manifest.json and package.json versions must match')
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'package.json must have zero runtime dependencies')
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, 'package.json must have zero devDependencies')
  })

  it('passes node --check syntax verification on all JS/MJS entrypoints', () => {
    const files = [
      'server/mcp.mjs',
      'server/index.mjs',
      'server/store.mjs',
      'scripts/start-local.mjs',
      'extension/local-store.js',
      'extension/background.js',
      'extension/dashboard.js',
      'web/app.js',
    ]
    for (const rel of files) {
      execFileSync(process.execPath, ['--check', join(repoRoot, rel)], { stdio: 'pipe' })
    }
  })
})

describe('2. Live Repo Security, Privacy & Link Invariants', () => {
  it('enforces manifest permission, host allowlist, and icon completeness', () => {
    const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'))
    checkManifestPermissions(manifest, extensionDir)
  })

  it('ensures extension scripts and HTML only reference allowed local/WeChat hosts', () => {
    const files = readdirSync(extensionDir).filter(f => f.endsWith('.js') || f.endsWith('.html'))
    assert.ok(files.length > 0)
    for (const f of files) {
      checkExtensionUrls(readFileSync(join(extensionDir, f), 'utf8'), `extension/${f}`)
    }
  })

  it('forbids WeChat detailpage loops and MCP stdout console pollution', () => {
    checkNoDetailpageLoop(readFileSync(join(extensionDir, 'background.js'), 'utf8'))
    checkMcpStdoutPurity(readFileSync(join(repoRoot, 'server', 'mcp.mjs'), 'utf8'))
  })

  it('ensures no personal data or log directories are tracked in git', () => {
    if (!existsSync(join(repoRoot, '.git'))) return
    const tracked = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean)
    checkTrackedPrivacyHygiene(tracked)
  })

  it('verifies all relative links in README.md and llms.txt resolve on disk', () => {
    const readmeCount = checkDocRelativeLinks(readFileSync(join(repoRoot, 'README.md'), 'utf8'), repoRoot)
    const llmsCount = checkDocRelativeLinks(readFileSync(join(repoRoot, 'llms.txt'), 'utf8'), repoRoot)
    assert.ok(readmeCount >= 5)
    assert.ok(llmsCount >= 5)
  })
})

describe('3. Negative Fault-Injection Tests (Mutation Gate)', () => {
  it('blocks unauthorized host_permissions and API permissions in manifest', () => {
    assert.throws(() => checkManifestPermissions({
      manifest_version: 3,
      version: '1.0.0',
      permissions: ['storage'],
      host_permissions: ['https://evil.example.com/*'],
    }), /Unauthorized manifest host_permission/)

    assert.throws(() => checkManifestPermissions({
      manifest_version: 3,
      version: '1.0.0',
      permissions: ['cookies'],
      host_permissions: ['https://mp.weixin.qq.com/*'],
    }), /Unauthorized manifest permission/)
  })

  it('blocks unauthorized external fetch URLs in extension source', () => {
    assert.throws(
      () => checkExtensionUrls("fetch('https://tracker.example.com/ping')", 'extension/mock.js'),
      /Unauthorized external host/,
    )
  })

  it('blocks WeChat detailpage endpoint regression', () => {
    assert.throws(
      () => checkNoDetailpageLoop("const u = 'https://mp.weixin.qq.com/misc/appmsganalysis?action=detailpage'"),
      /Forbidden WeChat detailpage/,
    )
  })

  it('blocks console.log pollution in server/mcp.mjs', () => {
    assert.throws(
      () => checkMcpStdoutPurity("console.log('debug leak')"),
      /Forbidden console output/,
    )
  })

  it('blocks tracking personal data/ or local-logs/ files', () => {
    assert.throws(() => checkTrackedPrivacyHygiene(['README.md', 'data/metrics.json']), /Personal data file/)
    assert.throws(() => checkTrackedPrivacyHygiene(['local-logs/server.log']), /Local log file/)
  })
})

describe('4. AnalyticsStore Data Correctness (server/store.mjs)', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'c7s-store-test-'))
  after(() => { rmSync(tempDir, { recursive: true, force: true }) })

  it('deduplicates _1 canonical IDs, computes cross-day deltas/long-tail, and persists notes', () => {
    const store = new AnalyticsStore({
      articlesDir: join(tempDir, 'articles'),
      dataFile: join(tempDir, 'metrics.json'),
    })

    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-10T04:00:00.000Z',
      items: [
        {
          platformArticleId: '2650012345_1',
          title: 'Local-First MCP Architecture Notes',
          publishedAt: '2026-11-20',
          views: 1000,
          likes: 20,
          shares: 10,
          completionRate: 0.62,
        },
      ],
    })

    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-11T04:00:00.000Z',
      items: [
        {
          platformArticleId: '2650012345',
          title: 'Local-First MCP Architecture Notes',
          publishedAt: '2026-11-20',
          views: 1350,
          likes: 28,
          shares: 15,
          completionRate: 0.64,
        },
      ],
    })

    const summary = store.getDashboardSummary({ platform: 'wechat' })
    assert.equal(summary.articles.length, 1)
    assert.equal(summary.articles[0].totals.views, 1350)
    assert.equal(summary.articles[0].viewsDelta, 350)
    assert.equal(summary.deltas.movers.length, 1)
    assert.equal(summary.deltas.movers[0].isLongTail, true)

    const slug = summary.articles[0].slug
    store.saveNote({ articleSlug: slug, note: 'Title A/B test' })
    assert.equal(store.getDashboardSummary({ platform: 'wechat' }).articles[0].note, 'Title A/B test')

    store.saveNote({ articleSlug: slug, note: '' })
    assert.equal(store.getDashboardSummary({ platform: 'wechat' }).articles[0].note, '')
  })
})

describe('5. Real Subprocess MCP Stdio Contract (server/mcp.mjs)', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'c7s-mcp-test-'))
  const dataFile = join(tempDir, 'metrics.json')
  const articlesDir = join(tempDir, 'articles')
  after(() => { rmSync(tempDir, { recursive: true, force: true }) })

  it('performs clean JSON-RPC 2.0 stdio handshake and tool calls without stdout noise', async () => {
    const store = new AnalyticsStore({ articlesDir, dataFile })
    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-10T04:00:00.000Z',
      items: [
        {
          platformArticleId: '2650012345_1',
          title: 'Long-Tail WeChat Experiment',
          publishedAt: '2026-11-20',
          views: 1000,
          likes: 20,
          shares: 10,
          completionRate: 0.62,
        },
      ],
    })
    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-11T04:00:00.000Z',
      items: [
        {
          platformArticleId: '2650012345',
          title: 'Long-Tail WeChat Experiment',
          publishedAt: '2026-11-20',
          views: 1350,
          likes: 28,
          shares: 15,
          completionRate: 0.64,
        },
      ],
    })

    const { code, stdout, stderr } = await runMcpRequests(dataFile, articlesDir, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} },
      { jsonrpc: '2.0', id: 4, method: 'prompts/list', params: {} },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_account_overview', arguments: { range: 'all' } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_recent_movers', arguments: { longTailOnly: true } } },
    ])

    assert.equal(code, 0, `MCP server exited with ${code}, stderr: ${stderr}`)
    assert.equal(stderr.trim(), '', `Unexpected MCP stderr: ${stderr}`)

    const lines = stdout.trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 6, 'Every stdout line must map 1:1 to a JSON-RPC response')
    const byId = new Map(lines.map((line) => {
      const msg = JSON.parse(line)
      assert.equal(msg.jsonrpc, '2.0')
      return [msg.id, msg]
    }))

    assert.equal(byId.get(1).result.serverInfo.name, 'c7s-mcp')
    assert.deepEqual(
      byId.get(2).result.tools.map(t => t.name),
      [
        'get_account_overview',
        'list_articles',
        'get_quadrant_breakdown',
        'get_recent_movers',
        'compare_groups',
        'get_article_detail',
        'save_article_note',
      ],
    )
    assert.deepEqual(
      byId.get(3).result.resources.map(r => r.uri),
      ['c7s://wechat/overview', 'c7s://wechat/articles', 'c7s://wechat/movers'],
    )
    assert.deepEqual(
      byId.get(4).result.prompts.map(p => p.name),
      ['morning-brief', 'topic-experiment', 'monthly-review'],
    )

    const overview = JSON.parse(byId.get(5).result.content[0].text)
    assert.equal(overview.scopedArticleMetrics.totalViews, 1350)

    const movers = JSON.parse(byId.get(6).result.content[0].text)
    assert.equal(movers.movers.length, 1)
    assert.equal(movers.movers[0].isLongTail, true)
    assert.equal(movers.movers[0].viewsDelta, 350)
  })
})
