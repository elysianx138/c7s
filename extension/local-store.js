// Pure browser-side Local-First storage & analytics engine (zero Node.js required).
// Persists creator data in chrome.storage.local under key "c7sDb".

const DB_KEY = 'c7sDb'

let dbWriteQueue = Promise.resolve()
function withDbLock(fn) {
  const runLocked = () => {
    const locks = globalThis.navigator?.locks
    if (locks && typeof locks.request === 'function') {
      return locks.request(DB_KEY, fn)
    }
    return fn()
  }
  const run = dbWriteQueue.then(runLocked, runLocked)
  dbWriteQueue = run.catch(() => {})
  return run
}

import { normalizePlatformArticleId, summarizeDashboard } from './dashboard-summary.js'
export { PLATFORM_LABELS } from './dashboard-summary.js'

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

export function ingestLocalPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return Promise.reject(new Error('Invalid payload'))
  }
  return withDbLock(async () => {
    const platform = String(payload.platform || 'wechat').toLowerCase()
    const items = Array.isArray(payload.items) ? payload.items : []
    const hasAudience = payload.audience && typeof payload.audience === 'object'
    const hasRevenue = payload.revenue && typeof payload.revenue === 'object'

    const capturedAt = payload.capturedAt || new Date().toISOString()
    const source = String(payload.source || 'extension')
    const db = await readLocalDb()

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
    for (const raw of items) {
      if (!raw || !raw.title) continue
      const platformArticleId = normalizePlatformArticleId(platform, raw.platformArticleId || normalizeTitle(raw.title) || Date.now())
      const bindingKey = `${platform}:${platformArticleId}`
      const articleSlug = db.bindings[bindingKey] || raw.articleSlug || `ext:${platform}:${platformArticleId}`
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
  })
}

export function migrateLegacyNotesToPlatform(rawIds = []) {
  const idSet = new Set(
    (Array.isArray(rawIds) ? rawIds : [])
      .map(id => normalizePlatformArticleId('wechat', id))
      .filter(Boolean),
  )
  if (idSet.size === 0) return Promise.resolve({ ok: true, migrated: 0 })
  return withDbLock(async () => {
    const db = await readLocalDb()
    let migrated = 0
    let changed = false

    for (const normId of idSet) {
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
        changed = true
      }
    }

    const noteMoves = []
    for (const snap of db.snapshots) {
      if (snap.platform !== 'wechat') continue
      const normId = normalizePlatformArticleId('wechat', snap.platformArticleId)
      if (!idSet.has(normId)) continue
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
      migrated++
      changed = true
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
    if (changed) await writeLocalDb(db)
    return { ok: true, migrated }
  })
}

