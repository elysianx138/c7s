import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

export const PLATFORMS = ['wechat', 'wechat_note', 'wechat_channels', 'x']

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

function normalizeTitle(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim()
}

function diceSimilarity(a, b) {
  const s1 = normalizeTitle(a)
  const s2 = normalizeTitle(b)
  if (!s1 || !s2) return 0
  if (s1 === s2) return 1
  if (s1.includes(s2) || s2.includes(s1)) {
    return Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length) * 0.95
  }
  if (s1.length < 2 || s2.length < 2) return 0
  const bigrams = new Map()
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2)
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1)
  }
  let matches = 0
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2)
    const count = bigrams.get(bg) || 0
    if (count > 0) {
      bigrams.set(bg, count - 1)
      matches++
    }
  }
  return (2 * matches) / (s1.length - 1 + s2.length - 1)
}

function normalizePlatformArticleId(platform, rawId) {
  const s = String(rawId || '').trim()
  if ((platform === 'wechat' || platform === 'wechat_note') && /^\d+_1$/.test(s)) {
    return s.slice(0, -2)
  }
  return s
}

function toNumber(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function emptyDb() {
  return {
    version: 2,
    updatedAt: null,
    syncLogs: [],
    bindings: {}, // key: `${platform}:${platformArticleId}` -> articleSlug
    notesBySlug: {}, // articleSlug -> string (creator local memo)
    audienceByPlatform: {}, // platform -> { capturedAt, totalFollowers, netGain30d, genders: [], ages: [], provinces: [] }
    revenueByPlatform: {}, // platform -> { capturedAt, enabled, total30d, currency, daily: [] }
    snapshots: [], // { id, capturedAt, source, platform, platformArticleId, articleSlug, title, publishedAt, url, metrics }
  }
}

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms)
}

export class AnalyticsStore {
  constructor({ articlesDir, dataFile }) {
    this.articlesDir = resolve(articlesDir)
    this.dataFile = resolve(dataFile)
    this.lockFile = `${this.dataFile}.lock`
    mkdirSync(resolve(this.dataFile, '..'), { recursive: true })
  }

