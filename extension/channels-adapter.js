import { ingestLocalPayload } from './local-store.js'

const CHANNELS_ORIGIN = 'https://channels.weixin.qq.com'

function toNumber(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function normalizeRate(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  if (n > 100) return Number((n / 10000).toFixed(4))
  if (n > 1) return Number((n / 100).toFixed(4))
  return Number(n.toFixed(4))
}

function pickTitle(desc = {}) {
  const st = Array.isArray(desc.shortTitle)
    ? desc.shortTitle.map(s => (typeof s === 'string' ? s : s?.shortTitle || '')).find(Boolean)
    : (typeof desc.shortTitle === 'string' ? desc.shortTitle : '')
  const raw = String(st || desc.description || '').replace(/\s+/g, ' ').trim()
  return raw.slice(0, 80) || '未命名视频'
}

export function parseChannelsPostList(json) {
  const list = Array.isArray(json?.data?.list) ? json.data.list : []
  const items = []
  for (const row of list) {
    if (!row || typeof row !== 'object') continue
    const objectId = String(row.objectId || '').trim()
    if (!objectId) continue
    const desc = row.desc && typeof row.desc === 'object' ? row.desc : {}
    const createTime = Number(row.createTime || 0)
    const publishedAt = Number.isFinite(createTime) && createTime > 0
      ? new Date(createTime * 1000).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10)
    const media = Array.isArray(desc.media) ? desc.media[0] : null
    const rawRate = row.completePlayRate ?? row.finishPlayRate ?? row.completionRate ?? 0
    items.push({
      platformArticleId: objectId,
      title: pickTitle(desc),
      fullText: String(desc.description || '').trim(),
      publishedAt,
      url: '',
      postType: 'video',
      hasMedia: Boolean(media || true),
      views: toNumber(row.readCount),
      likes: toNumber(row.likeCount),
      comments: toNumber(row.commentCount),
      shares: toNumber(row.forwardCount),
      bookmarks: toNumber(row.favCount),
      followers: toNumber(row.followCount),
      completionRate: normalizeRate(rawRate),
    })
  }
  return items
}

export function parseChannelsAudience(totalJson, trendJson) {
  const hasTotal = totalJson?.errCode === 0 && totalJson?.data && typeof totalJson.data === 'object'
  if (!hasTotal) return null
  const rawFans = totalJson.data.fansNum
  const validFans = (typeof rawFans === 'number' || (typeof rawFans === 'string' && rawFans.trim() !== ''))
    && Number.isFinite(Number(rawFans))
    && Number(rawFans) >= 0
  if (!validFans) return null
  const totalFollowers = Number(rawFans)
  const hasTrend = trendJson?.errCode === 0 && Array.isArray(trendJson?.data?.netAdd)
  let netGain30d
  if (hasTrend) {
    netGain30d = 0
    for (const v of trendJson.data.netAdd) {
      const n = Number(v)
      if (Number.isFinite(n)) netGain30d += n
    }
  }
  return {
    totalFollowers,
    netGain30d,
    genders: [],
    ages: [],
    provinces: [],
  }
}

async function postChannels(path, body = {}) {
  const url = `${CHANNELS_ORIGIN}${path}`
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`)
  }
  return res.json()
}

export async function syncChannels(source = 'extension', { hubUrl = '', pageSize = 20, maxPages = 5 } = {}) {
  const allItems = []
  const seenIds = new Set()
  let totalCount = 0
  let lastPageLen = 0
  let pagesFetched = 0
  let pageFailed = false

  try {
    for (let currentPage = 1; currentPage <= maxPages; currentPage++) {
      const postJson = await postChannels('/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', {
        pageSize,
        currentPage,
        userpageType: 11,
        rawKeyBuff: null,
        onlyUnread: false,
        needAllCommentCount: false,
      })
      if (postJson?.errCode !== 0) {
        if (currentPage === 1) {
          return {
            ok: false,
            at: new Date().toISOString(),
            source,
            message: postJson?.errMsg || '视频号登录态已失效，请重新登录 channels.weixin.qq.com',
          }
        }
        pageFailed = true
        break
      }
      pagesFetched = currentPage
      if (Number(postJson?.data?.totalCount || 0) > totalCount) {
        totalCount = Number(postJson.data.totalCount)
      }
      const pageItems = parseChannelsPostList(postJson)
      lastPageLen = Array.isArray(postJson?.data?.list) ? postJson.data.list.length : pageItems.length
      if (lastPageLen === 0) break
      let added = 0
      for (const item of pageItems) {
        if (seenIds.has(item.platformArticleId)) continue
        seenIds.add(item.platformArticleId)
        allItems.push(item)
        added++
      }
      if (added === 0 || lastPageLen < pageSize) break
      if (totalCount > 0 && allItems.length >= totalCount) break
    }
  }
  catch (err) {
    if (allItems.length === 0) {
      return {
        ok: false,
        at: new Date().toISOString(),
        source,
        message: `无法连接视频号助手（${err instanceof Error ? err.message : String(err)}），请先登录 channels.weixin.qq.com`,
      }
    }
    pageFailed = true
  }

  const truncated = pageFailed
    || (totalCount > 0 && allItems.length < totalCount)
    || (pagesFetched === maxPages && lastPageLen === pageSize)

  const [totalJson, trendJson] = await Promise.all([
    postChannels('/micro/statistic/cgi-bin/mmfinderassistant-bin/statistic/get-finder-total-statics', {}).catch(() => null),
    postChannels('/micro/statistic/cgi-bin/mmfinderassistant-bin/statistic/fans_trend', {}).catch(() => null),
  ])

  const audience = parseChannelsAudience(totalJson, trendJson)
  const capturedAt = new Date().toISOString()

  const payload = {
    platform: 'wechat_channels',
    source,
    capturedAt,
    items: allItems,
  }
  if (audience) payload.audience = audience

  const localResult = await ingestLocalPayload(payload)

  let mirrorWarning = ''
  if (hubUrl) {
    try {
      const mRes = await fetch(`${hubUrl.replace(/\/$/, '')}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!mRes.ok) mirrorWarning = `本地镜像写入失败（HTTP ${mRes.status}）`
    }
    catch {}
  }

  const notes = []
  if (audience) {
    notes.push(`粉丝 ${audience.totalFollowers}`)
    if (audience.netGain30d === undefined) notes.push('净增未更新')
  }
  else {
    notes.push('粉丝数据未更新，保留上次记录')
  }
  if (truncated) {
    notes.push(totalCount > 0 ? `仅同步前 ${allItems.length}/${totalCount} 条` : `仅同步前 ${allItems.length} 条，仍有更早视频未拉取`)
  }
  if (mirrorWarning) notes.push(mirrorWarning)
  const status = {
    ok: true,
    at: capturedAt,
    source,
    accepted: localResult.accepted,
    truncated,
    totalCount,
    audienceUpdated: Boolean(audience) && !mirrorWarning,
    message: `视频号同步成功：${localResult.accepted} 条视频 · ${notes.join(' · ')}`,
  }
  await chrome.storage.local.set({ lastChannelsSync: status })
  chrome.runtime.sendMessage({ type: 'C7S_DATA_UPDATED', at: status.at }).catch(() => {})
  return status
}
