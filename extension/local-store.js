// Pure browser-side Local-First storage & analytics engine (zero Node.js required).
// Persists creator data in chrome.storage.local under key "c7sDb".

const DB_KEY = 'c7sDb'

export const PLATFORM_LABELS = {
  wechat: '微信公众号',
  x: '𝕏 (Twitter)',
}

function calcInteractions(platform, m = {}) {
  const base = Number(m.likes || 0) + Number(m.comments || 0) + Number(m.shares || 0)
  return platform === 'x' ? base + Number(m.bookmarks || 0) : base
}

function normalizePlatformArticleId(platform, rawId) {
  const s = String(rawId || '').trim()
  if (platform === 'wechat' && /^\d+_1$/.test(s)) {
    return s.slice(0, -2)
  }
  return s
}

function normalizeTitle(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim()
}

function toNumber(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export function emptyDb() {
  return {
    version: 2,
    updatedAt: null,
    syncLogs: [],
    bindings: {},
    notesBySlug: {},
    audienceByPlatform: {},
    revenueByPlatform: {},
    snapshots: [],
  }
}

export async function readLocalDb() {
  const res = await chrome.storage.local.get({ [DB_KEY]: null })
  const parsed = res[DB_KEY]
  if (!parsed || typeof parsed !== 'object') return emptyDb()
  return {
    ...emptyDb(),
    ...parsed,
    syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
    bindings: parsed.bindings && typeof parsed.bindings === 'object' ? parsed.bindings : {},
    notesBySlug: parsed.notesBySlug && typeof parsed.notesBySlug === 'object' ? parsed.notesBySlug : {},
    audienceByPlatform: parsed.audienceByPlatform && typeof parsed.audienceByPlatform === 'object' ? parsed.audienceByPlatform : {},
    revenueByPlatform: parsed.revenueByPlatform && typeof parsed.revenueByPlatform === 'object' ? parsed.revenueByPlatform : {},
    snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
  }
}

export async function writeLocalDb(db) {
  db.updatedAt = new Date().toISOString()
  // Rolling 90-day retention for historical snapshots (always keeps latest snapshot per article)
  const cutoffIso = new Date(Date.now() - 90 * 86400_000).toISOString()
  if (db.snapshots.length > 2500) {
    const latestByKey = new Map()
    const bySlugDay = new Map()
    for (const s of db.snapshots) {
      const baseKey = `${s.articleSlug}::${s.platform}`
      const prevLatest = latestByKey.get(baseKey)
      if (!prevLatest || s.capturedAt >= prevLatest.capturedAt) {
        latestByKey.set(baseKey, s)
      }
      if (String(s.capturedAt || '') >= cutoffIso) {
        const dayKey = `${baseKey}::${String(s.capturedAt || '').slice(0, 10)}`
        const prevDay = bySlugDay.get(dayKey)
        if (!prevDay || s.capturedAt >= prevDay.capturedAt) {
          bySlugDay.set(dayKey, s)
        }
      }
    }
    const merged = new Map(bySlugDay)
    for (const [k, s] of latestByKey) {
      merged.set(`${k}::${String(s.capturedAt || '').slice(0, 10)}`, s)
    }
    db.snapshots = [...merged.values()].sort((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt)))
  }
  await chrome.storage.local.set({ [DB_KEY]: db })
  return db
}

