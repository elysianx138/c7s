#!/usr/bin/env node
// c7s Local-First MCP Server (Model Context Protocol over stdio, zero external dependencies).
// Exposes 7 Tools, 4 Resources, and 3 Prompts backed by local WeChat Official Account & X (Twitter) analytics data.

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { AnalyticsStore, PLATFORMS } from './store.mjs'
import { enqueueSyncRequest, getFreshness, readSyncRequest, SYNC_PLATFORMS } from './sync-queue.mjs'

const hubRoot = fileURLToPath(new URL('../', import.meta.url))
const workspaceRoot = resolve(hubRoot, '..')
const articlesDir = process.env.ARTICLES_DIR || join(workspaceRoot, 'articles')
const dataFile = process.env.C7S_DATA_FILE || process.env.ANALYTICS_DB || join(hubRoot, 'data', 'metrics.json')

const store = new AnalyticsStore({ articlesDir, dataFile })

function getPublishedAt(article) {
  const pList = Object.values(article.platforms || {})
  return pList.map(p => p.publishedAt).filter(Boolean).sort()[0] || ''
}

function getArticleUrl(article) {
  const pList = Object.values(article.platforms || {})
  return pList.map(p => p.url).find(Boolean) || ''
}

function filterByRange(articles, range = 'all') {
  if (!range || range === 'all') return articles || []
  const days = range === '7d' ? 7 : 30
  const cutoff = Date.now() - days * 86400_000
  return (articles || []).filter((a) => {
    const pub = getPublishedAt(a)
    if (!pub) return false
    const ts = new Date(`${pub}T00:00:00`).getTime()
    return Number.isFinite(ts) && ts >= cutoff
  })
}

function median(nums) {
  if (!nums.length) return 0
  const s = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function mean(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0
}

function normPlatform(p) {
  if (p === undefined) return 'wechat'
  if (typeof p === 'string' && PLATFORMS.includes(p)) return p
  throw new Error(`Invalid platform "${String(p)}". Expected one of: ${PLATFORMS.join(', ')}`)
}

function fmtArticleRow(a, avgViews = 0, platform = 'wechat') {
  const views = Number(a.totals?.views || 0)
  const shares = Number(a.totals?.shares || 0)
  const followers = Number(a.totals?.followers || 0)
  if (platform === 'x') {
    const bookmarks = Number(a.totals?.bookmarks || 0)
    return {
      slug: a.slug,
      title: a.title,
      postType: a.postType || 'original',
      hasMedia: Boolean(a.hasMedia),
      hasLink: Boolean(a.hasLink),
      publishedAt: getPublishedAt(a) || null,
      impressions: views,
      impressionsVsMeanRatio: avgViews > 0 ? Number((views / avgViews).toFixed(2)) : null,
      impressionsDelta: Number(a.viewsDelta || 0),
      bookmarks,
      bookmarkRatePct: views > 0 ? Number(((bookmarks / views) * 100).toFixed(2)) : null,
      likes: Number(a.totals?.likes || 0),
      replies: Number(a.totals?.comments || 0),
      reposts: Number(a.totals?.reposts || 0),
      quotes: Number(a.totals?.quotes || 0),
      shares,
      detailExpands: Number(a.totals?.detailExpands || 0),
      profileVisits: Number(a.totals?.profileVisits || 0),
      urlClicks: Number(a.totals?.urlClicks || 0),
      follows: followers,
      interactionRatePct: views > 0 ? Number((a.interactionRate * 100).toFixed(2)) : null,
      note: a.note || '',
    }
  }
  return {
    slug: a.slug,
    title: a.title,
    publishedAt: getPublishedAt(a) || null,
    isLocal: Boolean(a.isLocal),
    wordCount: a.wordCount || 0,
    views,
    viewsVsMeanRatio: avgViews > 0 ? Number((views / avgViews).toFixed(2)) : null,
    viewsDelta: Number(a.viewsDelta || 0),
    likes: Number(a.totals?.likes || 0),
    shares,
    comments: Number(a.totals?.comments || 0),
    followers,
    completionRatePct: a.totals?.completionRate ? Number((a.totals.completionRate * 100).toFixed(1)) : null,
    interactionRatePct: views > 0 ? Number((a.interactionRate * 100).toFixed(2)) : null,
    shareRatePct: views > 0 ? Number(((shares / views) * 100).toFixed(2)) : null,
    followRatePct: views > 0 ? Number(((followers / views) * 100).toFixed(2)) : null,
    note: a.note || '',
  }
}

function readLocalArticleMarkdown(slug, maxChars = 4000) {
  const dir = join(articlesDir, slug)
  const manifestPath = join(dir, 'article.json')
  if (!existsSync(manifestPath)) return null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest.markdown) return null
    const mdPath = join(dir, manifest.markdown)
    if (!existsSync(mdPath)) return null
    const raw = readFileSync(mdPath, 'utf8')
    return {
      markdownFile: manifest.markdown,
      totalChars: raw.length,
      truncated: raw.length > maxChars,
      content: raw.slice(0, maxChars),
    }
  }
  catch {
    return null
  }
}

