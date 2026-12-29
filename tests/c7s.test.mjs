import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AnalyticsStore } from '../server/store.mjs'
import {
  CONTENT_REQUESTED_METRICS,
  buildContentQueryVariables,
  buildOverviewQueryVariables,
  extractQueryIdsFromBundle,
  mergeTimelineAndAnalytics,
  parseAccountOverviewMetrics,
  parseContentAnalyticsPage,
  parseTimelineTweets,
  parseTwidUserId,
  parseUserByScreenName,
} from '../extension/x-adapter.js'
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
      'extension/channels-adapter.js',
      'extension/x-adapter.js',
      'extension/background.js',
      'extension/dashboard.js',
      'web/app.js',
      'extension/dashboard-source.js',
      'web/dashboard-source.js',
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

    assert.throws(() => checkManifestPermissions({
      manifest_version: 3,
      version: '1.0.0',
      permissions: ['storage'],
      host_permissions: ['https://mp.weixin.qq.com/*'],
      optional_host_permissions: ['https://evil.example.com/*'],
    }), /Unauthorized manifest optional_host_permission/)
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

    store.ingest({
      platform: 'x',
      capturedAt: '2026-12-11T04:00:00.000Z',
      items: [
        {
          platformArticleId: '88001',
          title: 'Local-first X analytics hook test',
          fullText: 'Local-first X analytics hook test\nFull breakdown inside.',
          publishedAt: '2026-12-08',
          postType: 'original',
          hasMedia: true,
          views: 2400,
          bookmarks: 72,
          likes: 95,
          comments: 14,
          reposts: 18,
          quotes: 4,
          shares: 22,
          detailExpands: 140,
          profileVisits: 38,
          urlClicks: 52,
          followers: 11,
        },
        {
          platformArticleId: '88002',
          title: 'Reply in thread',
          fullText: 'Reply in thread',
          publishedAt: '2026-12-09',
          postType: 'reply',
          views: 300,
          bookmarks: 2,
          likes: 8,
          comments: 1,
          reposts: 0,
          quotes: 0,
          shares: 0,
        },
      ],
      audience: { handle: '@demo_x', totalFollowers: 68, following: 37, isBlueVerified: true },
    })

    const { code, stdout, stderr } = await runMcpRequests(dataFile, articlesDir, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} },
      { jsonrpc: '2.0', id: 4, method: 'prompts/list', params: {} },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_account_overview', arguments: { range: 'all' } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_recent_movers', arguments: { longTailOnly: true } } },
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_account_overview', arguments: { platform: 'x', range: 'all' } } },
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'list_articles', arguments: { platform: 'x', postType: 'original' } } },
    ])

    assert.equal(code, 0, `MCP server exited with ${code}, stderr: ${stderr}`)
    assert.equal(stderr.trim(), '', `Unexpected MCP stderr: ${stderr}`)

    const lines = stdout.trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 8, 'Every stdout line must map 1:1 to a JSON-RPC response')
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
        'request_sync',
      ],
    )
    assert.deepEqual(
      byId.get(3).result.resources.map(r => r.uri),
      ['c7s://wechat/overview', 'c7s://wechat/articles', 'c7s://wechat/movers', 'c7s://x/overview'],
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

    const xOverview = JSON.parse(byId.get(7).result.content[0].text)
    assert.equal(xOverview.platform, 'x')
    assert.equal(xOverview.scopedPostMetrics.totalImpressions, 2700)
    assert.equal(xOverview.scopedPostMetrics.totalBookmarks, 74)
    assert.equal(xOverview.scopedPostMetrics.totalDetailExpands, 140)
    assert.equal(xOverview.accountAudience.handle, '@demo_x')

    const xOriginals = JSON.parse(byId.get(8).result.content[0].text)
    assert.equal(xOriginals.platform, 'x')
    assert.equal(xOriginals.totalMatched, 1)
    assert.equal(xOriginals.articles[0].postType, 'original')
    assert.equal(xOriginals.articles[0].bookmarks, 72)
  })
})

describe('6. X Adapter Parsers & Multi-Platform Unified Store', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'c7s-x-test-'))
  after(() => { rmSync(tempDir, { recursive: true, force: true }) })

  it('extracts queryIds from bundle text and parses twid/UserByScreenName shapes', () => {
    const bundle = 'a={queryId:"XYZ123_abc",operationName:"UserOriginalsTimeline"},b={queryId:"QID_999",operationName:"contentPageQuery"}'
    assert.deepEqual(extractQueryIdsFromBundle(bundle), {
      UserOriginalsTimeline: 'XYZ123_abc',
      contentPageQuery: 'QID_999',
    })

    assert.equal(parseTwidUserId('u%3D2038528342291578883'), '2038528342291578883')
    assert.equal(parseTwidUserId('u=123456'), '123456')
    assert.equal(parseTwidUserId('invalid'), '')

    const modern = parseUserByScreenName({
      data: {
        user: {
          result: {
            rest_id: '2038528342291578883',
            is_blue_verified: true,
            core: { screen_name: 'Elysianx1f', name: 'Elysian' },
            relationship_counts: { followers: 68, following: 37 },
            tweet_counts: { statuses: 192 },
          },
        },
      },
    })
    assert.deepEqual(modern, {
      restId: '2038528342291578883',
      screenName: 'Elysianx1f',
      name: 'Elysian',
      isBlueVerified: true,
      followersCount: 68,
      followingCount: 37,
      statusesCount: 192,
    })

    const legacy = parseUserByScreenName({
      rest_id: '999',
      is_blue_verified: false,
      legacy: { screen_name: 'demo', name: 'Demo', followers_count: 420, friends_count: 50, statuses_count: 88 },
    })
    assert.equal(legacy.followersCount, 420)
    assert.equal(legacy.statusesCount, 88)

    const vars = buildContentQueryVariables(new Date('2026-12-15T12:00:00.000Z'), 7)
    assert.equal(vars.from_time, '2026-12-09T00:00:00.000Z')
    assert.equal(vars.to_time, '2026-12-15T23:59:59.999Z')
    assert.equal(vars.max_results, 200)
    assert.equal(vars.requested_metrics.length, 15)
    assert.equal(vars.requested_metrics, CONTENT_REQUESTED_METRICS)

    const ovVars = buildOverviewQueryVariables(new Date('2026-12-15T12:00:00.000Z'), 7)
    assert.equal(typeof ovVars.current_from, 'number')
    assert.equal(typeof ovVars.current_to, 'number')
    assert.equal(typeof ovVars.prev_from, 'number')
    assert.equal(typeof ovVars.prev_to, 'number')
    assert.equal(typeof ovVars.backfill_from, 'number')
    assert.equal(typeof ovVars.backfill_to, 'number')
    assert.equal(ovVars.current_from_iso, '2026-12-09T00:00:00.000Z')
    assert.equal(ovVars.current_to_iso, '2026-12-16T00:00:00.000Z')
    assert.equal(ovVars.prev_from_iso, '2026-12-02T00:00:00.000Z')
    assert.equal(ovVars.prev_to_iso, '2026-12-09T00:00:00.000Z')

    assert.deepEqual(
      parseAccountOverviewMetrics({ data: { viewer: { verified_followers: 34, realtime_active_followers: 55 } } }),
      { verifiedFollowers: 34, activeFollowers24h: 55 },
    )
    assert.deepEqual(
      parseAccountOverviewMetrics({ data: { viewer: { verified_followers: { count: 34 }, realtime_active_followers: { last_24h: 55, last_7d: 62 } } } }),
      { verifiedFollowers: 34, activeFollowers24h: 55 },
    )
    assert.deepEqual(
      parseAccountOverviewMetrics({ data: { viewer: { active_followers: [{ window: '24h', count: 55 }, { window: '7d', count: 65 }] } } }),
      { verifiedFollowers: 0, activeFollowers24h: 55 },
    )
  })

  it('parses UserOriginalsTimeline tweets, classifies postTypes, skips retweets, and merges contentPageQuery', () => {
    const timelineJson = {
      data: {
        user: {
          result: {
            timeline_v2: {
              timeline: {
                instructions: [
                  {
                    type: 'TimelineAddEntries',
                    entries: [
                      {
                        entryId: 'tweet-101',
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                rest_id: '101',
                                views: { count: '1537' },
                                core: {
                                  user_results: {
                                    result: {
                                      rest_id: '1',
                                      is_blue_verified: true,
                                      core: { screen_name: 'indie_dev', name: 'Indie' },
                                      relationship_counts: { followers: 1200, following: 150 },
                                    },
                                  },
                                },
                                legacy: {
                                  full_text: 'Shipped local-first analytics!\nHere is the breakdown.',
                                  created_at: 'Mon Nov 10 08:00:00 +0000 2026',
                                  favorite_count: 45,
                                  reply_count: 9,
                                  retweet_count: 12,
                                  quote_count: 3,
                                  bookmark_count: 28,
                                  is_quote_status: false,
                                  extended_entities: { media: [{ type: 'photo' }] },
                                  entities: { urls: [{ expanded_url: 'https://github.com/elysianx138/c7s' }] },
                                },
                              },
                            },
                          },
                        },
                      },
                      {
                        entryId: 'tweet-102',
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                __typename: 'TweetWithVisibilityResults',
                                tweet: {
                                  rest_id: '102',
                                  views: { count: '400' },
                                  core: { user_results: { result: { rest_id: '1', core: { screen_name: 'indie_dev' } } } },
                                  legacy: {
                                    full_text: 'Thread part 2: more details',
                                    created_at: 'Tue Nov 11 08:00:00 +0000 2026',
                                    in_reply_to_status_id_str: '101',
                                    in_reply_to_screen_name: 'indie_dev',
                                    favorite_count: 10,
                                    reply_count: 1,
                                    retweet_count: 0,
                                    quote_count: 0,
                                    bookmark_count: 4,
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      {
                        entryId: 'tweet-rt',
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                rest_id: '999',
                                legacy: {
                                  full_text: 'RT @other: someone else post',
                                  retweeted_status_result: { result: { rest_id: '888' } },
                                },
                              },
                            },
                          },
                        },
                      },
                      {
                        entryId: 'cursor-bottom-1',
                        content: {
                          entryType: 'TimelineTimelineCursor',
                          cursorType: 'Bottom',
                          value: 'DAAHCgABNextCursor',
                        },
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    }

    const parsed = parseTimelineTweets(timelineJson, 'indie_dev')
    assert.equal(parsed.nextCursor, 'DAAHCgABNextCursor')
    assert.equal(parsed.authorProfile.followersCount, 1200)
    assert.equal(parsed.items.length, 2)
    assert.equal(parsed.items[0].postType, 'original')
    assert.equal(parsed.items[0].views, 1537)
    assert.equal(parsed.items[0].bookmarks, 28)
    assert.equal(parsed.items[0].shares, 15)
    assert.equal(parsed.items[0].hasMedia, true)
    assert.equal(parsed.items[0].hasLink, true)
    assert.equal(parsed.items[1].postType, 'thread')

    const analyticsJson = {
      data: {
        viewer_v2: {
          items: [
            {
              rest_id: '101',
              organic_metrics_total: [
                { metric_type: 'Impressions', metric_value: 1620 },
                { metric_type: 'DetailExpands', metric_value: 94 },
                { metric_type: 'ProfileVisits', metric_value: 22 },
                { metric_type: 'UrlClicks', metric_value: 31 },
                { metric_type: 'Follows', metric_value: 6 },
                { metric_type: 'Bookmark', metric_value: 30 },
              ],
            },
          ],
        },
      },
    }
    const analyticsMap = parseContentAnalyticsPage(analyticsJson)
    const merged = mergeTimelineAndAnalytics(parsed.items, analyticsMap, 'indie_dev')
    const t101 = merged.find(i => i.platformArticleId === '101')
    assert.equal(t101.views, 1620)
    assert.equal(t101.bookmarks, 30)
    assert.equal(t101.detailExpands, 94)
    assert.equal(t101.profileVisits, 22)
    assert.equal(t101.urlClicks, 31)
    assert.equal(t101.followers, 6)

    // Store isolation & X-native metrics/radar inside unified AnalyticsStore
    const store = new AnalyticsStore({ articlesDir: join(tempDir, 'articles'), dataFile: join(tempDir, 'metrics.json') })
    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-10T04:00:00.000Z',
      items: [{ platformArticleId: 'wx1', title: 'WeChat Post', publishedAt: '2026-12-01', views: 500, completionRate: 0.6 }],
    })
    store.ingest({
      platform: 'x',
      capturedAt: '2026-12-10T04:00:00.000Z',
      items: parsed.items,
      audience: { handle: '@indie_dev', totalFollowers: 1200, following: 150, isBlueVerified: true },
    })
    store.ingest({
      platform: 'x',
      capturedAt: '2026-12-11T04:00:00.000Z',
      items: merged,
      audience: { handle: '@indie_dev', totalFollowers: 1206, following: 150, isBlueVerified: true },
    })

    const xSummary = store.getDashboardSummary({ platform: 'x' })
    assert.equal(xSummary.articles.length, 2)
    assert.equal(xSummary.kpi.totalBookmarks, 34)
    assert.equal(xSummary.kpi.totalDetailExpands, 94)
    assert.equal(xSummary.kpi.hasAnalyticsMetrics, true)
    assert.equal(xSummary.audience.totalFollowers, 1206)
    assert.equal(xSummary.articles[0].viewsDelta, 83)
    assert.equal(xSummary.deltas.movers[0].isLongTail, true)
    assert.equal(xSummary.radar.map(r => r.key).join(','), 'reach,bookmark,reply,share,expand')

    const wxSummary = store.getDashboardSummary({ platform: 'wechat' })
    assert.equal(wxSummary.articles.length, 1)
    assert.equal(wxSummary.radar.map(r => r.key).join(','), 'reach,completion,interaction,share,growth')

    // Reply classification & maxItems cap prioritizing non-replies
    const extraAnalytics = parseContentAnalyticsPage({
      data: {
        viewer_v2: {
          items: [
            {
              rest_id: '201',
              details: { full_text: '@other_user thanks for testing!', created_at_ms: Date.parse('2026-12-15T00:00:00Z') },
              organic_metrics_total: [{ metric_type: 'Impressions', metric_value: 5000 }],
            },
            {
              rest_id: '202',
              details: { full_text: 'Reply without @ prefix', in_reply_to_status_id_str: '900', created_at_ms: Date.parse('2026-12-15T01:00:00Z') },
              organic_metrics_total: [{ metric_type: 'Impressions', metric_value: 3000 }],
            },
            {
              rest_id: '203',
              details: { full_text: 'Standalone original post from analytics', created_at_ms: Date.parse('2026-12-14T00:00:00Z') },
              organic_metrics_total: [{ metric_type: 'Impressions', metric_value: 800 }],
            },
          ],
        },
      },
    })
    assert.equal(extraAnalytics.get('201').postType, 'reply')
    assert.equal(extraAnalytics.get('202').postType, 'reply')
    assert.equal(extraAnalytics.get('203').postType, 'original')

    const capped = mergeTimelineAndAnalytics(parsed.items, extraAnalytics, 'indie_dev', { maxItems: 3 })
    assert.equal(capped.length, 3)
    assert.deepEqual(
      capped.map(i => i.postType).filter(pt => pt !== 'reply').length,
      3,
    )
  })
})