  withLock(fn) {
    const deadline = Date.now() + 10_000
    let fd = null
    while (fd === null) {
      try {
        fd = openSync(this.lockFile, 'wx')
        writeFileSync(fd, `${process.pid}:${Date.now()}`, 'utf8')
      }
      catch (err) {
        if (err?.code !== 'EEXIST' && err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err
        // Reclaim stale locks left behind by crashed processes (> 15s)
        try {
          const st = statSync(this.lockFile)
          if (Date.now() - st.mtimeMs > 15_000) {
            unlinkSync(this.lockFile)
            continue
          }
        }
        catch {}
        if (Date.now() > deadline) {
          throw new Error(`Timed out acquiring store lock: ${this.lockFile}`)
        }
        sleepSync(15)
      }
    }
    try {
      return fn()
    }
    finally {
      try { closeSync(fd) } catch {}
      try { unlinkSync(this.lockFile) } catch {}
    }
  }

  readDb() {
    if (!existsSync(this.dataFile)) return emptyDb()
    let raw
    try {
      raw = readFileSync(this.dataFile, 'utf8')
    }
    catch (err) {
      throw new Error(`Failed to read database file ${this.dataFile}: ${err.message}`)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    }
    catch (err) {
      throw new Error(`Corrupted database JSON in ${this.dataFile}: ${err.message}`)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid database root structure in ${this.dataFile}`)
    }
    return {
      ...emptyDb(),
      ...parsed,
      syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
      bindings: parsed.bindings && typeof parsed.bindings === 'object' && !Array.isArray(parsed.bindings) ? parsed.bindings : {},
      notesBySlug: parsed.notesBySlug && typeof parsed.notesBySlug === 'object' && !Array.isArray(parsed.notesBySlug) ? parsed.notesBySlug : {},
      audienceByPlatform: parsed.audienceByPlatform && typeof parsed.audienceByPlatform === 'object' && !Array.isArray(parsed.audienceByPlatform) ? parsed.audienceByPlatform : {},
      revenueByPlatform: parsed.revenueByPlatform && typeof parsed.revenueByPlatform === 'object' && !Array.isArray(parsed.revenueByPlatform) ? parsed.revenueByPlatform : {},
      snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
    }
  }

  writeDb(db) {
    if (!db || typeof db !== 'object' || Array.isArray(db)) {
      throw new Error('Invalid database object passed to writeDb')
    }
    db.updatedAt = new Date().toISOString()
    const tempPath = `${this.dataFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8')
    try {
      renameSync(tempPath, this.dataFile)
    }
    catch (err) {
      try { unlinkSync(tempPath) } catch {}
      throw err
    }
  }

  scanLocalArticles() {
    if (!existsSync(this.articlesDir)) return []
    const entries = readdirSync(this.articlesDir, { withFileTypes: true })
    const articles = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dirPath = join(this.articlesDir, entry.name)
      const manifestPath = join(dirPath, 'article.json')
      let title = entry.name
      let imageCount = 0
      let wordCount = 0
      let updatedAt = statSync(dirPath).mtime.toISOString()

      if (existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
          if (manifest.title) title = manifest.title
          if (Array.isArray(manifest.images)) imageCount = manifest.images.length
          if (manifest.markdown) {
            const mdPath = join(dirPath, manifest.markdown)
            if (existsSync(mdPath)) {
              const mdText = readFileSync(mdPath, 'utf8')
              wordCount = mdText.replace(/\s+/g, '').length
              updatedAt = statSync(mdPath).mtime.toISOString()
            }
          }
        }
        catch {}
      }

      articles.push({
        slug: entry.name,
        title,
        imageCount,
        wordCount,
        updatedAt,
        isLocal: true,
      })
    }
    return articles.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  matchArticleSlug(item, localArticles, bindings, existingSnapshots = []) {
    const bindingKey = `${item.platform}:${item.platformArticleId}`
    if (bindings[bindingKey]) return bindings[bindingKey]
    if (item.articleSlug && localArticles.some(a => a.slug === item.articleSlug)) {
      return item.articleSlug
    }
    // Preserve legacy unique slug association for already-ingested IDs without merging distinct IDs
    const matchingSlugs = new Set()
    for (const snap of existingSnapshots) {
      if (snap.platform !== item.platform) continue
      const normId = normalizePlatformArticleId(snap.platform, snap.platformArticleId)
      if (normId === item.platformArticleId && snap.articleSlug) {
        matchingSlugs.add(snap.articleSlug)
      }
    }
    if (matchingSlugs.size === 1) {
      const [histSlug] = matchingSlugs
      const sharedWithOtherId = existingSnapshots.some((snap) => {
        if (snap.platform !== item.platform || snap.articleSlug !== histSlug) return false
        return normalizePlatformArticleId(snap.platform, snap.platformArticleId) !== item.platformArticleId
      })
      if (!sharedWithOtherId) {
        return histSlug
      }
    }
    return `ext:${item.platform}:${item.platformArticleId}`
  }

  ingest(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid payload: expected JSON object')
    }
    const platform = String(payload.platform || 'wechat').toLowerCase()
    if (!PLATFORMS.includes(platform)) {
      throw new Error(`Unsupported platform "${platform}". Expected one of: ${PLATFORMS.join(', ')}`)
    }
    const items = Array.isArray(payload.items) ? payload.items : []
    const hasAudience = payload.audience && typeof payload.audience === 'object'
    const hasRevenue = payload.revenue && typeof payload.revenue === 'object'
    if (items.length === 0 && !hasAudience && !hasRevenue) {
      throw new Error('Payload contains no items, audience, or revenue data')
    }

    const capturedAt = payload.capturedAt || new Date().toISOString()
    const source = String(payload.source || 'extension')
    return this.withLock(() => {
    const db = this.readDb()
    const localArticles = this.scanLocalArticles()

    if (hasAudience) {
      const prevAud = db.audienceByPlatform[platform]
      const aud = {
        capturedAt,
        source,
        totalFollowers: payload.audience.totalFollowers !== undefined
          ? toNumber(payload.audience.totalFollowers)
          : toNumber(prevAud?.totalFollowers),
        netGain30d: payload.audience.netGain30d !== undefined
          ? Number(payload.audience.netGain30d || 0)
          : Number(prevAud?.netGain30d || 0),
        genders: Array.isArray(payload.audience.genders)
          ? payload.audience.genders
          : (Array.isArray(prevAud?.genders) ? prevAud.genders : []),
        ages: Array.isArray(payload.audience.ages)
          ? payload.audience.ages
          : (Array.isArray(prevAud?.ages) ? prevAud.ages : []),
        provinces: Array.isArray(payload.audience.provinces)
          ? payload.audience.provinces
          : (Array.isArray(prevAud?.provinces) ? prevAud.provinces : []),
      }
      if (payload.audience.handle) aud.handle = String(payload.audience.handle)
      if (payload.audience.following !== undefined) aud.following = toNumber(payload.audience.following)
      if (payload.audience.isBlueVerified !== undefined) aud.isBlueVerified = Boolean(payload.audience.isBlueVerified)
      if (payload.audience.totalPosts !== undefined) aud.totalPosts = toNumber(payload.audience.totalPosts)
      if (payload.audience.verifiedFollowers !== undefined) aud.verifiedFollowers = toNumber(payload.audience.verifiedFollowers)
      else if (prevAud?.verifiedFollowers !== undefined) aud.verifiedFollowers = toNumber(prevAud.verifiedFollowers)
      if (payload.audience.activeFollowers24h !== undefined) aud.activeFollowers24h = toNumber(payload.audience.activeFollowers24h)
      else if (prevAud?.activeFollowers24h !== undefined) aud.activeFollowers24h = toNumber(prevAud.activeFollowers24h)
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

    if (platform === 'wechat_note' && items.length > 0) {
      const noteIds = new Set(
        items.map(raw => normalizePlatformArticleId('wechat', raw?.platformArticleId)).filter(Boolean),
      )
      for (const normId of noteIds) {
        const oldKey = `wechat:${normId}`
        const oldKey1 = `wechat:${normId}_1`
        const newKey = `wechat_note:${normId}`
        const oldBound = db.bindings[oldKey] || db.bindings[oldKey1]
        if (oldBound) {
          if (!db.bindings[newKey]) {
            db.bindings[newKey] = oldBound
          }
          delete db.bindings[oldKey]
          delete db.bindings[oldKey1]
        }
      }
      const noteMoves = []
      for (const snap of db.snapshots) {
        if (snap.platform !== 'wechat') continue
        const normId = normalizePlatformArticleId('wechat', snap.platformArticleId)
        if (!noteIds.has(normId)) continue
        const oldSlug = snap.articleSlug
        snap.platform = 'wechat_note'
        snap.platformArticleId = normId
        const newKey = `wechat_note:${normId}`
        const boundSlug = db.bindings[newKey]
        let targetSlug
        if (boundSlug) {
          targetSlug = boundSlug
        }
        else if (oldSlug === `ext:wechat:${normId}` || oldSlug === `ext:wechat:${normId}_1`) {
          targetSlug = `ext:wechat_note:${normId}`
        }
        else {
          targetSlug = oldSlug
          if (oldSlug) {
            db.bindings[newKey] = oldSlug
          }
        }
        if (targetSlug !== oldSlug) {
          snap.articleSlug = targetSlug
          if (oldSlug && db.notesBySlug[oldSlug]) {
            noteMoves.push([oldSlug, targetSlug])
          }
        }
      }
      if (noteMoves.length > 0) {
        const stillReferenced = new Set([
          ...db.snapshots.map(s => s.articleSlug).filter(Boolean),
          ...Object.values(db.bindings).filter(Boolean),
        ])
        for (const [oldSlug, targetSlug] of noteMoves) {
          if (!db.notesBySlug[oldSlug]) continue
          if (!db.notesBySlug[targetSlug]) {
            db.notesBySlug[targetSlug] = db.notesBySlug[oldSlug]
            if (!stillReferenced.has(oldSlug)) {
              delete db.notesBySlug[oldSlug]
            }
          }
        }
      }
    }

    const preserveDeep = Boolean(payload.preserveDeepMetrics)
    const prevById = new Map()
    if (preserveDeep) {
      for (const snap of db.snapshots) {
        if (snap.platform !== platform) continue
        const nid = normalizePlatformArticleId(platform, snap.platformArticleId)
        const prev = prevById.get(nid)
        if (!prev || String(snap.capturedAt || '') >= String(prev.capturedAt || '')) {
          prevById.set(nid, snap)
        }
      }
    }

    let accepted = 0
    const matchedSlugs = []

    for (const raw of items) {
      if (!raw || !raw.title) continue
      const platformArticleId = normalizePlatformArticleId(platform, raw.platformArticleId || normalizeTitle(raw.title) || Date.now())
      const articleSlug = this.matchArticleSlug(
        { platform, platformArticleId, title: raw.title, articleSlug: raw.articleSlug },
        localArticles,
        db.bindings,
        db.snapshots,
      )
      const prevM = preserveDeep ? prevById.get(platformArticleId)?.metrics : null
      const pickMetric = (key) => {
        const incoming = raw[key] ?? raw.metrics?.[key]
        if (incoming !== undefined && incoming !== null) return toNumber(incoming)
        return prevM?.[key] !== undefined ? toNumber(prevM[key]) : 0
      }
      const metrics = {
        views: toNumber(raw.views ?? raw.metrics?.views),
        impressions: toNumber(raw.impressions ?? raw.metrics?.impressions),
        ctr: toNumber(raw.ctr ?? raw.metrics?.ctr),
        likes: toNumber(raw.likes ?? raw.metrics?.likes),
        comments: toNumber(raw.comments ?? raw.metrics?.comments),
        shares: toNumber(raw.shares ?? raw.metrics?.shares),
        followers: preserveDeep ? pickMetric('followers') : toNumber(raw.followers ?? raw.metrics?.followers),
        completionRate: toNumber(raw.completionRate ?? raw.metrics?.completionRate),
        revenue: toNumber(raw.revenue ?? raw.metrics?.revenue),
        bookmarks: preserveDeep ? pickMetric('bookmarks') : toNumber(raw.bookmarks ?? raw.metrics?.bookmarks),
        reposts: preserveDeep ? pickMetric('reposts') : toNumber(raw.reposts ?? raw.metrics?.reposts),
        quotes: preserveDeep ? pickMetric('quotes') : toNumber(raw.quotes ?? raw.metrics?.quotes),
        detailExpands: preserveDeep ? pickMetric('detailExpands') : toNumber(raw.detailExpands ?? raw.metrics?.detailExpands),
        profileVisits: preserveDeep ? pickMetric('profileVisits') : toNumber(raw.profileVisits ?? raw.metrics?.profileVisits),
        urlClicks: preserveDeep ? pickMetric('urlClicks') : toNumber(raw.urlClicks ?? raw.metrics?.urlClicks),
        engagements: preserveDeep ? pickMetric('engagements') : toNumber(raw.engagements ?? raw.metrics?.engagements),
        mediaViews: preserveDeep ? pickMetric('mediaViews') : toNumber(raw.mediaViews ?? raw.metrics?.mediaViews),
      }

      const snapshot = {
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
      if (raw.postType) snapshot.postType = String(raw.postType)
      if (raw.authorHandle) snapshot.authorHandle = String(raw.authorHandle)
      if (raw.hasMedia !== undefined) snapshot.hasMedia = Boolean(raw.hasMedia)
      if (raw.hasLink !== undefined) snapshot.hasLink = Boolean(raw.hasLink)
      if (raw.fullText) snapshot.fullText = String(raw.fullText)

      db.snapshots.push(snapshot)
      accepted++
      matchedSlugs.push(articleSlug)
    }

    // Keep sync logs compact (last 100 entries)
    db.syncLogs.unshift({
      id: `sync_${Date.now()}`,
      capturedAt,
      platform,
      source,
      accepted,
    })
    db.syncLogs = db.syncLogs.slice(0, 100)

    this.writeDb(db)
    return { ok: true, platform, source, accepted, capturedAt, matchedSlugs }
    })
  }

  bindArticle({ platform, platformArticleId, articleSlug }) {
    return this.withLock(() => {
      const db = this.readDb()
      const key = `${platform}:${platformArticleId}`
      db.bindings[key] = articleSlug
      for (const snap of db.snapshots) {
        if (snap.platform === platform && snap.platformArticleId === platformArticleId) {
          snap.articleSlug = articleSlug
        }
      }
      this.writeDb(db)
      return { ok: true, key, articleSlug }
    })
  }

  saveNote({ articleSlug, note }) {
    const slug = String(articleSlug || '').trim()
    if (!slug) throw new Error('Missing articleSlug')
    if (typeof note !== 'string') throw new Error('Invalid note: expected string (use "" to clear)')
    return this.withLock(() => {
      const db = this.readDb()
      const cleaned = note.trim().slice(0, 500)
      if (cleaned) {
        db.notesBySlug[slug] = cleaned
      }
      else {
        delete db.notesBySlug[slug]
      }
      this.writeDb(db)
      return { ok: true, articleSlug: slug, note: cleaned }
    })
  }

  seedDemoData() {
    const localArticles = this.scanLocalArticles()
    if (localArticles.length === 0) {
      throw new Error('No local articles found in articles/ directory')
    }
    const now = Date.now()
    const dayMs = 86400_000
    const samples = localArticles.slice(0, 6)

    // Create 7 days of historical snapshots for WeChat
    for (let d = 6; d >= 0; d--) {
      const ts = new Date(now - d * dayMs).toISOString()
      const growth = (7 - d) / 7
      const wechatItems = samples.map((art, idx) => {
        const base = [4200, 2950, 5600, 1850, 3400, 2300][idx % 6]
        const views = Math.round(base * (0.28 + 0.72 * growth))
        const shares = Math.round(views * (0.025 + (idx % 3) * 0.012))
        const likes = Math.round(views * (0.042 + (idx % 2) * 0.015))
        const comments = Math.round(views * 0.008)
        const followers = Math.round(views * 0.014)
        const completionRate = Number((0.46 + (idx % 4) * 0.07).toFixed(3))
        return {
          platformArticleId: `wx_demo_${idx + 1}`,
          articleSlug: art.slug,
          title: art.title,
          publishedAt: new Date(now - (12 - idx) * dayMs).toISOString().slice(0, 10),
          views,
          impressions: Math.round(views * 3.8),
          ctr: Number((1 / 3.8).toFixed(3)),
          likes,
          comments,
          shares,
          followers,
          completionRate,
          revenue: Number((views * 0.0045).toFixed(2)),
        }
      })
      this.ingest({ platform: 'wechat', source: 'demo', capturedAt: ts, items: wechatItems })
    }
    return { ok: true, seededArticles: samples.length, days: 7 }
  }

  clearDemoData() {
    return this.withLock(() => {
      const db = this.readDb()
      db.snapshots = db.snapshots.filter(s => s.source !== 'demo')
      db.syncLogs = db.syncLogs.filter(l => l.source !== 'demo')
      for (const p of Object.keys(db.audienceByPlatform)) {
        if (db.audienceByPlatform[p]?.source === 'demo') delete db.audienceByPlatform[p]
      }
      for (const p of Object.keys(db.revenueByPlatform)) {
        if (db.revenueByPlatform[p]?.source === 'demo') delete db.revenueByPlatform[p]
      }
      this.writeDb(db)
      return { ok: true }
    })
  }

  getDashboardSummary({ platform = 'all' } = {}) {
    const db = this.readDb()
    const localArticles = this.scanLocalArticles()
    const filteredSnaps = platform === 'all'
      ? db.snapshots
      : db.snapshots.filter(s => s.platform === platform)

    // Latest snapshot per (normalized articleSlug, platform)
    const latestMap = new Map()
    for (const snap of filteredSnaps) {
      const normSlug = snap.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(snap.articleSlug)
        ? snap.articleSlug.slice(0, -2)
        : snap.articleSlug
      const key = `${normSlug}::${snap.platform}`
      const prev = latestMap.get(key)
      if (!prev || snap.capturedAt >= prev.capturedAt) {
        latestMap.set(key, normSlug === snap.articleSlug ? snap : { ...snap, articleSlug: normSlug, platformArticleId: normalizePlatformArticleId(snap.platform, snap.platformArticleId) })
      }
    }

    // Build unified article table (seed local Markdown drafts only for wechat/all)
    const articleMap = new Map()
    if (platform === 'wechat' || platform === 'all') {
      for (const art of localArticles) {
        articleMap.set(art.slug, {
          slug: art.slug,
          title: art.title,
          isLocal: true,
          wordCount: art.wordCount,
          imageCount: art.imageCount,
          updatedAt: art.updatedAt,
          postType: '',
          authorHandle: '',
          hasMedia: false,
          hasLink: false,
          fullText: '',
          platforms: {},
          totals: {
            views: 0, likes: 0, comments: 0, shares: 0, followers: 0, revenue: 0, completionRate: 0,
            bookmarks: 0, reposts: 0, quotes: 0, detailExpands: 0, profileVisits: 0, urlClicks: 0, engagements: 0, mediaViews: 0,
          },
        })
      }
    }

    for (const snap of latestMap.values()) {
      if (!articleMap.has(snap.articleSlug)) {
        articleMap.set(snap.articleSlug, {
          slug: snap.articleSlug,
          title: snap.title,
          isLocal: false,
          wordCount: 0,
          imageCount: 0,
          updatedAt: snap.capturedAt,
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
      row.note = db.notesBySlug[snap.articleSlug] || ''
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

    // Build per-article daily history & baseline snapshot map for honest delta calculation
    const allDays = new Set()
    const articleDayMap = new Map() // slug -> Map(day -> latestSnap)
    for (const snap of filteredSnaps) {
      const day = snap.capturedAt.slice(0, 10)
      allDays.add(day)
      const normSlug = snap.platform === 'wechat' && /^ext:wechat:\d+_1$/.test(snap.articleSlug)
        ? snap.articleSlug.slice(0, -2)
        : snap.articleSlug
      if (!articleDayMap.has(normSlug)) articleDayMap.set(normSlug, new Map())
      const prev = articleDayMap.get(normSlug).get(day)
      if (!prev || snap.capturedAt >= prev.capturedAt) {
        articleDayMap.get(normSlug).set(day, snap)
      }
    }
    const sortedDays = [...allDays].sort()
    const latestDay = sortedDays[sortedDays.length - 1] || null
    const baselineDay = sortedDays.length >= 2 ? sortedDays[sortedDays.length - 2] : null

    const articles = []
    const nowMs = Date.now()
    const movers = []
    let totalViewsDelta = 0
    let totalInterDelta = 0

    for (const row of articleMap.values()) {
      row.note = db.notesBySlug[row.slug] || ''
      const pEntries = Object.entries(row.platforms)
      const pList = pEntries.map(([, p]) => p)
      let compSum = 0
      let compCount = 0
      let interSum = 0
      for (const [pKey, p] of pEntries) {
        row.totals.views += p.metrics.views
        row.totals.likes += p.metrics.likes
        row.totals.comments += p.metrics.comments
        row.totals.shares += p.metrics.shares
        row.totals.followers += p.metrics.followers
        row.totals.revenue = Number((row.totals.revenue + p.metrics.revenue).toFixed(2))
        row.totals.bookmarks += Number(p.metrics.bookmarks || 0)
        row.totals.reposts += Number(p.metrics.reposts || 0)
        row.totals.quotes += Number(p.metrics.quotes || 0)
        row.totals.detailExpands += Number(p.metrics.detailExpands || 0)
        row.totals.profileVisits += Number(p.metrics.profileVisits || 0)
        row.totals.urlClicks += Number(p.metrics.urlClicks || 0)
        row.totals.engagements += Number(p.metrics.engagements || 0)
        row.totals.mediaViews += Number(p.metrics.mediaViews || 0)
        interSum += calcInteractions(pKey, p.metrics)
        if (p.metrics.completionRate > 0) {
          compSum += p.metrics.completionRate
          compCount++
        }
      }
      row.totals.completionRate = compCount > 0 ? Number((compSum / compCount).toFixed(3)) : 0
      row.interactions = interSum
      row.interactionRate = row.totals.views > 0 ? Number((row.interactions / row.totals.views).toFixed(4)) : 0

      // Per-article daily history & delta vs baselineDay
      const dMap = articleDayMap.get(row.slug)
      row.history = dMap
        ? [...dMap.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([date, s]) => ({
            date,
            views: s.metrics.views,
            interactions: calcInteractions(s.platform, s.metrics),
          }))
        : []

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

    movers.sort((a, b) => b.viewsDelta - a.viewsDelta || b.views - a.views)

    articles.sort((a, b) => b.totals.views - a.totals.views || b.updatedAt.localeCompare(a.updatedAt))

    // KPI totals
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

    // Trend series by day (using latest snapshot per article+platform on each day)
    const dayBucket = new Map()
    for (const snap of filteredSnaps) {
      const day = snap.capturedAt.slice(0, 10)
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
          views += s.metrics.views
          shares += s.metrics.shares
          interactions += calcInteractions(s.platform, s.metrics)
        }
        return { date, views, interactions, shares }
      })

    // Radar dimensions (normalized 0-100 across tracked articles for intuitive diagnosis)
    const tracked = articles.filter(a => a.totals.views > 0)
    const avgViews = tracked.length ? kpi.totalViews / tracked.length : 0
    const avgInteractionRate = tracked.length
      ? tracked.reduce((acc, a) => acc + a.interactionRate, 0) / tracked.length
      : 0
    const avgShareRate = tracked.length
      ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.shares / a.totals.views : 0), 0) / tracked.length
      : 0
    const avgFollowRate = tracked.length
      ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.followers / a.totals.views : 0), 0) / tracked.length
      : 0

    const clamp100 = v => Math.max(0, Math.min(100, Math.round(v)))
    let radar
    if (platform === 'x') {
      const avgBookmarkRate = tracked.length
        ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.bookmarks / a.totals.views : 0), 0) / tracked.length
        : 0
      const avgReplyRate = tracked.length
        ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.comments / a.totals.views : 0), 0) / tracked.length
        : 0
      const avgExpandRate = tracked.length
        ? tracked.reduce((acc, a) => acc + (a.totals.views ? a.totals.detailExpands / a.totals.views : 0), 0) / tracked.length
        : 0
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

    const hasDemoData = db.snapshots.some(s => s.source === 'demo')
    const activePlatform = platform === 'all' ? 'wechat' : platform
    const audience = db.audienceByPlatform[activePlatform] || null
    const revenue = db.revenueByPlatform[activePlatform] || null

    if (audience && audience.netGain30d && kpi.totalFollowers === 0) {
      kpi.totalFollowers = audience.netGain30d
    }
    if (revenue && revenue.total30d && kpi.totalRevenue === 0) {
      kpi.totalRevenue = Number(revenue.total30d.toFixed(2))
    }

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
      hasDemoData,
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
}