function buildOverviewData(range = 'all', platform = 'wechat') {
  const targetPlatform = normPlatform(platform)
  const data = store.getDashboardSummary({ platform: targetPlatform })
  const scoped = filterByRange(data.articles, range)
  const withViews = scoped.filter(a => a.totals.views > 0)
  const totalViews = scoped.reduce((s, a) => s + a.totals.views, 0)
  const totalInter = scoped.reduce((s, a) => s + a.interactions, 0)
  const totalShares = scoped.reduce((s, a) => s + a.totals.shares, 0)
  const scopedFollowers = scoped.reduce((s, a) => s + a.totals.followers, 0)

  if (targetPlatform === 'x') {
    const totalBookmarks = scoped.reduce((s, a) => s + Number(a.totals.bookmarks || 0), 0)
    const totalReplies = scoped.reduce((s, a) => s + Number(a.totals.comments || 0), 0)
    const totalDetailExpands = scoped.reduce((s, a) => s + Number(a.totals.detailExpands || 0), 0)
    const totalProfileVisits = scoped.reduce((s, a) => s + Number(a.totals.profileVisits || 0), 0)
    const totalUrlClicks = scoped.reduce((s, a) => s + Number(a.totals.urlClicks || 0), 0)
    const postTypeBreakdown = {}
    for (const a of scoped) {
      const pt = a.postType || 'original'
      postTypeBreakdown[pt] = (postTypeBreakdown[pt] || 0) + 1
    }
    return {
      platform: 'x',
      updatedAt: data.updatedAt,
      range,
      scopedPostMetrics: {
        totalPosts: scoped.length,
        postsWithImpressions: withViews.length,
        totalImpressions: totalViews,
        meanImpressions: Math.round(mean(withViews.map(a => a.totals.views))),
        medianImpressions: Math.round(median(withViews.map(a => a.totals.views))),
        totalBookmarks,
        avgBookmarkRatePct: totalViews > 0 ? Number(((totalBookmarks / totalViews) * 100).toFixed(2)) : 0,
        totalInteractions: totalInter,
        totalReplies,
        totalShares,
        totalDetailExpands,
        totalProfileVisits,
        totalUrlClicks,
        scopedFollows: scopedFollowers,
        hasAnalyticsMetrics: totalDetailExpands > 0 || totalProfileVisits > 0 || totalUrlClicks > 0,
        postTypeBreakdown,
      },
      accountAudience: data.audience
        ? {
            capturedAt: data.audience.capturedAt,
            handle: data.audience.handle || '',
            totalFollowers: data.audience.totalFollowers,
            following: data.audience.following || 0,
            isBlueVerified: Boolean(data.audience.isBlueVerified),
            verifiedFollowers: Number(data.audience.verifiedFollowers || 0),
            verifiedFollowerRatePct: data.audience.totalFollowers > 0 && data.audience.verifiedFollowers > 0
              ? Number(((data.audience.verifiedFollowers / data.audience.totalFollowers) * 100).toFixed(1))
              : null,
            activeFollowers24h: Number(data.audience.activeFollowers24h || 0),
            activeFollowerRate24hPct: data.audience.totalFollowers > 0 && data.audience.activeFollowers24h > 0
              ? Number(((data.audience.activeFollowers24h / data.audience.totalFollowers) * 100).toFixed(1))
              : null,
          }
        : null,
      deltas: data.deltas,
      radar: data.radar,
    }
  }

  const withComp = scoped.filter(a => a.totals.completionRate > 0)

  return {
    platform: targetPlatform,
    updatedAt: data.updatedAt,
    range,
    scopedArticleMetrics: {
      totalArticles: scoped.length,
      articlesWithViews: withViews.length,
      articlesWithCompletionRate: withComp.length,
      totalViews,
      meanViews: Math.round(mean(withViews.map(a => a.totals.views))),
      medianViews: Math.round(median(withViews.map(a => a.totals.views))),
      totalInteractions: totalInter,
      totalShares,
      avgCompletionRatePct: Number((mean(withComp.map(a => a.totals.completionRate)) * 100).toFixed(1)),
      scopedReadFollowers: scopedFollowers,
    },
    accountAudience: data.audience
      ? {
          capturedAt: data.audience.capturedAt,
          totalFollowers: data.audience.totalFollowers,
          netGain30d: data.audience.netGain30d,
          genders: data.audience.genders,
          ages: data.audience.ages,
          topProvinces: data.audience.provinces,
        }
      : null,
    accountRevenue30d: data.revenue
      ? {
          enabled: data.revenue.enabled,
          total30dCny: data.revenue.total30d,
          exposureCount: data.revenue.exposureCount || 0,
          clickCount: data.revenue.clickCount || 0,
          ecpmCny: data.revenue.ecpm || 0,
          daily: data.revenue.daily || [],
        }
      : null,
    deltas: data.deltas,
    radar: data.radar,
  }
}