export function saveLocalNote({ articleSlug, note }) {
  return withDbLock(async () => {
    const db = await readLocalDb()
    const slug = String(articleSlug || '').trim()
    if (!slug) throw new Error('Missing articleSlug')
    const cleaned = String(note || '').trim().slice(0, 500)
    if (cleaned) db.notesBySlug[slug] = cleaned
    else delete db.notesBySlug[slug]
    if (/^ext:(wechat|wechat_note):\d+$/.test(slug)) {
      delete db.notesBySlug[`${slug}_1`]
    }
    await writeLocalDb(db)
    return { ok: true, articleSlug: slug, note: cleaned }
  })
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function validateBackupSnapshot(s, index) {
  if (!isPlainObject(s)) {
    throw new Error(`无效备份：第 ${index + 1} 条快照不是对象`)
  }
  const platform = s.platform === undefined ? 'wechat' : s.platform
  if (typeof platform !== 'string' || !platform.trim()) {
    throw new Error(`无效备份：第 ${index + 1} 条快照缺少有效的 platform`)
  }
  if (typeof s.capturedAt !== 'string' || !s.capturedAt.trim()) {
    throw new Error(`无效备份：第 ${index + 1} 条快照缺少有效的 capturedAt`)
  }
  if (!isPlainObject(s.metrics)) {
    throw new Error(`无效备份：第 ${index + 1} 条快照的 metrics 必须为对象`)
  }
  if (s.articleSlug !== undefined && typeof s.articleSlug !== 'string') {
    throw new Error(`无效备份：第 ${index + 1} 条快照的 articleSlug 无效`)
  }
  if (s.platformArticleId !== undefined && (
    (typeof s.platformArticleId !== 'string' && typeof s.platformArticleId !== 'number')
    || (typeof s.platformArticleId === 'number' && !Number.isFinite(s.platformArticleId))
  )) {
    throw new Error(`无效备份：第 ${index + 1} 条快照的 platformArticleId 无效`)
  }
  const hasSlug = typeof s.articleSlug === 'string' && s.articleSlug.trim().length > 0
  const hasPid = (typeof s.platformArticleId === 'string' && s.platformArticleId.trim().length > 0)
    || (typeof s.platformArticleId === 'number' && Number.isFinite(s.platformArticleId))
  if (!hasSlug && !hasPid) {
    throw new Error(`无效备份：第 ${index + 1} 条快照缺少文章身份（articleSlug 或 platformArticleId）`)
  }
}

export function importLocalDbBackup(rawJson) {
  if (!isPlainObject(rawJson) || !Array.isArray(rawJson.snapshots)) {
    return Promise.reject(new Error('无效的 c7s 备份 JSON（缺少 snapshots 数组）'))
  }
  try {
    for (let i = 0; i < rawJson.snapshots.length; i++) {
      validateBackupSnapshot(rawJson.snapshots[i], i)
    }
  }
  catch (err) {
    return Promise.reject(err)
  }

  return withDbLock(async () => {
    const rawBindings = isPlainObject(rawJson.bindings) ? rawJson.bindings : {}
    const rawNotes = isPlainObject(rawJson.notesBySlug) ? rawJson.notesBySlug : {}
    const bindings = {}
    for (const [k, v] of Object.entries(rawBindings)) {
      const m = k.match(/^(wechat|wechat_note):(\d+)_1$/)
      if (m) {
        const nextKey = `${m[1]}:${m[2]}`
        if (!bindings[nextKey] && !rawBindings[nextKey]) bindings[nextKey] = v
      }
      else {
        bindings[k] = v
      }
    }

    const snapshots = rawJson.snapshots.map((s) => {
      const platform = String(s.platform || 'wechat').trim()
      const pid = normalizePlatformArticleId(platform, s.platformArticleId)
      const rawSlug = typeof s.articleSlug === 'string' ? s.articleSlug.trim() : ''
      const slug = rawSlug
        ? (((platform === 'wechat' || platform === 'wechat_note') && /^ext:(wechat|wechat_note):\d+_1$/.test(rawSlug))
            ? rawSlug.slice(0, -2)
            : rawSlug)
        : `ext:${platform}:${pid}`
      return { ...s, platform, platformArticleId: pid, articleSlug: slug }
    })

    const stillReferenced = new Set([
      ...snapshots.map(s => s.articleSlug).filter(Boolean),
      ...Object.values(bindings).filter(Boolean),
    ])
    const notesBySlug = { ...rawNotes }
    for (const [k, v] of Object.entries(rawNotes)) {
      if (!/^ext:(wechat|wechat_note):\d+_1$/.test(k)) continue
      const nextKey = k.slice(0, -2)
      if (!notesBySlug[nextKey]) {
        notesBySlug[nextKey] = v
        if (!stillReferenced.has(k)) delete notesBySlug[k]
      }
    }

    const next = {
      ...emptyDb(),
      ...rawJson,
      syncLogs: Array.isArray(rawJson.syncLogs) ? rawJson.syncLogs.slice(0, 100) : [],
      bindings,
      notesBySlug,
      audienceByPlatform: isPlainObject(rawJson.audienceByPlatform) ? rawJson.audienceByPlatform : {},
      revenueByPlatform: isPlainObject(rawJson.revenueByPlatform) ? rawJson.revenueByPlatform : {},
      snapshots,
    }
    await writeLocalDb(next)
    return { ok: true, snapshots: next.snapshots.length }
  })
}

export async function getLocalDashboardSummary({ platform = 'wechat' } = {}) {
  const db = await readLocalDb()
  return summarizeDashboard(db, platform)
}
