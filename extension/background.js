const DEFAULT_HUB_URL = 'http://127.0.0.1:8810'
const ALARM_NAME = 'doocs-wechat-sync'

function formatDate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

async function getSettings() {
  const res = await chrome.storage.local.get({
    hubUrl: DEFAULT_HUB_URL,
    intervalMinutes: 60,
    wechatToken: '',
    wechatTokenUpdatedAt: null,
    lastSync: null,
    pendingPayloads: [],
  })
  return res
}

async function resolveWechatToken() {
  // 1. Check any open WeChat MP tab first for the freshest token
  const tabs = await chrome.tabs.query({ url: 'https://mp.weixin.qq.com/*' })
  for (const tab of tabs) {
    if (tab.url) {
      const token = new URL(tab.url).searchParams.get('token')
      if (token && /^\d+$/.test(token)) {
        await chrome.storage.local.set({ wechatToken: token, wechatTokenUpdatedAt: new Date().toISOString() })
        return { token, tabId: tab.id }
      }
    }
  }
  // 2. Fallback to stored token
  const { wechatToken } = await getSettings()
  return { token: wechatToken || '', tabId: tabs[0]?.id || null }
}

function pickNum(...vals) {
  for (const v of vals) {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0) return n
  }
  return 0
}

function summarizeShape(obj, depth = 0, maxDepth = 4) {
  if (obj === null || obj === undefined) return typeof obj
  if (typeof obj !== 'object') return typeof obj === 'string' ? `string(${obj.length})` : obj
  if (depth >= maxDepth) return Array.isArray(obj) ? `Array(${obj.length})` : 'Object'
  if (Array.isArray(obj)) {
    return obj.length > 0 ? [summarizeShape(obj[0], depth + 1, maxDepth), `...len=${obj.length}`] : []
  }
  const out = {}
  for (const [k, v] of Object.entries(obj).slice(0, 45)) {
    out[k] = summarizeShape(v, depth + 1, maxDepth)
  }
  return out
}

function parsePublishListJson(data) {
  const items = []
  let sampleInfo = null
  if (!data || !data.publish_page) return { items, sampleInfo }
  let page
  try {
    page = typeof data.publish_page === 'string' ? JSON.parse(data.publish_page) : data.publish_page
  }
  catch {
    return { items, sampleInfo }
  }
  const list = Array.isArray(page.publish_list) ? page.publish_list : []
  for (const entry of list) {
    let info
    try {
      info = typeof entry.publish_info === 'string' ? JSON.parse(entry.publish_info) : entry.publish_info
    }
    catch {
      continue
    }
    if (!sampleInfo && info) sampleInfo = summarizeShape(info)
    const appmsgex = Array.isArray(info?.appmsgex) ? info.appmsgex : []
    const sentResults = Array.isArray(info?.sent_info?.sent_results) ? info.sent_info.sent_results : []
    for (let i = 0; i < appmsgex.length; i++) {
      const msg = appmsgex[i]
      if (!msg?.title) continue
      const stat = msg.appmsg_stat || msg.stat || sentResults[i] || {}
      const publishedAt = (msg.create_time || msg.update_time || info?.sent_info?.time)
        ? new Date(Number(msg.create_time || msg.update_time || info.sent_info.time) * 1000).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10)
      items.push({
        platformArticleId: String(msg.appmsgid || msg.aid || msg.title),
        title: msg.title,
        publishedAt,
        url: msg.link || msg.content_url || '',
        views: pickNum(msg.read_num, msg.read_pv, stat.read_num, stat.read_count, msg.int_page_read_count),
        likes: pickNum(msg.old_like_num, msg.like_num, msg.like_cnt, stat.old_like_num, stat.like_num),
        shares: pickNum(msg.share_num, msg.share_pv, stat.share_num, stat.share_count),
        favorites: pickNum(msg.fav_num, msg.collect_num, stat.fav_num, stat.add_to_fav_count),
        comments: pickNum(msg.comment_num, msg.comment_cnt, stat.comment_num),
      })
    }
  }
  return { items, sampleInfo }
}