function buildGroupStats(list) {
  const withViews = list.filter(a => a.totals.views > 0)
  const withComp = list.filter(a => a.totals.completionRate > 0)
  const viewsArr = withViews.map(a => a.totals.views)
  const totalViews = viewsArr.reduce((s, v) => s + v, 0)
  const totalShares = withViews.reduce((s, a) => s + a.totals.shares, 0)
  const totalFollowers = withViews.reduce((s, a) => s + a.totals.followers, 0)
  return {
    count: withViews.length,
    totalViews,
    meanViews: Math.round(mean(viewsArr)),
    medianViews: Math.round(median(viewsArr)),
    avgCompletionRatePct: Number((mean(withComp.map(a => a.totals.completionRate)) * 100).toFixed(1)),
    avgInteractionRatePct: Number((mean(withViews.map(a => a.interactionRate)) * 100).toFixed(2)),
    overallShareRatePct: totalViews > 0 ? Number(((totalShares / totalViews) * 100).toFixed(2)) : 0,
    overallFollowRatePct: totalViews > 0 ? Number(((totalFollowers / totalViews) * 100).toFixed(2)) : 0,
    topTitles: [...withViews].sort((a, b) => b.totals.views - a.totals.views).slice(0, 5).map(a => ({
      title: a.title,
      views: a.totals.views,
      completionRatePct: a.totals.completionRate ? Number((a.totals.completionRate * 100).toFixed(1)) : null,
    })),
  }
}