export async function ingestLocalPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid payload')
  }
  const platform = String(payload.platform || 'wechat').toLowerCase()
  const items = Array.isArray(payload.items) ? payload.items : []
  const hasAudience = payload.audience && typeof payload.audience === 'object'
  const hasRevenue = payload.revenue && typeof payload.revenue === 'object'

  const capturedAt = payload.capturedAt || new Date().toISOString()
  const source = String(payload.source || 'extension')
  const db = await readLocalDb()

  if (hasAudience) {
    const aud = {
      capturedAt,
      source,
      totalFollowers: toNumber(payload.audience.totalFollowers),
      netGain30d: Number(payload.audience.netGain30d || 0),
      genders: Array.isArray(payload.audience.genders) ? payload.audience.genders : [],
      ages: Array.isArray(payload.audience.ages) ? payload.audience.ages : [],
      provinces: Array.isArray(payload.audience.provinces) ? payload.audience.provinces : [],
    }
    if (payload.audience.handle) aud.handle = String(payload.audience.handle)
    if (payload.audience.following !== undefined) aud.following = toNumber(payload.audience.following)
    if (payload.audience.isBlueVerified !== undefined) aud.isBlueVerified = Boolean(payload.audience.isBlueVerified)
    if (payload.audience.totalPosts !== undefined) aud.totalPosts = toNumber(payload.audience.totalPosts)
    if (payload.audience.verifiedFollowers !== undefined) aud.verifiedFollowers = toNumber(payload.audience.verifiedFollowers)
    if (payload.audience.activeFollowers24h !== undefined) aud.activeFollowers24h = toNumber(payload.audience.activeFollowers24h)
    db.audienceByPlatform[platform] = aud
  }

  if (hasRevenue) {
    db.revenueByPlatform[platform] = {
      capturedAt,
      source,
      enabled: Boolean(payload.revenue.enabled),
      total30d: Number(payload.revenue.total30d || 0),
      exposureCount: toNumber(payload.revenue.exposureCount),
      clickCount: toNumber(payload.revenue.clickCount),
      reqSuccCount: toNumber(payload.revenue.reqSuccCount),
      ecpm: toNumber(payload.revenue.ecpm),
      currency: payload.revenue.currency || 'CNY',
      note: payload.revenue.note || '',
      daily: Array.isArray(payload.revenue.daily) ? payload.revenue.daily : [],
    }
  }

  let accepted = 0
  for (const raw of items) {
    if (!raw || !raw.title) continue
    const platformArticleId = normalizePlatformArticleId(platform, raw.platformArticleId || normalizeTitle(raw.title) || Date.now())
    const bindingKey = `${platform}:${platformArticleId}`
    const articleSlug = db.bindings[bindingKey] || raw.articleSlug || `ext:${platform}:${platformArticleId}`

    const metrics = {
      views: toNumber(raw.views ?? raw.metrics?.views),
      impressions: toNumber(raw.impressions ?? raw.metrics?.impressions),
      ctr: toNumber(raw.ctr ?? raw.metrics?.ctr),
      likes: toNumber(raw.likes ?? raw.metrics?.likes),
      comments: toNumber(raw.comments ?? raw.metrics?.comments),
      shares: toNumber(raw.shares ?? raw.metrics?.shares),
      followers: toNumber(raw.followers ?? raw.metrics?.followers),
      completionRate: toNumber(raw.completionRate ?? raw.metrics?.completionRate),
      revenue: toNumber(raw.revenue ?? raw.metrics?.revenue),
      bookmarks: toNumber(raw.bookmarks ?? raw.metrics?.bookmarks),
      reposts: toNumber(raw.reposts ?? raw.metrics?.reposts),
      quotes: toNumber(raw.quotes ?? raw.metrics?.quotes),
      detailExpands: toNumber(raw.detailExpands ?? raw.metrics?.detailExpands),
      profileVisits: toNumber(raw.profileVisits ?? raw.metrics?.profileVisits),
      urlClicks: toNumber(raw.urlClicks ?? raw.metrics?.urlClicks),
      engagements: toNumber(raw.engagements ?? raw.metrics?.engagements),
      mediaViews: toNumber(raw.mediaViews ?? raw.metrics?.mediaViews),
    }

    const snap = {
      id: `${platform}_${platformArticleId}_${Date.now()}_${accepted}`,
      capturedAt,
      source,
      platform,
      platformArticleId,
      articleSlug,
      title: String(raw.title).trim(),
      publishedAt: raw.publishedAt || capturedAt.slice(0, 10),
      url: raw.url || '',
      metrics,
    }
    if (raw.postType) snap.postType = String(raw.postType)
    if (raw.authorHandle) snap.authorHandle = String(raw.authorHandle)
    if (raw.hasMedia !== undefined) snap.hasMedia = Boolean(raw.hasMedia)
    if (raw.hasLink !== undefined) snap.hasLink = Boolean(raw.hasLink)
    if (raw.fullText) snap.fullText = String(raw.fullText)
    db.snapshots.push(snap)
    accepted++
  }

  db.syncLogs.unshift({
    id: `sync_${Date.now()}`,
    capturedAt,
    platform,
    source,
    accepted,
  })
  db.syncLogs = db.syncLogs.slice(0, 100)

  await writeLocalDb(db)
  return { ok: true, platform, source, accepted, capturedAt }
}

