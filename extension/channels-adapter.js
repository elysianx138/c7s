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
  const totalFollowers = toNumber(totalJson?.data?.fansNum)
  const netArr = Array.isArray(trendJson?.data?.netAdd) ? trendJson.data.netAdd : []
  let netGain30d = 0
  for (const v of netArr) {
    const n = Number(v)
    if (Number.isFinite(n)) netGain30d += n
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

export async function syncChannels(source = 'extension', { hubUrl = '' } = {}) {
  let postJson
  try {
    postJson = await postChannels('/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', {
      pageSize: 20,
      currentPage: 1,
      userpageType: 11,
      rawKeyBuff: null,
      onlyUnread: false,
      needAllCommentCount: false,
    })
  }
  catch (err) {
    return {
      ok: false,
      at: new Date().toISOString(),
      source,
      message: `无法连接视频号助手（${err instanceof Error ? err.message : String(err)}），请先登录 channels.weixin.qq.com`,
    }
  }

  if (postJson?.errCode !== 0) {
    return {
      ok: false,
      at: new Date().toISOString(),
      source,
      message: postJson?.errMsg || '视频号登录态已失效，请重新登录 channels.weixin.qq.com',
    }
  }

  const [totalJson, trendJson] = await Promise.all([
    postChannels('/micro/statistic/cgi-bin/mmfinderassistant-bin/statistic/get-finder-total-statics', {}).catch(() => null),
    postChannels('/micro/statistic/cgi-bin/mmfinderassistant-bin/statistic/fans_trend', {}).catch(() => null),
  ])

  const items = parseChannelsPostList(postJson)
  const audience = parseChannelsAudience(totalJson, trendJson)
  const capturedAt = new Date().toISOString()

  const payload = {
    platform: 'wechat_channels',
    source,
    capturedAt,
    items,
    audience,
  }

  const localResult = await ingestLocalPayload(payload)

  if (hubUrl) {
    try {
      await fetch(`${hubUrl.replace(/\/$/, '')}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }
    catch {}
  }

  const status = {
    ok: true,
    at: capturedAt,
    source,
    accepted: localResult.accepted,
    message: `视频号同步成功：${localResult.accepted} 条视频 · 粉丝 ${audience.totalFollowers}`,
  }
  await chrome.storage.local.set({ lastChannelsSync: status })
  chrome.runtime.sendMessage({ type: 'C7S_DATA_UPDATED', at: status.at }).catch(() => {})
  return status
}