// --- MCP Tool Definitions ---
const TOOLS = [
  {
    name: 'get_account_overview',
    description: 'Get account overview for WeChat Official Account (KPIs, 30-day revenue, persona, deltas) or X/Twitter (impressions, bookmarks, replies, detail expands, profile visits, URL clicks, followers, deltas).',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        range: { type: 'string', enum: ['all', '30d', '7d'], description: 'Publishing date window (default: all)' },
      },
    },
  },
  {
    name: 'list_articles',
    description: 'List and filter WeChat articles or X posts with platform-native metrics (views/impressions, completionRatePct, bookmarks, detailExpands, interactionRatePct, baseline ratios, and local notes).',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        range: { type: 'string', enum: ['all', '30d', '7d'], description: 'Publishing date window (default: all)' },
        postType: { type: 'string', enum: ['original', 'thread', 'quote', 'reply'], description: 'Filter X posts by postType (only applies when platform=x)' },
        sortBy: {
          type: 'string',
          enum: ['views', 'completionRate', 'interactionRate', 'shareRate', 'followRate', 'publishedAt', 'likes', 'shares', 'followers', 'bookmarks', 'detailExpands'],
          description: 'Sort metric (default: views)',
        },
        order: { type: 'string', enum: ['desc', 'asc'], description: 'Sort order (default: desc)' },
        keyword: { type: 'string', description: 'Filter by title/Hook substring (case-insensitive)' },
        minViews: { type: 'number', description: 'Minimum views/impressions threshold' },
        minCompletionRatePct: { type: 'number', description: 'Minimum completion rate in percent (0-100, WeChat)' },
        hideZero: { type: 'boolean', description: 'Exclude 0-view drafts/old records (default: true)' },
        limit: { type: 'number', description: 'Max items to return (default: 25, max: 100)' },
      },
    },
  },
  {
    name: 'get_quadrant_breakdown',
    description: 'Split tracked items into 4 objective quadrants: for WeChat (median views × mean completion rate); for X (median impressions × mean bookmark rate or interaction rate).',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        range: { type: 'string', enum: ['all', '30d', '7d'], description: 'Publishing date window (default: all)' },
      },
    },
  },
  {
    name: 'get_recent_movers',
    description: 'Get articles/posts with positive view/impression growth since the last cross-day snapshot, highlighting long-tail items (published > 7 days ago).',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        longTailOnly: { type: 'boolean', description: 'Return only items published > 7 days ago (default: false)' },
        limit: { type: 'number', description: 'Max items to return (default: 10)' },
      },
    },
  },
  {
    name: 'compare_groups',
    description: 'Run an objective A/B traffic experiment comparison between two keyword-matched groups of titles/Hooks.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        groupAName: { type: 'string', description: 'Label for Group A' },
        groupAKeywords: { type: 'array', items: { type: 'string' }, description: 'Title keywords matching Group A (OR logic)' },
        groupBName: { type: 'string', description: 'Label for Group B' },
        groupBKeywords: { type: 'array', items: { type: 'string' }, description: 'Title keywords matching Group B (OR logic)' },
        range: { type: 'string', enum: ['all', '30d', '7d'], description: 'Publishing date window (default: all)' },
      },
      required: ['groupAKeywords', 'groupBKeywords'],
    },
  },
  {
    name: 'get_article_detail',
    description: 'Get deep analytics for a single WeChat article or X post by slug or title/Hook keyword: full metrics, comparison vs account baseline, daily snapshot history, local creator note, URL, and optionally local Markdown draft / full X text.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: PLATFORMS, description: 'Target platform (default: wechat)' },
        query: { type: 'string', description: 'Article/post slug or title/Hook substring' },
        includeContent: { type: 'boolean', description: 'Include local Markdown content (WeChat) or fullText (X) (default: false)' },
        maxContentChars: { type: 'number', description: 'Max characters of local Markdown to return (default: 3000)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'save_article_note',
    description: 'Save a short local creator note / experiment memo (e.g., title change, cover test) for an article in the local c7s database.',
    inputSchema: {
      type: 'object',
      properties: {
        articleSlug: { type: 'string', description: 'Exact article slug (from list_articles or get_article_detail)' },
        note: { type: 'string', description: 'Note text (max 500 chars; empty string clears the note)' },
      },
      required: ['articleSlug', 'note'],
    },
  },
  {
    name: 'request_sync',
    description: 'Queue an on-demand local sync request for the browser extension (via the loopback mirror queue) and optionally wait briefly for fresh data. Respects a 60s cooldown to avoid platform rate limits.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: SYNC_PLATFORMS, description: 'Target platform to refresh (defaults to wechat)' },
        waitSeconds: { type: 'number', description: 'Optional seconds to wait for extension completion (0-90, default 50 to stay under 60s MCP client timeouts; use 0 to queue without waiting)' },
      },
      required: [],
    },
  },
]

const RESOURCES = [
  {
    uri: 'c7s://wechat/overview',
    name: 'WeChat Account Overview',
    description: 'Real-time local overview of WeChat KPIs, 30-day ad revenue, audience persona, and cross-day deltas.',
    mimeType: 'application/json',
  },
  {
    uri: 'c7s://wechat/articles',
    name: 'All Tracked WeChat Articles',
    description: 'Full structured dataset of tracked WeChat articles with views, completion rates, interactions, and notes.',
    mimeType: 'application/json',
  },
  {
    uri: 'c7s://wechat/movers',
    name: 'Recent & Long-Tail Movers',
    description: 'Articles gaining views since the previous snapshot day, highlighting long-tail articles (> 7 days old).',
    mimeType: 'application/json',
  },
  {
    uri: 'c7s://x/overview',
    name: 'X (Twitter) Account Overview',
    description: 'Real-time local overview of X impressions, bookmarks, replies, engagement, author analytics, and cross-day deltas.',
    mimeType: 'application/json',
  },
]

const PROMPTS = [
  {
    name: 'morning-brief',
    description: '晨间 30 秒体检：汇总昨日新增阅读、长尾起量老文与最新流量主收益。',
    arguments: [],
  },
  {
    name: 'topic-experiment',
    description: '基于阅读×完读率四象限与历史分组对照，辅助设计下一篇选题与标题实验。',
    arguments: [
      { name: 'focus', description: '可选：你想重点对比的主题方向或关键词', required: false },
    ],
  },
  {
    name: 'monthly-review',
    description: '近 30 天账号增长、读者画像、完读率与流量主 eCPM 客观复盘。',
    arguments: [],
  },
]