export async function saveLocalNote({ articleSlug, note }) {
  const db = await readLocalDb()
  const slug = String(articleSlug || '').trim()
  if (!slug) throw new Error('Missing articleSlug')
  const cleaned = String(note || '').trim().slice(0, 500)
  if (cleaned) db.notesBySlug[slug] = cleaned
  else delete db.notesBySlug[slug]
  await writeLocalDb(db)
  return { ok: true, articleSlug: slug, note: cleaned }
}

export async function importLocalDbBackup(rawJson) {
  if (!rawJson || typeof rawJson !== 'object' || !Array.isArray(rawJson.snapshots)) {
    throw new Error('无效的 c7s 备份 JSON（缺少 snapshots 数组）')
  }
  const next = {
    ...emptyDb(),
    ...rawJson,
    syncLogs: Array.isArray(rawJson.syncLogs) ? rawJson.syncLogs.slice(0, 100) : [],
    bindings: rawJson.bindings && typeof rawJson.bindings === 'object' ? rawJson.bindings : {},
    notesBySlug: rawJson.notesBySlug && typeof rawJson.notesBySlug === 'object' ? rawJson.notesBySlug : {},
    audienceByPlatform: rawJson.audienceByPlatform && typeof rawJson.audienceByPlatform === 'object' ? rawJson.audienceByPlatform : {},
    revenueByPlatform: rawJson.revenueByPlatform && typeof rawJson.revenueByPlatform === 'object' ? rawJson.revenueByPlatform : {},
    snapshots: rawJson.snapshots.map((s) => {
      const pid = normalizePlatformArticleId(s.platform || 'wechat', s.platformArticleId)
      const slug = (s.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(String(s.articleSlug || '')))
        ? String(s.articleSlug).slice(0, -2)
        : s.articleSlug
      return { ...s, platformArticleId: pid, articleSlug: slug }
    }),
  }
  await writeLocalDb(next)
  return { ok: true, snapshots: next.snapshots.length }
}

