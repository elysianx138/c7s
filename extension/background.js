import { handleDemoNavigation, answerDashboard } from './demo-handoff.js'
import { syncChannels } from './channels-adapter.js'
import { fetchPendingSyncRequest, postToMirror, reportSyncResult } from './mirror-client.js'
import { importLocalDbBackup, ingestLocalPayload, migrateLegacyNotesToPlatform, saveLocalNote } from './local-store.js'
import { hasXPermission, syncX } from './x-adapter.js'

const DEFAULT_HUB_URL = 'http://127.0.0.1:8810'
const ALARM_NAME = 'doocs-wechat-sync'
const MCP_POLL_ALARM = 'c7s-mcp-sync-poll'

function formatDate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatTsLocalDate(tsSec) {
  if (tsSec === null || tsSec === undefined || tsSec === '' || typeof tsSec === 'boolean') return ''
  const n = Number(tsSec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const sec = n >= 1e12 ? n / 1000 : n
  const d = new Date(sec * 1000)
  return Number.isNaN(d.getTime()) ? '' : formatDate(d)
}

async function getSettings() {
  const res = await chrome.storage.local.get({
    hubUrl: DEFAULT_HUB_URL,
    intervalMinutes: 60,
    wechatToken: '',
    wechatTokenUpdatedAt: null,
    lastSync: null,
    lastSyncX: null,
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
  for (const [k, v] of Object.entries(obj).slice(0, 60)) {
    if (k === 'user_acl' || k === 'user_info' || k === 'plugin_tree_json') continue
    out[k] = summarizeShape(v, depth + 1, maxDepth)
  }
  return out
}

function parsePublishListJson(data) {
  const items = []
  let sampleInfo = null
  let totalCount = 0
  let rawListCount = 0
  if (!data || !data.publish_page) return { items, sampleInfo, totalCount, rawListCount }
  let page
  try {
    page = typeof data.publish_page === 'string' ? JSON.parse(data.publish_page) : data.publish_page
  }
  catch {
    return { items, sampleInfo, totalCount, rawListCount }
  }
  totalCount = Number(page.total_count || 0)
  const list = Array.isArray(page.publish_list) ? page.publish_list : []
  rawListCount = list.length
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
      if (!msg?.title && !msg?.digest) continue
      const stat = msg.appmsg_stat || msg.stat || sentResults[i] || {}
      const publishTs = pickNum(info?.sent_info?.time, msg.update_time, msg.create_time)
      const publishedAt = formatTsLocalDate(publishTs) || formatDate(new Date())
      const rawAid = msg.appmsgid
        ? (appmsgex.length > 1 && i > 0 ? `${msg.appmsgid}_${msg.itemidx || (i + 1)}` : String(msg.appmsgid))
        : String(msg.aid || msg.title || msg.digest).replace(/_1$/, '')
      items.push({
        platformArticleId: String(rawAid),
        appmsgid: msg.appmsgid ? String(msg.appmsgid) : '',
        itemShowType: Number(msg.item_show_type ?? 0),
        title: String(msg.title || msg.digest || '').trim(),
        publishedAt,
        url: msg.link || msg.content_url || '',
        views: pickNum(msg.read_num, msg.read_pv, stat.read_num, stat.read_count, msg.int_page_read_count),
        likes: pickNum(msg.old_like_num, msg.like_num, msg.like_cnt, stat.old_like_num, stat.like_num),
        shares: pickNum(msg.share_num, msg.share_pv, stat.share_num, stat.share_count),
        comments: pickNum(msg.comment_num, msg.comment_cnt, stat.comment_num),
      })
    }
  }
  return { items, sampleInfo, totalCount, rawListCount }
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

function normalizeRate(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  if (n > 100) return Number((n / 10000).toFixed(4))
  if (n > 1) return Number((n / 100).toFixed(4))
  return Number(n.toFixed(4))
}

function parseArticleTotalLines(json) {
  const rows = []
  let nextOffset = 0
  let totalCount = 0
  const tables = Array.isArray(json?.body?.tables)
    ? json.body.tables
    : (Array.isArray(json?.tables) ? json.tables : [])
  for (const table of tables) {
    if (Number(table?.count || 0) > totalCount) totalCount = Number(table.count)
    if (Number(table?.next_offset || 0) > nextOffset) nextOffset = Number(table.next_offset)
    const lines = Array.isArray(table?.lines) ? table.lines : []
    for (const line of lines) {
      const fields = Array.isArray(line?.fields) ? line.fields : []
      const map = {}
      for (const f of fields) {
        if (f?.key) map[f.key] = f.value
      }
      if (!map.title && !map.msgid) continue
      const rawMsgId = String(map.msgid || '').trim()
      const normId = /^\d+_1$/.test(rawMsgId) ? rawMsgId.slice(0, -2) : rawMsgId
      rows.push({
        platformArticleId: normId || String(map.title || '').trim(),
        appmsgid: rawMsgId.split('_')[0] || '',
        title: String(map.title || '').trim(),
        publishedAt: String(map.ref_date || '').slice(0, 10),
        completionRate: normalizeRate(map.finish_read_rate),
        followers: pickNum(map.read_subscribe_user),
        views: pickNum(map.read_user),
        shares: pickNum(map.share_user),
      })
    }
  }
  return { rows, nextOffset, totalCount }
}

async function fetchAllArticleTotal(token, beginTs, endTs) {
  const allRows = []
  const seen = new Set()
  const samples = {}

  for (const listType of [0, 1]) {
    let offset = 0
    for (let page = 0; page < 15; page++) {
      const url = `https://mp.weixin.qq.com/misc/appmsganalysis?action=get_article_total&begin_timestamp=${beginTs}&end_timestamp=${endTs}&offset=${offset}&size=10&publish_list_type=${listType}&lang=zh_CN&f=json&ajax=1&token=${encodeURIComponent(token)}`
      const res = await fetch(url, { credentials: 'include' }).catch(() => null)
      const json = res ? await res.json().catch(() => null) : null
      if (page === 0) {
        samples[`type_${listType}`] = json ? summarizeShape(json, 0, 4) : null
      }
      if (!json || json?.base_resp?.ret === 200003 || json?.base_resp?.ret === 200013) break
      const parsed = parseArticleTotalLines(json)
      if (parsed.rows.length === 0) break

      let added = 0
      for (const row of parsed.rows) {
        const key = `${row.platformArticleId}::${row.title}`
        if (!seen.has(key)) {
          seen.add(key)
          allRows.push(row)
          added++
        }
      }
      if (added === 0 || !parsed.nextOffset || parsed.nextOffset <= offset) break
      offset = parsed.nextOffset
      await sleep(180)
    }
  }

  return { rows: allRows, samples }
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

function fenToYuan(fen) {
  const n = Number(fen || 0)
  return Number.isFinite(n) ? Number((n / 100).toFixed(2)) : 0
}

function parseRevenue(json) {
  if (!json || typeof json !== 'object') {
    return { enabled: false, total30d: 0, exposureCount: 0, clickCount: 0, reqSuccCount: 0, ecpm: 0, currency: 'CNY', note: '未开通流量主或暂无收入接口数据', daily: [] }
  }
  if (json?.base_resp?.ret && json.base_resp.ret !== 0) {
    return { enabled: false, total30d: 0, exposureCount: 0, clickCount: 0, reqSuccCount: 0, ecpm: 0, currency: 'CNY', note: '当前账号未开通流量主或无权限', daily: [] }
  }
  const list = json?.list || json?.data?.list || json?.income_list || []
  const summary = json?.summary || json?.data?.summary || null

  // Aggregate daily records by date (WeChat publisher_stat income is always in fen = 0.01 CNY)
  const byDate = new Map()
  if (Array.isArray(list)) {
    for (const r of list) {
      const date = String(r.date || r.ref_date || '')
      const prev = byDate.get(date) || { date, amountFen: 0, exposureCount: 0, clickCount: 0, reqSuccCount: 0 }
      prev.amountFen += Number(r.income ?? r.total_income ?? r.money ?? 0)
      prev.exposureCount += Number(r.exposure_count || 0)
      prev.clickCount += Number(r.click_count || 0)
      prev.reqSuccCount += Number(r.req_succ_count || 0)
      byDate.set(date, prev)
    }
  }

  const daily = [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(d => ({
      date: d.date,
      amount: fenToYuan(d.amountFen),
      exposureCount: d.exposureCount,
      clickCount: d.clickCount,
      reqSuccCount: d.reqSuccCount,
    }))

  const sumIncomeFen = summary?.income !== undefined
    ? Number(summary.income || 0)
    : (byDate.size > 0
        ? [...byDate.values()].reduce((s, d) => s + d.amountFen, 0)
        : Number(json?.total_income ?? json?.income ?? 0))
  const exposureCount = summary?.exposure_count !== undefined
    ? Number(summary.exposure_count || 0)
    : [...byDate.values()].reduce((s, d) => s + d.exposureCount, 0)
  const clickCount = summary?.click_count !== undefined
    ? Number(summary.click_count || 0)
    : [...byDate.values()].reduce((s, d) => s + d.clickCount, 0)
  const reqSuccCount = summary?.req_succ_count !== undefined
    ? Number(summary.req_succ_count || 0)
    : [...byDate.values()].reduce((s, d) => s + d.reqSuccCount, 0)

  const total30d = fenToYuan(sumIncomeFen)
  const enabled = Boolean(summary || daily.length > 0 || total30d > 0)
  const ecpm = exposureCount > 0 ? Number(((total30d / exposureCount) * 1000).toFixed(2)) : 0
  const note = enabled
    ? `近 30 日流量主 · 曝光 ${exposureCount.toLocaleString('zh-CN')} · 点击 ${clickCount}${ecpm > 0 ? ` · eCPM ¥${ecpm.toFixed(2)}` : ''}`
    : '暂未检测到流量主收入'

  return {
    enabled,
    total30d,
    exposureCount,
    clickCount,
    reqSuccCount,
    ecpm,
    currency: 'CNY',
    note,
    daily,
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

async function fetchAllMassPages(token, maxPages = 20) {
  const allSent = []
  const seenMsgIds = new Set()
  let totalCount = 0
  let begin = 0
  let partial = false
  const pageSizes = []

  for (let page = 0; page < maxPages; page++) {
    const url = `https://mp.weixin.qq.com/cgi-bin/newmasssendpage?count=10&begin=${begin}&t=media/appmsg_list&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res?.ok ? await res.json().catch(() => null) : null
    if (!json || json?.base_resp?.ret === 200003) {
      partial = true
      break
    }
    totalCount = Number(json.total_count || totalCount)
    const list = Array.isArray(json.sent_list) ? json.sent_list : []
    pageSizes.push(list.length)
    if (list.length === 0) break

    let added = 0
    for (const sent of list) {
      const msgKey = String(sent.msg_id ?? sent.sent_time ?? `${begin}_${added}`)
      if (!seenMsgIds.has(msgKey)) {
        seenMsgIds.add(msgKey)
        allSent.push(sent)
        added++
      }
    }
    begin += list.length
    if (added === 0) break
    if (totalCount > 0 && allSent.length >= totalCount) break
    await sleep(150)
  }
  return { sentList: allSent, totalCount, pageSizes, partial }
}

async function fetchAllPublishPages(token, maxPages = 15) {
  const allItems = []
  const seenKeys = new Set()
  let expired = false
  let partial = false
  let begin = 0
  let totalCount = 0
  const pageSizes = []

  for (let page = 0; page < maxPages; page++) {
    const url = `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=${begin}&count=20&query=&type=101_1_102_103&show_type=&free_publish_type=1_102_103&sub_action=list_ex&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res?.ok ? await res.json().catch(() => null) : null
    if (!json) {
      partial = true
      break
    }
    if (json?.base_resp?.ret === 200003) {
      expired = true
      partial = true
      break
    }
    const parsed = parsePublishListJson(json)
    if (parsed.totalCount > 0) totalCount = parsed.totalCount
    pageSizes.push(parsed.rawListCount)
    if (parsed.rawListCount === 0) break

    let added = 0
    for (const item of parsed.items) {
      const key = `${item.platformArticleId}::${item.title}`
      if (!seenKeys.has(key)) {
        seenKeys.add(key)
        allItems.push(item)
        added++
      }
    }
    begin += parsed.rawListCount
    if (added === 0) break
    if (totalCount > 0 && begin >= totalCount) break
    await sleep(150)
  }
  return { expired, partial, items: allItems, totalCount, pageSizes }
}

async function fetchWechatRevenue(token, beginDate, endDate) {
  const candidates = [
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=biz_ads_stat&page=1&page_size=30&start_date=${beginDate}&end_date=${endDate}&slot=1&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=publisher_adpos_general&page=1&page_size=30&start_date=${beginDate}&end_date=${endDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
    `https://mp.weixin.qq.com/promotion/publisher/publisher_stat?action=stat_detail&start_date=${beginDate}&end_date=${endDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`,
  ]
  const samples = {}
  let hadValidResponse = false
  for (const url of candidates) {
    const action = new URL(url).searchParams.get('action')
    const res = await fetch(url, { credentials: 'include' }).catch(() => null)
    const json = res?.ok ? await res.json().catch(() => null) : null
    samples[action] = json ? summarizeShape(json, 0, 3) : null
    if (json && (!json.base_resp || json.base_resp.ret === 0)) {
      hadValidResponse = true
      const parsed = parseRevenue(json)
      if (parsed.enabled || parsed.daily.length > 0) {
        return { revenue: parsed, failed: false, samples }
      }
    }
  }
  if (!hadValidResponse) {
    return { revenue: null, failed: true, samples }
  }
  return {
    revenue: { enabled: false, total30d: 0, currency: 'CNY', note: '暂未匹配到流量主收入接口（已记录结构待校准）', daily: [] },
    failed: false,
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

  const analysisUrl = `https://mp.weixin.qq.com/misc/appmsganalysis?action=report&type=daily_v2&begin_date=${begin30Date}&end_date=${yestDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
  const analysisV2HtmlUrl = `https://mp.weixin.qq.com/misc/appmsganalysis?action=report&type=daily_v2&token=${encodeURIComponent(token)}&lang=zh_CN`
  const userAttrUrl = `https://mp.weixin.qq.com/misc/useranalysis?action=attr&begin_date=${yestDate}&end_date=${yestDate}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`
  const userGrowthUrl = `https://mp.weixin.qq.com/misc/useranalysis?begin_date=${begin30Date}&end_date=${yestDate}&source=99999999&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`

  const [pubResult, massResult, anaRes, anaV2HtmlRes, attrRes, growthRes, revResult] = await Promise.all([
    fetchAllPublishPages(token, 15),
    fetchAllMassPages(token, 20),
    fetch(analysisUrl, { credentials: 'include' }).catch(() => null),
    fetch(analysisV2HtmlUrl, { credentials: 'include' }).catch(() => null),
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

  // Extract sanitized API endpoint hints from daily_v2 page HTML if needed
  let v2Hints = []
  try {
    const html = anaV2HtmlRes ? await anaV2HtmlRes.text() : ''
    const matches = html.match(/\/(?:misc|cgi-bin|datacube)\/[a-zA-Z0-9_/?=&-]+/g) || []
    v2Hints = [...new Set(matches.filter(m => /analysis|datacube|article|appmsg|stat|report|mass/i.test(m)))].slice(0, 30)
  }
  catch {}

  const attrJson = attrRes ? await attrRes.json().catch(() => null) : null
  const growthJson = growthRes ? await growthRes.json().catch(() => null) : null

  // Unified article merger: match by platformArticleId / appmsgid first, fallback to normalized title
  const articles = []
  const byId = new Map()
  const byAppmsgId = new Map()
  const byTitle = new Map()
  const normTitle = t => String(t || '').replace(/\s+/g, '').trim()

  function findExisting({ platformArticleId, appmsgid, title }) {
    if (platformArticleId) return byId.get(platformArticleId) || null
    if (appmsgid) return byAppmsgId.get(appmsgid) || null
    const nt = normTitle(title)
    if (nt && byTitle.has(nt)) return byTitle.get(nt)
    return null
  }

  function registerItem(item) {
    if (item.platformArticleId) byId.set(item.platformArticleId, item)
    if (item.appmsgid) byAppmsgId.set(item.appmsgid, item)
    const nt = normTitle(item.title)
    if (nt) byTitle.set(nt, item)
  }

  for (const item of pubResult.items) {
    const existing = findExisting(item)
    if (!existing) {
      articles.push(item)
      registerItem(item)
    }
  }

  // Merge all paginated newmasssendpage sent_list stats
  const sentList = massResult.sentList || []
  for (const sent of sentList) {
    const infoList = sent?.appmsg_info || []
    for (let i = 0; i < infoList.length; i++) {
      const msg = infoList[i]
      const title = String(msg?.title || '').trim()
      if (!title) continue
      const rawAid = msg.appmsgid
        ? (infoList.length > 1 && i > 0 ? `${msg.appmsgid}_${msg.itemidx || (i + 1)}` : String(msg.appmsgid))
        : String(msg.aid || title).replace(/_1$/, '')
      const appmsgid = msg.appmsgid ? String(msg.appmsgid) : ''
      const sentDate = formatTsLocalDate(sent.sent_time)
      const existing = findExisting({ platformArticleId: String(rawAid), appmsgid, title })
      const target = existing || {
        platformArticleId: String(rawAid),
        appmsgid,
        title,
        publishedAt: sentDate || endDate,
        url: msg.content_url || '',
        views: 0,
        likes: 0,
        shares: 0,
        comments: 0,
        followers: 0,
        completionRate: 0,
      }
      if (sentDate) target.publishedAt = sentDate
      target.views = pickNum(msg.read_num, msg.read_count, target.views)
      target.likes = pickNum(msg.old_like_num, msg.like_num, msg.praise_num, target.likes)
      target.shares = pickNum(msg.share_num, msg.forward_num, target.shares)
      target.comments = pickNum(msg.comment_num, target.comments)
      target.followers = pickNum(msg.follow_num, msg.new_follow_num, target.followers)
      target.completionRate = Number(msg.read_finish_rate ?? msg.finish_read_rate ?? target.completionRate ?? 0)
      if (msg.item_show_type !== undefined) target.itemShowType = Number(msg.item_show_type)
      if (!target.url && msg.content_url) target.url = msg.content_url
      if (!existing) {
        articles.push(target)
      }
      registerItem(target)
    }
  }

  for (const row of anaParsed.list) {
    const title = String(row.title || '').trim()
    if (!title) continue
    const aid = String(row.msgid || row.msg_id || title)
    const existing = findExisting({ platformArticleId: aid, appmsgid: aid.split('_')[0], title })
    const target = existing || {
      platformArticleId: aid,
      appmsgid: aid.split('_')[0],
      title,
      publishedAt: row.ref_date || endDate,
      url: '',
      views: 0,
      likes: 0,
      shares: 0,
      comments: 0,
      followers: 0,
      completionRate: 0,
    }
    target.views = pickNum(row.int_page_read_count, row.int_page_read_user, row.read_num, row.read_pv, target.views)
    target.shares = pickNum(row.share_count, row.share_user, row.share_pv, target.shares)
    target.likes = pickNum(row.like_num, row.old_like_num, row.like_cnt, target.likes)
    target.comments = pickNum(row.comment_count, row.comment_num, target.comments)
    target.followers = pickNum(row.follow_user, row.new_follow_user, target.followers)
    target.completionRate = Number(row.read_finish_rate ?? row.finished_read_pv_ratio ?? target.completionRate ?? 0)
    if (!existing) {
      articles.push(target)
    }
    registerItem(target)
  }

  // Batch fetch per-article completionRate & read_subscribe_user via get_article_total (rate-limit safe)
  const endTs = Math.floor(now.getTime() / 1000)
  const beginTs180 = endTs - 180 * 86400
  const totalResult = await fetchAllArticleTotal(token, beginTs180, endTs)
  for (const row of totalResult.rows) {
    const existing = findExisting(row)
    if (existing) {
      if (row.completionRate > 0) existing.completionRate = row.completionRate
      existing.followers = pickNum(row.followers, existing.followers)
      existing.views = pickNum(existing.views, row.views)
      existing.shares = pickNum(existing.shares, row.shares)
    }
  }

  const attrOk = Boolean(attrJson && (!attrJson.base_resp || attrJson.base_resp.ret === 0))
  const growthOk = Boolean(growthJson && (!growthJson.base_resp || growthJson.base_resp.ret === 0))
  const partialWarnings = []
  if (pubResult.partial) partialWarnings.push('发布列表分页中断')
  if (massResult.partial) partialWarnings.push('群发列表分页中断')
  if (!growthOk) partialWarnings.push('粉丝增长接口失败')
  if (!attrOk) partialWarnings.push('读者画像接口失败')
  if (revResult.failed) partialWarnings.push('流量主收益接口失败')

  let audience = null
  if (attrOk || growthOk) {
    const parsedAttr = attrOk ? parseUserAttr(attrJson) : null
    const parsedGrowth = growthOk ? parseFollowerOverview(growthJson) : null
    audience = {}
    if (parsedGrowth) {
      audience.totalFollowers = parsedGrowth.totalFollowers
      audience.netGain30d = parsedGrowth.netGain30d
    }
    if (parsedAttr) {
      audience.genders = parsedAttr.genders
      audience.ages = parsedAttr.ages
      audience.provinces = parsedAttr.provinces
    }
  }

  return {
    expired: false,
    partial: partialWarnings.length > 0,
    partialWarnings,
    items: articles,
    audience,
    revenue: revResult.revenue,
    debugSchema: {
      at: new Date().toISOString(),
      publishTotalCount: pubResult.totalCount,
      publishFetched: pubResult.items.length,
      publishPageSizes: pubResult.pageSizes,
      massTotalFetched: sentList.length,
      massTotalCount: massResult.totalCount,
      massPageSizes: massResult.pageSizes,
      analysisSample: anaParsed.sample,
      analysisListCount: anaParsed.list.length,
      v2Hints,
      articleTotalCount: totalResult.rows.length,
      articleTotalWithRate: totalResult.rows.filter(r => r.completionRate > 0).length,
      articleTotalSamples: totalResult.samples,
      revenueSamples: revResult.samples,
      itemCount: articles.length,
      withViewsCount: articles.filter(a => Number(a.views || 0) > 0).length,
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
  let partialWarnings = []
  let isPartial = false

  try {
    const apiResult = await fetchWechatFromApi(token)
    expired = apiResult.expired
    items = apiResult.items
    audience = apiResult.audience || null
    revenue = apiResult.revenue || null
    debugSchema = apiResult.debugSchema || null
    partialWarnings = Array.isArray(apiResult.partialWarnings) ? apiResult.partialWarnings : []
    isPartial = Boolean(apiResult.partial || partialWarnings.length > 0)
  }
  catch {
    items = []
  }

  if (debugSchema) {
    // Also collect sanitized XHR/Fetch URLs from open WeChat MP tabs via native Performance API
    try {
      const mpTabs = await chrome.tabs.query({ url: 'https://mp.weixin.qq.com/*' })
      const tabResources = []
      for (const t of mpTabs) {
        if (!t.id) continue
        const res = await chrome.tabs.sendMessage(t.id, { type: 'GET_PAGE_RESOURCES' }).catch(() => null)
        if (res?.ok) {
          tabResources.push({ pageUrl: res.pageUrl, xhrUrls: res.xhrUrls })
        }
      }
      if (tabResources.length > 0) debugSchema.tabResources = tabResources
    }
    catch {}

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

  const capturedAt = new Date().toISOString()
  // Separate image posts / 贴图号 (item_show_type === 8) from regular long-form articles
  const noteItems = items.filter(i => Number(i.itemShowType) === 8)
  const articleItems = items.filter(i => Number(i.itemShowType) !== 8)

  const payload = {
    platform: 'wechat',
    source,
    capturedAt,
    items: articleItems,
    ...(audience ? { audience } : {}),
    ...(revenue ? { revenue } : {}),
  }

  // 1. Primary: persist directly into browser local storage (zero Node.js, always available)
  const localResult = await ingestLocalPayload(payload)
  let noteAccepted = 0
  let notePayload = null
  if (noteItems.length > 0) {
    // Migrate any pre-upgrade wechat snapshots for these image notes so they are never double-counted
    await migrateLegacyNotesToPlatform(noteItems.map(i => i.platformArticleId))
    notePayload = {
      platform: 'wechat_note',
      source,
      capturedAt,
      items: noteItems,
    }
    const noteResult = await ingestLocalPayload(notePayload)
    noteAccepted = noteResult.accepted
  }

  // 2. Optional mirror: if local Node.js dev server is running, sync with auth headers and surface rejections
  let mirrorWarning = ''
  const wxMirror = await postToMirror(settings.hubUrl, payload)
  if (wxMirror.warning) mirrorWarning = wxMirror.warning
  if (notePayload) {
    const noteMirror = await postToMirror(settings.hubUrl, notePayload)
    if (!mirrorWarning && noteMirror.warning) mirrorWarning = noteMirror.warning
  }

  const withViews = articleItems.filter(i => Number(i.views || 0) > 0).length
  const hasPersona = (audience?.genders?.length || audience?.ages?.length || audience?.provinces?.length) > 0
  const revStr = revenue?.enabled ? ` · 收益 ¥${Number(revenue.total30d || 0).toFixed(2)}` : ''
  const noteStr = noteAccepted > 0 ? ` + ${noteAccepted} 篇贴图` : ''
  const partialStr = isPartial ? `（部分失败：${partialWarnings.join('、') || '分页中断'}）` : ''
  const mirrorStr = mirrorWarning ? ` · ${mirrorWarning}` : ''
  const status = {
    ok: true,
    partial: isPartial,
    at: capturedAt,
    source,
    accepted: localResult.accepted + noteAccepted,
    noteAccepted,
    ...(mirrorWarning ? { mirrorWarning } : {}),
    message: `${isPartial ? '部分同步' : '同步成功'}：${localResult.accepted} 篇长文（${withViews} 篇有阅读）${noteStr}${hasPersona ? ' + 画像' : ''}${revStr}${partialStr}${mirrorStr}`,
  }
  await chrome.storage.local.set({ lastSync: status, pendingPayloads: [] })
  await setBadge('OK', '#07c160')
  chrome.runtime.sendMessage({ type: 'C7S_DATA_UPDATED', at: status.at }).catch(() => {})
  return status
}

async function applySchedule(intervalMinutes) {
  await chrome.alarms.clear(ALARM_NAME)
  const mins = Number(intervalMinutes || 0)
  await chrome.storage.local.set({ intervalMinutes: mins })
  if (mins > 0) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: mins })
  }
}

chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  answerDashboard(message, sender).then(respond, () => respond(null))
  return true
})

chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url?.includes('#c7s-sync-')) {
    handleDemoNavigation(id, change, tab).catch(err => console.warn('Dashboard handoff:', err.message))
  }
})

function ensureMcpPollAlarm() {
  chrome.alarms.get?.(MCP_POLL_ALARM, (existing) => {
    if (!existing) chrome.alarms.create(MCP_POLL_ALARM, { periodInMinutes: 1 })
  })
}

chrome.runtime.onInstalled.addListener(async () => {
  const { intervalMinutes } = await getSettings()
  await applySchedule(intervalMinutes)
  chrome.alarms.create(MCP_POLL_ALARM, { periodInMinutes: 1 })
})

chrome.runtime.onStartup?.addListener(() => {
  chrome.alarms.create(MCP_POLL_ALARM, { periodInMinutes: 1 })
})

ensureMcpPollAlarm()

let activeSyncs = 0
let mcpPollBusy = false
const handledMcpRequestIds = new Set()

function rememberHandledMcpRequest(id) {
  handledMcpRequestIds.add(id)
  if (handledMcpRequestIds.size > 100) {
    const first = handledMcpRequestIds.values().next().value
    handledMcpRequestIds.delete(first)
  }
}

async function trackSync(fn) {
  activeSyncs++
  try {
    return await fn()
  }
  finally {
    activeSyncs--
  }
}

async function pollMcpSyncRequest() {
  if (mcpPollBusy || activeSyncs > 0) return
  mcpPollBusy = true
  try {
    const cfg = await chrome.storage.local.get({ allowMcpSync: true })
    if (!cfg.allowMcpSync) return
    const settings = await getSettings()
    const req = await fetchPendingSyncRequest(settings.hubUrl)
    if (!req?.id || handledMcpRequestIds.has(req.id)) return
    if (activeSyncs > 0) return

    rememberHandledMcpRequest(req.id)
    const platform = req.platform || 'wechat'
    let res
    try {
      if (platform === 'x') {
        if (!(await hasXPermission())) {
          await reportSyncResult(settings.hubUrl, { id: req.id, ok: false, message: '未授予 X 访问权限，无法后台同步' })
          return
        }
        res = await trackSync(() => syncX('mcp', { hubUrl: settings.hubUrl }))
      }
      else if (platform === 'wechat_channels') {
        const hasCh = await chrome.permissions.contains({ origins: ['https://channels.weixin.qq.com/*'] })
        if (!hasCh) {
          await reportSyncResult(settings.hubUrl, { id: req.id, ok: false, message: '未授予视频号访问权限，无法后台同步' })
          return
        }
        res = await trackSync(() => syncChannels('mcp', { hubUrl: settings.hubUrl }))
      }
      else {
        res = await trackSync(() => syncWechat('mcp'))
      }
      await reportSyncResult(settings.hubUrl, {
        id: req.id,
        ok: Boolean(res?.ok),
        message: res?.message || (res?.ok ? '同步成功' : '同步失败'),
      })
    }
    catch (err) {
      await reportSyncResult(settings.hubUrl, {
        id: req.id,
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }
  finally {
    mcpPollBusy = false
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    if (activeSyncs > 0) return
    trackSync(() => syncWechat('schedule'))
  }
  else if (alarm.name === MCP_POLL_ALARM) {
    pollMcpSyncRequest().catch(() => {})
  }
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender?.id && sender.id !== chrome.runtime.id) return
  if (msg?.type === 'SYNC_NOW') {
    trackSync(() => syncWechat('extension')).then(sendResponse)
    return true
  }
  if (msg?.type === 'SYNC_X') {
    trackSync(() => getSettings()
      .then(settings => syncX('extension', { ...(msg.options || {}), hubUrl: settings.hubUrl })))
      .then(sendResponse)
    return true
  }
  if (msg?.type === 'SYNC_CHANNELS') {
    trackSync(() => getSettings()
      .then(settings => syncChannels('extension', { hubUrl: settings.hubUrl })))
      .then(sendResponse)
    return true
  }
  if (msg?.type === 'SAVE_NOTE') {
    saveLocalNote({ articleSlug: msg.articleSlug, note: msg.note })
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, message: err instanceof Error ? err.message : String(err) }))
    return true
  }
  if (msg?.type === 'IMPORT_BACKUP') {
    if (activeSyncs > 0) {
      sendResponse({ ok: false, conflict: true, message: '正在同步数据，请等待同步完成后再导入备份。' })
      return
    }
    importLocalDbBackup(msg.backup)
      .then(res => {
        chrome.runtime.sendMessage?.({ type: 'C7S_DATA_UPDATED' })?.catch?.(() => {})
        sendResponse(res)
      })
      .catch(err => sendResponse({ ok: false, message: err instanceof Error ? err.message : String(err) }))
    return true
  }
  if (msg?.type === 'SET_SCHEDULE') {
    applySchedule(msg.intervalMinutes).then(() => sendResponse({ ok: true }))
    return true
  }
  if (msg?.type === 'WECHAT_API_CAPTURE' && msg.entry) {
    getSettings()
      .then(settings => fetch(`${settings.hubUrl.replace(/\/$/, '')}/api/debug-capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg.entry),
      }))
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }))
    return true
  }
  if (msg?.type === 'GET_STATUS') {
    Promise.all([getSettings(), resolveWechatToken(), hasXPermission()]).then(([settings, resolved, xAllowed]) => {
      sendResponse({
        ...settings,
        hasToken: Boolean(resolved.token),
        hasXPermission: xAllowed,
      })
    })
    return true
  }
})