function validateToolArgs(toolName, args) {
  const tool = TOOLS.find(t => t.name === toolName)
  if (!tool) throw new Error(`Unknown tool: ${toolName}`)
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error(`Invalid arguments for ${toolName}: expected object`)
  }
  const schema = tool.inputSchema || {}
  const required = Array.isArray(schema.required) ? schema.required : []
  for (const key of required) {
    if (!Object.hasOwn(args, key) || args[key] === undefined || args[key] === null) {
      throw new Error(`Missing required argument "${key}" for ${toolName}`)
    }
  }
  const props = schema.properties || {}
  for (const [key, spec] of Object.entries(props)) {
    if (!Object.hasOwn(args, key) || args[key] === undefined) continue
    const val = args[key]
    if (spec.type === 'string' && typeof val !== 'string') {
      if (key === 'platform') {
        throw new Error(`Invalid platform "${String(val)}". Expected one of: ${PLATFORMS.join(', ')}`)
      }
      throw new Error(`Invalid argument "${key}" for ${toolName}: expected string`)
    }
    if (spec.type === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) {
      throw new Error(`Invalid argument "${key}" for ${toolName}: expected finite number`)
    }
    if (spec.type === 'boolean' && typeof val !== 'boolean') {
      throw new Error(`Invalid argument "${key}" for ${toolName}: expected boolean`)
    }
    if (spec.type === 'array' && !Array.isArray(val)) {
      throw new Error(`Invalid argument "${key}" for ${toolName}: expected array`)
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(val)) {
      if (key === 'platform') {
        throw new Error(`Invalid platform "${val}". Expected one of: ${spec.enum.join(', ')}`)
      }
      throw new Error(`Invalid argument "${key}" for ${toolName}: expected one of ${spec.enum.join(', ')}`)
    }
  }
}