export async function getLocalDashboardSummary({ platform = 'wechat' } = {}) {
  const db = await readLocalDb()
  const filteredSnaps = platform === 'all'
    ? db.snapshots
    : db.snapshots.filter(s => s.platform === platform)

  const latestMap = new Map()
  const allDays = new Set()
  const articleDayMap = new Map()

  for (const snap of filteredSnaps) {
    const normSlug = snap.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(snap.articleSlug)
      ? snap.articleSlug.slice(0, -2)
      : snap.articleSlug
    const normSnap = normSlug === snap.articleSlug
      ? snap
      : { ...snap, articleSlug: normSlug, platformArticleId: normalizePlatformArticleId(snap.platform, snap.platformArticleId) }

    const key = `${normSlug}::${snap.platform}`
    const prevLatest = latestMap.get(key)
    if (!prevLatest || snap.capturedAt >= prevLatest.capturedAt) {
      latestMap.set(key, normSnap)
    }

    const day = String(snap.capturedAt || '').slice(0, 10)
    if (day) {
      allDays.add(day)
      if (!articleDayMap.has(normSlug)) articleDayMap.set(normSlug, new Map())
      const prevDay = articleDayMap.get(normSlug).get(day)
      if (!prevDay || snap.capturedAt >= prevDay.capturedAt) {
        articleDayMap.get(normSlug).set(day, normSnap)
      }
    }
  }

  const sortedDays = [...allDays].sort()
  const latestDay = sortedDays[sortedDays.length - 1] || null
  const baselineDay = sortedDays.length >= 2 ? sortedDays[sortedDays.length - 2] : null

  const articleMap = new Map()
  for (const snap of latestMap.values()) {
    if (!articleMap.has(snap.articleSlug)) {
      articleMap.set(snap.articleSlug, {
        slug: snap.articleSlug,
        title: snap.title,
        isLocal: false,
        wordCount: 0,
        imageCount: 0,
        updatedAt: snap.capturedAt,
        note: db.notesBySlug[snap.articleSlug] || '',
        postType: snap.postType || '',
        authorHandle: snap.authorHandle || '',
        hasMedia: Boolean(snap.hasMedia),
        hasLink: Boolean(snap.hasLink),
        fullText: snap.fullText || '',
        platforms: {},
        totals: {
          views: 0, likes: 0, comments: 0, shares: 0, followers: 0, revenue: 0, completionRate: 0,
          bookmarks: 0, reposts: 0, quotes: 0, detailExpands: 0, profileVisits: 0, urlClicks: 0, engagements: 0, mediaViews: 0,
        },
      })
    }
    const row = articleMap.get(snap.articleSlug)
    if (!row.postType && snap.postType) row.postType = snap.postType
    if (!row.authorHandle && snap.authorHandle) row.authorHandle = snap.authorHandle
    if (!row.hasMedia && snap.hasMedia) row.hasMedia = true
    if (!row.hasLink && snap.hasLink) row.hasLink = true
    if (!row.fullText && snap.fullText) row.fullText = snap.fullText
    row.platforms[snap.platform] = {
      platformArticleId: snap.platformArticleId,
      title: snap.title,
      publishedAt: snap.publishedAt,
      capturedAt: snap.capturedAt,
      source: snap.source,
      url: snap.url,
      metrics: snap.metrics,
    }
  }

  const articles = []
  const nowMs = Date.now()
  const movers = []
  let totalViewsDelta = 0
  let totalInterDelta = 0

  for (const row of articleMap.values()) {
    const pEntries = Object.entries(row.platforms)
    const pList = pEntries.map(([, p]) => p)
    let compSum = 0
    let compCount = 0
    let interSum = 0
    for (const [pKey, p] of pEntries) {
      row.totals.views += Number(p.metrics?.views || 0)
      row.totals.likes += Number(p.metrics?.likes || 0)
      row.totals.comments += Number(p.metrics?.comments || 0)
      row.totals.shares += Number(p.metrics?.shares || 0)
      row.totals.followers += Number(p.metrics?.followers || 0)
      row.totals.revenue = Number((row.totals.revenue + Number(p.metrics?.revenue || 0)).toFixed(2))
      row.totals.bookmarks += Number(p.metrics?.bookmarks || 0)
      row.totals.reposts += Number(p.metrics?.reposts || 0)
      row.totals.quotes += Number(p.metrics?.quotes || 0)
      row.totals.detailExpands += Number(p.metrics?.detailExpands || 0)
      row.totals.profileVisits += Number(p.metrics?.profileVisits || 0)
      row.totals.urlClicks += Number(p.metrics?.urlClicks || 0)
      row.totals.engagements += Number(p.metrics?.engagements || 0)
      row.totals.mediaViews += Number(p.metrics?.mediaViews || 0)
      interSum += calcInteractions(pKey, p.metrics)
      if (Number(p.metrics?.completionRate || 0) > 0) {
        compSum += Number(p.metrics.completionRate)
        compCount++
      }
    }
    row.totals.completionRate = compCount > 0 ? Number((compSum / compCount).toFixed(3)) : 0
    row.interactions = interSum
    row.interactionRate = row.totals.views > 0 ? Number((row.interactions / row.totals.views).toFixed(4)) : 0

    const dMap = articleDayMap.get(row.slug)
    let history = dMap
      ? [...dMap.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([date, s]) => ({
          date,
          views: Number(s.metrics?.views || 0),
          interactions: calcInteractions(s.platform, s.metrics),
        }))
      : []
    // If only 1 day exists so far, fallback to intraday sync points (HH:mm) so users see live progress on day 1
    if (history.length < 2) {
      const sameArticleSnaps = filteredSnaps
        .filter((s) => {
          const ns = s.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(s.articleSlug) ? s.articleSlug.slice(0, -2) : s.articleSlug
          return ns === row.slug
        })
        .sort((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt)))
        .slice(-12)
      if (sameArticleSnaps.length >= 2) {
        history = sameArticleSnaps.map((s) => {
          const d = new Date(s.capturedAt)
          const label = Number.isNaN(d.getTime())
            ? String(s.capturedAt || '').slice(11, 16)
            : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
          return {
            date: label,
            views: Number(s.metrics?.views || 0),
            interactions: calcInteractions(s.platform, s.metrics),
          }
        })
      }
    }
    row.history = history

    let viewsDelta = 0
    let interDelta = 0
    if (baselineDay && dMap && dMap.has(baselineDay) && row.totals.views > 0) {
      const baseSnap = dMap.get(baselineDay)
      const baseViews = Number(baseSnap.metrics?.views || 0)
      const baseInter = calcInteractions(baseSnap.platform, baseSnap.metrics)
      if (baseViews > 0) {
        viewsDelta = Math.max(0, row.totals.views - baseViews)
        interDelta = Math.max(0, row.interactions - baseInter)
      }
    }
    row.viewsDelta = viewsDelta
    row.interactionsDelta = interDelta
    totalViewsDelta += viewsDelta
    totalInterDelta += interDelta

    if (viewsDelta > 0) {
      const pubDate = pList.map(p => p.publishedAt).filter(Boolean).sort()[0] || ''
      const pubMs = pubDate ? new Date(`${pubDate}T00:00:00`).getTime() : NaN
      const isLongTail = Number.isFinite(pubMs) && (nowMs - pubMs) > 7 * 86400_000
      movers.push({
        slug: row.slug,
        title: row.title,
        publishedAt: pubDate,
        views: row.totals.views,
        viewsDelta,
        isLongTail,
      })
    }

    articles.push(row)
  }

  articles.sort((a, b) => b.totals.views - a.totals.views || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  movers.sort((a, b) => b.viewsDelta - a.viewsDelta || b.views - a.views)

  const kpi = {
    articleCount: articles.length,
    trackedCount: articles.filter(a => Object.keys(a.platforms).length > 0).length,
    totalViews: 0,
    totalInteractions: 0,
    totalShares: 0,
    totalFollowers: 0,
    totalRevenue: 0,
    avgCompletionRate: 0,
    totalBookmarks: 0,
    totalDetailExpands: 0,
    totalProfileVisits: 0,
    totalUrlClicks: 0,
    hasAnalyticsMetrics: false,
  }
  let compSum = 0
  let compCount = 0
  for (const a of articles) {
    kpi.totalViews += a.totals.views
    kpi.totalInteractions += a.interactions
    kpi.totalShares += a.totals.shares
    kpi.totalFollowers += a.totals.followers
    kpi.totalRevenue = Number((kpi.totalRevenue + a.totals.revenue).toFixed(2))
    kpi.totalBookmarks += a.totals.bookmarks
    kpi.totalDetailExpands += a.totals.detailExpands
    kpi.totalProfileVisits += a.totals.profileVisits
    kpi.totalUrlClicks += a.totals.urlClicks
    if (a.totals.completionRate > 0) {
      compSum += a.totals.completionRate
      compCount++
    }
  }
  kpi.hasAnalyticsMetrics = kpi.totalDetailExpands > 0 || kpi.totalProfileVisits > 0 || kpi.totalUrlClicks > 0
  kpi.avgCompletionRate = compCount > 0 ? Number((compSum / compCount).toFixed(3)) : 0

  const tracked = articles.filter(a => a.totals.views > 0)
  const avgViews = tracked.length ? kpi.totalViews / tracked.length : 0
  const avgInteractionRate = tracked.length ? tracked.reduce((acc, a) => acc + a.interactionRate, 0) / tracked.length : 0
  const avgShareRate = tracked.length ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.shares / a.totals.views : 0), 0) / tracked.length : 0
  const avgFollowRate = tracked.length ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.followers / a.totals.views : 0), 0) / tracked.length : 0
  const clamp100 = v => Math.max(0, Math.min(100, Math.round(v)))
  let radar
  if (platform === 'x') {
    const avgBookmarkRate = tracked.length ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.bookmarks / a.totals.views : 0), 0) / tracked.length : 0
    const avgReplyRate = tracked.length ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.comments / a.totals.views : 0), 0) / tracked.length : 0
    const avgExpandRate = tracked.length ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.detailExpands / a.totals.views : 0), 0) / tracked.length : 0
    radar = [
      { key: 'reach', label: '曝光触达', value: clamp100((avgViews / 3000) * 100), raw: `${Math.round(avgViews)} 均曝` },
      { key: 'bookmark', label: '书签留存', value: clamp100((avgBookmarkRate / 0.03) * 100), raw: `${(avgBookmarkRate * 100).toFixed(2)}%` },
      { key: 'reply', label: '讨论回复', value: clamp100((avgReplyRate / 0.02) * 100), raw: `${(avgReplyRate * 100).toFixed(2)}%` },
      { key: 'share', label: '转发破圈', value: clamp100((avgShareRate / 0.02) * 100), raw: `${(avgShareRate * 100).toFixed(2)}%` },
      { key: 'expand', label: '展开转化', value: clamp100((avgExpandRate / 0.08) * 100), raw: `${(avgExpandRate * 100).toFixed(2)}%` },
    ]
  }
  else {
    radar = [
      { key: 'reach', label: '阅读触达', value: clamp100((avgViews / 5000) * 100), raw: `${Math.round(avgViews)} 均读` },
      { key: 'completion', label: '完读留存', value: clamp100((kpi.avgCompletionRate / 0.75) * 100), raw: `${(kpi.avgCompletionRate * 100).toFixed(1)}%` },
      { key: 'interaction', label: '互动热度', value: clamp100((avgInteractionRate / 0.12) * 100), raw: `${(avgInteractionRate * 100).toFixed(1)}%` },
      { key: 'share', label: '转发传播', value: clamp100((avgShareRate / 0.05) * 100), raw: `${(avgShareRate * 100).toFixed(1)}%` },
      { key: 'growth', label: '涨粉转化', value: clamp100((avgFollowRate / 0.025) * 100), raw: `${(avgFollowRate * 100).toFixed(2)}%` },
    ]
  }

  const activePlatform = platform === 'all' ? 'wechat' : platform
  const audience = db.audienceByPlatform[activePlatform] || null
  const revenue = db.revenueByPlatform[activePlatform] || null
  if (audience && audience.netGain30d && kpi.totalFollowers === 0) kpi.totalFollowers = audience.netGain30d
  if (revenue && revenue.total30d && kpi.totalRevenue === 0) kpi.totalRevenue = Number(revenue.total30d.toFixed(2))

  const dayBucket = new Map()
  for (const snap of filteredSnaps) {
    const day = String(snap.capturedAt || '').slice(0, 10)
    if (!day) continue
    if (!dayBucket.has(day)) dayBucket.set(day, new Map())
    const normSlug = snap.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(snap.articleSlug)
      ? snap.articleSlug.slice(0, -2)
      : snap.articleSlug
    const key = `${normSlug}::${snap.platform}`
    const prev = dayBucket.get(day).get(key)
    if (!prev || snap.capturedAt >= prev.capturedAt) {
      dayBucket.get(day).set(key, snap)
    }
  }
  const trend = [...dayBucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([date, snapMap]) => {
      let views = 0
      let interactions = 0
      let shares = 0
      for (const s of snapMap.values()) {
        views += Number(s.metrics?.views || 0)
        shares += Number(s.metrics?.shares || 0)
        interactions += calcInteractions(s.platform, s.metrics)
      }
      return { date, views, interactions, shares }
    })

  const revDaily = Array.isArray(revenue?.daily) ? revenue.daily : []
  const latestRevDay = revDaily.length > 0 ? revDaily[revDaily.length - 1] : null
  const deltas = {
    latestDay,
    baselineDay,
    viewsDelta: totalViewsDelta,
    interactionsDelta: totalInterDelta,
    latestRevenueDay: latestRevDay ? { date: latestRevDay.date, amount: Number(latestRevDay.amount || 0) } : null,
    movers: movers.slice(0, 7),
  }

  return {
    updatedAt: db.updatedAt,
    platform,
    platforms: PLATFORM_LABELS,
    hasDemoData: db.snapshots.some(s => s.source === 'demo'),
    kpi,
    deltas,
    trend,
    radar,
    audience,
    revenue,
    articles,
    syncLogs: db.syncLogs.slice(0, 12),
  }
}