function parseAnalysisResponse(rawText) {
  // WeChat appmsganalysis returns JSON when f=json&ajax=1, or HTML with window.cgiData
  try {
    const json = JSON.parse(rawText)
    if (json?.base_resp?.ret === 200003) {
      return { expired: true, list: [], sample: summarizeShape(json) }
    }
    const list = json?.total_article_data?.list
      || json?.data?.list
      || json?.data_list
      || json?.list
      || []
    return { expired: false, list: Array.isArray(list) ? list : [], sample: summarizeShape(json) }
  }
  catch {
    const match = rawText.match(/total_article_data\s*[:=]\s*(\{[\s\S]*?\})\s*[;,]/m)
    if (match) {
      try {
        const parsed = JSON.parse(match[1])
        return { expired: false, list: Array.isArray(parsed.list) ? parsed.list : [], sample: summarizeShape(parsed) }
      }
      catch {}
    }
    if (rawText.includes('loginpage') || rawText.includes('请重新登录')) {
      return { expired: true, list: [], sample: 'loginpage_html' }
    }
    return { expired: false, list: [], sample: `html(${rawText.length})` }
  }
}

function normalizeDistList(arr, labelMap = null) {
  if (!Array.isArray(arr)) return []
  const items = arr.map((x) => {
    const rawKey = String(
      x.region?.region_name
      ?? x.name
      ?? x.attr_name
      ?? x.label
      ?? (typeof x.province === 'string' ? x.province : null)
      ?? (typeof x.region === 'string' ? x.region : null)
      ?? x.key
      ?? x.id
      ?? '未知',
    )
    const label = (labelMap && labelMap[rawKey]) || rawKey
    const count = Number(x.count ?? x.user_count ?? x.value ?? x.user_cnt ?? x.cnt ?? x.num ?? 0)
    return { label, count: Number.isFinite(count) ? count : 0 }
  }).filter(x => x.count > 0 && x.label !== '[object Object]')
  const total = items.reduce((s, i) => s + i.count, 0) || 1
  return items
    .sort((a, b) => b.count - a.count)
    .map(i => ({ ...i, ratio: Number((i.count / total).toFixed(4)) }))
}

function parseUserAttr(json) {
  if (!json || typeof json !== 'object') return { genders: [], ages: [], provinces: [] }
  const portraitList = json?.user_portrait?.list
  const attrObj = (Array.isArray(portraitList) && portraitList[0])
    || (Array.isArray(json?.user_attr?.list) && json.user_attr.list[0])
    || json.user_portrait
    || json.user_attr
    || json.data
    || json

  const genderMap = { '1': '男', '2': '女', '0': '未知', male: '男', female: '女', unknown: '未知', 男: '男', 女: '女' }
  const genders = normalizeDistList(attrObj.genders || attrObj.gender, genderMap)
  const ages = normalizeDistList(attrObj.ages || attrObj.age)

  // Filter top-level provinces (parent_region_id === "-1") when nested region objects are present
  const rawRegions = attrObj.regions || attrObj.provinces || attrObj.province || []
  const topLevelRegions = Array.isArray(rawRegions) && rawRegions.some(r => r?.region?.parent_region_id === '-1')
    ? rawRegions.filter(r => r?.region?.parent_region_id === '-1')
    : rawRegions
  const provinces = normalizeDistList(topLevelRegions).slice(0, 8)
  return { genders, ages, provinces }
}

function parseFollowerOverview(json) {
  if (!json || typeof json !== 'object') return { totalFollowers: 0, netGain30d: 0 }
  const list = json?.category_list?.[0]?.list || json?.list || json?.data?.list || []
  if (!Array.isArray(list) || list.length === 0) return { totalFollowers: 0, netGain30d: 0 }
  const latest = list[list.length - 1]
  const totalFollowers = pickNum(latest?.cumulate_user, latest?.total_user, latest?.count)
  const netGain30d = list.reduce((sum, d) => sum + Number(d.netgain_user ?? (Number(d.new_user || 0) - Number(d.cancel_user || 0))), 0)
  return { totalFollowers, netGain30d }
}