function executeTool(name, args = {}) {
  validateToolArgs(name, args)
  const platform = normPlatform(args.platform)

  if (name === 'get_account_overview') {
    const overview = buildOverviewData(args.range || 'all', platform)
    return { ...overview, freshness: getFreshness(overview.updatedAt) }
  }

  if (name === 'list_articles') {
    const data = store.getDashboardSummary({ platform })
    const scoped = filterByRange(data.articles, args.range || 'all')
    const hideZero = args.hideZero !== false
    const kw = String(args.keyword || '').trim().toLowerCase()
    const postTypeFilter = platform === 'x' && args.postType ? String(args.postType) : ''
    const minViews = Number(args.minViews || 0)
    const minComp = Number(args.minCompletionRatePct || 0) / 100
    const sortBy = args.sortBy || 'views'
    const dir = args.order === 'asc' ? 1 : -1
    const limit = Math.min(100, Math.max(1, Number(args.limit || 25)))

    const tracked = scoped.filter(a => a.totals.views > 0)
    const avgViews = mean(tracked.map(a => a.totals.views))

    const filtered = scoped.filter((a) => {
      if (hideZero && a.totals.views <= 0) return false
      if (postTypeFilter && (a.postType || 'original') !== postTypeFilter) return false
      if (kw && !a.title.toLowerCase().includes(kw) && !String(a.fullText || '').toLowerCase().includes(kw)) return false
      if (minViews > 0 && a.totals.views < minViews) return false
      if (minComp > 0 && a.totals.completionRate < minComp) return false
      return true
    })

    const valOf = (a) => {
      if (sortBy === 'publishedAt') return getPublishedAt(a)
      if (sortBy === 'interactionRate') return a.interactionRate
      if (sortBy === 'shareRate') return a.totals.views > 0 ? a.totals.shares / a.totals.views : 0
      if (sortBy === 'followRate') return a.totals.views > 0 ? a.totals.followers / a.totals.views : 0
      return Number(a.totals?.[sortBy] || 0)
    }

    filtered.sort((a, b) => {
      const va = valOf(a)
      const vb = valOf(b)
      if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb)) * dir
      return (va - vb) * dir
    })

    return {
      platform,
      totalMatched: filtered.length,
      returned: Math.min(limit, filtered.length),
      baselineMeanViews: Math.round(avgViews),
      articles: filtered.slice(0, limit).map(a => fmtArticleRow(a, avgViews, platform)),
    }
  }

  if (name === 'get_quadrant_breakdown') {
    const data = store.getDashboardSummary({ platform })
    const scoped = filterByRange(data.articles, args.range || 'all')

    if (platform === 'x') {
      const pts = scoped.filter(a => a.totals.views > 0)
      const hasBm = pts.some(a => Number(a.totals.bookmarks || 0) > 0)
      const rateOf = a => (hasBm ? (a.totals.bookmarks || 0) / a.totals.views : a.interactionRate)
      const medViews = median(pts.map(a => a.totals.views))
      const avgRate = mean(pts.map(rateOf))
      const avgViews = mean(pts.map(a => a.totals.views))
      const quadrants = {
        high_impressions_high_rate: [],
        low_impressions_high_rate: [],
        high_impressions_low_rate: [],
        low_impressions_low_rate: [],
      }
      for (const a of pts) {
        const highV = a.totals.views >= medViews
        const highR = rateOf(a) >= avgRate
        const row = fmtArticleRow(a, avgViews, 'x')
        if (highV && highR) quadrants.high_impressions_high_rate.push(row)
        else if (!highV && highR) quadrants.low_impressions_high_rate.push(row)
        else if (highV && !highR) quadrants.high_impressions_low_rate.push(row)
        else quadrants.low_impressions_low_rate.push(row)
      }
      return {
        platform: 'x',
        range: args.range || 'all',
        rateMetric: hasBm ? 'bookmarkRate' : 'interactionRate',
        sampleSize: pts.length,
        thresholds: {
          medianImpressions: Math.round(medViews),
          meanRatePct: Number((avgRate * 100).toFixed(2)),
        },
        counts: {
          high_impressions_high_rate: quadrants.high_impressions_high_rate.length,
          low_impressions_high_rate: quadrants.low_impressions_high_rate.length,
          high_impressions_low_rate: quadrants.high_impressions_low_rate.length,
          low_impressions_low_rate: quadrants.low_impressions_low_rate.length,
        },
        quadrants,
      }
    }

    const pts = scoped.filter(a => a.totals.views > 0 && a.totals.completionRate > 0)
    const medViews = median(pts.map(a => a.totals.views))
    const avgComp = mean(pts.map(a => a.totals.completionRate))
    const avgViews = mean(pts.map(a => a.totals.views))

    const quadrants = {
      high_views_high_completion: [],
      low_views_high_completion: [],
      high_views_low_completion: [],
      low_views_low_completion: [],
    }
    for (const a of pts) {
      const highV = a.totals.views >= medViews
      const highC = a.totals.completionRate >= avgComp
      const row = fmtArticleRow(a, avgViews, platform)
      if (highV && highC) quadrants.high_views_high_completion.push(row)
      else if (!highV && highC) quadrants.low_views_high_completion.push(row)
      else if (highV && !highC) quadrants.high_views_low_completion.push(row)
      else quadrants.low_views_low_completion.push(row)
    }
    return {
      range: args.range || 'all',
      sampleSize: pts.length,
      thresholds: {
        medianViews: Math.round(medViews),
        meanCompletionRatePct: Number((avgComp * 100).toFixed(1)),
      },
      counts: {
        high_views_high_completion: quadrants.high_views_high_completion.length,
        low_views_high_completion: quadrants.low_views_high_completion.length,
        high_views_low_completion: quadrants.high_views_low_completion.length,
        low_views_low_completion: quadrants.low_views_low_completion.length,
      },
      quadrants,
    }
  }

  if (name === 'get_recent_movers') {
    const data = store.getDashboardSummary({ platform })
    const deltas = data.deltas || {}
    const limit = Math.min(50, Math.max(1, Number(args.limit || 10)))
    let movers = Array.isArray(deltas.movers) ? deltas.movers : []
    if (args.longTailOnly) {
      movers = movers.filter(m => m.isLongTail)
    }
    return {
      platform,
      latestDay: deltas.latestDay || null,
      baselineDay: deltas.baselineDay || null,
      totalViewsDelta: deltas.viewsDelta || 0,
      totalInteractionsDelta: deltas.interactionsDelta || 0,
      latestRevenueDay: deltas.latestRevenueDay || null,
      movers: movers.slice(0, limit),
    }
  }

  if (name === 'compare_groups') {
    const data = store.getDashboardSummary({ platform })
    const scoped = filterByRange(data.articles, args.range || 'all')
    const kwsA = (args.groupAKeywords || []).map(k => String(k).toLowerCase()).filter(Boolean)
    const kwsB = (args.groupBKeywords || []).map(k => String(k).toLowerCase()).filter(Boolean)
    const matchAny = (a, kws) => {
      const hay = `${a.title} ${a.fullText || ''}`.toLowerCase()
      return kws.some(k => hay.includes(k))
    }
    const listA = scoped.filter(a => matchAny(a, kwsA))
    const listB = scoped.filter(a => matchAny(a, kwsB))
    return {
      platform,
      range: args.range || 'all',
      groupA: { name: args.groupAName || kwsA.join('/'), keywords: kwsA, stats: buildGroupStats(listA) },
      groupB: { name: args.groupBName || kwsB.join('/'), keywords: kwsB, stats: buildGroupStats(listB) },
    }
  }

  if (name === 'get_article_detail') {
    const data = store.getDashboardSummary({ platform })
    const q = String(args.query || '').trim().toLowerCase()
    const match = data.articles.find(a => a.slug.toLowerCase() === q)
      || data.articles.find(a => a.title.toLowerCase().includes(q) || String(a.fullText || '').toLowerCase().includes(q))
    if (!match) {
      return { found: false, platform, query: args.query, error: 'No matching article found' }
    }
    const tracked = data.articles.filter(a => a.totals.views > 0)
    const avgViews = mean(tracked.map(a => a.totals.views))
    const withComp = tracked.filter(a => a.totals.completionRate > 0)
    const avgComp = mean(withComp.map(a => a.totals.completionRate))
    const avgInter = mean(tracked.map(a => a.interactionRate))

    const detail = {
      found: true,
      platform,
      article: fmtArticleRow(match, avgViews, platform),
      url: getArticleUrl(match),
      vsAccountBaseline: {
        accountMeanViews: Math.round(avgViews),
        viewsRatio: avgViews > 0 ? Number((match.totals.views / avgViews).toFixed(2)) : null,
        accountMeanCompletionRatePct: Number((avgComp * 100).toFixed(1)),
        completionDiffPp: match.totals.completionRate && avgComp
          ? Number(((match.totals.completionRate - avgComp) * 100).toFixed(1))
          : null,
        accountMeanInteractionRatePct: Number((avgInter * 100).toFixed(2)),
        interactionDiffPp: match.totals.views && avgInter
          ? Number(((match.interactionRate - avgInter) * 100).toFixed(2))
          : null,
      },
      history: match.history || [],
    }

    if (args.includeContent) {
      if (platform === 'x' && match.fullText) {
        detail.fullText = match.fullText
      }
      else if (match.isLocal) {
        detail.localMarkdown = readLocalArticleMarkdown(match.slug, Number(args.maxContentChars || 3000))
      }
    }
    return detail
  }

  if (name === 'save_article_note') {
    return store.saveNote({ articleSlug: args.articleSlug, note: args.note })
  }

  if (name === 'request_sync') {
    const target = args.platform || 'wechat'
    const enq = enqueueSyncRequest(store.dataFile, { platform: target })
    let freshness
    try { freshness = getFreshness(store.readDb().updatedAt) }
    catch { freshness = { updatedAt: null, ageMinutes: null, isStale: true, readError: true } }
    if (enq.cooldown) {
      return {
        ok: true,
        status: 'cooldown',
        retryAfterSec: enq.retryAfterSec,
        request: enq.request,
        freshness,
        message: `Cooldown active (${enq.retryAfterSec}s left). Returning current snapshot metadata.`,
      }
    }
    return {
      ok: true,
      status: 'pending',
      deduplicated: Boolean(enq.deduplicated),
      request: enq.request,
      freshness,
      message: 'Sync request queued locally. Waiting for extension poll.',
    }
  }

  throw new Error(`Unknown tool: ${name}`)
}