describe('Shared dashboard and data sources', () => {
  it('ships matching views with no direct platform or HTTP calls', () => {
    execFileSync(process.execPath, [join(repoRoot, 'scripts/build-web.mjs'), '--check'])
    const ui = readFileSync(join(extensionDir, 'dashboard.js'), 'utf8')
    assert.doesNotMatch(ui, /chrome\.|\bfetch\(|local-store\.js/)
    assert.match(ui, /const syncPlatform = state\.platform/)
    assert.match(ui, /source\.sync\(syncPlatform, includeX\)/)
    assert.match(ui, /if \(syncPlatform === 'x' && !result\.denied\)/)
  })

  it('routes sync by platform and requests X access only on explicit X sync', async t => {
    const { source } = await import('../extension/dashboard-source.js')
    let granted = false
    let requests = 0
    let listener
    const messages = []
    const access = { permissions: ['cookies'], origins: ['https://x.com/*'] }
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous)
      else delete globalThis.chrome
    })
    globalThis.chrome = {
      permissions: {
        contains: async args => { assert.deepEqual(args, access); return granted },
        request: async args => { assert.deepEqual(args, access); return ++requests === 2 },
      },
      runtime: {
        sendMessage: async ({ type }) => { messages.push(type); return { ok: true } },
        onMessage: { addListener: fn => { listener = fn } },
      },
    }
    await source.sync('wechat')
    await source.sync('overview')
    assert.equal(requests, 0)
    assert.equal((await source.sync('x')).denied, true)
    assert.deepEqual(messages, ['SYNC_NOW', 'SYNC_NOW'])
    assert.equal((await source.sync('x')).refresh, true)
    granted = true
    await source.sync('overview')
    assert.deepEqual(messages.slice(2), ['SYNC_X', 'SYNC_NOW'])
    await source.sync('overview', true)
    await source.sync('x')
    assert.equal(requests, 2)
    assert.deepEqual(messages.slice(4), ['SYNC_NOW', 'SYNC_X', 'SYNC_X'])
    globalThis.chrome.runtime.sendMessage = async ({ type }) => type === 'SYNC_X'
      ? { ok: false, message: 'X expired' } : { ok: true }
    assert.equal((await source.sync('overview')).message, '')
    const partial = await source.sync('overview', true)
    assert.equal(partial.refresh, true)
    assert.match(partial.message, /公众号同步成功.*\n.*X expired/)
    globalThis.chrome.runtime.sendMessage = async ({ type }) => {
      if (type === 'SYNC_NOW') throw new Error('wechat offline')
      return { ok: true }
    }
    const reverse = await source.sync('overview', true)
    assert.equal(reverse.refresh, true)
    assert.match(reverse.message, /wechat offline.*\nX同步成功/)
    globalThis.chrome.runtime.sendMessage = async () => ({ ok: false })
    assert.equal((await source.sync('overview', true)).refresh, false)
    let updates = 0
    source.onUpdate(() => updates++)
    listener({ type: 'OTHER' })
    listener({ type: 'C7S_DATA_UPDATED' })
    assert.equal(updates, 1)
  })

  it('uses the mirror API for the web dashboard, notes and backups', async t => {
    const { source } = await import('../web/dashboard-source.js')
    assert.equal(source.sync, undefined)
    assert.equal(source.importData, undefined)
    const fetch = t.mock.method(globalThis, 'fetch', async path => Response.json({ path }))
    assert.deepEqual(await source.getDashboard({ platform: 'x' }), { path: '/api/dashboard?platform=x' })
    const note = { articleSlug: 'a1', note: 'test' }
    await source.saveNote(note)
    const [url, options] = fetch.mock.calls[1].arguments
    assert.equal(url, '/api/note')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), note)
    assert.deepEqual(await source.exportData(), { path: '/api/export' })
    fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 500 }))
    await assert.rejects(source.exportData(), /HTTP 500/)
  })
})

describe('GitHub Pages public demo', () => {
  it('ships no real data and supports offline demo and opt-in web connection', async t => {
    const out = mkdtempSync(join(tmpdir(), 'c7s-pages-'))
    t.after(() => rmSync(out, { recursive: true, force: true }))
    execFileSync(process.execPath, [join(repoRoot, 'scripts/build-pages.mjs'), out])
    assert.deepEqual(readdirSync(out).sort(), [
      '.nojekyll', 'app.js', 'dashboard-source.js', 'dashboard-summary.js', 'index.html', 'styles.css',
    ])
    for (const name of readdirSync(out)) {
      const text = readFileSync(join(out, name), 'utf8')
      assert.doesNotMatch(text, /chrome\.(?:storage|cookies|tabs|permissions)|\bfetch\(|127\.0\.1|local-store\.js/)
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8')
    assert.match(html, /示例数据/)
    assert.match(html, /id="btnMcp"/)
    assert.match(html, /id="connectOnly"/)
    assert.match(html, /id="demoSync"[^>]*>.*立即同步/)
    assert.match(html, /<dialog id="syncGuide"/)
    assert.match(html, /app\.js\?v=[a-f0-9]{12}/)
    const { source } = await import('../scripts/demo-source.js')
    assert.ok(source.exportData().snapshots.every(s => s.source === 'demo'))
    for (const platform of ['wechat', 'x']) {
      const summary = await source.getDashboard({ platform })
      assert.equal(summary.articles.length, 24)
      assert.ok(summary.deltas.movers.some(row => row.isLongTail))
      assert.ok(summary.articles.every(row => row.platforms[platform]))
    }
  })
})

describe('Demo navigation to extension confirmation', () => {
  it('accepts only c7s demo routes and explicit platform choices', async () => {
    const { demoPlatform } = await import('../extension/demo-handoff.js')
    const hash = '#c7s-sync-x-1234'
    for (const path of ['http://127.0.0.1:8817/', 'https://eidooc.com/c7s/']) {
      assert.equal(demoPlatform(path + hash), 'x')
      assert.equal(demoPlatform(path + '#c7s-sync-unknown-1'), null)
    }
    for (const path of ['https://eidooc.com/', 'https://eidooc.com.example.org/c7s/', 'http://127.0.0.1:8810/', 'http://eidooc.com/c7s/']) {
      assert.equal(demoPlatform(path + hash), null)
    }
  })

  it('opens only a local confirmation and ignores stale or background tabs', async t => {
    const { handleDemoNavigation } = await import('../extension/demo-handoff.js')
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous)
      else delete globalThis.chrome
    })
    const url = 'http://127.0.0.1:8817/#c7s-sync-wechat-1234'
    const current = { active: true, url }
    const updates = []
    globalThis.chrome = {
      runtime: { getURL: path => 'local/' + path },
      windows: { create: async popup => updates.push(popup.url) },
      tabs: { get: async () => current, update: async (id, tab) => updates.push([id, tab.url]) },
    }
    await handleDemoNavigation(1, { url }, current)
    await handleDemoNavigation(2, { url }, { active: false })
    current.url = 'about:blank'
    await handleDemoNavigation(3, { url }, current)
    assert.equal(updates.length, 2)
    assert.equal(updates[0][0], 1)
    assert.match(new URL(updates[0][1]).hash, /^#c7s-wait-/)
    assert.match(updates[1], /^local\/connect\.html\?tab=1&platform=wechat&/)
  })
})

describe('Web dashboard consent', () => {
  it('restricts external messages to dashboard sites without adding host access', () => {
    const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'))
    assert.deepEqual(manifest.externally_connectable, {
      matches: ['http://127.0.0.1/*', 'https://eidooc.com/c7s/*'],
    })
  })

  it('checks the top-level sender, read operation, origin grant and revocation', async t => {
    const { answerDashboard } = await import('../extension/demo-handoff.js')
    const origin = 'https://eidooc.com'
    const url = origin + '/c7s/'
    const sender = { origin, url, frameId: 0, tab: { url } }
    const msg = { type: 'C7S_VIEW', platform: 'wechat' }
    const db = {
      snapshots: [{ articleSlug: 'fixture', platform: 'wechat', capturedAt: new Date().toISOString(),
        title: 'fixture', fullText: 'private', url: 'private', metrics: { views: 42, extra: 'private' } }],
      syncLogs: [{ accepted: 1, extra: 'private' }],
      audienceByPlatform: { wechat: { extra: 'private', genders: [{ label: 'test', extra: 'private' }] } },
      revenueByPlatform: { wechat: { daily: [{ amount: 2, extra: 'private' }], extra: 'private' } },
      notesBySlug: { fixture: 'private' },
    }
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous)
      else delete globalThis.chrome
    })
    let allowed = false
    globalThis.chrome = { storage: { local: { get: async () => ({
      c7sDb: db, token: 'private', ['c7sView:' + origin]: allowed,
    }) } } }
    assert.equal(await answerDashboard(msg, sender), null)
    allowed = true
    for (const change of [{ frameId: 1 }, { id: 'other' }, { origin: 'null' }, { url: origin + '/blog' }, { tab: { url: origin } }]) {
      assert.equal(await answerDashboard(msg, { ...sender, ...change }), null)
    }
    for (const type of ['SYNC_NOW', 'GET_STATUS', 'SYNC_X', 'SET_SCHEDULE']) {
      assert.equal(await answerDashboard({ ...msg, type }, sender), null)
    }
    const data = await answerDashboard(msg, sender)
    assert.equal(data.kpi.totalViews, 42)
    assert.equal(data.revenue.daily[0].amount, 2)
    assert.equal(data.audience.genders[0].label, 'test')
    assert.doesNotMatch(JSON.stringify(data), /private/)
    const nested = { note: 'private' }
    db.snapshots[0].capturedAt = '2026-01-01T12:00:00Z'
    db.snapshots.push({ ...db.snapshots[0], capturedAt: '2026-01-02T12:00:00Z',
      title: nested, postType: nested, authorHandle: nested, metrics: { views: 60 } })
    db.updatedAt = nested
    db.revenueByPlatform.wechat.daily[0].date = nested
    db.audienceByPlatform.wechat.netGain30d = nested
    const malformed = await answerDashboard(msg, sender)
    assert.equal(malformed.articles[0].title, '')
    assert.equal(malformed.deltas.movers[0].title, '')
    assert.equal(malformed.deltas.movers[0].viewsDelta, 18)
    assert.equal(malformed.deltas.latestRevenueDay.date, '')
    assert.doesNotMatch(JSON.stringify(malformed), /private/)
    allowed = false
    assert.equal(await answerDashboard(msg, sender), null)
  })
})

