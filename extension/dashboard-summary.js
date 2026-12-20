export const PLATFORM_LABELS = {
  wechat: '微信公众号',
  wechat_note: '微信贴图号',
  wechat_channels: '微信视频号',
  x: '𝕏 (Twitter)',
}

function calcInteractions(platform, m = {}) {
  const base = Number(m.likes || 0) + Number(m.comments || 0) + Number(m.shares || 0)
  return platform === 'x' ? base + Number(m.bookmarks || 0) : base
}

export function normalizePlatformArticleId(platform, rawId) {
  const s = String(rawId || '').trim()
  if ((platform === 'wechat' || platform === 'wechat_note') && /^\d+_1$/.test(s)) {
    return s.slice(0, -2)
  }
  return s
}

export function summarizeDashboard(db, platform) {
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
        note: db.notesBySlug?.[snap.articleSlug]
          || (/^ext:(wechat|wechat_note):\d+$/.test(snap.articleSlug) ? db.notesBySlug?.[`${snap.articleSlug}_1`] : '')
          || '',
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
  const isSharedWechatNote = activePlatform === 'wechat_note'
  const rawOwnAudience = db.audienceByPlatform[activePlatform]
  const rawAudience = rawOwnAudience || (isSharedWechatNote ? db.audienceByPlatform.wechat : null)
  const netGain30d = typeof rawAudience?.netGain30d === 'number' && Number.isFinite(rawAudience.netGain30d)
    ? rawAudience.netGain30d
    : 0
  const audience = rawAudience && typeof rawAudience === 'object' && !Array.isArray(rawAudience)
    ? {
        ...rawAudience,
        netGain30d,
        ...(!rawOwnAudience && isSharedWechatNote ? { sharedWith: 'wechat' } : {}),
      }
    : null
  const rawRevenue = isSharedWechatNote ? null : db.revenueByPlatform[activePlatform]
  const revenueTotal30d = typeof rawRevenue?.total30d === 'number' && Number.isFinite(rawRevenue.total30d)
    ? rawRevenue.total30d
    : 0
  const revenue = rawRevenue && typeof rawRevenue === 'object' && !Array.isArray(rawRevenue)
    ? { ...rawRevenue, total30d: revenueTotal30d }
    : null
  if (!isSharedWechatNote && audience && netGain30d && kpi.totalFollowers === 0) kpi.totalFollowers = netGain30d
  if (!isSharedWechatNote && revenue && revenueTotal30d && kpi.totalRevenue === 0) kpi.totalRevenue = Number(revenueTotal30d.toFixed(2))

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