function readResource(uri) {
  if (uri === 'c7s://wechat/overview') {
    return JSON.stringify(buildOverviewData('all', 'wechat'), null, 2)
  }
  if (uri === 'c7s://wechat/articles') {
    return JSON.stringify(executeTool('list_articles', { platform: 'wechat', limit: 100, hideZero: true }), null, 2)
  }
  if (uri === 'c7s://wechat/movers') {
    return JSON.stringify(executeTool('get_recent_movers', { platform: 'wechat', limit: 20 }), null, 2)
  }
  if (uri === 'c7s://x/overview') {
    return JSON.stringify(buildOverviewData('all', 'x'), null, 2)
  }
  throw new Error(`Unknown resource URI: ${uri}`)
}

function getPromptMessages(name, args = {}) {
  if (name === 'morning-brief') {
    return {
      description: '晨间 30 秒体检',
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: '请调用 c7s 的 get_account_overview 和 get_recent_movers，用简洁的要点汇总我公众号最近的真实增量：1) 较上一同步日新增了多少阅读与互动；2) 哪些发布超过 7 天的老文仍在长尾起量；3) 流量主最新单日收益与近 30 日 eCPM。只陈述客观数据与异常变化，不做泛泛说教。',
        },
      }],
    }
  }
  if (name === 'topic-experiment') {
    const focusNote = args.focus ? `重点对比与「${args.focus}」相关的文章表现。` : ''
    return {
      description: '选题与标题流量实验分析',
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `请调用 c7s 的 get_quadrant_breakdown 与 list_articles，帮我做一次客观的流量实验复盘：1) 列出「高完读·低阅读」象限中值得二次包装的文章；2) 对比「高阅读·高完读」与「高阅读·低完读」在标题结构与转发率上的差异；3) ${focusNote}基于真实历史数据给出 2-3 个可验证的下一篇实验假设。`,
        },
      }],
    }
  }
  if (name === 'monthly-review') {
    return {
      description: '近 30 天全景复盘',
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: '请调用 c7s 的 get_account_overview(range="30d") 和 list_articles(range="30d", limit=30)，帮我输出一份近 30 天微信公众号客观数据复盘，包含：发文与阅读大盘、完读率分布、读者画像特征、流量主收益与 eCPM 表现，以及表现最突出的 3 篇文章。',
        },
      }],
    }
  }
  throw new Error(`Unknown prompt: ${name}`)
}