describe('Issue regressions (#5, #6, #7)', () => {
  it('#5 preserves both platforms on concurrent ingestLocalPayload and syncs overview sequentially', async t => {
    const { emptyDb, ingestLocalPayload, readLocalDb } = await import('../extension/local-store.js')
    const { source } = await import('../extension/dashboard-source.js')
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous)
      else delete globalThis.chrome
    })

    for (const order of [['wechat', 'x'], ['x', 'wechat']]) {
      let backing = emptyDb()
      backing.notesBySlug = { keep: 'note' }
      backing.snapshots = [{
        id: 'existing_1',
        capturedAt: '2026-01-01T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '100',
        articleSlug: 'ext:wechat:100',
        title: 'Existing',
        publishedAt: '2026-01-01',
        url: '',
        metrics: { views: 10 },
      }]

      globalThis.chrome = {
        storage: {
          local: {
            get: async () => {
              const snapshot = structuredClone(backing)
              await new Promise(r => setTimeout(r, 15))
              return { c7sDb: snapshot }
            },
            set: async obj => {
              backing = structuredClone(obj.c7sDb)
            },
          },
        },
      }

      const payloads = {
        wechat: {
          platform: 'wechat',
          capturedAt: '2026-01-02T00:00:00.000Z',
          items: [{ platformArticleId: '200', title: 'WeChat Post', views: 50 }],
        },
        x: {
          platform: 'x',
          capturedAt: '2026-01-02T00:00:00.000Z',
          items: [{ platformArticleId: '300', title: 'X Post', views: 80 }],
        },
      }

      const [r1, r2] = await Promise.all([
        ingestLocalPayload(payloads[order[0]]),
        ingestLocalPayload(payloads[order[1]]),
      ])
      assert.equal(r1.ok, true)
      assert.equal(r2.ok, true)
      assert.equal(r1.accepted, 1)
      assert.equal(r2.accepted, 1)

      const db = await readLocalDb()
      assert.equal(db.notesBySlug.keep, 'note')
      assert.equal(db.snapshots.length, 3)
      assert.ok(db.snapshots.some(s => s.platform === 'wechat' && s.platformArticleId === '100'))
      assert.ok(db.snapshots.some(s => s.platform === 'wechat' && s.platformArticleId === '200'))
      assert.ok(db.snapshots.some(s => s.platform === 'x' && s.platformArticleId === '300'))
      assert.equal(db.syncLogs.length, 2)
      assert.deepEqual(new Set(db.syncLogs.map(l => l.platform)), new Set(['wechat', 'x']))
    }

    // Verify overview dual sync dispatches sequentially (SYNC_NOW finishes before SYNC_X starts)
    const events = []
    globalThis.chrome = {
      permissions: { contains: async () => true },
      runtime: {
        sendMessage: async ({ type }) => {
          events.push(`start:${type}`)
          await new Promise(r => setTimeout(r, 10))
          events.push(`end:${type}`)
          return { ok: true }
        },
      },
    }
    const dual = await source.sync('overview', true)
    assert.equal(dual.refresh, true)
    assert.deepEqual(events, ['start:SYNC_NOW', 'end:SYNC_NOW', 'start:SYNC_X', 'end:SYNC_X'])

    // Verify WeChat-only sync never triggers X
    events.length = 0
    await source.sync('overview', false)
    assert.deepEqual(events, ['start:SYNC_NOW', 'end:SYNC_NOW'])
  })

  it('#6 handles malformed revenueByPlatform.total30d without crashing or leaking objects', async () => {
    const { emptyDb } = await import('../extension/local-store.js')
    const { summarizeDashboard } = await import('../extension/dashboard-summary.js')

    for (const bad of [{ unexpected: 1 }, null, undefined, Number.NaN, 'invalid', []]) {
      const db = emptyDb()
      db.revenueByPlatform.wechat = { enabled: true, total30d: bad, exposureCount: 120 }
      db.audienceByPlatform.wechat = { totalFollowers: 500, netGain30d: { unexpected: 2 } }
      const summary = summarizeDashboard(db, 'wechat')
      assert.equal(summary.kpi.totalRevenue, 0)
      assert.equal(summary.revenue.total30d, 0)
      assert.equal(summary.revenue.exposureCount, 120)
      assert.equal(summary.kpi.totalFollowers, 0)
      assert.doesNotMatch(JSON.stringify(summary), /unexpected/)
    }

    const validDb = emptyDb()
    validDb.revenueByPlatform.wechat = { enabled: true, total30d: 12.345, exposureCount: 99 }
    const valid = summarizeDashboard(validDb, 'wechat')
    assert.equal(valid.kpi.totalRevenue, 12.35)
    assert.equal(valid.revenue.total30d, 12.345)
  })

  it('#7 captures sync platform before await so mid-sync tab switch cannot fake X access', async () => {
    const ui = readFileSync(join(extensionDir, 'dashboard.js'), 'utf8')
    const match = ui.match(/btnSyncNow\?\.addEventListener\('click', async \(\) => \{[\s\S]*?\n\}\)/)
    assert.ok(match, 'btnSyncNow click handler must exist')

    let resolveSync
    const state = { platform: 'wechat', hasXAccess: false }
    let xAccessGranted = false
    const syncScope = {
      hidden: true,
      classList: { toggle: (cls, force) => { if (cls === 'hidden') syncScope.hidden = Boolean(force) } },
    }
    const includeX = { checked: false }
    const btnSyncNow = { disabled: false, textContent: '立即同步' }
    const t = zh => zh
    const $ = sel => (sel === '#syncScope' ? syncScope : sel === '#includeX' ? includeX : null)
    const source = {
      hasXAccess: async () => xAccessGranted,
      sync: () => new Promise(resolve => { resolveSync = resolve }),
    }
    const fetchDashboard = async () => {}
    const alert = () => {}

    const register = new Function('btnSyncNow', 'state', '$', 't', 'source', 'fetchDashboard', 'alert', `
      let handler;
      const fakeBtn = {
        get disabled() { return btnSyncNow.disabled },
        set disabled(v) { btnSyncNow.disabled = v },
        get textContent() { return btnSyncNow.textContent },
        set textContent(v) { btnSyncNow.textContent = v },
        addEventListener: (_e, fn) => { handler = fn },
      };
      ${match[0].replaceAll('btnSyncNow', 'fakeBtn')}
      return handler;
    `)
    const handler = register(btnSyncNow, state, $, t, source, fetchDashboard, alert)

    // Case 1: Start sync on WeChat with X unauthorized, switch to X before completion, then switch to overview
    const pendingWechat = handler()
    state.platform = 'x'
    resolveSync({ refresh: true })
    await pendingWechat
    state.platform = 'overview'
    syncScope.classList.toggle('hidden', state.platform !== 'overview' || !state.hasXAccess)
    assert.equal(state.hasXAccess, false)
    assert.equal(syncScope.hidden, true)

    // Case 2: Start sync on X when actually authorized, then switch to overview -> #syncScope becomes visible
    xAccessGranted = true
    state.platform = 'x'
    const pendingX = handler()
    state.platform = 'overview'
    resolveSync({ refresh: true })
    await pendingX
    assert.equal(state.hasXAccess, true)
    assert.equal(syncScope.hidden, false)
    assert.equal(includeX.checked, false)
  })

  it('#8 serializes cross-instance ingestLocalPayload and saveLocalNote and routes dashboard writes to background', async t => {
    const storeA = await import('../extension/local-store.js?instance=a')
    const storeB = await import('../extension/local-store.js?instance=b')
    const { source } = await import('../extension/dashboard-source.js')

    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
      if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
      else delete globalThis.navigator
    })

    // Simulate Web Locks API shared across realms/module instances
    const lockChains = new Map()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          request: (name, fn) => {
            const prev = lockChains.get(name) || Promise.resolve()
            const next = prev.then(fn, fn)
            lockChains.set(name, next.catch(() => {}))
            return next
          },
        },
      },
    })

    for (const order of [['sync', 'note'], ['note', 'sync']]) {
      let backing = storeA.emptyDb()
      backing.snapshots = [{
        id: 'hist_1',
        capturedAt: '2026-01-01T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '10',
        articleSlug: 'ext:wechat:10',
        title: 'History',
        publishedAt: '2026-01-01',
        url: '',
        metrics: { views: 10 },
      }]
      backing.notesBySlug = { 'ext:wechat:10': 'old note' }

      globalThis.chrome = {
        storage: {
          local: {
            get: async () => {
              const snap = structuredClone(backing)
              await new Promise(r => setTimeout(r, 15))
              return { c7sDb: snap }
            },
            set: async obj => {
              backing = structuredClone(obj.c7sDb)
            },
          },
        },
      }

      const ops = {
        sync: () => storeA.ingestLocalPayload({
          platform: 'wechat',
          capturedAt: '2026-01-02T00:00:00.000Z',
          items: [{ platformArticleId: '20', title: 'New Synced', views: 50 }],
        }),
        note: () => storeB.saveLocalNote({
          articleSlug: 'ext:wechat:10',
          note: 'updated note',
        }),
      }

      const [r1, r2] = await Promise.all([ops[order[0]](), ops[order[1]]()])
      assert.equal(r1.ok, true)
      assert.equal(r2.ok, true)

      const finalDb = await storeA.readLocalDb()
      assert.equal(finalDb.snapshots.length, 2)
      assert.ok(finalDb.snapshots.some(s => s.platformArticleId === '10'))
      assert.ok(finalDb.snapshots.some(s => s.platformArticleId === '20'))
      assert.equal(finalDb.syncLogs.length, 1)
      assert.equal(finalDb.notesBySlug['ext:wechat:10'], 'updated note')
    }

    // Verify dashboard-source routes saveNote & importData through background and surfaces import conflicts
    const sent = []
    globalThis.chrome = {
      runtime: {
        sendMessage: async msg => {
          sent.push(msg)
          if (msg.type === 'IMPORT_BACKUP') {
            return { ok: false, conflict: true, message: '正在同步数据，请等待同步完成后再导入备份。' }
          }
          return { ok: true, articleSlug: msg.articleSlug, note: msg.note }
        },
      },
    }
    const saved = await source.saveNote({ articleSlug: 'ext:wechat:10', note: 'via bg' })
    assert.equal(saved.ok, true)
    assert.equal(sent[0].type, 'SAVE_NOTE')
    assert.equal(sent[0].articleSlug, 'ext:wechat:10')
    await assert.rejects(
      () => source.importData({ snapshots: [] }),
      /正在同步数据/
    )
    assert.equal(sent[1].type, 'IMPORT_BACKUP')

    // Verify background single-writer wiring and sync conflict guard
    const bg = readFileSync(join(extensionDir, 'background.js'), 'utf8')
    assert.match(bg, /msg\?\.type === 'SAVE_NOTE'/)
    assert.match(bg, /msg\?\.type === 'IMPORT_BACKUP'/)
    assert.match(bg, /if \(activeSyncs > 0\)/)
    const ds = readFileSync(join(extensionDir, 'dashboard-source.js'), 'utf8')
    assert.doesNotMatch(ds, /saveLocalNote|importLocalDbBackup/)
  })

  it('keeps wechat_note isolated from wechat articles and shares demographics without double counting', async () => {
    const { emptyDb } = await import('../extension/local-store.js')
    const { PLATFORM_LABELS, summarizeDashboard } = await import('../extension/dashboard-summary.js')
    assert.equal(PLATFORM_LABELS.wechat_note, '微信贴图号')

    const db = emptyDb()
    db.audienceByPlatform.wechat = { totalFollowers: 1200, netGain30d: 85, genders: [{ label: '男', value: 60 }] }
    db.revenueByPlatform.wechat = { enabled: true, total30d: 99.5, daily: [] }
    db.snapshots = [
      {
        id: 'wx_1',
        capturedAt: '2026-12-20T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '101',
        articleSlug: 'ext:wechat:101',
        title: '长文',
        publishedAt: '2026-12-19',
        url: '',
        metrics: { views: 500, likes: 20, completionRate: 0.6 },
      },
      {
        id: 'note_1',
        capturedAt: '2026-12-20T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat_note',
        platformArticleId: '202',
        articleSlug: 'ext:wechat_note:202',
        title: '贴图',
        publishedAt: '2026-12-20',
        url: '',
        metrics: { views: 300, likes: 40, comments: 5, shares: 10 },
      },
    ]

    const wx = summarizeDashboard(db, 'wechat')
    const note = summarizeDashboard(db, 'wechat_note')
    assert.equal(wx.kpi.articleCount, 1)
    assert.equal(wx.kpi.totalViews, 500)
    assert.equal(wx.kpi.totalRevenue, 99.5)
    assert.equal(note.kpi.articleCount, 1)
    assert.equal(note.kpi.totalViews, 300)
    assert.equal(note.kpi.totalInteractions, 55)
    assert.equal(note.kpi.totalRevenue, 0)
    assert.equal(note.kpi.totalFollowers, 0)
    assert.equal(note.revenue, null)
    assert.equal(note.audience.sharedWith, 'wechat')
    assert.equal(note.audience.totalFollowers, 1200)

    const bg = readFileSync(join(extensionDir, 'background.js'), 'utf8')
    assert.match(bg, /type=101_1_102_103/)
    assert.match(bg, /platform:\s*'wechat_note'/)
    assert.match(bg, /Number\(i\.itemShowType\) === 8/)

    const html = readFileSync(join(extensionDir, 'dashboard.html'), 'utf8')
    assert.match(html, /id="wechatSubTabs"/)
    assert.match(html, /data-subplatform="wechat_note"/)
    assert.match(html, /data-subplatform="wechat_channels"/)
  })

  it('parses WeChat Channels posts/audience and keeps optional host permission', async () => {
    const { parseChannelsPostList, parseChannelsAudience } = await import('../extension/channels-adapter.js')
    const { PLATFORM_LABELS, summarizeDashboard } = await import('../extension/dashboard-summary.js')
    const { emptyDb } = await import('../extension/local-store.js')

    assert.equal(PLATFORM_LABELS.wechat_channels, '微信视频号')
    const items = parseChannelsPostList({
      errCode: 0,
      data: {
        list: [{
          objectId: '1488001122',
          createTime: 1793404800,
          readCount: 1200,
          likeCount: 35,
          commentCount: 6,
          forwardCount: 18,
          favCount: 22,
          desc: {
            shortTitle: [{ shortTitle: '一条实测视频' }],
            description: '详细描述文本',
            media: [{ videoPlayLen: 42 }],
          },
        }],
      },
    })
    assert.equal(items.length, 1)
    assert.equal(items[0].platformArticleId, '1488001122')
    assert.equal(items[0].title, '一条实测视频')
    assert.equal(items[0].views, 1200)
    assert.equal(items[0].likes, 35)
    assert.equal(items[0].shares, 18)
    assert.equal(items[0].bookmarks, 22)
    assert.equal(items[0].postType, 'video')

    const audience = parseChannelsAudience(
      { errCode: 0, data: { fansNum: '86' } },
      { errCode: 0, data: { netAdd: [2, -1, 5] } },
    )
    assert.equal(audience.totalFollowers, 86)
    assert.equal(audience.netGain30d, 6)

    const db = emptyDb()
    db.audienceByPlatform.wechat_channels = audience
    db.snapshots = [{
      id: 'ch_1',
      capturedAt: '2026-12-20T00:00:00.000Z',
      source: 'extension',
      platform: 'wechat_channels',
      platformArticleId: items[0].platformArticleId,
      articleSlug: `ext:wechat_channels:${items[0].platformArticleId}`,
      title: items[0].title,
      publishedAt: items[0].publishedAt,
      url: '',
      metrics: items[0],
    }]
    const summary = summarizeDashboard(db, 'wechat_channels')
    assert.equal(summary.kpi.articleCount, 1)
    assert.equal(summary.kpi.totalViews, 1200)
    assert.equal(summary.audience.totalFollowers, 86)

    const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'))
    assert.ok(!manifest.host_permissions.includes('https://channels.weixin.qq.com/*'))
    assert.ok(manifest.optional_host_permissions.includes('https://channels.weixin.qq.com/*'))
  })

  it('#10-#13 fixes web allowlist, legacy note migration, channels pagination, and audience preservation', async t => {
    const { answerDashboard, demoPlatform } = await import('../extension/demo-handoff.js')
    const { emptyDb, migrateLegacyNotesToPlatform, readLocalDb, ingestLocalPayload } = await import('../extension/local-store.js')
    const { parseChannelsAudience, syncChannels } = await import('../extension/channels-adapter.js')

    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    const prevFetch = globalThis.fetch
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
      globalThis.fetch = prevFetch
    })

    // #10: demoPlatform and answerDashboard accept wechat_note and wechat_channels
    assert.equal(demoPlatform('https://eidooc.com/c7s/#c7s-sync-wechat_note-123'), 'wechat_note')
    assert.equal(demoPlatform('https://eidooc.com/c7s/#c7s-sync-wechat_channels-456'), 'wechat_channels')
    const origin = 'https://eidooc.com'
    const url = origin + '/c7s/'
    const sender = { origin, url, frameId: 0, tab: { url } }
    let backing = emptyDb()
    backing.snapshots = [
      { id: 'n1', capturedAt: '2026-12-20T00:00:00.000Z', source: 'extension', platform: 'wechat', platformArticleId: '888', articleSlug: 'ext:wechat:888', title: 'Old Note', publishedAt: '2026-12-19', url: '', metrics: { views: 30 } },
      { id: 'c1', capturedAt: '2026-12-20T00:00:00.000Z', source: 'extension', platform: 'wechat_channels', platformArticleId: '999', articleSlug: 'ext:wechat_channels:999', title: 'Video 1', publishedAt: '2026-12-19', url: '', metrics: { views: 100 } },
    ]
    backing.notesBySlug = { 'ext:wechat:888': 'my note' }
    backing.audienceByPlatform.wechat_channels = { totalFollowers: 50, netGain30d: 4, genders: [], ages: [], provinces: [] }

    globalThis.chrome = {
      storage: {
        local: {
          get: async key => {
            if (typeof key === 'string' && key.startsWith('c7sView:')) return { [key]: true }
            return { c7sDb: structuredClone(backing) }
          },
          set: async obj => {
            if (obj.c7sDb) backing = structuredClone(obj.c7sDb)
          },
        },
      },
      runtime: { sendMessage: async () => ({ ok: true }) },
    }

    // #11: migrating legacy note rewrites platform, slug, and note key idempotently
    const mig = await migrateLegacyNotesToPlatform(['888'])
    assert.equal(mig.migrated, 1)
    const afterMig = await readLocalDb()
    assert.equal(afterMig.snapshots.find(s => s.platformArticleId === '888').platform, 'wechat_note')
    assert.equal(afterMig.snapshots.find(s => s.platformArticleId === '888').articleSlug, 'ext:wechat_note:888')
    assert.equal(afterMig.notesBySlug['ext:wechat_note:888'], 'my note')
    assert.equal(afterMig.notesBySlug['ext:wechat:888'], undefined)
    assert.equal((await migrateLegacyNotesToPlatform(['888'])).migrated, 0)

    // #10: answerDashboard returns summaries for both wechat_note and wechat_channels
    const noteView = await answerDashboard({ type: 'C7S_VIEW', platform: 'wechat_note' }, sender)
    const chView = await answerDashboard({ type: 'C7S_VIEW', platform: 'wechat_channels' }, sender)
    assert.equal(noteView.platform, 'wechat_note')
    assert.equal(noteView.kpi.totalViews, 30)
    assert.equal(chView.platform, 'wechat_channels')
    assert.equal(chView.kpi.totalViews, 100)

    // #13: failed audience endpoints return null and preserve prior followers
    assert.equal(parseChannelsAudience(null, null), null)
    assert.equal(parseChannelsAudience({ errCode: -1 }, { errCode: 0, data: { netAdd: [5] } }), null)

    // #12 + #13: syncChannels paginates, reports truncation, and preserves prior followers on audience error
    const pages = []
    globalThis.fetch = async (reqUrl, opts) => {
      const body = JSON.parse(opts?.body || '{}')
      if (reqUrl.includes('/post/post_list')) {
        pages.push(body.currentPage)
        return Response.json({
          errCode: 0,
          data: {
            totalCount: 5,
            list: [
              { objectId: `v_${body.currentPage}_a`, createTime: 1793404800, readCount: 10, desc: { description: 'A' } },
              { objectId: `v_${body.currentPage}_b`, createTime: 1793404800, readCount: 20, desc: { description: 'B' } },
            ],
          },
        })
      }
      throw new Error('stats offline')
    }
    const syncRes = await syncChannels('extension', { pageSize: 2, maxPages: 2 })
    assert.equal(syncRes.ok, true)
    assert.deepEqual(pages, [1, 2])
    assert.equal(syncRes.accepted, 4)
    assert.equal(syncRes.truncated, true)
    assert.equal(syncRes.audienceUpdated, false)
    assert.match(syncRes.message, /保留上次记录/)
    assert.match(syncRes.message, /4\/5/)

    const finalDb = await readLocalDb()
    assert.equal(finalDb.audienceByPlatform.wechat_channels.totalFollowers, 50)
    assert.equal(finalDb.audienceByPlatform.wechat_channels.netGain30d, 4)

    // Partial audience update keeps prior netGain30d when trend fails
    await ingestLocalPayload({
      platform: 'wechat_channels',
      capturedAt: '2026-12-20T01:00:00.000Z',
      items: [],
      audience: parseChannelsAudience({ errCode: 0, data: { fansNum: '62' } }, null),
    })
    const partialDb = await readLocalDb()
    assert.equal(partialDb.audienceByPlatform.wechat_channels.totalFollowers, 62)
    assert.equal(partialDb.audienceByPlatform.wechat_channels.netGain30d, 4)

    // #10: connect.js names include wechat_note and wechat_channels
    const connectSrc = readFileSync(join(extensionDir, 'connect.js'), 'utf8')
    assert.match(connectSrc, /wechat_note:\s*'贴图号'/)
    assert.match(connectSrc, /wechat_channels:\s*'视频号'/)
  })

  it('#16-#18 supports mirror platforms + legacy migration, surfaces partial sync messages, and validates fansNum', async t => {
    const { parseChannelsAudience } = await import('../extension/channels-adapter.js')
    const { source } = await import('../extension/dashboard-source.js')

    // #18: missing/null/empty/object/invalid fansNum return null, while valid 0 and '0' are accepted
    for (const bad of [undefined, null, '', '   ', {}, [], 'NaN', -1]) {
      assert.equal(parseChannelsAudience({ errCode: 0, data: { fansNum: bad } }, null), null)
    }
    assert.equal(parseChannelsAudience({ errCode: 0, data: {} }, null), null)
    assert.equal(parseChannelsAudience({ errCode: 0, data: { fansNum: 0 } }, null).totalFollowers, 0)
    assert.equal(parseChannelsAudience({ errCode: 0, data: { fansNum: '0' } }, null).totalFollowers, 0)

    // #16: AnalyticsStore accepts wechat_note & wechat_channels and migrates legacy wechat note snapshots
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-mirror-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const store = new AnalyticsStore({ articlesDir: tmpDir, dataFile: join(tmpDir, 'metrics.json') })
    store.ingest({
      platform: 'wechat',
      capturedAt: '2026-12-19T00:00:00.000Z',
      items: [{ platformArticleId: '777', title: 'Legacy Note', views: 25 }],
    })
    store.saveNote({ articleSlug: 'ext:wechat:777', note: 'mirror note' })
    store.ingest({
      platform: 'wechat_note',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [{ platformArticleId: '777', title: 'Legacy Note', views: 40 }],
    })
    store.ingest({
      platform: 'wechat_channels',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [{ platformArticleId: 'ch_1', title: 'Mirror Video', views: 120 }],
      audience: { totalFollowers: 15, netGain30d: 3 },
    })
    const db = store.readDb()
    assert.equal(db.snapshots.filter(s => s.platform === 'wechat' && s.platformArticleId === '777').length, 0)
    assert.equal(db.snapshots.filter(s => s.platform === 'wechat_note' && s.platformArticleId === '777').length, 2)
    assert.equal(db.notesBySlug['ext:wechat_note:777'], 'mirror note')
    assert.equal(db.snapshots.filter(s => s.platform === 'wechat_channels').length, 1)

    // #17: dashboard-source preserves partial/truncation warning messages when result.ok is true
    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
    })
    globalThis.chrome = {
      permissions: { contains: async () => true },
      runtime: {
        sendMessage: async () => ({ ok: true, truncated: true, message: '仅同步前 20 条，粉丝数据未更新' }),
      },
    }
    const partial = await source.sync('wechat_channels')
    assert.equal(partial.refresh, true)
    assert.equal(partial.message, '仅同步前 20 条，粉丝数据未更新')

    globalThis.chrome.runtime.sendMessage = async () => ({ ok: true, truncated: false, audienceUpdated: true, message: 'ok' })
    const clean = await source.sync('wechat_channels')
    assert.equal(clean.refresh, true)
    assert.equal(clean.message, '')
  })

  it('#19-#20 MCP supports note/channels platforms and syncChannels flags truncated on page 2 failure', async t => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-mcp-platforms-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const dataFile = join(tmpDir, 'metrics.json')
    const store = new AnalyticsStore({ articlesDir: tmpDir, dataFile })
    store.ingest({
      platform: 'wechat_channels',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [{ platformArticleId: 'v1', title: 'Channel Video', views: 555 }],
      audience: { totalFollowers: 21, netGain30d: 3 },
    })
    store.ingest({
      platform: 'wechat_note',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [{ platformArticleId: 'n1', title: 'Image Note', views: 333 }],
    })

    // #19: real MCP subprocess returns wechat_channels & wechat_note separately and exposes full platform enum
    const { code, stdout } = await runMcpRequests(dataFile, tmpDir, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_account_overview', arguments: { platform: 'wechat_channels' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_articles', arguments: { platform: 'wechat_note' } } },
    ])
    assert.equal(code, 0)
    const lines = stdout.trim().split('\n').map(l => JSON.parse(l))
    const listTool = lines.find(l => l.id === 2).result.tools.find(tool => tool.name === 'get_account_overview')
    assert.deepEqual(listTool.inputSchema.properties.platform.enum, ['wechat', 'wechat_note', 'wechat_channels', 'x'])
    const chOverview = JSON.parse(lines.find(l => l.id === 3).result.content[0].text)
    assert.equal(chOverview.platform, 'wechat_channels')
    assert.equal(chOverview.scopedArticleMetrics.totalViews, 555)
    const noteList = JSON.parse(lines.find(l => l.id === 4).result.content[0].text)
    assert.equal(noteList.platform, 'wechat_note')
    assert.equal(noteList.articles[0].title, 'Image Note')

    // #20: full page 1 with no totalCount and failing page 2 must flag truncated: true
    const { syncChannels } = await import('../extension/channels-adapter.js')
    const { emptyDb } = await import('../extension/local-store.js')
    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    const prevFetch = globalThis.fetch
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
      globalThis.fetch = prevFetch
    })
    let backing = emptyDb()
    globalThis.chrome = {
      storage: {
        local: {
          get: async () => ({ c7sDb: structuredClone(backing) }),
          set: async obj => { if (obj.c7sDb) backing = structuredClone(obj.c7sDb) },
        },
      },
      runtime: { sendMessage: async () => ({ ok: true }) },
    }
    globalThis.fetch = async (reqUrl, opts) => {
      const body = JSON.parse(opts?.body || '{}')
      if (reqUrl.includes('/post/post_list')) {
        if (body.currentPage === 1) {
          return Response.json({
            errCode: 0,
            data: {
              list: [
                { objectId: 'p1a', createTime: 1793404800, readCount: 10, desc: { description: 'A' } },
                { objectId: 'p1b', createTime: 1793404800, readCount: 20, desc: { description: 'B' } },
              ],
            },
          })
        }
        return Response.json({ errCode: -1, errMsg: 'page 2 failed' })
      }
      return Response.json({ errCode: 0, data: { fansNum: '10' } })
    }
    const res = await syncChannels('extension', { pageSize: 2, maxPages: 5 })
    assert.equal(res.ok, true)
    assert.equal(res.accepted, 2)
    assert.equal(res.truncated, true)
    assert.match(res.message, /仍有更早视频未拉取/)
  })

  it('#15 popup opens web dashboard on fresh install and after revoke while keeping offline backup', async () => {
    const popupHtml = readFileSync(join(extensionDir, 'popup.html'), 'utf8')
    const popupJs = readFileSync(join(extensionDir, 'popup.js'), 'utf8')
    const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'))

    assert.match(popupHtml, /id="btnOpenDashboard"[^>]*>打开网页看板</)
    assert.match(popupHtml, /id="openOffline"[^>]*>本地备注与备份</)
    assert.doesNotMatch(popupHtml, /id="openOffline"[^>]*hidden/)
    assert.match(popupJs, /defaultWebOrigin\(\)/)
    assert.match(popupJs, /authorizedOrigin \? dashUrl \+ '#c7s-ready-' \+ chrome\.runtime\.id : dashUrl/)

    // Execute the popup click logic against fresh install, authorized, and revoked states
    const matchOrigin = popupJs.match(/function defaultWebOrigin\(\) \{[\s\S]*?\n\}/)
    const matchUrl = popupJs.match(/function dashboardUrlForOrigin\(origin\) \{[\s\S]*?\n\}/)
    assert.ok(matchOrigin && matchUrl)
    const helpers = new Function('manifest', 'chrome', `${matchOrigin[0]}\n${matchUrl[0]}\nreturn { defaultWebOrigin, dashboardUrlForOrigin }`)
    const { defaultWebOrigin, dashboardUrlForOrigin } = helpers(manifest, {
      runtime: { getURL: p => `chrome-extension://id/${p}` },
    })
    assert.equal(defaultWebOrigin(), 'https://eidooc.com')
    assert.equal(dashboardUrlForOrigin(defaultWebOrigin()), 'https://eidooc.com/c7s/')
    assert.equal(dashboardUrlForOrigin(null), 'chrome-extension://id/dashboard.html')

    const readmeZh = readFileSync(join(repoRoot, 'README_ZH.md'), 'utf8')
    assert.match(readmeZh, /打开网页看板/)
    assert.match(readmeZh, /本地备注与备份/)
  })

  it('#22-#23 thins chart x-axis labels + matches Channels empty copy, and rejects invalid MCP platform', async t => {
    // #23: real MCP subprocess validates omitted, 4 valid platforms, and invalid explicit platforms across all 6 tools
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-mcp-invalid-platform-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const dataFile = join(tmpDir, 'metrics.json')
    const validPlatforms = ['wechat', 'wechat_note', 'wechat_channels', 'x']
    const platformTools = [
      'get_account_overview',
      'list_articles',
      'get_quadrant_breakdown',
      'get_recent_movers',
      'compare_groups',
      'get_article_detail',
    ]
    const invalidValues = ['wechat_channel', '', null]

    let nextId = 1
    const requests = [
      { jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } },
    ]
    const omittedId = nextId++
    requests.push({ jsonrpc: '2.0', id: omittedId, method: 'tools/call', params: { name: 'get_account_overview', arguments: {} } })
    const validIds = validPlatforms.map((platform) => {
      const id = nextId++
      requests.push({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_account_overview', arguments: { platform } } })
      return { id, platform }
    })
    const invalidIds = []
    for (const tool of platformTools) {
      for (const bad of invalidValues) {
        const id = nextId++
        const extra = tool === 'compare_groups'
          ? { groupAKeywords: ['a'], groupBKeywords: ['b'] }
          : (tool === 'get_article_detail' ? { query: 'x' } : {})
        requests.push({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: { ...extra, platform: bad } } })
        invalidIds.push({ id, tool, bad })
      }
    }

    const { code, stdout } = await runMcpRequests(dataFile, tmpDir, requests)
    assert.equal(code, 0)
    const byId = new Map(stdout.trim().split('\n').map(l => JSON.parse(l)).map(msg => [msg.id, msg]))

    const omitted = byId.get(omittedId)
    assert.equal(omitted.error, undefined)
    assert.equal(JSON.parse(omitted.result.content[0].text).platform, 'wechat')

    for (const { id, platform } of validIds) {
      const res = byId.get(id)
      assert.equal(res.error, undefined, `expected ${platform} to succeed`)
      assert.equal(JSON.parse(res.result.content[0].text).platform, platform)
    }

    for (const { id, tool, bad } of invalidIds) {
      const res = byId.get(id)
      assert.equal(res.result, undefined, `expected ${tool}(platform=${JSON.stringify(bad)}) to have no result`)
      assert.ok(res.error, `expected ${tool}(platform=${JSON.stringify(bad)}) to return an error`)
      assert.match(res.error.message, /Invalid platform/)
    }

    // #22: SVG x-axis thinning avoids collisions on 7/14/30-day series and Channels empty copy matches checkbox
    const ui = readFileSync(join(extensionDir, 'dashboard.js'), 'utf8')
    assert.match(ui, /const step = Math\.max\(1, Math\.ceil\(daily\.length \/ 7\)\)/)
    assert.match(ui, /const step = Math\.max\(1, Math\.ceil\(series\.length \/ 7\)\)/)
    assert.match(ui, /没有匹配的视频（可切换时间范围或取消勾选「隐藏 0 播放」）/)

    for (const len of [7, 14, 30]) {
      const step = Math.max(1, Math.ceil(len / 7))
      const shown = []
      for (let i = 0; i < len; i++) {
        const isLast = i === len - 1
        if (!isLast && (i % step !== 0 || (len - 1 - i) < step)) continue
        shown.push(i)
      }
      assert.ok(shown.length <= 8, `len=${len} rendered too many labels: ${shown.length}`)
      assert.equal(shown[shown.length - 1], len - 1)
      if (shown.length >= 2) {
        assert.ok(shown[shown.length - 1] - shown[shown.length - 2] >= step, `len=${len} last two labels collide`)
      }
    }
  })

  it('#38 migrates legacy wechat bindings to wechat_note and avoids splitting snapshots in both stores', async t => {
    const {
      emptyDb,
      getLocalDashboardSummary,
      ingestLocalPayload,
      migrateLegacyNotesToPlatform,
      readLocalDb,
    } = await import('../extension/local-store.js')

    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
    })

    // --- Extension local-store.js ---
    let backing = emptyDb()
    backing.bindings = {
      'wechat:123': 'custom-note-slug',
      'wechat:456': 'old-slug',
      'wechat_note:456': 'new-slug',
    }
    backing.notesBySlug = {
      'custom-note-slug': 'keep me',
      'old-slug': 'conflict note',
    }
    backing.snapshots = [
      {
        id: 'wx_123',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '123',
        articleSlug: 'custom-note-slug',
        title: 'Bound Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 20 },
      },
      {
        id: 'wx_456',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '456',
        articleSlug: 'old-slug',
        title: 'Conflict Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 30 },
      },
    ]

    globalThis.chrome = {
      storage: {
        local: {
          get: async () => ({ c7sDb: structuredClone(backing) }),
          set: async obj => {
            if (obj.c7sDb) backing = structuredClone(obj.c7sDb)
          },
        },
      },
    }

    const mig1 = await migrateLegacyNotesToPlatform(['123', '456'])
    assert.equal(mig1.migrated, 2)
    await ingestLocalPayload({
      platform: 'wechat_note',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [
        { platformArticleId: '123', title: 'Bound Note', views: 55 },
        { platformArticleId: '456', title: 'Conflict Note', views: 75 },
      ],
    })

    const extDb = await readLocalDb()
    assert.equal(extDb.bindings['wechat:123'], undefined)
    assert.equal(extDb.bindings['wechat_note:123'], 'custom-note-slug')
    assert.equal(extDb.bindings['wechat:456'], undefined)
    assert.equal(extDb.bindings['wechat_note:456'], 'new-slug')
    assert.equal(extDb.notesBySlug['custom-note-slug'], 'keep me')
    assert.equal(extDb.notesBySlug['new-slug'], 'conflict note')
    assert.equal(extDb.notesBySlug['old-slug'], undefined)
    assert.ok(extDb.snapshots.filter(s => s.platformArticleId === '123').every(s => s.platform === 'wechat_note' && s.articleSlug === 'custom-note-slug'))
    assert.ok(extDb.snapshots.filter(s => s.platformArticleId === '456').every(s => s.platform === 'wechat_note' && s.articleSlug === 'new-slug'))

    const extNoteSummary = await getLocalDashboardSummary({ platform: 'wechat_note' })
    assert.equal(extNoteSummary.kpi.articleCount, 2)
    assert.equal(extNoteSummary.articles.find(a => a.slug === 'custom-note-slug').totals.views, 55)
    assert.equal(extNoteSummary.articles.find(a => a.slug === 'custom-note-slug').note, 'keep me')
    assert.equal(extNoteSummary.articles.find(a => a.slug === 'new-slug').totals.views, 75)
    assert.equal(extNoteSummary.articles.find(a => a.slug === 'new-slug').note, 'conflict note')

    // Idempotency: repeated migration and sync do not split or lose notes
    const mig2 = await migrateLegacyNotesToPlatform(['123', '456'])
    assert.equal(mig2.migrated, 0)
    await ingestLocalPayload({
      platform: 'wechat_note',
      capturedAt: '2026-12-21T00:00:00.000Z',
      items: [{ platformArticleId: '123', title: 'Bound Note', views: 90 }],
    })
    const extSummary2 = await getLocalDashboardSummary({ platform: 'wechat_note' })
    assert.equal(extSummary2.kpi.articleCount, 2)
    assert.equal(extSummary2.articles.find(a => a.slug === 'custom-note-slug').totals.views, 90)
    assert.equal(extSummary2.articles.find(a => a.slug === 'custom-note-slug').note, 'keep me')

    // --- Mirror server/store.mjs ---
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-issue-38-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const store = new AnalyticsStore({ articlesDir: tmpDir, dataFile: join(tmpDir, 'metrics.json') })
    const initial = store.readDb()
    initial.bindings = {
      'wechat:123': 'custom-note-slug',
      'wechat:456': 'old-slug',
      'wechat_note:456': 'new-slug',
    }
    initial.notesBySlug = {
      'custom-note-slug': 'keep me',
      'old-slug': 'conflict note',
    }
    initial.snapshots = [
      {
        id: 'wx_123',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '123',
        articleSlug: 'custom-note-slug',
        title: 'Bound Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 20 },
      },
      {
        id: 'wx_456',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '456',
        articleSlug: 'old-slug',
        title: 'Conflict Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 30 },
      },
    ]
    store.writeDb(initial)

    store.ingest({
      platform: 'wechat_note',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [
        { platformArticleId: '123', title: 'Bound Note', views: 55 },
        { platformArticleId: '456', title: 'Conflict Note', views: 75 },
      ],
    })
    store.ingest({
      platform: 'wechat_note',
      capturedAt: '2026-12-21T00:00:00.000Z',
      items: [{ platformArticleId: '123', title: 'Bound Note', views: 90 }],
    })

    const mirrorDb = store.readDb()
    assert.equal(mirrorDb.bindings['wechat:123'], undefined)
    assert.equal(mirrorDb.bindings['wechat_note:123'], 'custom-note-slug')
    assert.equal(mirrorDb.bindings['wechat:456'], undefined)
    assert.equal(mirrorDb.bindings['wechat_note:456'], 'new-slug')
    assert.equal(mirrorDb.notesBySlug['custom-note-slug'], 'keep me')
    assert.equal(mirrorDb.notesBySlug['new-slug'], 'conflict note')
    assert.equal(mirrorDb.notesBySlug['old-slug'], undefined)
    assert.ok(mirrorDb.snapshots.filter(s => s.platformArticleId === '123').every(s => s.platform === 'wechat_note' && s.articleSlug === 'custom-note-slug'))
    assert.ok(mirrorDb.snapshots.filter(s => s.platformArticleId === '456').every(s => s.platform === 'wechat_note' && s.articleSlug === 'new-slug'))

    const mirrorSummary = store.getDashboardSummary({ platform: 'wechat_note' })
    assert.equal(mirrorSummary.kpi.articleCount, 2)
    assert.equal(mirrorSummary.articles.find(a => a.slug === 'custom-note-slug').totals.views, 90)
    assert.equal(mirrorSummary.articles.find(a => a.slug === 'custom-note-slug').note, 'keep me')
    assert.equal(mirrorSummary.articles.find(a => a.slug === 'new-slug').totals.views, 75)
    assert.equal(mirrorSummary.articles.find(a => a.slug === 'new-slug').note, 'conflict note')
  })

  it('#39 keeps old slug note when shared by another snapshot/binding and preserves both notes on conflict', async t => {
    const {
      emptyDb,
      migrateLegacyNotesToPlatform,
      readLocalDb,
    } = await import('../extension/local-store.js')

    const prevChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    t.after(() => {
      if (prevChrome) Object.defineProperty(globalThis, 'chrome', prevChrome)
      else delete globalThis.chrome
    })

    // --- Extension local-store.js ---
    let backing = emptyDb()
    backing.bindings = {
      'wechat:900': 'shared-article',
      'wechat_note:123': 'other-note',
      'wechat_note:789': 'conflict-target',
    }
    backing.notesBySlug = {
      'shared-article': 'shared note',
      'conflict-source': 'source note',
      'conflict-target': 'target note',
    }
    backing.snapshots = [
      {
        id: 'wx_long',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '900',
        articleSlug: 'shared-article',
        title: 'Long Article',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 200 },
      },
      {
        id: 'wx_note_shared',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '123',
        articleSlug: 'shared-article',
        title: 'Shared Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 50 },
      },
      {
        id: 'wx_note_conflict',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '789',
        articleSlug: 'conflict-source',
        title: 'Conflict Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 60 },
      },
    ]

    globalThis.chrome = {
      storage: {
        local: {
          get: async () => ({ c7sDb: structuredClone(backing) }),
          set: async obj => {
            if (obj.c7sDb) backing = structuredClone(obj.c7sDb)
          },
        },
      },
    }

    await migrateLegacyNotesToPlatform(['123', '789'])
    const extDb = await readLocalDb()
    assert.equal(extDb.notesBySlug['shared-article'], 'shared note')
    assert.equal(extDb.notesBySlug['other-note'], 'shared note')
    assert.equal(extDb.notesBySlug['conflict-source'], 'source note')
    assert.equal(extDb.notesBySlug['conflict-target'], 'target note')

    // --- Mirror server/store.mjs ---
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-issue-39-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const store = new AnalyticsStore({ articlesDir: tmpDir, dataFile: join(tmpDir, 'metrics.json') })
    const initial = store.readDb()
    initial.bindings = structuredClone(backing.bindings)
    initial.notesBySlug = {
      'shared-article': 'shared note',
      'conflict-source': 'source note',
      'conflict-target': 'target note',
    }
    initial.snapshots = [
      {
        id: 'wx_long',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '900',
        articleSlug: 'shared-article',
        title: 'Long Article',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 200 },
      },
      {
        id: 'wx_note_shared',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '123',
        articleSlug: 'shared-article',
        title: 'Shared Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 50 },
      },
      {
        id: 'wx_note_conflict',
        capturedAt: '2026-12-19T00:00:00.000Z',
        source: 'extension',
        platform: 'wechat',
        platformArticleId: '789',
        articleSlug: 'conflict-source',
        title: 'Conflict Note',
        publishedAt: '2026-12-18',
        url: '',
        metrics: { views: 60 },
      },
    ]
    store.writeDb(initial)
    store.ingest({
      platform: 'wechat_note',
      capturedAt: '2026-12-20T00:00:00.000Z',
      items: [
        { platformArticleId: '123', title: 'Shared Note', views: 80 },
        { platformArticleId: '789', title: 'Conflict Note', views: 90 },
      ],
    })
    const mirrorDb = store.readDb()
    assert.equal(mirrorDb.notesBySlug['shared-article'], 'shared note')
    assert.equal(mirrorDb.notesBySlug['other-note'], 'shared note')
    assert.equal(mirrorDb.notesBySlug['conflict-source'], 'source note')
    assert.equal(mirrorDb.notesBySlug['conflict-target'], 'target note')
  })

  it('adds EN/ZH i18n toggle to popup and connect pages using shared c7s-lang key', () => {
    const popupHtml = readFileSync(join(extensionDir, 'popup.html'), 'utf8')
    const popupJs = readFileSync(join(extensionDir, 'popup.js'), 'utf8')
    const connectHtml = readFileSync(join(extensionDir, 'connect.html'), 'utf8')
    const connectJs = readFileSync(join(extensionDir, 'connect.js'), 'utf8')

    assert.match(popupHtml, /id="btnLang"/)
    assert.match(connectHtml, /id="btnLang"/)
    assert.match(popupJs, /c7s-lang/)
    assert.match(connectJs, /c7s-lang/)
    assert.match(popupJs, /navigator\.language/)
    assert.match(connectJs, /navigator\.language/)

    const matchFormat = popupJs.match(/function formatSyncMessage\(message\) \{[\s\S]*?\n\}/)
    assert.ok(matchFormat)
    const fn = new Function('isEn', `${matchFormat[0]}\nreturn formatSyncMessage`)
    const formatEn = fn(() => true)
    const formatZh = fn(() => false)
    const sample = '同步成功：44 篇长文（44 篇有阅读） + 3 篇贴图 + 画像 · 收益 ¥10.87'
    assert.equal(formatZh(sample), sample)
    assert.equal(formatEn(sample), 'Synced: 44 articles (44 with views) + 3 notes + audience · rev ¥10.87')
  })

  it('#30-#32 filters expired X posts, flags pagination failure, and omits failed follower quality fields', async t => {
    const xSrc = readFileSync(join(extensionDir, 'x-adapter.js'), 'utf8')
    assert.match(xSrc, /if \(cutoffYmd && item\.publishedAt && item\.publishedAt < cutoffYmd\) continue/)
    assert.match(xSrc, /if \(!res\.ok\) \{\s*paginationFailed = true\s*break/)
    assert.match(xSrc, /\.\.\.\(overviewFollowerQuality \? \{/)
    assert.match(xSrc, /\.\.\.\(analyticsFailed \? \{ preserveDeepMetrics: true \} : \{\}\)/)
    assert.match(xSrc, /partialWarnings\.push\('时间线分页中断'\)/)
    assert.match(xSrc, /partialWarnings\.push\('深度分析接口失败'\)/)
    assert.match(xSrc, /partialWarnings\.push\('粉丝质量接口失败'\)/)

    // #53: extension local-store preserves historical deep metrics & follower quality when analytics/overview fail,
    // while explicit 0 still updates when analytics succeed
    const { ingestLocalPayload, readLocalDb } = await import('../extension/local-store.js')
    const prevChrome = globalThis.chrome
    const mem = {}
    try {
      globalThis.chrome = {
        permissions: { async contains() { return true }, async request() { return true } },
        storage: {
          local: {
            async get(keys) {
              if (typeof keys === 'string') return { [keys]: mem[keys] }
              return { ...mem }
            },
            async set(obj) { Object.assign(mem, obj) },
          },
        },
        runtime: {
          async sendMessage(msg) {
            if (msg.type === 'SYNC_X') return { ok: true, partial: true, message: '𝕏 部分同步（部分失败：时间线分页中断）' }
            return { ok: true, message: '同步成功' }
          },
        },
      }
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-19T00:00:00.000Z',
        audience: { totalFollowers: 1000, verifiedFollowers: 120, activeFollowers24h: 85 },
        items: [{ platformArticleId: 't1', title: 'Deep Post', views: 500, detailExpands: 40, profileVisits: 12, bookmarks: 9 }],
      })
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-20T00:00:00.000Z',
        preserveDeepMetrics: true,
        audience: { totalFollowers: 1005 },
        items: [{ platformArticleId: 't1', title: 'Deep Post', views: 520 }],
      })
      let db = await readLocalDb()
      assert.equal(db.audienceByPlatform.x.verifiedFollowers, 120)
      assert.equal(db.audienceByPlatform.x.activeFollowers24h, 85)
      const latest = db.snapshots.at(-1)
      assert.equal(latest.metrics.detailExpands, 40)
      assert.equal(latest.metrics.profileVisits, 12)
      assert.equal(latest.metrics.bookmarks, 9)

      // Explicit zero updates when analytics succeed
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-21T00:00:00.000Z',
        audience: { totalFollowers: 1005, verifiedFollowers: 0, activeFollowers24h: 0 },
        items: [{ platformArticleId: 't1', title: 'Deep Post', views: 525, detailExpands: 0, profileVisits: 0, bookmarks: 0 }],
      })
      db = await readLocalDb()
      assert.equal(db.audienceByPlatform.x.verifiedFollowers, 0)
      assert.equal(db.snapshots.at(-1).metrics.detailExpands, 0)

      // #53 mirror parity in server/store.mjs
      const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-x-preserve-'))
      t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
      const store = new AnalyticsStore({ articlesDir: tmpDir, dataFile: join(tmpDir, 'metrics.json') })
      store.ingest({
        platform: 'x',
        capturedAt: '2026-12-19T00:00:00.000Z',
        audience: { totalFollowers: 1000, verifiedFollowers: 120, activeFollowers24h: 85 },
        items: [{ platformArticleId: 't1', title: 'Deep Post', views: 500, detailExpands: 40, profileVisits: 12, bookmarks: 9 }],
      })
      store.ingest({
        platform: 'x',
        capturedAt: '2026-12-20T00:00:00.000Z',
        preserveDeepMetrics: true,
        audience: { totalFollowers: 1005 },
        items: [{ platformArticleId: 't1', title: 'Deep Post', views: 520 }],
      })
      const mDb = store.readDb()
      assert.equal(mDb.audienceByPlatform.x.verifiedFollowers, 120)
      assert.equal(mDb.snapshots.at(-1).metrics.detailExpands, 40)

      // #54: dashboard-source forwards partial warning on single X and overview sync
      const { source: extSource } = await import('../extension/dashboard-source.js')
      const xRes = await extSource.sync('x')
      assert.match(xRes.message, /时间线分页中断/)
      const ovRes = await extSource.sync('overview', true)
      assert.match(ovRes.message, /时间线分页中断/)

      // #57: missing bookmark_count in timeline stays undefined so preserveDeepMetrics keeps historical bookmarks,
      // while explicit bookmark_count: 0 still updates to 0
      const parsedMissing = parseTimelineTweets({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [{
                    entries: [{
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              rest_id: 'bm-1',
                              core: { user_results: { result: { legacy: { screen_name: 'tester' } } } },
                              views: { count: '200' },
                              legacy: {
                                full_text: 'Missing bookmark field test',
                                created_at: 'Fri Dec 19 00:00:00 +0000 2026',
                                favorite_count: 5,
                                reply_count: 1,
                                retweet_count: 0,
                                quote_count: 0,
                              },
                            },
                          },
                        },
                      },
                    }],
                  }],
                },
              },
            },
          },
        },
      }, 'tester')
      assert.equal(Object.hasOwn(parsedMissing.items[0], 'bookmarks'), false)
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-19T00:00:00.000Z',
        items: [{ platformArticleId: 'bm-1', title: 'Missing bookmark field test', views: 100, bookmarks: 9 }],
      })
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-20T00:00:00.000Z',
        preserveDeepMetrics: true,
        items: parsedMissing.items,
      })
      assert.equal((await readLocalDb()).snapshots.at(-1).metrics.bookmarks, 9)

      const parsedZero = parseTimelineTweets({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [{
                    entries: [{
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              rest_id: 'bm-1',
                              core: { user_results: { result: { legacy: { screen_name: 'tester' } } } },
                              views: { count: '210' },
                              legacy: {
                                full_text: 'Missing bookmark field test',
                                created_at: 'Fri Dec 19 00:00:00 +0000 2026',
                                favorite_count: 5,
                                reply_count: 1,
                                retweet_count: 0,
                                quote_count: 0,
                                bookmark_count: 0,
                              },
                            },
                          },
                        },
                      },
                    }],
                  }],
                },
              },
            },
          },
        },
      }, 'tester')
      assert.equal(parsedZero.items[0].bookmarks, 0)
      await ingestLocalPayload({
        platform: 'x',
        capturedAt: '2026-12-21T00:00:00.000Z',
        preserveDeepMetrics: true,
        items: parsedZero.items,
      })
      assert.equal((await readLocalDb()).snapshots.at(-1).metrics.bookmarks, 0)
    }
    finally {
      globalThis.chrome = prevChrome
    }
  })
  it('#27,#28,#30 guards WeChat multi-article merge, failed revenue/audience zeroing, and pagination failures', () => {
    const bgSrc = readFileSync(join(extensionDir, 'background.js'), 'utf8')
    // #27: findExisting matches strictly by platformArticleId without falling back to appmsgid or title
    const fnMatch = bgSrc.match(/function findExisting\(\{ platformArticleId, appmsgid, title \}\) \{[\s\S]*?\n  \}/)
    assert.ok(fnMatch)
    const byId = new Map([['42', { platformArticleId: '42', title: 'Same', views: 100 }]])
    const byAppmsgId = new Map([['42', byId.get('42')]])
    const byTitle = new Map([['Same', byId.get('42')]])
    const findExisting = new Function('byId', 'byAppmsgId', 'byTitle', 'normTitle', `${fnMatch[0]}\nreturn findExisting`)(
      byId, byAppmsgId, byTitle, t => String(t || '').replace(/\s+/g, '').trim(),
    )
    assert.equal(findExisting({ platformArticleId: '42_2', appmsgid: '42', title: 'Same' }), null)
    assert.equal(findExisting({ platformArticleId: '42', appmsgid: '42', title: 'Same' }).views, 100)

    // #28 & #30: partial flags and non-zeroing guards
    assert.match(bgSrc, /if \(!hadValidResponse\) \{\s*return \{ revenue: null, failed: true, samples \}/)
    assert.match(bgSrc, /partialWarnings\.push\('发布列表分页中断'\)/)
    assert.match(bgSrc, /partialWarnings\.push\('群发列表分页中断'\)/)
    assert.match(bgSrc, /\.\.\.\(audience \? \{ audience \} : \{\}\)/)
    assert.match(bgSrc, /\.\.\.\(revenue \? \{ revenue \} : \{\}\)/)
  })

  it('#51 preserves omitted audience fields in both stores while allowing explicit zero updates', async () => {
    const { ingestLocalPayload, readLocalDb } = await import('../extension/local-store.js')
    const prevChrome = globalThis.chrome
    const mem = {}
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) {
            if (typeof keys === 'string') return { [keys]: mem[keys] }
            return { ...mem }
          },
          async set(obj) { Object.assign(mem, obj) },
        },
      },
    }
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-aud-'))
    const store = new AnalyticsStore({
      dataFile: join(tmpDir, 'metrics.json'),
      articlesDir: join(tmpDir, 'articles'),
    })
    try {
      const baseAud = {
        totalFollowers: 1000,
        netGain30d: 50,
        genders: [{ label: '男', ratio: 60 }],
        ages: [{ label: '26-35', ratio: 50 }],
        provinces: [{ label: '广东', ratio: 20 }],
      }
      await ingestLocalPayload({ platform: 'wechat', audience: baseAud })
      store.ingest({ platform: 'wechat', audience: baseAud })

      // Growth failed, attr succeeded (follower fields omitted)
      const attrOnly = {
        genders: [{ label: '女', ratio: 55 }],
        ages: [{ label: '18-25', ratio: 40 }],
        provinces: [{ label: '上海', ratio: 25 }],
      }
      await ingestLocalPayload({ platform: 'wechat', audience: attrOnly })
      store.ingest({ platform: 'wechat', audience: attrOnly })
      for (const aud of [(await readLocalDb()).audienceByPlatform.wechat, store.readDb().audienceByPlatform.wechat]) {
        assert.equal(aud.totalFollowers, 1000)
        assert.equal(aud.netGain30d, 50)
        assert.deepEqual(aud.genders, attrOnly.genders)
        assert.deepEqual(aud.ages, attrOnly.ages)
        assert.deepEqual(aud.provinces, attrOnly.provinces)
      }

      // Attr failed, growth succeeded (demographics omitted)
      const growthOnly = { totalFollowers: 1200, netGain30d: 80 }
      await ingestLocalPayload({ platform: 'wechat', audience: growthOnly })
      store.ingest({ platform: 'wechat', audience: growthOnly })
      for (const aud of [(await readLocalDb()).audienceByPlatform.wechat, store.readDb().audienceByPlatform.wechat]) {
        assert.equal(aud.totalFollowers, 1200)
        assert.equal(aud.netGain30d, 80)
        assert.deepEqual(aud.genders, attrOnly.genders)
        assert.deepEqual(aud.ages, attrOnly.ages)
        assert.deepEqual(aud.provinces, attrOnly.provinces)
      }

      // Explicit zero update must still apply
      await ingestLocalPayload({ platform: 'wechat', audience: { totalFollowers: 0, netGain30d: 0 } })
      store.ingest({ platform: 'wechat', audience: { totalFollowers: 0, netGain30d: 0 } })
      for (const aud of [(await readLocalDb()).audienceByPlatform.wechat, store.readDb().audienceByPlatform.wechat]) {
        assert.equal(aud.totalFollowers, 0)
        assert.equal(aud.netGain30d, 0)
        assert.deepEqual(aud.genders, attrOnly.genders)
      }
    }
    finally {
      globalThis.chrome = prevChrome
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('#52 surfaces partial WeChat sync warnings in both single-platform and overview sync', async () => {
    const { source } = await import('../extension/dashboard-source.js')
    const prevChrome = globalThis.chrome
    let nextResponses = {}
    globalThis.chrome = {
      permissions: { contains: async () => true, request: async () => true },
      runtime: {
        sendMessage: async msg => nextResponses[msg.type] || { ok: true },
        onMessage: { addListener: () => {} },
      },
    }
    try {
      nextResponses = {
        SYNC_NOW: { ok: true, partial: true, message: '部分同步：10 篇长文（部分失败：群发列表分页中断）' },
        SYNC_X: { ok: true },
      }
      const single = await source.sync('wechat')
      assert.equal(single.refresh, true)
      assert.match(single.message, /部分同步/)

      const overview = await source.sync('overview', true)
      assert.equal(overview.refresh, true)
      assert.match(overview.message, /公众号.*部分同步/)
      assert.match(overview.message, /X同步成功/)
    }
    finally {
      globalThis.chrome = prevChrome
    }
  })

  it('#24-#26,#34,#35 hardens mirror CORS, corrupted DB protection, cross-process locking, fuzzy binding, and MCP schema validation', async t => {
    const { AnalyticsStore } = await import('../server/store.mjs')
    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-mirror-safety-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const dataFile = join(tmpDir, 'metrics.json')
    const articlesDir = join(tmpDir, 'articles')
    mkdirSync(join(articlesDir, 'my-article'), { recursive: true })
    writeFileSync(join(articlesDir, 'my-article', 'article.json'), JSON.stringify({ title: 'Same Title Post' }))
    const store = new AnalyticsStore({ articlesDir, dataFile })

    // #34: two distinct platformArticleIds with same title must NOT merge into one local slug
    store.ingest({
      platform: 'x',
      items: [
        { platformArticleId: '101', title: 'Same Title Post', views: 1 },
        { platformArticleId: '102', title: 'Same Title Post', views: 2 },
      ],
    })
    const summary34 = store.getDashboardSummary({ platform: 'x' })
    assert.equal(summary34.articles.length, 2)
    assert.equal(summary34.kpi.totalViews, 3)

    // #26: two concurrent child processes writing notes must not lose updates
    const writer = (slug, note) => new Promise((resolve, reject) => {
      const code = `import { AnalyticsStore } from ${JSON.stringify(new URL('../server/store.mjs', import.meta.url).href)}; const s = new AnalyticsStore({ articlesDir: ${JSON.stringify(articlesDir)}, dataFile: ${JSON.stringify(dataFile)} }); for (let i = 0; i < 8; i++) s.saveNote({ articleSlug: '${slug}-' + i, note: '${note}-' + i })`
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' })
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
    })
    await Promise.all([writer('a', 'na'), writer('b', 'nb')])
    const db26 = store.readDb()
    for (let i = 0; i < 8; i++) {
      assert.equal(db26.notesBySlug[`a-${i}`], `na-${i}`)
      assert.equal(db26.notesBySlug[`b-${i}`], `nb-${i}`)
    }

    // #25: corrupted JSON must throw instead of silently returning emptyDb and overwriting data
    writeFileSync(dataFile, '{corrupted json', 'utf8')
    assert.throws(() => store.readDb(), /Corrupted database JSON/)
    assert.throws(() => store.saveNote({ articleSlug: 'x', note: 'keep' }), /Corrupted database JSON/)
    assert.equal(readFileSync(dataFile, 'utf8'), '{corrupted json')

    // #24 & #44: reject arbitrary websites AND unauthorized browser extensions; allow explicitly configured origin + token
    const port = 18810 + Math.floor(Math.random() * 500)
    const allowedExtOrigin = 'chrome-extension://c7s-allowed-id'
    const mirror = spawn(process.execPath, [join(repoRoot, 'server/index.mjs')], {
      env: {
        ...process.env,
        ANALYTICS_PORT: String(port),
        ANALYTICS_DB: join(tmpDir, 'http-metrics.json'),
        ARTICLES_DIR: articlesDir,
        C7S_ALLOWED_ORIGINS: allowedExtOrigin,
        C7S_MIRROR_TOKEN: 'secret-mirror-token',
      },
      stdio: 'ignore',
    })
    t.after(() => mirror.kill())
    await new Promise(resolve => setTimeout(resolve, 350))
    const evilRes = await fetch(`http://127.0.0.1:${port}/api/export`, { headers: { Origin: 'https://evil.example' } })
    assert.equal(evilRes.status, 403)
    const otherExtRes = await fetch(`http://127.0.0.1:${port}/api/export`, { headers: { Origin: 'chrome-extension://other-extension-id' } })
    assert.equal(otherExtRes.status, 403)
    const otherExtWrite = await fetch(`http://127.0.0.1:${port}/api/note`, {
      method: 'POST',
      headers: { Origin: 'chrome-extension://other-extension-id', 'Content-Type': 'application/json' },
      body: JSON.stringify({ articleSlug: 'x', note: 'pwn' }),
    })
    assert.equal(otherExtWrite.status, 403)
    const noTokenRes = await fetch(`http://127.0.0.1:${port}/api/export`, { headers: { Origin: allowedExtOrigin } })
    assert.equal(noTokenRes.status, 401)
    const okRes = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Origin: allowedExtOrigin } })
    assert.equal(okRes.status, 200)
    assert.equal(okRes.headers.get('access-control-allow-origin'), allowedExtOrigin)
    const okExport = await fetch(`http://127.0.0.1:${port}/api/export`, {
      headers: { Origin: allowedExtOrigin, Authorization: 'Bearer secret-mirror-token' },
    })
    assert.equal(okExport.status, 200)

    // #43: legacy auto-matched snapshot without manual binding preserves unique slug on re-sync;
    // ambiguous shared slug does NOT merge distinct IDs
    const upgradeDb = join(tmpDir, 'upgrade-metrics.json')
    const upgradeStore = new AnalyticsStore({ articlesDir, dataFile: upgradeDb })
    upgradeStore.writeDb({
      version: 2,
      updatedAt: '2026-12-19T00:00:00.000Z',
      syncLogs: [],
      bindings: {},
      notesBySlug: { 'my-article': 'legacy memo' },
      audienceByPlatform: {},
      revenueByPlatform: {},
      snapshots: [
        {
          id: 'old-123',
          capturedAt: '2026-12-19T00:00:00.000Z',
          source: 'extension',
          platform: 'wechat',
          platformArticleId: '123',
          articleSlug: 'my-article',
          title: 'Same Title Post',
          publishedAt: '2026-12-18',
          url: '',
          metrics: { views: 50 },
        },
        {
          id: 'old-amb-1',
          capturedAt: '2026-12-19T00:00:00.000Z',
          source: 'extension',
          platform: 'x',
          platformArticleId: '201',
          articleSlug: 'ambiguous-slug',
          title: 'Dup A',
          publishedAt: '2026-12-18',
          url: '',
          metrics: { views: 10 },
        },
        {
          id: 'old-amb-2',
          capturedAt: '2026-12-19T00:00:00.000Z',
          source: 'extension',
          platform: 'x',
          platformArticleId: '202',
          articleSlug: 'ambiguous-slug',
          title: 'Dup B',
          publishedAt: '2026-12-18',
          url: '',
          metrics: { views: 20 },
        },
      ],
    })
    upgradeStore.ingest({
      platform: 'wechat',
      items: [{ platformArticleId: '123', title: 'Same Title Post', views: 80 }],
    })
    const wxSummary = upgradeStore.getDashboardSummary({ platform: 'wechat' })
    assert.equal(wxSummary.articles.length, 1)
    assert.equal(wxSummary.articles[0].slug, 'my-article')
    assert.equal(wxSummary.articles[0].totals.views, 80)
    assert.equal(wxSummary.articles[0].note, 'legacy memo')

    const ambRes = upgradeStore.ingest({
      platform: 'x',
      items: [
        { platformArticleId: '201', title: 'Dup A', views: 15 },
        { platformArticleId: '202', title: 'Dup B', views: 25 },
      ],
    })
    assert.deepEqual(ambRes.matchedSlugs, ['ext:x:201', 'ext:x:202'])

    // #55: postToMirror attaches Authorization: Bearer when token is configured and surfaces 401/403 warnings
    const { postToMirror } = await import('../extension/mirror-client.js')
    const fail401 = await postToMirror(`http://127.0.0.1:${port}`, { platform: 'wechat', items: [] }, '')
    assert.equal(fail401.ok, false)
    assert.equal(fail401.status, 401)
    assert.match(fail401.warning, /HTTP 401/)
    const okIngest = await postToMirror(
      `http://127.0.0.1:${port}`,
      { platform: 'wechat', items: [{ platformArticleId: '551', title: 'Mirror Auth Test', views: 7 }] },
      'secret-mirror-token',
    )
    assert.equal(okIngest.ok, true)
    assert.equal(okIngest.warning, '')
    for (const file of ['background.js', 'x-adapter.js', 'channels-adapter.js']) {
      assert.match(readFileSync(join(extensionDir, file), 'utf8'), /postToMirror\(/)
    }

    // #56: distinguish CORS rejection (reachable health probe) from offline mirror, and forward mirrorWarning
    const prevFetch = globalThis.fetch
    try {
      globalThis.fetch = async (url, opts) => {
        if (String(url).endsWith('/api/ingest')) throw new TypeError('Failed to fetch')
        if (String(url).endsWith('/api/health') && opts?.mode === 'no-cors') return { type: 'opaque' }
        throw new TypeError('unexpected')
      }
      const corsBlocked = await postToMirror(`http://127.0.0.1:${port}`, { platform: 'wechat', items: [] }, '')
      assert.equal(corsBlocked.ok, false)
      assert.equal(corsBlocked.corsBlocked, true)
      assert.match(corsBlocked.warning, /CORS|C7S_ALLOWED_ORIGINS/)

      globalThis.fetch = async () => { throw new TypeError('Connection refused') }
      const offline = await postToMirror(`http://127.0.0.1:${port}`, { platform: 'wechat', items: [] }, '')
      assert.equal(offline.ok, false)
      assert.equal(offline.offline, true)
      assert.equal(offline.warning, '')
    }
    finally {
      globalThis.fetch = prevFetch
    }

    const { source: extSource } = await import('../extension/dashboard-source.js')
    const prevChrome = globalThis.chrome
    try {
      globalThis.chrome = {
        permissions: { async contains() { return true }, async request() { return true } },
        runtime: {
          async sendMessage(msg) {
            if (msg.type === 'SYNC_NOW') return { ok: true, mirrorWarning: '本地镜像写入失败（HTTP 401）', message: '同步成功 · 本地镜像写入失败（HTTP 401）' }
            if (msg.type === 'SYNC_X') return { ok: true, mirrorWarning: '本地镜像写入失败（HTTP 403）', message: '𝕏 同步成功 · 本地镜像写入失败（HTTP 403）' }
            return { ok: true, mirrorWarning: '本地镜像写入失败（HTTP 401）', message: '视频号同步成功 · 本地镜像写入失败（HTTP 401）' }
          },
        },
      }
      const wxRes = await extSource.sync('wechat')
      assert.match(wxRes.message, /HTTP 401/)
      const xRes = await extSource.sync('x')
      assert.match(xRes.message, /HTTP 403/)
      const chRes = await extSource.sync('wechat_channels')
      assert.match(chRes.message, /HTTP 401/)
      const ovRes = await extSource.sync('overview', true)
      assert.match(ovRes.message, /HTTP 401/)
      assert.match(ovRes.message, /HTTP 403/)
    }
    finally {
      globalThis.chrome = prevChrome
    }

    // #35: MCP save_article_note rejects missing note instead of clearing existing note
    const mcpData = join(tmpDir, 'mcp-metrics.json')
    const mcpStore = new AnalyticsStore({ articlesDir, dataFile: mcpData })
    mcpStore.saveNote({ articleSlug: 'demo-slug', note: 'preserve me' })
    const mcp = spawn(process.execPath, [join(repoRoot, 'server/mcp.mjs')], {
      env: { ...process.env, C7S_DATA_FILE: mcpData, ARTICLES_DIR: articlesDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    t.after(() => mcp.kill())
    let out = ''
    mcp.stdout.on('data', chunk => { out += chunk.toString('utf8') })
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_article_note', arguments: { articleSlug: 'demo-slug' } } }) + '\n')
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'save_article_note', arguments: { articleSlug: 'demo-slug', note: '' } } }) + '\n')
    await new Promise(resolve => setTimeout(resolve, 300))
    const lines = out.trim().split('\n').map(l => JSON.parse(l))
    assert.ok(lines[0].error || lines[0].result?.isError)
    assert.equal(lines[1].error, undefined)
    assert.equal(mcpStore.readDb().notesBySlug['demo-slug'], undefined)
  })

  it('#29,#33 validates imported backup snapshots and migrates legacy _1 notes/bindings', async () => {
    const { importLocalDbBackup, getLocalDashboardSummary, readLocalDb } = await import('../extension/local-store.js')
    const prevChrome = globalThis.chrome
    const mem = {}
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) {
            if (typeof keys === 'string') return { [keys]: mem[keys] }
            return { ...mem }
          },
          async set(obj) { Object.assign(mem, obj) },
        },
      },
    }
    try {
      await importLocalDbBackup({
        snapshots: [{
          platform: 'wechat',
          platformArticleId: '42_1',
          articleSlug: 'ext:wechat:42_1',
          title: 'Legacy Single Post',
          capturedAt: '2026-12-19T00:00:00.000Z',
          metrics: { views: 100 },
        }],
        bindings: { 'wechat:42_1': 'custom-slug' },
        notesBySlug: { 'ext:wechat:42_1': 'old memo' },
      })
      const db = await readLocalDb()
      assert.equal(db.bindings['wechat:42'], 'custom-slug')
      assert.equal(db.bindings['wechat:42_1'], undefined)
      assert.equal(db.notesBySlug['ext:wechat:42'], 'old memo')
      const summary = await getLocalDashboardSummary({ platform: 'wechat' })
      assert.equal(summary.articles[0].note, 'old memo')

      // #29: invalid snapshot (metrics: null) must reject and preserve existing DB
      await assert.rejects(
        () => importLocalDbBackup({
          snapshots: [{
            platform: 'wechat',
            platformArticleId: '99',
            articleSlug: 'ext:wechat:99',
            title: 'Bad',
            capturedAt: '2026-12-20T00:00:00.000Z',
            metrics: null,
          }],
        }),
        /metrics/,
      )
      const afterDb = await readLocalDb()
      assert.equal(afterDb.snapshots.length, 1)
      assert.equal(afterDb.snapshots[0].platformArticleId, '42')

      // #49: snapshots missing both articleSlug and platformArticleId must reject and preserve existing DB
      await assert.rejects(
        () => importLocalDbBackup({
          snapshots: [
            { platform: 'wechat', title: 'No ID 1', capturedAt: '2026-12-20T00:00:00.000Z', metrics: { views: 10 } },
            { platform: 'wechat', articleSlug: '   ', title: 'No ID 2', capturedAt: '2026-12-20T00:00:00.000Z', metrics: { views: 20 } },
          ],
        }),
        /文章身份/,
      )
      assert.equal((await readLocalDb()).snapshots.length, 1)

      // #49: missing articleSlug with valid platformArticleId recovers canonical slug
      await importLocalDbBackup({
        snapshots: [
          { platform: 'wechat', platformArticleId: '77_1', title: 'Recovered', capturedAt: '2026-12-20T00:00:00.000Z', metrics: { views: 55 } },
        ],
      })
      const recoveredDb = await readLocalDb()
      assert.equal(recoveredDb.snapshots[0].articleSlug, 'ext:wechat:77')
      assert.equal(recoveredDb.snapshots[0].platformArticleId, '77')

      // #50: editing/deleting canonical slug note must clear legacy _1 key so old memo does not resurrect
      const { saveLocalNote } = await import('../extension/local-store.js')
      mem.c7sDb = {
        ...recoveredDb,
        snapshots: [{
          platform: 'wechat',
          platformArticleId: '42',
          articleSlug: 'ext:wechat:42',
          title: 'Canonical Post',
          capturedAt: '2026-12-20T00:00:00.000Z',
          metrics: { views: 120 },
        }],
        notesBySlug: { 'ext:wechat:42_1': 'legacy memo' },
      }
      assert.equal((await getLocalDashboardSummary({ platform: 'wechat' })).articles[0].note, 'legacy memo')

      await saveLocalNote({ articleSlug: 'ext:wechat:42', note: 'new memo' })
      let noteDb = await readLocalDb()
      assert.equal(noteDb.notesBySlug['ext:wechat:42'], 'new memo')
      assert.equal(noteDb.notesBySlug['ext:wechat:42_1'], undefined)

      mem.c7sDb.notesBySlug['ext:wechat:42_1'] = 'resurrect test'
      await saveLocalNote({ articleSlug: 'ext:wechat:42', note: '' })
      noteDb = await readLocalDb()
      assert.equal(noteDb.notesBySlug['ext:wechat:42'], undefined)
      assert.equal(noteDb.notesBySlug['ext:wechat:42_1'], undefined)
      assert.equal((await getLocalDashboardSummary({ platform: 'wechat' })).articles[0].note, '')
    }
    finally {
      globalThis.chrome = prevChrome
    }
  })

  it('#36-#37 ignores stale dashboard fetches on rapid switch and escapes sync log HTML', async () => {
    const dashSrc = readFileSync(join(extensionDir, 'dashboard.js'), 'utf8')
    assert.match(dashSrc, /if \(reqId !== dashboardFetchSeq \|\| state\.platform !== reqPlatform\) return/)
    assert.match(dashSrc, /badge-\$\{escapeHtml\(String\(log\.platform \|\| ''\)\)\}/)
    assert.match(dashSrc, /escapeHtml\(sourceLabel\[log\.source\] \|\| String\(log\.source \|\| ''\)\)/)
    assert.match(dashSrc, /escapeHtml\(fmtTime\(log\.capturedAt\)\)/)

    // Verify out-of-order fetch responses cannot overwrite the active platform
    const fnMatch = dashSrc.match(/let dashboardFetchSeq = 0\n\nasync function fetchDashboard[\s\S]*?\n\}/)
    assert.ok(fnMatch)
    let resolveWx
    let resolveX
    const rendered = []
    const state = { platform: 'wechat', lastSignature: '', overviewData: null }
    const source = {
      getDashboard({ platform }) {
        return new Promise((resolve) => {
          if (platform === 'wechat') resolveWx = resolve
          else resolveX = resolve
        })
      },
    }
    const fetchDashboard = new Function('state', 'source', 'renderAll', `${fnMatch[0]}\nreturn fetchDashboard`)(
      state, source, data => rendered.push(data.tag),
    )
    const pWx = fetchDashboard({ force: true })
    state.platform = 'x'
    const pX = fetchDashboard({ force: true })
    resolveX({ tag: 'x-data', updatedAt: '2' })
    await pX
    resolveWx({ tag: 'wx-stale', updatedAt: '1' })
    await pWx
    assert.deepEqual(rendered, ['x-data'])
  })

  it('keeps server.json aligned with package.json for Official MCP Registry publishing', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
    const serverMeta = JSON.parse(readFileSync(join(repoRoot, 'server.json'), 'utf8'))
    const mcpSrc = readFileSync(join(repoRoot, 'server', 'mcp.mjs'), 'utf8')

    assert.ok(mcpSrc.startsWith('#!/usr/bin/env node'))
    assert.equal(pkg.bin?.['c7s-mcp'], 'server/mcp.mjs')
    assert.equal(pkg.mcpName, serverMeta.name)
    assert.equal(serverMeta.name, 'io.github.elysianx138/c7s')
    assert.equal(serverMeta.version, pkg.version)
    assert.equal(serverMeta.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json')
    assert.ok(serverMeta.description.length >= 1 && serverMeta.description.length <= 100)
    assert.ok(serverMeta.title.length >= 1 && serverMeta.title.length <= 100)
    assert.equal(serverMeta.packages?.[0]?.registryType, 'npm')
    assert.equal(serverMeta.packages?.[0]?.identifier, pkg.name)
    assert.equal(serverMeta.packages?.[0]?.version, pkg.version)
    assert.equal(serverMeta.packages?.[0]?.transport?.type, 'stdio')
  })

  it('supports MCP on-demand request_sync queue, cooldown, freshness, and mirror auth endpoints', async t => {
    const {
      completeSyncRequest,
      enqueueSyncRequest,
      getFreshness,
      getPendingSyncRequest,
    } = await import('../server/sync-queue.mjs')

    const tmpDir = mkdtempSync(join(tmpdir(), 'c7s-mcp-sync-q-'))
    t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
    const dataFile = join(tmpDir, 'metrics.json')
    const baseNow = Date.now() - 80_000

    // Enqueue, deduplicate while pending, complete, and enforce 60s cooldown
    const first = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow })
    assert.equal(first.queued, true)
    assert.equal(getPendingSyncRequest(dataFile, { now: baseNow + 1000 })?.id, first.request.id)

    const dup = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow + 2000 })
    assert.equal(dup.queued, false)
    assert.equal(dup.deduplicated, true)

    const done = completeSyncRequest(dataFile, { id: first.request.id, ok: true, message: 'ok', now: baseNow + 5000 })
    assert.equal(done.ok, true)
    assert.equal(getPendingSyncRequest(dataFile, { now: baseNow + 6000 }), null)

    const cool = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow + 15_000 })
    assert.equal(cool.queued, false)
    assert.equal(cool.cooldown, true)
    assert.ok(cool.retryAfterSec >= 40)

    const afterCool = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow + 70_000 })
    assert.equal(afterCool.queued, true)

    // Cross-platform alternation must NOT bypass wechat's 60s cooldown, and missing id is rejected
    const xReq = enqueueSyncRequest(dataFile, { platform: 'x', now: baseNow + 71_000 })
    assert.equal(xReq.queued, true)
    const wxBlocked = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow + 72_000 })
    assert.equal(wxBlocked.queued, false)
    assert.equal(wxBlocked.cooldown, true)
    assert.equal(completeSyncRequest(dataFile, { ok: true }).ok, false)

    // Restore pending wechat request at current time for live HTTP test
    const liveReq = enqueueSyncRequest(dataFile, { platform: 'wechat', now: baseNow + 140_000 })
    assert.equal(liveReq.queued, true)

    // Freshness helper
    assert.equal(getFreshness(null, 30, baseNow).isStale, true)
    assert.equal(getFreshness(new Date(baseNow - 5 * 60_000).toISOString(), 30, baseNow).isStale, false)
    assert.equal(getFreshness(new Date(baseNow - 45 * 60_000).toISOString(), 30, baseNow).isStale, true)

    // HTTP mirror endpoints respect C7S_ALLOWED_ORIGINS + C7S_MIRROR_TOKEN
    const port = 18910 + Math.floor(Math.random() * 400)
    const extOrigin = 'chrome-extension://c7s-sync-test'
    const mirror = spawn(process.execPath, [join(repoRoot, 'server/index.mjs')], {
      env: {
        ...process.env,
        ANALYTICS_PORT: String(port),
        ANALYTICS_DB: dataFile,
        ARTICLES_DIR: tmpDir,
        C7S_ALLOWED_ORIGINS: extOrigin,
        C7S_MIRROR_TOKEN: 'sync-secret',
      },
      stdio: 'ignore',
    })
    t.after(() => mirror.kill())
    await new Promise(resolve => setTimeout(resolve, 350))

    const unauth = await fetch(`http://127.0.0.1:${port}/api/sync-request`, { headers: { Origin: extOrigin } })
    assert.equal(unauth.status, 401)
    const evil = await fetch(`http://127.0.0.1:${port}/api/sync-request`, { headers: { Origin: 'https://evil.example' } })
    assert.equal(evil.status, 403)
    const pendingRes = await fetch(`http://127.0.0.1:${port}/api/sync-request`, {
      headers: { Origin: extOrigin, Authorization: 'Bearer sync-secret' },
    })
    assert.equal(pendingRes.status, 200)
    const pendingJson = await pendingRes.json()
    assert.equal(pendingJson.request?.id, liveReq.request.id)

    const resultRes = await fetch(`http://127.0.0.1:${port}/api/sync-result`, {
      method: 'POST',
      headers: { Origin: extOrigin, Authorization: 'Bearer sync-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: liveReq.request.id, ok: true, message: 'synced 12 items' }),
    })
    assert.equal(resultRes.status, 200)

    // Extension toggle, poll signatures, busy guard & wakeup alarm wiring
    const bgSrc = readFileSync(join(extensionDir, 'background.js'), 'utf8')
    assert.match(readFileSync(join(extensionDir, 'popup.html'), 'utf8'), /id="allowMcpSync"/)
    assert.match(readFileSync(join(extensionDir, 'popup.js'), 'utf8'), /allowMcpSync/)
    assert.match(bgSrc, /c7s-mcp-sync-poll/)
    assert.match(bgSrc, /ensureMcpPollAlarm\(\)/)
    assert.match(bgSrc, /mcpPollBusy/)
    assert.match(bgSrc, /handledMcpRequestIds/)
    assert.match(bgSrc, /syncX\('mcp', \{ hubUrl: settings\.hubUrl \}\)/)
    assert.match(bgSrc, /syncChannels\('mcp', \{ hubUrl: settings\.hubUrl \}\)/)
    assert.match(bgSrc, /fetchPendingSyncRequest\(/)
    assert.match(bgSrc, /reportSyncResult\(/)

    // Real MCP stdio handshake exposes request_sync and freshness
    const mcp = spawn(process.execPath, [join(repoRoot, 'server/mcp.mjs')], {
      env: { ...process.env, C7S_DATA_FILE: dataFile, ARTICLES_DIR: tmpDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    t.after(() => mcp.kill())
    let out = ''
    mcp.stdout.on('data', chunk => { out += chunk.toString('utf8') })
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n')
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_account_overview', arguments: {} } }) + '\n')
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'request_sync', arguments: { platform: 'wechat', waitSeconds: 0 } } }) + '\n')
    await new Promise(resolve => setTimeout(resolve, 350))
    const lines = out.trim().split('\n').map(l => JSON.parse(l))
    const rsTool = lines[0].result.tools.find(tool => tool.name === 'request_sync')
    assert.ok(rsTool)
    assert.match(rsTool.inputSchema.properties.waitSeconds.description, /0-90, default 50/)
    const ov = JSON.parse(lines[1].result.content[0].text)
    assert.ok(ov.freshness && typeof ov.freshness.isStale === 'boolean')
    const rs = JSON.parse(lines[2].result.content[0].text)
    assert.equal(rs.ok, true)
    assert.ok(['pending', 'cooldown'].includes(rs.status))

    // MCP poll() must survive corrupted metrics.json without crashing stdio loop
    const badDataFile = join(tmpDir, 'bad-metrics.json')
    writeFileSync(badDataFile, '{broken', 'utf8')
    const mcpBad = spawn(process.execPath, [join(repoRoot, 'server/mcp.mjs')], {
      env: { ...process.env, C7S_DATA_FILE: badDataFile, ARTICLES_DIR: tmpDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    t.after(() => mcpBad.kill())
    let badOut = ''
    mcpBad.stdout.on('data', chunk => { badOut += chunk.toString('utf8') })
    mcpBad.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_sync', arguments: { platform: 'wechat', waitSeconds: 1 } } }) + '\n')
    await new Promise(resolve => setTimeout(resolve, 1400))
    const badLines = badOut.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    assert.equal(badLines.length, 1)
    assert.equal(badLines[0].id, 1)
    assert.equal(badLines[0].error, undefined)
    assert.equal(JSON.parse(badLines[0].result.content[0].text).freshness.readError, true)
  })

  it('prefers actual sent_info.time/sent_time over draft create_time using local date for WeChat articles', () => {
    const bgSrc = readFileSync(join(extensionDir, 'background.js'), 'utf8')
    const fmtMatch = bgSrc.match(/function formatDate\(d\) \{[\s\S]*?\n\}/)
    const fmtTsMatch = bgSrc.match(/function formatTsLocalDate\(tsSec\) \{[\s\S]*?\n\}/)
    const parseMatch = bgSrc.match(/function parsePublishListJson\(data\) \{[\s\S]*?\n\}/)
    assert.ok(fmtMatch && fmtTsMatch && parseMatch)

    // Scheduled article created Dec 20, modified Dec 21, actually published Dec 24 00:30 local (Dec 23 16:30 UTC in +08)
    const createTs = Math.floor(new Date(2026, 11, 20, 10, 0, 0).getTime() / 1000)
    const updateTs = Math.floor(new Date(2026, 11, 21, 15, 0, 0).getTime() / 1000)
    const sentTs = Math.floor(new Date(2026, 11, 24, 0, 30, 0).getTime() / 1000)

    const parsePublishListJson = new Function(
      'summarizeShape', 'pickNum',
      `${fmtMatch[0]}\n${fmtTsMatch[0]}\n${parseMatch[0]}\nreturn parsePublishListJson`,
    )(() => ({}), (...vals) => vals.find(v => Number.isFinite(Number(v)) && Number(v) > 0) || 0)

    const parsed = parsePublishListJson({
      publish_page: JSON.stringify({
        total_count: 1,
        publish_list: [{
          publish_info: JSON.stringify({
            sent_info: { time: sentTs },
            appmsgex: [{
              appmsgid: 9001,
              title: 'Scheduled Post',
              create_time: createTs,
              update_time: updateTs,
            }],
          }),
        }],
      }),
    })
    assert.equal(parsed.items.length, 1)
    assert.equal(parsed.items[0].publishedAt, '2026-12-24')

    // Fallback when sent_info.time is missing: prefers update_time over create_time
    const parsedFallback = parsePublishListJson({
      publish_page: JSON.stringify({
        total_count: 1,
        publish_list: [{
          publish_info: JSON.stringify({
            appmsgex: [{
              appmsgid: 9002,
              title: 'No Sent Time',
              create_time: createTs,
              update_time: updateTs,
            }],
          }),
        }],
      }),
    })
    assert.equal(parsedFallback.items[0].publishedAt, '2026-12-21')

    // Ensure newmasssendpage sent.sent_time also backfills existing items
    assert.match(bgSrc, /if \(sentDate\) target\.publishedAt = sentDate/)

    // Harden formatTsLocalDate against string "0", booleans, overflow, and ms timestamps
    const formatTsLocalDate = new Function(`${fmtMatch[0]}\n${fmtTsMatch[0]}\nreturn formatTsLocalDate`)()
    assert.equal(formatTsLocalDate('0'), '')
    assert.equal(formatTsLocalDate(0), '')
    assert.equal(formatTsLocalDate(null), '')
    assert.equal(formatTsLocalDate(true), '')
    assert.equal(formatTsLocalDate(-1), '')
    assert.equal(formatTsLocalDate(1e18), '')
    assert.equal(formatTsLocalDate(sentTs * 1000), '2026-12-24')

    // Truthy "0" sent_info.time must fall through to update_time / create_time via pickNum
    const parsedZeroSent = parsePublishListJson({
      publish_page: JSON.stringify({
        total_count: 1,
        publish_list: [{
          publish_info: JSON.stringify({
            sent_info: { time: '0' },
            appmsgex: [{
              appmsgid: 9003,
              title: 'Zero Sent Time',
              create_time: createTs,
              update_time: updateTs,
            }],
          }),
        }],
      }),
    })
    assert.equal(parsedZeroSent.items[0].publishedAt, '2026-12-21')
  })
})