function parseRevenue(json) {
  if (!json || typeof json !== 'object') {
    return { enabled: false, total30d: 0, currency: 'CNY', note: '未开通流量主或暂无收入接口数据', daily: [] }
  }
  if (json?.base_resp?.ret && json.base_resp.ret !== 0) {
    return { enabled: false, total30d: 0, currency: 'CNY', note: '当前账号未开通流量主或无权限', daily: [] }
  }
  const list = json?.list || json?.data?.list || json?.income_list || []
  if (!Array.isArray(list) || list.length === 0) {
    const total = Number(json?.total_income ?? json?.income ?? 0)
    return {
      enabled: total > 0,
      total30d: total > 100 ? Number((total / 100).toFixed(2)) : total,
      currency: 'CNY',
      note: total > 0 ? '流量主 30 日收入' : '暂未检测到流量主收入',
      daily: [],
    }
  }
  let sum = 0
  const daily = list.map((r) => {
    const raw = Number(r.income ?? r.total_income ?? r.money ?? 0)
    const yuan = raw > 1000 ? Number((raw / 100).toFixed(2)) : Number(raw.toFixed(2))
    sum += yuan
    return { date: String(r.date || r.ref_date || ''), amount: yuan }
  })
  return { enabled: true, total30d: Number(sum.toFixed(2)), currency: 'CNY', note: '微信流量主近 30 日收入', daily }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

async function fetchAllMassPages(token, maxPages = 6) {
  const allSent = []
  let totalCount = 0
  for (let page = 0; page < maxPages; page++) {
    const begin = page * 10
    const url = `https://mp.weixin.qq.com/cgi-bin/newmasssendpage?count=10&begin=${begin}&t=media/appmsg_list&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (!json || json?.base_resp?.ret === 200003) break
    totalCount = Number(json.total_count || totalCount)
    const list = Array.isArray(json.sent_list) ? json.sent_list : []
    if (list.length === 0) break
    allSent.push(...list)
    if (allSent.length >= totalCount || list.length < 10) break
    await sleep(150)
  }
  return { sentList: allSent, totalCount }
}

async function fetchAllPublishPages(token, maxPages = 3) {
  const allItems = []
  let expired = false
  for (let page = 0; page < maxPages; page++) {
    const begin = page * 20
    const url = `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=${begin}&count=20&query=&type=101_1&free_publish_type=1&sub_action=list_ex&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (json?.base_resp?.ret === 200003) {
      expired = true
      break
    }
    const parsed = parsePublishListJson(json)
    if (parsed.items.length === 0) break
    allItems.push(...parsed.items)
    if (parsed.items.length < 20) break
    await sleep(150)
  }
  return { expired, items: allItems }
}

async function fetchWechatRevenue(token, beginDate, endDate) {
  const candidates = [
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=biz_ads_stat&page=1&page_size=30&start_date=${beginDate}&end_date=${endDate}&slot=1&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=publisher_adpos_general&page=1&page_size=30&start_date=${beginDate}&end_date=${endDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=stat_detail&start_date=${beginDate}&end_date=${endDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
  ]
  const samples = {}
  for (const url of candidates) {
    const action = new URL(url).searchParams.get('action')
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    samples[action] = json ? summarizeShape(json, 0, 3) : null
    if (json && (!json.base_resp || json.base_resp.ret === 0)) {
      const parsed = parseRevenue(json)
      if (parsed.enabled || parsed.daily.length > 0) {
        return { revenue: parsed, samples }
      }
    }
  }
  return {
    revenue: { enabled: false, total30d: 0, currency: 'CNY', note: '暂未匹配到流量主收入接口（已记录结构待校准）', daily: [] },
    samples,
  }
}

async function fetchWechatFromApi(token) {
  const now = new Date()
  const yesterday = new Date(now.getTime() - 86400_000)
  const begin89 = new Date(now.getTime() - 89 * 86400_000)
  const begin30 = new Date(now.getTime() - 30 * 86400_000)
  const beginDate = formatDate(begin89)
  const begin30Date = formatDate(begin30)
  const endDate = formatDate(now)
  const yestDate = formatDate(yesterday)

  const analysisUrl = `https://mp.weixin.qq.com/misc/appmsganalysis?action=report&type=daily&begin_date=${begin30Date}&end_date=${yestDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
  const userAttrUrl = `https://mp.weixin.qq.com/misc/useranalysis?action=attr&begin_date=${yestDate}&end_date=${yestDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
  const userGrowthUrl = `https://mp.weixin.qq.com/misc/useranalysis?begin_date=${begin30Date}&end_date=${yestDate}&source=99999999&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`

  const [pubResult, massResult, anaRes, attrRes, growthRes, revResult] = await Promise.all([
    fetchAllPublishPages(token, 3),
    fetchAllMassPages(token, 6),
    fetch(analysisUrl, { credentials: 'include' }).catch(() => null),
    fetch(userAttrUrl, { credentials: 'include' }).catch(() => null),
    fetch(userGrowthUrl, { credentials: 'include' }).catch(() => null),
    fetchWechatRevenue(token, begin30Date, yestDate),
  ])

  if (pubResult.expired) {
    return { expired: true, items: [] }
  }

  const anaText = anaRes ? await anaRes.text() : ''
  const anaParsed = parseAnalysisResponse(anaText)
  if (anaParsed.expired) {
    return { expired: true, items: [] }
  }

  const attrJson = attrRes ? await attrRes.json().catch(() => null) : null
  const growthJson = growthRes ? await growthRes.json().catch(() => null) : null

  const byTitle = new Map()
  for (const item of pubResult.items) {
    byTitle.set(item.title, item)
  }

  // Merge all paginated newmasssendpage sent_list stats
  const sentList = massResult.sentList || []
  for (const sent of sentList) {
    const infoList = sent?.appmsg_info || []
    for (const msg of infoList) {
      const title = String(msg?.title || '').trim()
      if (!title) continue
      const existing = byTitle.get(title) || {
        platformArticleId: String(msg.appmsgid || title),
        title,
        publishedAt: sent.sent_time ? new Date(Number(sent.sent_time) * 1000).toISOString().slice(0, 10) : endDate,
        url: msg.content_url || '',
      }
      byTitle.set(title, {
        ...existing,
        views: pickNum(msg.read_num, msg.read_count, existing.views),
        likes: pickNum(msg.old_like_num, msg.like_num, msg.praise_num, existing.likes),
        shares: pickNum(msg.share_num, msg.forward_num, existing.shares),
        favorites: pickNum(msg.fav_num, msg.collect_num, msg.add_to_fav_num, existing.favorites),
        comments: pickNum(msg.comment_num, existing.comments),
        followers: pickNum(msg.follow_num, msg.new_follow_num, existing.followers),
        completionRate: Number(msg.read_finish_rate ?? msg.finish_read_rate ?? existing.completionRate ?? 0),
      })
    }
  }

  for (const row of anaParsed.list) {
    const title = String(row.title || '').trim()
    if (!title) continue
    const existing = byTitle.get(title) || {
      platformArticleId: String(row.msgid || row.msg_id || title),
      title,
      publishedAt: row.ref_date || endDate,
      url: '',
    }
    byTitle.set(title, {
      ...existing,
      platformArticleId: String(row.msgid || row.msg_id || existing.platformArticleId),
      views: pickNum(row.int_page_read_count, row.int_page_read_user, row.read_num, row.read_pv, existing.views),
      shares: pickNum(row.share_count, row.share_user, row.share_pv, existing.shares),
      favorites: pickNum(row.add_to_fav_count, row.add_to_fav_user, existing.favorites),
      likes: pickNum(row.like_num, row.old_like_num, row.like_cnt, existing.likes),
      comments: pickNum(row.comment_count, row.comment_num, existing.comments),
      followers: pickNum(row.follow_user, row.new_follow_user, existing.followers),
      completionRate: Number(row.read_finish_rate ?? row.finished_read_pv_ratio ?? existing.completionRate ?? 0),
    })
  }

  const parsedAttr = parseUserAttr(attrJson)
  const parsedGrowth = parseFollowerOverview(growthJson)
  const audience = {
    totalFollowers: parsedGrowth.totalFollowers,
    netGain30d: parsedGrowth.netGain30d,
    genders: parsedAttr.genders,
    ages: parsedAttr.ages,
    provinces: parsedAttr.provinces,
  }

  return {
    expired: false,
    items: [...byTitle.values()],
    audience,
    revenue: revResult.revenue,
    debugSchema: {
      at: new Date().toISOString(),
      massTotalFetched: sentList.length,
      massTotalCount: massResult.totalCount,
      analysisSample: anaParsed.sample,
      revenueSamples: revResult.samples,
      itemCount: byTitle.size,
    },
  }
}

async function postToHub(hubUrl, payload) {
  const res = await fetch(`${hubUrl.replace(/\/$/, '')}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    throw new Error(`看板返回状态 ${res.status}`)
  }
  return await res.json()
}

async function setBadge(text, color) {
  await chrome.action.setBadgeText({ text })
  if (color) await chrome.action.setBadgeBackgroundColor({ color })
}

async function syncWechat(source = 'extension') {
  const settings = await getSettings()
  const { token, tabId } = await resolveWechatToken()

  if (!token) {
    const status = { ok: false, at: new Date().toISOString(), source, message: '未检测到公众号登录 token，请先打开并登录 mp.weixin.qq.com' }
    await chrome.storage.local.set({ lastSync: status })
    await setBadge('!', '#f59e0b')
    return status
  }

  let items = []
  let expired = false
  let debugSchema = null
  let audience = null
  let revenue = null

  try {
    const apiResult = await fetchWechatFromApi(token)
    expired = apiResult.expired
    items = apiResult.items
    audience = apiResult.audience || null
    revenue = apiResult.revenue || null
    debugSchema = apiResult.debugSchema || null
  }
  catch {
    items = []
  }

  if (debugSchema) {
    fetch(`${settings.hubUrl.replace(/\/$/, '')}/api/debug-schema`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(debugSchema),
    }).catch(() => {})
  }

  if (expired) {
    const status = { ok: false, at: new Date().toISOString(), source, message: '公众号登录态已过期，请刷新 mp.weixin.qq.com 重新登录' }
    await chrome.storage.local.set({ lastSync: status })
    await setBadge('!', '#ef4444')
    return status
  }

  // Fallback to DOM scraping on open WeChat MP tab if API returned 0 items
  if (items.length === 0 && tabId) {
    try {
      const domRes = await chrome.tabs.sendMessage(tabId, { type: 'SCRAPE_WECHAT_DOM' })
      if (domRes?.ok && Array.isArray(domRes.items)) {
        items = domRes.items
      }
    }
    catch {}
  }

  if (items.length === 0) {
    const status = { ok: false, at: new Date().toISOString(), source, message: '未获取到文章数据，请先打开公众号「发表记录」或「内容分析」页面再试' }
    await chrome.storage.local.set({ lastSync: status })
    await setBadge('0', '#64748b')
    return status
  }

  const payload = {
    platform: 'wechat',
    source,
    capturedAt: new Date().toISOString(),
    items,
    audience,
    revenue,
  }

  try {
    // Flush any previously queued payloads first
    const queue = Array.isArray(settings.pendingPayloads) ? settings.pendingPayloads : []
    for (const old of queue) {
      await postToHub(settings.hubUrl, old)
    }
    const result = await postToHub(settings.hubUrl, payload)
    const withViews = items.filter(i => Number(i.views || 0) > 0).length
    const hasPersona = (audience?.genders?.length || audience?.ages?.length || audience?.provinces?.length) > 0
    const status = {
      ok: true,
      at: new Date().toISOString(),
      source,
      accepted: result.accepted,
      message: `同步成功（v0.2）：${result.accepted} 篇（${withViews} 篇有阅读）${hasPersona ? ' + 读者画像' : ''}`,
    }
    await chrome.storage.local.set({ lastSync: status, pendingPayloads: [] })
    await setBadge('OK', '#07c160')
    return status
  }
  catch {
    const nextQueue = [...(settings.pendingPayloads || []).slice(-4), payload]
    const status = {
      ok: false,
      at: new Date().toISOString(),
      source,
      message: `已抓取 ${items.length} 篇，但本地看板 (${settings.hubUrl}) 未启动，已暂存待补传`,
    }
    await chrome.storage.local.set({ lastSync: status, pendingPayloads: nextQueue })
    await setBadge('OFF', '#f59e0b')
    return status
  }
}

async function applySchedule(intervalMinutes) {
  await chrome.alarms.clear(ALARM_NAME)
  const mins = Number(intervalMinutes || 0)
  await chrome.storage.local.set({ intervalMinutes: mins })
  if (mins > 0) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: mins })
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const { intervalMinutes } = await getSettings()
  await applySchedule(intervalMinutes)
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    syncWechat('schedule')
  }
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'SYNC_NOW') {
    syncWechat('extension').then(sendResponse)
    return true
  }
  if (msg?.type === 'SET_SCHEDULE') {
    applySchedule(msg.intervalMinutes).then(() => sendResponse({ ok: true }))
    return true
  }
  if (msg?.type === 'GET_STATUS') {
    Promise.all([getSettings(), resolveWechatToken()]).then(([settings, resolved]) => {
      sendResponse({
        ...settings,
        hasToken: Boolean(resolved.token),
      })
    })
    return true
  }
})