// --- JSON-RPC 2.0 over stdio ---
function sendResponse(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

function handleRequest(req) {
  const { id, method, params } = req
  // Notifications (no id) require no response
  if (id === undefined || id === null) return

  try {
    if (method === 'initialize') {
      return sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: {
            tools: {},
            resources: {},
            prompts: {},
          },
          serverInfo: {
            name: 'c7s-mcp',
            version: '1.3.1',
          },
        },
      })
    }

    if (method === 'ping') {
      return sendResponse({ jsonrpc: '2.0', id, result: {} })
    }

    if (method === 'tools/list') {
      return sendResponse({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
    }

    if (method === 'tools/call') {
      const toolName = params?.name
      const toolArgs = params?.arguments || {}
      const result = executeTool(toolName, toolArgs)
      if (toolName === 'request_sync' && result.status === 'pending') {
        const rawWait = Number(toolArgs.waitSeconds ?? 50)
        const waitSec = Number.isFinite(rawWait) ? Math.min(90, Math.max(0, rawWait)) : 50
        if (waitSec > 0) {
          const reqId = result.request?.id
          const deadline = Date.now() + waitSec * 1000
          const poll = () => {
            try {
              const cur = readSyncRequest(store.dataFile)
              const safeFreshness = () => {
                try { return getFreshness(store.readDb().updatedAt) }
                catch { return { updatedAt: null, ageMinutes: null, isStale: true, readError: true } }
              }
              if (cur && cur.id === reqId && cur.status !== 'pending') {
                return sendResponse({
                  jsonrpc: '2.0',
                  id,
                  result: {
                    content: [{
                      type: 'text',
                      text: JSON.stringify({
                        ok: cur.status === 'done',
                        status: cur.status,
                        request: cur,
                        freshness: safeFreshness(),
                        message: cur.message || (cur.status === 'done' ? 'Sync completed.' : 'Sync failed.'),
                      }, null, 2),
                    }],
                  },
                })
              }
              if (Date.now() >= deadline) {
                return sendResponse({
                  jsonrpc: '2.0',
                  id,
                  result: {
                    content: [{
                      type: 'text',
                      text: JSON.stringify({
                        ...result,
                        freshness: safeFreshness(),
                        message: `Sync request ${reqId} is still pending after ${waitSec}s. Ensure the browser is open with c7s extension (MCP auto-sync enabled) and the local mirror is running.`,
                      }, null, 2),
                    }],
                  },
                })
              }
              setTimeout(poll, 500)
            }
            catch (err) {
              return sendResponse({
                jsonrpc: '2.0',
                id,
                error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
              })
            }
          }
          setTimeout(poll, 500)
          return
        }
      }
      return sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      })
    }

    if (method === 'resources/list') {
      return sendResponse({ jsonrpc: '2.0', id, result: { resources: RESOURCES } })
    }

    if (method === 'resources/read') {
      const text = readResource(params?.uri)
      return sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri: params?.uri, mimeType: 'application/json', text }],
        },
      })
    }

    if (method === 'prompts/list') {
      return sendResponse({ jsonrpc: '2.0', id, result: { prompts: PROMPTS } })
    }

    if (method === 'prompts/get') {
      const result = getPromptMessages(params?.name, params?.arguments || {})
      return sendResponse({ jsonrpc: '2.0', id, result })
    }

    return sendResponse({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    })
  }
  catch (err) {
    return sendResponse({
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    })
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    handleRequest(JSON.parse(trimmed))
  }
  catch (err) {
    sendResponse({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
    })
  }
})
