import { getLocalDashboardSummary, importLocalDbBackup, readLocalDb, saveLocalNote } from './local-store.js'

const state = {
  platform: ['wechat', 'x', 'overview'].includes(localStorage.getItem('c7s-platform'))
    ? localStorage.getItem('c7s-platform')
    : 'wechat',
  range: 'all', // 'all' | '30d' | '7d'
  postType: 'non_reply', // 'non_reply' | 'all' | 'original' | 'thread' | 'quote' | 'reply'
  query: '',
  hideZero: localStorage.getItem('c7s-hide-zero') !== 'false',
  sortBy: 'views',
  sortDir: 'desc',
  page: 1,
  pageSize: 20,
  insightTab: localStorage.getItem('c7s-insight-tab') || 'demo', // 'demo' | 'region' | 'radar'
  trendTab: localStorage.getItem('c7s-trend-tab') || 'auto', // 'auto' | 'revenue' | 'views'
  rankTab: 'top', // 'top' | 'movers'
  privacy: localStorage.getItem('c7s-privacy') === 'on',
  expandedSlug: null,
  data: null,
  overviewData: { wechat: null, x: null },
  lastSignature: '',
  scopedArticles: [],
}

const RANGE_LABELS = {
  all: '全部文章',
  '30d': '近 30 天发文',
  '7d': '近 7 天发文',
}

const X_RANGE_LABELS = {
  all: '全部帖子',
  '30d': '近 30 天',
  '7d': '近 7 天',
}

const PLATFORM_NAMES = {
  wechat: '公众号',
  x: '𝕏',
}

const POST_TYPE_LABELS = {
  original: '原创',
  thread: 'Thread',
  quote: '引用',
  reply: '回复',
}

function effectiveXPostType(a) {
  const pt = a?.postType || 'original'
  if (pt === 'original' && /^@[A-Za-z0-9_]{1,15}(?:\s|$)/.test(String(a?.fullText || a?.title || '').trim())) {
    return 'reply'
  }
  return pt
}

function safeHref(url) {
  const s = String(url || '').trim()
  return /^https?:\/\//i.test(s) ? s : ''
}

const $ = sel => document.querySelector(sel)
const tooltip = $('#chartTooltip')

function fmtNum(n) {
  const v = Number(n || 0)
  if (v >= 10000) return `${(v / 10000).toFixed(1)}w`
  return v.toLocaleString('zh-CN')
}

function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`
}

function fmtTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function escapeHtml(s = '') {
  return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

function showTooltip(evt, html) {
  tooltip.innerHTML = html
  tooltip.classList.remove('hidden')
  const x = Math.min(window.innerWidth - 230, evt.clientX + 12)
  const y = Math.max(12, evt.clientY - 40)
  tooltip.style.left = `${x}px`
  tooltip.style.top = `${y}px`
}

function hideTooltip() {
  tooltip.classList.add('hidden')
}

function getArticlePublishedAt(article) {
  const pList = Object.values(article.platforms || {})
  const dates = pList.map(p => p.publishedAt).filter(Boolean).sort()
  return dates[0] || ''
}

function getArticleUrl(article) {
  const pList = Object.values(article.platforms || {})
  return pList.map(p => p.url).find(Boolean) || ''
}

function filterByRange(articles, range) {
  if (range === 'all') return articles || []
  const days = range === '7d' ? 7 : 30
  const cutoff = Date.now() - days * 86400_000
  return (articles || []).filter((a) => {
    const pub = getArticlePublishedAt(a)
    if (!pub) return false
    const ts = new Date(`${pub}T00:00:00`).getTime()
    return Number.isFinite(ts) && ts >= cutoff
  })
}

function computeMedian(nums) {
  if (!nums.length) return 0
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// 1. Quadrant Scatter Chart: Views x Completion Rate (WeChat) or Impressions x Bookmark/Interaction Rate (X)
function renderQuadrantChart(articles) {
  const box = $('#quadrantChart')
  const desc = $('#quadrantDesc')
  const isX = state.platform === 'x'

  if (isX) {
    const pts = (articles || []).filter(a => Number(a.totals?.views || 0) > 0)
    const hasBookmarks = pts.some(a => Number(a.totals?.bookmarks || 0) > 0)
    const yValOf = a => (hasBookmarks
      ? (a.totals.views > 0 ? Number(a.totals.bookmarks || 0) / a.totals.views : 0)
      : Number(a.interactionRate || 0))
    const yLabel = hasBookmarks ? '书签率' : '互动率'

    if (pts.length === 0) {
      box.innerHTML = '<div class="empty-state">当前范围内暂无包含曝光数据的帖子</div>'
      return
    }

    const W = 620
    const H = 250
    const pad = { top: 22, right: 24, bottom: 34, left: 52 }
    const innerW = W - pad.left - pad.right
    const innerH = H - pad.top - pad.bottom

    const viewsArr = pts.map(a => a.totals.views)
    const yArr = pts.map(yValOf)
    const medViews = computeMedian(viewsArr)
    const avgY = yArr.reduce((s, v) => s + v, 0) / yArr.length

    const minLog = Math.log10(Math.max(1, Math.min(...viewsArr)))
    const maxLog = Math.log10(Math.max(10, Math.max(...viewsArr)))
    const logSpan = Math.max(0.5, maxLog - minLog)
    const xOf = v => pad.left + ((Math.log10(Math.max(1, v)) - minLog) / logSpan) * innerW

    const maxY = Math.max(0.02, Math.max(...yArr) * 1.15)
    const yOf = r => pad.top + innerH - (Math.min(maxY, r) / maxY) * innerH
    const mx = xOf(medViews)
    const my = yOf(avgY)

    if (desc) {
      desc.textContent = `基准线：中位曝光 ${fmtNum(Math.round(medViews))} · 均值${yLabel} ${(avgY * 100).toFixed(2)}% · 点击圆点看详情`
    }

    const yGrid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = f * maxY
      const y = yOf(val)
      return `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="2 3" opacity="0.7" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${(val * 100).toFixed(1)}%</text>
      `
    }).join('')

    const rawTicks = [10, 50, 100, 300, 1000, 3000, 10000, 30000, 100000]
    const xTicks = rawTicks.filter(v => v >= Math.min(...viewsArr) * 0.8 && v <= Math.max(...viewsArr) * 1.2)
    const xGrid = xTicks.map((v) => {
      const x = xOf(v)
      if (x < pad.left + 8 || x > W - pad.right - 8) return ''
      return `<text x="${x}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${fmtNum(v)}</text>`
    }).join('')

    const quadLabels = `
      <text x="${W - pad.right - 4}" y="${pad.top + 12}" text-anchor="end" font-size="11" fill="var(--primary)" opacity="0.85">高曝光 · 高${yLabel}</text>
      <text x="${pad.left + 6}" y="${pad.top + 12}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.85">低曝光 · 高${yLabel}</text>
      <text x="${W - pad.right - 4}" y="${pad.top + innerH - 6}" text-anchor="end" font-size="11" fill="var(--text-muted)" opacity="0.85">高曝光 · 低${yLabel}</text>
      <text x="${pad.left + 6}" y="${pad.top + innerH - 6}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.75">低曝光 · 低${yLabel}</text>
    `
    const refLines = `
      <line x1="${mx}" y1="${pad.top}" x2="${mx}" y2="${pad.top + innerH}" stroke="var(--text-muted)" stroke-dasharray="4 4" stroke-width="1.2" opacity="0.55" />
      <line x1="${pad.left}" y1="${my}" x2="${W - pad.right}" y2="${my}" stroke="var(--text-muted)" stroke-dasharray="4 4" stroke-width="1.2" opacity="0.55" />
    `
    const circles = pts.map((a, idx) => {
      const yv = yValOf(a)
      const x = xOf(a.totals.views)
      const y = yOf(yv)
      const isTopRight = a.totals.views >= medViews && yv >= avgY
      const r = Math.max(4.5, Math.min(9, 4 + Math.log10(Math.max(1, a.interactions + 1)) * 2))
      return `<circle class="q-pt" data-idx="${idx}" cx="${x}" cy="${y}" r="${r.toFixed(1)}" fill="${isTopRight ? 'var(--primary)' : 'var(--accent)'}" fill-opacity="0.78" stroke="var(--surface)" stroke-width="1.5" />`
    }).join('')

    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${yGrid}${refLines}${quadLabels}${xGrid}${circles}</svg>`
    box.querySelectorAll('.q-pt').forEach((el) => {
      const a = pts[Number(el.dataset.idx)]
      const bRate = a.totals.views > 0 ? ((a.totals.bookmarks || 0) / a.totals.views) * 100 : 0
      el.addEventListener('mousemove', (evt) => {
        showTooltip(evt, `<strong>${escapeHtml(a.title)}</strong><br/>曝光：${fmtNum(a.totals.views)} · 书签：${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%)<br/>赞 ${fmtNum(a.totals.likes)} · 回复 ${fmtNum(a.totals.comments)} · 转/引 ${fmtNum(a.totals.shares)}`)
      })
      el.addEventListener('mouseleave', hideTooltip)
      el.addEventListener('click', () => openArticleDrawer(a))
    })
    return
  }

  const pts = (articles || []).filter(a => Number(a.totals?.views || 0) > 0 && Number(a.totals?.completionRate || 0) > 0)

  if (pts.length === 0) {
    box.innerHTML = '<div class="empty-state">当前时间范围内暂无同时包含阅读量与完读率的文章</div>'
    return
  }

  const W = 620
  const H = 250
  const pad = { top: 22, right: 24, bottom: 34, left: 48 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom

  const viewsArr = pts.map(a => a.totals.views)
  const compArr = pts.map(a => a.totals.completionRate)
  const medViews = computeMedian(viewsArr)
  const avgComp = compArr.reduce((s, v) => s + v, 0) / compArr.length

  const minLog = Math.log10(Math.max(1, Math.min(...viewsArr)))
  const maxLog = Math.log10(Math.max(10, Math.max(...viewsArr)))
  const logSpan = Math.max(0.5, maxLog - minLog)
  const xOf = v => pad.left + ((Math.log10(Math.max(1, v)) - minLog) / logSpan) * innerW

  const maxComp = Math.min(1, Math.max(0.6, Math.ceil(Math.max(...compArr) * 10) / 10))
  const yOf = r => pad.top + innerH - (Math.min(maxComp, r) / maxComp) * innerH

  const mx = xOf(medViews)
  const my = yOf(avgComp)

  if (desc) {
    desc.textContent = `基准线：中位阅读 ${fmtNum(Math.round(medViews))} · 均值完读 ${fmtPct(avgComp)} · 点击圆点看详情`
  }

  // Y grid
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(f => f * maxComp)
  const yGrid = yTicks.map((r) => {
    const y = yOf(r)
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="2 3" opacity="0.7" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${Math.round(r * 100)}%</text>
    `
  }).join('')

  // X log ticks
  const rawTicks = [10, 50, 100, 300, 1000, 3000, 10000, 30000]
  const xTicks = rawTicks.filter(v => v >= Math.min(...viewsArr) * 0.8 && v <= Math.max(...viewsArr) * 1.2)
  const xGrid = xTicks.map((v) => {
    const x = xOf(v)
    if (x < pad.left + 8 || x > W - pad.right - 8) return ''
    return `<text x="${x}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${fmtNum(v)}</text>`
  }).join('')

  // Neutral quadrant corner labels (no prescriptive judgments)
  const quadLabels = `
    <text x="${W - pad.right - 4}" y="${pad.top + 12}" text-anchor="end" font-size="11" fill="var(--primary)" opacity="0.85">高阅读 · 高完读</text>
    <text x="${pad.left + 6}" y="${pad.top + 12}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.85">低阅读 · 高完读</text>
    <text x="${W - pad.right - 4}" y="${pad.top + innerH - 6}" text-anchor="end" font-size="11" fill="var(--text-muted)" opacity="0.85">高阅读 · 低完读</text>
    <text x="${pad.left + 6}" y="${pad.top + innerH - 6}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.75">低阅读 · 低完读</text>
  `

  // Reference lines
  const refLines = `
    <line x1="${mx}" y1="${pad.top}" x2="${mx}" y2="${pad.top + innerH}" stroke="var(--text-muted)" stroke-dasharray="4 4" stroke-width="1.2" opacity="0.55" />
    <line x1="${pad.left}" y1="${my}" x2="${W - pad.right}" y2="${my}" stroke="var(--text-muted)" stroke-dasharray="4 4" stroke-width="1.2" opacity="0.55" />
  `

  const circles = pts.map((a, idx) => {
    const x = xOf(a.totals.views)
    const y = yOf(a.totals.completionRate)
    const isTopRight = a.totals.views >= medViews && a.totals.completionRate >= avgComp
    const r = Math.max(4.5, Math.min(9, 4 + Math.log10(Math.max(1, a.interactions + 1)) * 2))
    const fill = isTopRight ? 'var(--primary)' : 'var(--accent)'
    return `<circle class="q-pt" data-idx="${idx}" cx="${x}" cy="${y}" r="${r.toFixed(1)}" fill="${fill}" fill-opacity="0.78" stroke="var(--surface)" stroke-width="1.5" />`
  }).join('')

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      ${yGrid}
      ${refLines}
      ${quadLabels}
      ${xGrid}
      ${circles}
    </svg>
  `

  box.querySelectorAll('.q-pt').forEach((el) => {
    const a = pts[Number(el.dataset.idx)]
    el.addEventListener('mousemove', (evt) => {
      showTooltip(evt, `<strong>${escapeHtml(a.title)}</strong><br/>阅读：${fmtNum(a.totals.views)} · 完读：${fmtPct(a.totals.completionRate)} · 互动：${fmtNum(a.interactions)}`)
    })
    el.addEventListener('mouseleave', hideTooltip)
    el.addEventListener('click', () => openArticleDrawer(a))
  })
}

// 2. Revenue & Exposure Dual Chart (SVG)
function renderRevenueChart(revenue) {
  const box = $('#revenueChart')
  const daily = Array.isArray(revenue?.daily) ? revenue.daily : []
  if (!revenue || !revenue.enabled || daily.length === 0) {
    box.innerHTML = '<div class="empty-state" style="padding:28px 12px">暂无近 30 日流量主每日收益明细</div>'
    return
  }

  const W = 440
  const H = 250
  const pad = { top: 26, right: 44, bottom: 34, left: 48 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom

  const maxAmt = Math.max(...daily.map(d => Number(d.amount || 0)), 0.1)
  const maxExp = Math.max(...daily.map(d => Number(d.exposureCount || 0)), 10)
  const slotW = innerW / Math.max(daily.length, 1)
  const barW = Math.min(42, Math.max(10, slotW * 0.44))

  const cxOf = i => pad.left + slotW * (i + 0.5)
  const yAmt = v => pad.top + innerH - (v / maxAmt) * innerH
  const yExp = v => pad.top + innerH - (v / maxExp) * innerH * 0.84

  const gridLines = [0, 0.5, 1].map((r) => {
    const y = pad.top + innerH * (1 - r)
    const amtLabel = `¥${(maxAmt * r).toFixed(2)}`
    const expLabel = fmtNum(Math.round(maxExp * r))
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${pad.left - 7}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${amtLabel}</text>
      <text x="${W - pad.right + 7}" y="${y + 4}" text-anchor="start" font-size="11" fill="var(--text-muted)">${expLabel}</text>
    `
  }).join('')

  const bars = daily.map((d, i) => {
    const amt = Number(d.amount || 0)
    const x = cxOf(i) - barW / 2
    const y = yAmt(amt)
    const h = Math.max(3, pad.top + innerH - y)
    const label = daily.length <= 10
      ? `<text x="${cxOf(i)}" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">¥${amt.toFixed(2)}</text>`
      : ''
    return `
      <g class="rev-col" data-idx="${i}">
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="var(--primary)" opacity="0.86" />
        ${label}
      </g>
    `
  }).join('')

  const expPts = daily.map((d, i) => `${cxOf(i)},${yExp(Number(d.exposureCount || 0))}`).join(' ')
  const expDots = daily.map((d, i) => `
    <circle class="rev-col" data-idx="${i}" cx="${cxOf(i)}" cy="${yExp(Number(d.exposureCount || 0))}" r="4" fill="var(--amber)" stroke="var(--surface)" stroke-width="1.8" />
  `).join('')

  const step = daily.length > 10 ? 2 : 1
  const xLabels = daily.map((d, i) => {
    const isLast = i === daily.length - 1
    if (!isLast && (i % step !== 0 || (daily.length - 1 - i) < step)) return ''
    return `<text x="${cxOf(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${String(d.date || '').slice(5)}</text>`
  }).join('')

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      ${gridLines}
      ${bars}
      ${daily.length > 1 ? `<polyline points="${expPts}" fill="none" stroke="var(--amber)" stroke-width="2" stroke-linejoin="round" />` : ''}
      ${expDots}
      ${xLabels}
    </svg>
  `

  box.querySelectorAll('.rev-col').forEach((el) => {
    el.addEventListener('mousemove', (evt) => {
      const d = daily[Number(el.dataset.idx)]
      const amt = Number(d.amount || 0)
      const exp = Number(d.exposureCount || 0)
      const clk = Number(d.clickCount || 0)
      const dayEcpm = exp > 0 ? ((amt / exp) * 1000).toFixed(2) : '0.00'
      showTooltip(evt, `<strong>${escapeHtml(d.date)}</strong><br/>收益：¥${amt.toFixed(2)} · 曝光：${fmtNum(exp)}<br/>点击：${fmtNum(clk)} · eCPM：¥${dayEcpm}`)
    })
    el.addEventListener('mouseleave', hideTooltip)
  })
}

// 2a. WeChat Reading & Interaction Trend by Publish Date (renders inside #revenueChart when trendTab === 'views')
function renderWechatTrendChart(scoped) {
  const box = $('#revenueChart')
  const badge = $('#revenueBadge')
  const meta = $('#revenueMeta')
  const titleEl = $('#revenueCardTitle')

  const dayMap = new Map()
  for (const a of scoped || []) {
    const day = getArticlePublishedAt(a)
    if (!day || Number(a.totals?.views || 0) <= 0) continue
    const prev = dayMap.get(day) || { date: day, views: 0, interactions: 0, count: 0 }
    prev.views += Number(a.totals.views || 0)
    prev.interactions += Number(a.interactions || 0)
    prev.count += 1
    dayMap.set(day, prev)
  }
  const series = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-14)
  const totalV = series.reduce((s, d) => s + d.views, 0)

  if (titleEl) titleEl.textContent = '文章阅读与互动趋势'
  if (badge) {
    badge.textContent = `${fmtNum(totalV)} 阅读`
    badge.className = 'badge badge-wechat'
  }
  if (meta) {
    meta.textContent = series.length > 0
      ? `按文章发布日统计（最近 ${series.length} 个发文日 · 柱状阅读 / 折线互动）`
      : '当前时间范围内暂无有阅读数据的发布日'
  }

  if (series.length === 0) {
    box.innerHTML = '<div class="empty-state" style="padding:28px 12px">当前时间范围内暂无可读文章趋势</div>'
    return
  }

  const W = 440
  const H = 250
  const pad = { top: 26, right: 42, bottom: 34, left: 48 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom

  const maxV = Math.max(...series.map(d => d.views), 10)
  const maxI = Math.max(...series.map(d => d.interactions), 1)
  const slotW = innerW / Math.max(series.length, 1)
  const barW = Math.min(34, Math.max(8, slotW * 0.46))

  const cxOf = i => pad.left + slotW * i + slotW / 2
  const yV = v => pad.top + innerH - (v / maxV) * innerH
  const yI = n => pad.top + innerH - (n / maxI) * innerH

  const gridLines = [0, 0.5, 1].map((f) => {
    const v = maxV * f
    const n = maxI * f
    const y = yV(v)
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="2 3" opacity="0.7" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${fmtNum(Math.round(v))}</text>
      <text x="${W - pad.right + 8}" y="${y + 4}" text-anchor="start" font-size="11" fill="var(--text-muted)">${fmtNum(Math.round(n))}</text>
    `
  }).join('')

  const bars = series.map((d, i) => {
    const cx = cxOf(i)
    const y = yV(d.views)
    const bh = pad.top + innerH - y
    return `<rect class="wx-trend-col" data-idx="${i}" x="${cx - barW / 2}" y="${y}" width="${barW}" height="${Math.max(2, bh)}" rx="3" fill="var(--primary)" opacity="0.86" />`
  }).join('')

  const pts = series.map((d, i) => `${cxOf(i)},${yI(d.interactions)}`).join(' ')
  const dots = series.map((d, i) => `<circle class="wx-trend-col" data-idx="${i}" cx="${cxOf(i)}" cy="${yI(d.interactions)}" r="3.5" fill="var(--amber)" stroke="var(--surface)" stroke-width="1.5" />`).join('')
  const step = series.length > 8 ? 2 : 1
  const xLabels = series.map((d, i) => {
    const isLast = i === series.length - 1
    if (!isLast && (i % step !== 0 || (series.length - 1 - i) < step)) return ''
    return `<text x="${cxOf(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${String(d.date || '').slice(5)}</text>`
  }).join('')

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      ${gridLines}
      ${bars}
      ${series.length > 1 ? `<polyline points="${pts}" fill="none" stroke="var(--amber)" stroke-width="2" stroke-linejoin="round" />` : ''}
      ${dots}
      ${xLabels}
    </svg>
  `

  box.querySelectorAll('.wx-trend-col').forEach((el) => {
    el.addEventListener('mousemove', (evt) => {
      const d = series[Number(el.dataset.idx)]
      showTooltip(evt, `<strong>${escapeHtml(d.date)}</strong>（发文 ${d.count} 篇）<br/>阅读：${fmtNum(d.views)} · 互动：${fmtNum(d.interactions)}`)
    })
    el.addEventListener('mouseleave', hideTooltip)
  })
}

function resolveWechatTrendTab(revenue) {
  if (state.trendTab === 'revenue' || state.trendTab === 'views') return state.trendTab
  return revenue?.enabled ? 'revenue' : 'views'
}

function renderWechatRightCard(scoped, revenue) {
  const activeTab = resolveWechatTrendTab(revenue)
  const isRev = activeTab === 'revenue'

  $('#trendTabs')?.querySelectorAll('.mini-tab').forEach(el => el.classList.toggle('active', el.dataset.trend === activeTab))
  $('#revenueBadge')?.classList.toggle('sensitive', isRev)
  $('#revenueChart')?.classList.toggle('sensitive', isRev)

  if (isRev) {
    $('#revenueCardTitle').textContent = '流量主收益与曝光（近 30 日）'
    const badge = $('#revenueBadge')
    const meta = $('#revenueMeta')
    if (revenue) {
      badge.textContent = `¥${Number(revenue.total30d || 0).toFixed(2)}`
      badge.className = `badge ${revenue.enabled ? 'badge-wechat' : 'badge-muted'} sensitive`
      const parts = []
      if (revenue.exposureCount > 0) parts.push(`曝光 ${fmtNum(revenue.exposureCount)}`)
      if (revenue.clickCount > 0 || revenue.exposureCount > 0) parts.push(`点击 ${fmtNum(revenue.clickCount || 0)}`)
      if (revenue.ecpm > 0) parts.push(`eCPM ¥${Number(revenue.ecpm).toFixed(2)}`)
      meta.textContent = parts.length > 0
        ? `微信流量主 · ${parts.join(' · ')}`
        : (revenue.note || '按平台原生流量主接口拉取')
    }
    else {
      badge.textContent = '¥0.00'
      badge.className = 'badge badge-muted sensitive'
      meta.textContent = '按平台原生流量主接口拉取'
    }
    renderRevenueChart(revenue)
    return
  }

  renderWechatTrendChart(scoped)
}

// 2b. X Engagement & Conversion Breakdown (renders inside #revenueChart when platform === 'x')
function renderXBreakdownChart(scoped, kpi) {
  const box = $('#revenueChart')
  const badge = $('#revenueBadge')
  const meta = $('#revenueMeta')
  const list = scoped || []
  const totalImps = list.reduce((s, a) => s + Number(a.totals?.views || 0), 0)
  const sum = key => list.reduce((s, a) => s + Number(a.totals?.[key] || 0), 0)

  const likes = sum('likes')
  const bookmarks = sum('bookmarks')
  const comments = sum('comments')
  const shares = sum('shares')
  const expands = sum('detailExpands')
  const visits = sum('profileVisits')
  const clicks = sum('urlClicks')
  const follows = sum('followers')
  const hasDeep = expands > 0 || visits > 0 || clicks > 0 || follows > 0

  if (badge) {
    const bmRate = totalImps > 0 ? ((bookmarks / totalImps) * 100).toFixed(2) : '0.00'
    badge.textContent = `书签率 ${bmRate}%`
    badge.className = 'badge badge-x'
  }
  if (meta) {
    meta.textContent = hasDeep
      ? '公开互动 + 作者后台深度转化（展开 / 主页 / 外链 / 涨粉）'
      : '公开互动结构占比（相对当前范围总曝光）'
  }

  if (list.length === 0 || totalImps === 0) {
    box.innerHTML = '<div class="empty-state" style="padding:28px 12px">暂无 𝕏 帖子数据，点击右上角「立即同步」拉取</div>'
    return
  }

  const rows = [
    { label: '详情展开', count: expands, color: '#0ea5e9', show: hasDeep },
    { label: '点赞', count: likes, color: 'var(--accent)', show: true },
    { label: '书签收藏', count: bookmarks, color: 'var(--primary)', show: true },
    { label: '讨论回复', count: comments, color: '#8b5cf6', show: true },
    { label: '转发 + 引用', count: shares, color: '#f59e0b', show: true },
    { label: '主页访问', count: visits, color: '#ec4899', show: hasDeep },
    { label: '外链点击', count: clicks, color: '#14b8a6', show: hasDeep },
    { label: '看帖涨粉', count: follows, color: '#22c55e', show: hasDeep },
  ].filter(r => r.show)

  const maxCount = Math.max(...rows.map(r => r.count), 1)
  box.innerHTML = `<div class="funnel-bar-list">${rows.map((r) => {
    const pct = totalImps > 0 ? ((r.count / totalImps) * 100).toFixed(2) : '0.00'
    const widthPct = r.count > 0 ? Math.max(4, (r.count / maxCount) * 100) : 0
    return `
      <div class="funnel-row">
        <span class="funnel-label">${r.label}</span>
        <div class="funnel-track"><div class="funnel-fill" style="width:${widthPct}%;background:${r.color}"></div></div>
        <span class="funnel-val">${fmtNum(r.count)} <span style="color:var(--text-muted);font-weight:400">(${pct}%)</span></span>
      </div>
    `
  }).join('')}</div>`
}

// 3. Radar Chart (SVG)
function renderRadarChart(radar) {
  const box = $('#radarChart')
  if (!radar || radar.length === 0) {
    box.innerHTML = '<div class="empty-state">暂无雷达数据</div>'
    return
  }

  const size = 250
  const cx = size / 2
  const cy = size / 2
  const radius = 80
  const n = radar.length
  const angleOf = i => -Math.PI / 2 + (i * 2 * Math.PI) / n

  const rings = [0.25, 0.5, 0.75, 1].map((r) => {
    const pts = radar.map((_, i) => {
      const a = angleOf(i)
      return `${cx + Math.cos(a) * radius * r},${cy + Math.sin(a) * radius * r}`
    }).join(' ')
    return `<polygon points="${pts}" fill="none" stroke="var(--border)" stroke-width="1" />`
  }).join('')

  const axes = radar.map((item, i) => {
    const a = angleOf(i)
    const x2 = cx + Math.cos(a) * radius
    const y2 = cy + Math.sin(a) * radius
    const lx = cx + Math.cos(a) * (radius + 22)
    const ly = cy + Math.sin(a) * (radius + 18)
    return `
      <line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="var(--border)" stroke-width="1" />
      <text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${item.label}</text>
    `
  }).join('')

  const polyPts = radar.map((item, i) => {
    const a = angleOf(i)
    const r = (Math.max(item.value, 4) / 100) * radius
    return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`
  }).join(' ')

  const vertices = radar.map((item, i) => {
    const a = angleOf(i)
    const r = (Math.max(item.value, 4) / 100) * radius
    return `<circle class="r-pt" data-idx="${i}" cx="${cx + Math.cos(a) * r}" cy="${cy + Math.sin(a) * r}" r="4" fill="var(--primary)" stroke="var(--surface)" stroke-width="1.5" />`
  }).join('')

  box.innerHTML = `
    <svg viewBox="0 0 ${size} ${size}" style="max-width:255px">
      ${rings}
      ${axes}
      <polygon points="${polyPts}" fill="var(--primary-soft)" stroke="var(--primary)" stroke-width="2" />
      ${vertices}
    </svg>
  `

  box.querySelectorAll('.r-pt').forEach((el) => {
    el.addEventListener('mousemove', (evt) => {
      const item = radar[Number(el.dataset.idx)]
      showTooltip(evt, `<strong>${item.label}</strong>：${item.value} 分 (${item.raw})`)
    })
    el.addEventListener('mouseleave', hideTooltip)
  })
}

// 4. Horizontal Bar Chart (SVG)
function renderBarChart(articles) {
  const box = $('#barChart')
  const top = [...(articles || [])]
    .filter(a => a.totals.views > 0)
    .sort((a, b) => b.totals.views - a.totals.views)
    .slice(0, 7)

  if (top.length === 0) {
    box.innerHTML = '<div class="empty-state">当前时间范围内暂无阅读排行数据</div>'
    return
  }

  const W = 620
  const rowH = 34
  const H = top.length * rowH + 14
  const labelW = 195
  const rightPad = 62
  const barMaxW = W - labelW - rightPad
  const maxV = Math.max(...top.map(a => a.totals.views), 1)

  const rows = top.map((a, idx) => {
    const y = 8 + idx * rowH
    const bw = Math.max(4, (a.totals.views / maxV) * barMaxW)
    const shortTitle = a.title.length > 14 ? `${a.title.slice(0, 14)}…` : a.title
    return `
      <g class="bar-row" data-idx="${idx}">
        <text x="${labelW - 10}" y="${y + 17}" text-anchor="end" font-size="12" fill="var(--text)">${escapeHtml(shortTitle)}</text>
        <rect x="${labelW}" y="${y + 5}" width="${barMaxW}" height="16" rx="4" fill="var(--surface-subtle)" />
        <rect x="${labelW}" y="${y + 5}" width="${bw}" height="16" rx="4" fill="var(--primary)" opacity="${0.95 - idx * 0.07}" />
        <text x="${labelW + bw + 8}" y="${y + 17}" font-size="12" font-weight="600" fill="var(--text)">${fmtNum(a.totals.views)}</text>
      </g>
    `
  }).join('')

  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${rows}</svg>`

  box.querySelectorAll('.bar-row').forEach((el) => {
    const a = top[Number(el.dataset.idx)]
    el.addEventListener('mousemove', (evt) => {
      if (state.platform === 'x') {
        const bRate = a.totals.views > 0 ? ((a.totals.bookmarks || 0) / a.totals.views) * 100 : 0
        showTooltip(evt, `<strong>${escapeHtml(a.title)}</strong><br/>曝光：${fmtNum(a.totals.views)} · 书签：${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%) · 回复：${fmtNum(a.totals.comments)}`)
      }
      else {
        showTooltip(evt, `<strong>${escapeHtml(a.title)}</strong><br/>阅读：${fmtNum(a.totals.views)} · 互动：${fmtNum(a.interactions)} · 完读：${fmtPct(a.totals.completionRate)}`)
      }
    })
    el.addEventListener('mouseleave', hideTooltip)
    el.addEventListener('click', () => openArticleDrawer(a))
  })
}

function renderMoversList(deltas, allArticles) {
  const box = $('#moversList')
  const movers = Array.isArray(deltas?.movers) ? deltas.movers : []
  if (!deltas?.baselineDay || movers.length === 0) {
    box.innerHTML = `<div class="empty-state">积累两天以上同步快照后，将自动展示近期${state.platform === 'x' ? '曝光起量与长尾' : '阅读起量与长尾翻红'}内容</div>`
    return
  }

  const baseShort = String(deltas.baselineDay).slice(5)
  const bySlug = new Map((allArticles || []).map(a => [a.slug, a]))
  box.innerHTML = movers.map((m, idx) => `
    <div class="mover-row" data-idx="${idx}">
      <div class="mover-main">
        <div class="mover-title">${escapeHtml(m.title)}</div>
        <div class="mover-sub">发布于 ${escapeHtml(m.publishedAt || '—')} · 当前${state.platform === 'x' ? '曝光' : '总读'} ${fmtNum(m.views)} · 对比 ${escapeHtml(baseShort)}</div>
      </div>
      <div class="mover-right">
        ${m.isLongTail ? `<span class="badge badge-${state.platform === 'x' ? 'x' : 'wechat'}">长尾 +${fmtNum(m.viewsDelta)}</span>` : `<span class="delta-badge">+${fmtNum(m.viewsDelta)}</span>`}
      </div>
    </div>
  `).join('')

  box.querySelectorAll('.mover-row').forEach((el) => {
    el.addEventListener('click', () => {
      const m = movers[Number(el.dataset.idx)]
      const full = bySlug.get(m.slug)
      if (full) openArticleDrawer(full)
    })
  })
}

function applyRankTab(tab) {
  state.rankTab = tab === 'movers' ? 'movers' : 'top'
  $('#rankTabs').querySelectorAll('.mini-tab').forEach(el => el.classList.toggle('active', el.dataset.rank === state.rankTab))
  $('#barChart').classList.toggle('hidden', state.rankTab !== 'top')
  $('#moversList').classList.toggle('hidden', state.rankTab !== 'movers')
  const titleEl = $('#rankCardTitle')
  const descEl = $('#rankCardDesc')
  const unit = state.platform === 'x' ? '曝光' : '阅读'
  if (state.rankTab === 'movers') {
    const base = state.data?.deltas?.baselineDay
    titleEl.textContent = `近期起量${state.platform === 'x' ? '帖子' : '文章'}`
    descEl.textContent = base ? `对比 ${base} 的真实${unit}增量 · 发布超 7 天标注为「长尾」` : `按跨日同步快照自动捕捉${unit}增量`
  }
  else {
    titleEl.textContent = state.platform === 'x' ? '单帖曝光排行' : '单篇阅读排行'
    descEl.textContent = '当前时间范围内 Top 7 · 点击条目查看详情'
  }
}

function renderSyncLogs(logs) {
  const box = $('#syncLogs')
  if (!logs || logs.length === 0) {
    box.innerHTML = '<div class="empty-state" style="padding:18px 8px">暂无同步记录</div>'
    return
  }
  const sourceLabel = { extension: '插件手动', schedule: '定时拉取', manual: '手动录入', demo: '示例数据' }
  box.innerHTML = logs.map(log => `
    <div class="sync-log-item">
      <div class="sync-log-left">
        <span class="badge badge-${log.platform}">${PLATFORM_NAMES[log.platform] || log.platform}</span>
        <span>${sourceLabel[log.source] || log.source} · <strong>${log.accepted}</strong> 篇</span>
      </div>
      <span style="color:var(--text-muted)">${fmtTime(log.capturedAt)}</span>
    </div>
  `).join('')
}

function getSortValue(article, key) {
  if (key === 'publishedAt') return getArticlePublishedAt(article)
  if (key === 'interactionRate') return Number(article.interactionRate || 0)
  return Number(article.totals?.[key] || 0)
}

function updateSortHeaders() {
  document.querySelectorAll('.data-table th.sortable').forEach((th) => {
    const active = th.dataset.sort === state.sortBy
    th.classList.toggle('sort-active', active)
    const icon = th.querySelector('.sort-icon')
    if (icon) {
      icon.textContent = active ? (state.sortDir === 'desc' ? '↓' : '↑') : ''
    }
  })
}

function buildHistorySvg(history) {
  const list = Array.isArray(history) ? history : []
  if (list.length === 0) {
    return '<div class="empty-state" style="padding:18px 8px;font-size:12px">暂无同步快照记录</div>'
  }
  const W = 340
  const H = 96
  const pad = { top: 14, right: 16, bottom: 22, left: 46 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom

  if (list.length === 1) {
    const p = list[0]
    const cx = pad.left + innerW / 2
    const cy = pad.top + innerH / 2
    const label = String(p.date || '').length > 5 ? String(p.date).slice(5) : String(p.date || '')
    return `
      <svg viewBox="0 0 ${W} ${H}">
        <line x1="${pad.left}" y1="${cy}" x2="${W - pad.right}" y2="${cy}" stroke="var(--border)" stroke-dasharray="3 3" />
        <circle cx="${cx}" cy="${cy}" r="5" fill="var(--primary)" stroke="var(--surface)" stroke-width="2" />
        <text x="${cx}" y="${cy - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${fmtNum(p.views)} 读（首日基准）</text>
        <text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(label)} · 下次同步自动连线</text>
      </svg>
    `
  }

  const vals = list.map(p => Number(p.views || 0))
  const minV = Math.min(...vals)
  const maxV = Math.max(...vals, minV + 1)
  const xOf = i => pad.left + (i / (list.length - 1)) * innerW
  const yOf = v => pad.top + innerH - ((v - minV) / (maxV - minV)) * innerH

  const pts = list.map((p, i) => `${xOf(i)},${yOf(p.views)}`).join(' ')
  const dots = list.map((p, i) => `<circle cx="${xOf(i)}" cy="${yOf(p.views)}" r="3" fill="var(--primary)" stroke="var(--surface)" stroke-width="1.2" />`).join('')
  const fmtLbl = s => (String(s || '').length > 5 ? String(s).slice(5) : String(s || ''))
  const firstLabel = fmtLbl(list[0].date)
  const lastLabel = fmtLbl(list[list.length - 1].date)

  return `
    <svg viewBox="0 0 ${W} ${H}">
      <line x1="${pad.left}" y1="${pad.top}" x2="${W - pad.right}" y2="${pad.top}" stroke="var(--border)" stroke-dasharray="2 3" />
      <line x1="${pad.left}" y1="${pad.top + innerH}" x2="${W - pad.right}" y2="${pad.top + innerH}" stroke="var(--border)" />
      <text x="${pad.left - 6}" y="${pad.top + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${fmtNum(maxV)}</text>
      <text x="${pad.left - 6}" y="${pad.top + innerH + 3}" text-anchor="end" font-size="10" fill="var(--text-muted)">${fmtNum(minV)}</text>
      <polyline points="${pts}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round" />
      ${dots}
      <text x="${pad.left}" y="${H - 5}" text-anchor="start" font-size="10" fill="var(--text-muted)">${escapeHtml(firstLabel)}</text>
      <text x="${W - pad.right}" y="${H - 5}" text-anchor="end" font-size="10" fill="var(--text-muted)">${escapeHtml(lastLabel)}</text>
    </svg>
  `
}

function buildInlineDrawerHtml(article) {
  const isX = state.platform === 'x'
  const tracked = (state.scopedArticles || []).filter(a => a.totals.views > 0)
  const avgViews = tracked.length ? tracked.reduce((s, a) => s + a.totals.views, 0) / tracked.length : 0
  const medViews = computeMedian(tracked.map(a => a.totals.views))
  const avgInter = tracked.length ? tracked.reduce((s, a) => s + a.interactionRate, 0) / tracked.length : 0
  const viewRatio = avgViews > 0 ? article.totals.views / avgViews : 0
  const interDiff = (article.totals.views && avgInter) ? (article.interactionRate - avgInter) * 100 : null
  const url = safeHref(getArticleUrl(article))

  if (isX) {
    const avgBookmarkRate = tracked.length
      ? tracked.reduce((s, a) => s + (a.totals.views ? (a.totals.bookmarks || 0) / a.totals.views : 0), 0) / tracked.length
      : 0
    const bRate = article.totals.views > 0 ? (article.totals.bookmarks || 0) / article.totals.views : 0
    const bDiff = (article.totals.views && avgBookmarkRate > 0) ? (bRate - avgBookmarkRate) * 100 : null
    const compareRows = [
      {
        label: `曝光量（均值 ${fmtNum(Math.round(avgViews))} · 中位 ${fmtNum(Math.round(medViews))}）`,
        text: avgViews > 0 ? `${viewRatio.toFixed(2)}x` : '—',
        cls: viewRatio >= 1 ? 'compare-pos' : 'compare-neg',
      },
      {
        label: `书签率（均值 ${(avgBookmarkRate * 100).toFixed(2)}%）`,
        text: bDiff !== null ? `${bDiff >= 0 ? '+' : ''}${bDiff.toFixed(2)} pp` : `${(bRate * 100).toFixed(2)}%`,
        cls: bDiff === null ? 'compare-neu' : (bDiff >= 0 ? 'compare-pos' : 'compare-neg'),
      },
      {
        label: `互动率（均值 ${(avgInter * 100).toFixed(2)}%）`,
        text: interDiff !== null ? `${interDiff >= 0 ? '+' : ''}${interDiff.toFixed(2)} pp` : '—',
        cls: interDiff === null ? 'compare-neu' : (interDiff >= 0 ? 'compare-pos' : 'compare-neg'),
      },
    ]

    const hasDeep = article.totals.detailExpands > 0 || article.totals.profileVisits > 0 || article.totals.urlClicks > 0 || article.totals.followers > 0
    const deepPills = hasDeep
      ? `
        <span class="inline-stat-pill">详情展开<strong>${fmtNum(article.totals.detailExpands || 0)}</strong></span>
        <span class="inline-stat-pill">主页访问<strong>${fmtNum(article.totals.profileVisits || 0)}</strong></span>
        <span class="inline-stat-pill">外链点击<strong>${fmtNum(article.totals.urlClicks || 0)}</strong></span>
        <span class="inline-stat-pill">看帖涨粉<strong>${fmtNum(article.totals.followers || 0)}</strong></span>
      `
      : `
        <span class="inline-stat-pill">转帖<strong>${fmtNum(article.totals.reposts || 0)}</strong></span>
        <span class="inline-stat-pill">引用<strong>${fmtNum(article.totals.quotes || 0)}</strong></span>
        <span class="inline-stat-pill">书签率<strong>${article.totals.views ? `${(bRate * 100).toFixed(2)}%` : '—'}</strong></span>
      `

    return `
      <tr class="detail-expand-row" data-expand-for="${escapeHtml(article.slug)}">
        <td colspan="9">
          <div class="inline-drawer">
            <div class="inline-col">
              <div class="inline-stat-pills">${deepPills}</div>
              <div class="compare-list">
                ${compareRows.map(r => `
                  <div class="compare-row">
                    <span>${r.label}</span>
                    <span class="compare-val ${r.cls}">${r.text}</span>
                  </div>
                `).join('')}
              </div>
              ${article.fullText ? `<div class="x-fulltext-box">${escapeHtml(article.fullText)}</div>` : ''}
            </div>
            <div class="inline-col">
              <div class="sub-label" style="margin-bottom:0">单帖曝光走势（按同步日快照）</div>
              <div class="drawer-history-box">${buildHistorySvg(article.history)}</div>
            </div>
            <div class="inline-col">
              <div class="sub-label-row">
                <span class="sub-label">本地实验备注（仅自己可见）</span>
                <span class="note-status inline-note-status"></span>
              </div>
              <textarea class="input note-textarea inline-note-input" rows="3" placeholder="记录 Hook / 配图 / 发布时间实验备注...">${escapeHtml(article.note || '')}</textarea>
              <div class="inline-actions">
                ${url ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">打开原帖 ↗</a>` : '<span></span>'}
                <button type="button" class="btn btn-xs btn-ghost inline-save-note">保存备注</button>
              </div>
            </div>
          </div>
        </td>
      </tr>
    `
  }

  const withComp = tracked.filter(a => a.totals.completionRate > 0)
  const avgComp = withComp.length ? withComp.reduce((s, a) => s + a.totals.completionRate, 0) / withComp.length : 0
  const compDiff = (article.totals.completionRate && avgComp) ? (article.totals.completionRate - avgComp) * 100 : null
  const shareRate = article.totals.views > 0 ? article.totals.shares / article.totals.views : 0

  const compareRows = [
    {
      label: `阅读量（均值 ${fmtNum(Math.round(avgViews))}）`,
      text: avgViews > 0 ? `${viewRatio.toFixed(2)}x` : '—',
      cls: viewRatio >= 1 ? 'compare-pos' : 'compare-neg',
    },
    {
      label: `完读率（均值 ${fmtPct(avgComp)}）`,
      text: compDiff !== null ? `${compDiff >= 0 ? '+' : ''}${compDiff.toFixed(1)} pp` : '—',
      cls: compDiff === null ? 'compare-neu' : (compDiff >= 0 ? 'compare-pos' : 'compare-neg'),
    },
    {
      label: `互动率（均值 ${fmtPct(avgInter)}）`,
      text: interDiff !== null ? `${interDiff >= 0 ? '+' : ''}${interDiff.toFixed(2)} pp` : '—',
      cls: interDiff === null ? 'compare-neu' : (interDiff >= 0 ? 'compare-pos' : 'compare-neg'),
    },
  ]

  return `
    <tr class="detail-expand-row" data-expand-for="${escapeHtml(article.slug)}">
      <td colspan="9">
        <div class="inline-drawer">
          <div class="inline-col">
            <div class="inline-stat-pills">
              <span class="inline-stat-pill">读后涨粉<strong>${fmtNum(article.totals.followers)}</strong></span>
              <span class="inline-stat-pill">转发率<strong>${article.totals.views ? fmtPct(shareRate) : '—'}</strong></span>
            </div>
            <div class="compare-list">
              ${compareRows.map(r => `
                <div class="compare-row">
                  <span>${r.label}</span>
                  <span class="compare-val ${r.cls}">${r.text}</span>
                </div>
              `).join('')}
            </div>
          </div>
          <div class="inline-col">
            <div class="sub-label" style="margin-bottom:0">单篇阅读走势（按同步日快照）</div>
            <div class="drawer-history-box">${buildHistorySvg(article.history)}</div>
          </div>
          <div class="inline-col">
            <div class="sub-label-row">
              <span class="sub-label">本地备注（仅自己可见）</span>
              <span class="note-status inline-note-status"></span>
            </div>
            <textarea class="input note-textarea inline-note-input" rows="3" placeholder="记录客观动作，例如：12-14 修改了标题 / 更换封面...">${escapeHtml(article.note || '')}</textarea>
            <div class="inline-actions">
              ${url ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">打开原文 ↗</a>` : '<span></span>'}
              <button type="button" class="btn btn-xs btn-ghost inline-save-note">保存备注</button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  `
}

function getSortedTableRows(articles) {
  const q = state.query.trim().toLowerCase()
  const filtered = (articles || []).filter((a) => {
    if (state.hideZero && Number(a.totals?.views || 0) <= 0) return false
    if (q && !a.title.toLowerCase().includes(q) && !String(a.fullText || '').toLowerCase().includes(q)) return false
    return true
  })

  const dir = state.sortDir === 'desc' ? -1 : 1
  return [...filtered].sort((a, b) => {
    const va = getSortValue(a, state.sortBy)
    const vb = getSortValue(b, state.sortBy)
    if (typeof va === 'string' || typeof vb === 'string') {
      const cmp = String(va).localeCompare(String(vb))
      if (cmp !== 0) return cmp * dir
    }
    else if (va !== vb) {
      return (va - vb) * dir
    }
    return b.totals.views - a.totals.views
  })
}

function renderTable(articles) {
  const isX = state.platform === 'x'
  const tbody = $('#articleTableBody')
  const summaryEl = $('#tableSummary')
  const pagerEl = $('#tablePagination')
  const allList = articles || []
  const rows = getSortedTableRows(allList)

  const totalRows = rows.length
  const totalPages = Math.max(1, Math.ceil(totalRows / state.pageSize))
  if (state.page > totalPages) state.page = totalPages
  if (state.page < 1) state.page = 1
  const startIdx = (state.page - 1) * state.pageSize
  const pageRows = rows.slice(startIdx, startIdx + state.pageSize)

  updateSortHeaders()
  if (summaryEl) {
    const hiddenZeroCount = allList.filter(a => Number(a.totals?.views || 0) <= 0).length
    summaryEl.textContent = `共 ${rows.length} / ${allList.length} ${isX ? '条' : '篇'}${state.hideZero && hiddenZeroCount > 0 ? `（已隐藏 ${hiddenZeroCount} 条 0 ${isX ? '曝光' : '阅读'}记录）` : ''} · 点击表头排序 · 点击行原地展开详情`
  }

  if (pagerEl) {
    pagerEl.classList.toggle('hidden', totalRows === 0)
    if (totalRows > 0) {
      const from = startIdx + 1
      const to = startIdx + pageRows.length
      $('#paginationInfo').textContent = `第 ${from}-${to} ${isX ? '条' : '篇'}，共 ${totalRows} ${isX ? '条' : '篇'}`
      $('#pageIndicator').textContent = `${state.page} / ${totalPages}`
      $('#btnPrevPage').disabled = state.page <= 1
      $('#btnNextPage').disabled = state.page >= totalPages
    }
  }

  if (pageRows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">没有匹配的${isX ? '帖子（可点击右上角「立即同步」拉取 X 数据）' : '文章（可切换时间范围或取消勾选「隐藏 0 阅读」）'}</td></tr>`
    return
  }

  tbody.innerHTML = pageRows.map((a, idx) => {
    const pKeys = Object.keys(a.platforms || {})
    const publishedAt = getArticlePublishedAt(a) || '—'
    const lastSync = pKeys.length
      ? fmtTime(Math.max(...pKeys.map(p => new Date(a.platforms[p].capturedAt).getTime())))
      : '—'
    const isExpanded = state.expandedSlug === a.slug

    if (isX) {
      const pt = effectiveXPostType(a)
      const ptBadge = `<span class="badge badge-x">${POST_TYPE_LABELS[pt] || pt}</span>`
      const chips = `${a.hasMedia ? '<span class="tag-chip">图</span>' : ''}${a.hasLink ? '<span class="tag-chip">链</span>' : ''}`
      const metaParts = [a.authorHandle || '@x', `${a.fullText ? a.fullText.length : 0} 字`]
      if (a.totals.detailExpands > 0) metaParts.push(`展开 ${fmtNum(a.totals.detailExpands)}`)
      const bRate = a.totals.views > 0 ? (a.totals.bookmarks || 0) / a.totals.views : 0
      return `
        <tr class="article-row${isExpanded ? ' expanded' : ''}" data-row-idx="${idx}" data-slug="${escapeHtml(a.slug)}">
          <td>
            <div class="article-title"><span class="row-chevron">▸</span>${escapeHtml(a.title)}${chips}${a.note ? '<span class="note-dot" title="有本地备注"></span>' : ''}</div>
            <div class="article-meta" style="padding-left:18px">${escapeHtml(metaParts.join(' · '))}</div>
          </td>
          <td><div class="platform-badges">${ptBadge}</div></td>
          <td style="color:var(--text-muted);white-space:nowrap;font-variant-numeric:tabular-nums">${escapeHtml(publishedAt)}</td>
          <td class="num"><strong>${fmtNum(a.totals.views)}</strong></td>
          <td class="num">${fmtNum(a.totals.likes)}</td>
          <td class="num">${fmtNum(a.totals.bookmarks || 0)}</td>
          <td class="num">${fmtNum(a.totals.comments)} / ${fmtNum(a.totals.shares)}</td>
          <td class="num" title="书签率 ${(bRate * 100).toFixed(2)}%">${a.totals.views ? fmtPct(a.interactionRate) : '—'}</td>
          <td style="color:var(--text-muted);white-space:nowrap">${lastSync}</td>
        </tr>
        ${isExpanded ? buildInlineDrawerHtml(a) : ''}
      `
    }

    const badges = pKeys.length
      ? pKeys.map(p => `<span class="badge badge-${p}">${PLATFORM_NAMES[p] || p}</span>`).join('')
      : '<span class="badge badge-muted">未同步</span>'
    const meta = a.isLocal
      ? `本地稿件 · ${a.wordCount} 字 · ${a.imageCount} 图`
      : '平台抓取（未绑定本地稿件）'

    return `
      <tr class="article-row${isExpanded ? ' expanded' : ''}" data-row-idx="${idx}" data-slug="${escapeHtml(a.slug)}">
        <td>
          <div class="article-title"><span class="row-chevron">▸</span>${escapeHtml(a.title)}${a.note ? '<span class="note-dot" title="有本地备注"></span>' : ''}</div>
          <div class="article-meta" style="padding-left:18px">${meta}</div>
        </td>
        <td><div class="platform-badges">${badges}</div></td>
        <td style="color:var(--text-muted);white-space:nowrap;font-variant-numeric:tabular-nums">${escapeHtml(publishedAt)}</td>
        <td class="num"><strong>${fmtNum(a.totals.views)}</strong></td>
        <td class="num">${fmtNum(a.totals.likes)}</td>
        <td class="num">${fmtNum(a.totals.shares)}</td>
        <td class="num">${a.totals.completionRate ? fmtPct(a.totals.completionRate) : '—'}</td>
        <td class="num">${a.totals.views ? fmtPct(a.interactionRate) : '—'}</td>
        <td style="color:var(--text-muted);white-space:nowrap">${lastSync}</td>
      </tr>
      ${isExpanded ? buildInlineDrawerHtml(a) : ''}
    `
  }).join('')

  tbody.querySelectorAll('tr.article-row[data-row-idx]').forEach((tr) => {
    tr.addEventListener('click', () => {
      const a = pageRows[Number(tr.dataset.rowIdx)]
      if (!a) return
      state.expandedSlug = state.expandedSlug === a.slug ? null : a.slug
      renderTable(state.scopedArticles)
    })
  })

  // Bind inline note save button inside expanded row
  const expandRow = tbody.querySelector('tr.detail-expand-row')
  if (expandRow) {
    const slug = expandRow.dataset.expandFor
    const art = pageRows.find(r => r.slug === slug)
    const saveBtn = expandRow.querySelector('.inline-save-note')
    const textarea = expandRow.querySelector('.inline-note-input')
    const statusEl = expandRow.querySelector('.inline-note-status')
    if (saveBtn && art) {
      saveBtn.addEventListener('click', async (e) => {
        e.stopPropagation()
        const note = textarea.value.trim()
        statusEl.textContent = '保存中...'
        try {
          await saveLocalNote({ articleSlug: art.slug, note })
          art.note = note
          statusEl.textContent = '已保存到本地'
          const titleEl = tbody.querySelector(`tr.article-row[data-slug="${CSS.escape(art.slug)}"] .article-title`)
          if (titleEl) {
            const existingDot = titleEl.querySelector('.note-dot')
            if (note && !existingDot) titleEl.insertAdjacentHTML('beforeend', '<span class="note-dot" title="有本地备注"></span>')
            if (!note && existingDot) existingDot.remove()
          }
        }
        catch {
          statusEl.textContent = '保存失败'
        }
      })
    }
  }
}

function renderDistBars(container, list, color = 'var(--primary)') {
  if (!list || list.length === 0) {
    container.innerHTML = '<div class="empty-state" style="padding:18px 8px">暂无画像数据，通过插件同步即可拉取</div>'
    return
  }
  const maxR = Math.max(...list.map(i => i.ratio || 0), 0.01)
  container.innerHTML = `<div class="dist-list">${list.map(item => `
    <div class="dist-row">
      <span>${escapeHtml(item.label)}</span>
      <div class="dist-track"><div class="dist-fill" style="width:${Math.max(4, (item.ratio / maxR) * 100)}%;background:${color}"></div></div>
      <span class="dist-val">${(item.ratio * 100).toFixed(1)}%</span>
    </div>
  `).join('')}</div>`
}

function renderPersonaAndRevenue(audience, revenue) {
  const genderEl = $('#genderChart')
  const ageEl = $('#ageChart')
  const provEl = $('#provinceChart')
  const followerBadge = $('#followerBadge')
  const personaMeta = $('#personaMeta')
  const revenueBadge = $('#revenueBadge')
  const revenueMeta = $('#revenueMeta')

  if (audience) {
    const totalF = Number(audience.totalFollowers || 0)
    const netF = Number(audience.netGain30d || 0)
    followerBadge.textContent = totalF > 0
      ? `粉丝 ${fmtNum(totalF)}${netF ? ` (${netF > 0 ? '+' : ''}${netF})` : ''}`
      : `近30日净增 ${netF}`
    personaMeta.textContent = `画像同步于 ${fmtTime(audience.capturedAt)}`

    if (audience.genders && audience.genders.length > 0) {
      const colors = { 男: '#3b82f6', 女: '#ec4899', 未知: '#94a3b8' }
      const segs = audience.genders.map(g =>
        `<div style="width:${(g.ratio * 100).toFixed(1)}%;background:${colors[g.label] || 'var(--primary)'}"></div>`,
      ).join('')
      const legends = audience.genders.map(g =>
        `<span class="legend-item"><i class="dot" style="background:${colors[g.label] || 'var(--primary)'}"></i>${escapeHtml(g.label)} ${(g.ratio * 100).toFixed(1)}% (${fmtNum(g.count)})</span>`,
      ).join('')
      genderEl.innerHTML = `<div class="gender-bar">${segs}</div><div class="gender-legend">${legends}</div>`
    }
    else {
      genderEl.innerHTML = '<div class="empty-state" style="padding:12px 0">暂无性别分布数据</div>'
    }

    renderDistBars(ageEl, audience.ages, 'var(--accent)')
    renderDistBars(provEl, audience.provinces, 'var(--primary)')
  }
  else {
    followerBadge.textContent = '粉丝 —'
    personaMeta.textContent = '同步平台用户属性后自动展示'
    genderEl.innerHTML = '<div class="empty-state" style="padding:12px 0">暂无性别分布数据</div>'
    renderDistBars(ageEl, [])
    renderDistBars(provEl, [])
  }

  if (revenue) {
    revenueBadge.textContent = `¥${Number(revenue.total30d || 0).toFixed(2)}`
    revenueBadge.className = revenue.enabled ? 'badge badge-wechat' : 'badge badge-muted'
    const parts = []
    if (revenue.exposureCount > 0) parts.push(`曝光 ${fmtNum(revenue.exposureCount)}`)
    if (revenue.clickCount > 0 || revenue.exposureCount > 0) parts.push(`点击 ${fmtNum(revenue.clickCount || 0)}`)
    if (revenue.ecpm > 0) parts.push(`eCPM ¥${Number(revenue.ecpm).toFixed(2)}`)
    revenueMeta.textContent = parts.length > 0
      ? `微信流量主 · ${parts.join(' · ')}`
      : (revenue.note || '按平台原生流量主接口拉取')
  }
  else {
    revenueBadge.textContent = '¥0.00'
    revenueBadge.className = 'badge badge-muted'
    revenueMeta.textContent = '按平台原生流量主接口拉取'
  }
  renderRevenueChart(revenue)
}

// Expand an article inline in the table (and smoothly scroll into view when triggered from charts)
function openArticleDrawer(article) {
  if (!article) return
  if (state.query) {
    state.query = ''
    const searchEl = $('#searchInput')
    if (searchEl) searchEl.value = ''
  }
  const allRows = getSortedTableRows(state.scopedArticles)
  const hitIdx = allRows.findIndex(r => r.slug === article.slug)
  if (hitIdx >= 0) {
    state.page = Math.floor(hitIdx / state.pageSize) + 1
  }
  state.expandedSlug = article.slug
  renderTable(state.scopedArticles)
  const targetRow = document.querySelector(`tr.article-row[data-slug="${CSS.escape(article.slug)}"]`)
  if (targetRow) {
    targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
}

function closeArticleDrawer() {
  if (state.expandedSlug) {
    state.expandedSlug = null
    renderTable(state.scopedArticles)
  }
}

function renderXFormatDistribution(scoped) {
  const box = $('#xFormatChart')
  if (!box) return
  const counts = new Map()
  for (const a of scoped || []) {
    const pt = effectiveXPostType(a)
    const prev = counts.get(pt) || { count: 0, views: 0 }
    prev.count += 1
    prev.views += Number(a.totals?.views || 0)
    counts.set(pt, prev)
  }
  const total = Math.max((scoped || []).length, 1)
  const list = ['original', 'thread', 'quote', 'reply']
    .filter(k => counts.has(k))
    .map((k) => {
      const st = counts.get(k)
      return {
        label: `${POST_TYPE_LABELS[k] || k} (${st.count} · 均曝 ${fmtNum(Math.round(st.views / st.count))})`,
        ratio: st.count / total,
      }
    })
  renderDistBars(box, list, 'var(--primary)')
  if (!list.length) {
    box.innerHTML = '<div class="empty-state" style="padding:18px 8px">暂无 𝕏 形态分布数据</div>'
  }
}

function applyPlatformChrome() {
  const p = state.platform
  const isOverview = p === 'overview'
  const isX = p === 'x'

  $('#platformTabs')?.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el.dataset.platform === p))
  $('#overviewSection')?.classList.toggle('hidden', !isOverview)
  $('#mainDashboard')?.classList.toggle('hidden', isOverview)
  $('#rangeTabs')?.classList.toggle('hidden', isOverview)
  $('#postTypeFilter')?.classList.toggle('hidden', !isX)
  $('#trendTabs')?.classList.toggle('hidden', isX)

  const linkEl = $('#btnPlatformLink')
  if (linkEl) {
    linkEl.href = isX ? 'https://x.com/i/account_analytics/content' : 'https://mp.weixin.qq.com/'
    linkEl.textContent = isX ? '𝕏 后台' : '公众号后台'
  }

  if (isOverview) return

  // Privacy blur strictly targets sensitive monetary/follower figures (never X public engagement)
  $('#kpiRevenueValue')?.classList.toggle('sensitive', !isX)
  $('#kpiRevenueSub')?.classList.toggle('sensitive', !isX)
  $('#kpiRevDelta')?.classList.toggle('sensitive', !isX)
  if (isX) {
    $('#revenueBadge')?.classList.remove('sensitive')
    $('#revenueChart')?.classList.remove('sensitive')
  }

  // Polymorphic labels between WeChat and X
  $('#kpiLabelViews').textContent = isX ? '总曝光量' : '总阅读量'
  $('#kpiLabelInter').textContent = isX ? '书签收藏' : '总互动量'
  $('#kpiLabelComp').textContent = isX ? '平均互动率' : '平均完读率'
  $('#kpiLabelFollowers').textContent = '粉丝总数'
  $('#quadrantTitle').textContent = isX ? '曝光 × 书签/互动分布' : '阅读 × 完读率分布'
  $('#quadrantLegendPrimary').innerHTML = `<i class="dot dot-primary"></i>${isX ? '高曝光 · 高书签' : '高阅读 · 高完读'}`
  $('#quadrantLegendOther').innerHTML = `<i class="dot dot-accent"></i>${isX ? '其他帖子' : '其他文章'}`
  $('#revenueCardTitle').textContent = isX ? '互动与转化漏斗' : '流量主收益与曝光（近 30 日）'
  $('#insightCardTitle').textContent = isX ? '发帖形态 & 维度雷达' : '读者画像 & 维度概览'

  const regionTabBtn = $('#insightTabs')?.querySelector('[data-tab="region"]')
  const demoTabBtn = $('#insightTabs')?.querySelector('[data-tab="demo"]')
  if (regionTabBtn) regionTabBtn.classList.toggle('hidden', isX)
  if (demoTabBtn) demoTabBtn.textContent = isX ? '形态分布' : '性别/年龄'
  if (isX && state.insightTab === 'region') {
    applyInsightTab('demo')
  }

  $('#personaBody')?.classList.toggle('hidden', isX)
  $('#xFormatChart')?.classList.toggle('hidden', !isX)

  $('#tableTitle').textContent = isX ? '推文数据明细' : '文章数据明细'
  $('#hideZeroLabel').textContent = isX ? '隐藏 0 曝光' : '隐藏 0 阅读'
  $('#searchInput').placeholder = isX ? '搜索推文 Hook 或正文...' : '搜索文章标题...'
  $('#thTitle').textContent = isX ? '推文 Hook' : '文章标题'
  $('#thPlatform').textContent = isX ? '形态' : '平台'
  $('#thViews').textContent = isX ? '曝光' : '阅读量'
  $('#thLikes').textContent = '点赞'
  $('#thShares').textContent = isX ? '书签' : '转发'
  $('#thComp').textContent = isX ? '回复 / 转' : '完读率'
  $('#thInter').textContent = '互动率'
  $('#thShares')?.closest('th')?.setAttribute('data-sort', isX ? 'bookmarks' : 'shares')
  $('#thComp')?.closest('th')?.setAttribute('data-sort', isX ? 'comments' : 'completionRate')
}

function renderOverview() {
  const sec = $('#overviewSection')
  if (!sec) return
  const wx = state.overviewData.wechat
  const x = state.overviewData.x

  const wxArticles = (wx?.articles || []).filter(a => a.totals.views > 0)
  const wxViews = wxArticles.reduce((s, a) => s + a.totals.views, 0)
  const wxCompList = wxArticles.filter(a => a.totals.completionRate > 0)
  const wxAvgComp = wxCompList.length ? wxCompList.reduce((s, a) => s + a.totals.completionRate, 0) / wxCompList.length : 0
  const wxRev = Number(wx?.revenue?.total30d || 0)
  const wxFans = Number(wx?.audience?.totalFollowers || 0)
  const wxMovers = Array.isArray(wx?.deltas?.movers) ? wx.deltas.movers.slice(0, 4) : []

  const xPosts = (x?.articles || []).filter(a => a.totals.views > 0)
  const xViews = xPosts.reduce((s, a) => s + a.totals.views, 0)
  const xBookmarks = xPosts.reduce((s, a) => s + Number(a.totals.bookmarks || 0), 0)
  const xAvgInter = xPosts.length ? xPosts.reduce((s, a) => s + a.interactionRate, 0) / xPosts.length : 0
  const xFans = Number(x?.audience?.totalFollowers || 0)
  const xMovers = Array.isArray(x?.deltas?.movers) ? x.deltas.movers.slice(0, 4) : []

  const moverListHtml = (movers, unit) => (movers.length
    ? movers.map(m => `
        <div class="overview-mover-item">
          <span class="overview-mover-title">${escapeHtml(m.title)}</span>
          <span class="delta-badge">+${fmtNum(m.viewsDelta)} ${unit}</span>
        </div>
      `).join('')
    : '<div class="empty-state" style="padding:14px 8px">积累两天快照后自动展示跨日增量</div>')

  sec.innerHTML = `
    <div class="overview-grid">
      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">微信公众号</h2>
            <p class="card-desc">长文沉淀与变现口径 · 共 ${wxArticles.length} 篇有效文章</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="wechat">进入看板 →</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">累计阅读</div><div class="overview-mini-val">${fmtNum(wxViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">平均完读率</div><div class="overview-mini-val">${fmtPct(wxAvgComp)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">粉丝总数</div><div class="overview-mini-val">${fmtNum(wxFans)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">近 30 日收益</div><div class="overview-mini-val">¥${wxRev.toFixed(2)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">近期起量文章</div>
          <div class="overview-mover-list">${moverListHtml(wxMovers, '读')}</div>
        </div>
      </article>

      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">𝕏 (Twitter)</h2>
            <p class="card-desc">信息流扩散与干货留存口径 · 共 ${xPosts.length} 条有效帖子</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="x">进入看板 →</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">累计曝光</div><div class="overview-mini-val">${fmtNum(xViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">书签收藏</div><div class="overview-mini-val">${fmtNum(xBookmarks)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">平均互动率</div><div class="overview-mini-val">${fmtPct(xAvgInter)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">粉丝总数</div><div class="overview-mini-val">${fmtNum(xFans)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">${xPosts.length ? '近期起量帖子' : '快速接入'}</div>
          ${xPosts.length
            ? `<div class="overview-mover-list">${moverListHtml(xMovers, '曝')}</div>`
            : '<div class="empty-state" style="padding:14px 8px">切到 𝕏 页面点击「立即同步」，一键自动采集个人主页及作者分析指标</div>'}
        </div>
      </article>
    </div>
  `

  sec.querySelectorAll('[data-go-platform]').forEach((btn) => {
    btn.addEventListener('click', () => switchPlatform(btn.dataset.goPlatform))
  })
}

function renderScopedView() {
  const data = state.data
  if (!data) return

  const isX = state.platform === 'x'
  let scoped = filterByRange(data.articles, state.range)
  if (isX && state.postType !== 'all') {
    scoped = state.postType === 'non_reply'
      ? scoped.filter(a => effectiveXPostType(a) !== 'reply')
      : scoped.filter(a => effectiveXPostType(a) === state.postType)
  }
  state.scopedArticles = scoped

  // Remove any stale X empty banner before re-rendering
  $('#xEmptyBanner')?.remove()

  if (isX) {
    const withViews = scoped.filter(a => Number(a.totals?.views || 0) > 0)
    const totalViews = scoped.reduce((s, a) => s + a.totals.views, 0)
    const totalBookmarks = scoped.reduce((s, a) => s + Number(a.totals?.bookmarks || 0), 0)
    const totalInteractions = scoped.reduce((s, a) => s + a.interactions, 0)
    const totalShares = scoped.reduce((s, a) => s + a.totals.shares, 0)
    const totalReposts = scoped.reduce((s, a) => s + Number(a.totals?.reposts || 0), 0)
    const totalQuotes = scoped.reduce((s, a) => s + Number(a.totals?.quotes || 0), 0)
    const totalExpands = scoped.reduce((s, a) => s + Number(a.totals?.detailExpands || 0), 0)
    const totalVisits = scoped.reduce((s, a) => s + Number(a.totals?.profileVisits || 0), 0)
    const totalClicks = scoped.reduce((s, a) => s + Number(a.totals?.urlClicks || 0), 0)
    const totalFollows = scoped.reduce((s, a) => s + Number(a.totals?.followers || 0), 0)
    const avgInter = withViews.length
      ? withViews.reduce((s, a) => s + a.interactionRate, 0) / withViews.length
      : 0
    const bmRate = totalViews > 0 ? (totalBookmarks / totalViews) * 100 : 0

    const rangeLabel = X_RANGE_LABELS[state.range] || '全部帖子'
    $('#kpiScopeViews').textContent = rangeLabel
    $('#kpiScopeInter').textContent = rangeLabel
    $('#kpiScopeComp').textContent = rangeLabel

    $('#kpiViews').textContent = fmtNum(totalViews)
    $('#kpiTracked').textContent = `有效曝光 ${withViews.length} 条 · 共 ${scoped.length} 条`
    $('#kpiInteractions').textContent = fmtNum(totalBookmarks)
    $('#kpiShares').textContent = `书签率 ${bmRate.toFixed(2)}% · 干货留存`
    $('#kpiCompletion').textContent = fmtPct(avgInter)
    $('#kpiCompletionSub').textContent = `总互动 ${fmtNum(totalInteractions)}（赞/评/转/书签）`

    const totalFans = Number(data.audience?.totalFollowers || 0)
    const following = Number(data.audience?.following || 0)
    const handle = data.audience?.handle || ''
    const verifiedTag = data.audience?.isBlueVerified ? ' · 蓝标' : ''
    const qParts = []
    if (data.audience?.verifiedFollowers > 0) {
      const vf = Number(data.audience.verifiedFollowers || 0)
      const vfPct = totalFans > 0 ? ` (${((vf / totalFans) * 100).toFixed(1)}%)` : ''
      qParts.push(`蓝标粉 ${fmtNum(vf)}${vfPct}`)
    }
    if (data.audience?.activeFollowers24h > 0) {
      const af = Number(data.audience.activeFollowers24h || 0)
      const afPct = totalFans > 0 ? ` (${((af / totalFans) * 100).toFixed(1)}%)` : ''
      qParts.push(`24h活粉 ${fmtNum(af)}${afPct}`)
    }
    const qStr = qParts.length ? ` · ${qParts.join(' · ')}` : ''
    $('#kpiFollowers').textContent = fmtNum(totalFans)
    $('#kpiFollowersSub').textContent = handle
      ? `${handle} · 关注 ${fmtNum(following)}${verifiedTag}${qStr}`
      : '同步 𝕏 账号后自动展示'

    const hasDeep = totalExpands > 0 || totalVisits > 0 || totalClicks > 0 || totalFollows > 0
    $('#kpiLabelFifth').textContent = hasDeep ? '详情展开' : '转发与引用'
    $('#kpiScopeFifth').textContent = hasDeep ? '作者分析' : rangeLabel
    $('#kpiRevenueValue').textContent = fmtNum(hasDeep ? totalExpands : totalShares)
    $('#kpiRevenueSub').textContent = hasDeep
      ? `主页 ${fmtNum(totalVisits)} · 外链 ${fmtNum(totalClicks)} · 涨粉 ${fmtNum(totalFollows)}`
      : `转帖 ${fmtNum(totalReposts)} · 引用 ${fmtNum(totalQuotes)}`
    $('#kpiRevDelta')?.classList.add('hidden')

    const deltas = data.deltas || {}
    const baseShort = deltas.baselineDay ? String(deltas.baselineDay).slice(5) : ''
    const vDelta = state.range === 'all' && state.postType === 'all'
      ? Number(deltas.viewsDelta || 0)
      : scoped.reduce((s, a) => s + Number(a.viewsDelta || 0), 0)
    const vBadge = $('#kpiViewsDelta')
    if (baseShort && vDelta > 0) {
      vBadge.textContent = `+${fmtNum(vDelta)} 较 ${baseShort}`
      vBadge.classList.remove('hidden')
    }
    else {
      vBadge.classList.add('hidden')
    }
    $('#kpiInterDelta')?.classList.add('hidden')

    if ((data.articles || []).length === 0) {
      const banner = document.createElement('section')
      banner.id = 'xEmptyBanner'
      banner.className = 'card x-empty-banner'
      banner.innerHTML = `
        <div>
          <h3 style="margin:0 0 4px;font-size:15px">一键同步你的 𝕏 (Twitter) 原创内容数据</h3>
          <p class="card-desc">首次同步将申请读取本地 x.com 登录态（仅浏览器本地直连 x.com，绝不上传第三方），自动拉取精确曝光、书签、互动与作者分析指标。</p>
        </div>
        <button class="btn btn-primary" id="btnXEmptySync">一键授权并同步 𝕏</button>
      `
      $('#mainDashboard').prepend(banner)
      $('#btnXEmptySync')?.addEventListener('click', () => $('#btnSyncNow')?.click())
    }

    renderQuadrantChart(scoped)
    renderXBreakdownChart(scoped, data.kpi)
    renderBarChart(scoped)
    renderMoversList(deltas, data.articles)
    renderXFormatDistribution(scoped)
    renderTable(scoped)
    return
  }

  const withViews = scoped.filter(a => Number(a.totals?.views || 0) > 0)
  const withComp = scoped.filter(a => Number(a.totals?.completionRate || 0) > 0)

  const totalViews = scoped.reduce((s, a) => s + a.totals.views, 0)
  const totalInteractions = scoped.reduce((s, a) => s + a.interactions, 0)
  const totalShares = scoped.reduce((s, a) => s + a.totals.shares, 0)
  const scopedFollowers = scoped.reduce((s, a) => s + a.totals.followers, 0)
  const avgComp = withComp.length
    ? withComp.reduce((s, a) => s + a.totals.completionRate, 0) / withComp.length
    : 0

  const rangeLabel = RANGE_LABELS[state.range] || '全部文章'
  $('#kpiScopeViews').textContent = rangeLabel
  $('#kpiScopeInter').textContent = rangeLabel
  $('#kpiScopeComp').textContent = rangeLabel
  $('#kpiLabelFifth').textContent = '流量主收入'
  $('#kpiScopeFifth').textContent = '近 30 日'

  $('#kpiViews').textContent = fmtNum(totalViews)
  $('#kpiTracked').textContent = `有效阅读 ${withViews.length} 篇 · 共 ${scoped.length} 篇`
  $('#kpiInteractions').textContent = fmtNum(totalInteractions)
  $('#kpiShares').textContent = `其中转发 ${fmtNum(totalShares)} 次`
  $('#kpiCompletion').textContent = fmtPct(avgComp)
  $('#kpiCompletionSub').textContent = withComp.length > 0
    ? `基于 ${withComp.length} 篇有完读率文章`
    : '当前范围暂无完读率数据'

  const totalFans = Number(data.audience?.totalFollowers || 0)
  const net30d = Number(data.audience?.netGain30d || 0)
  const followScopeText = state.range === 'all' ? '累计读后涨粉' : `${rangeLabel}读后涨粉`
  $('#kpiFollowers').textContent = fmtNum(totalFans > 0 ? totalFans : scopedFollowers)
  $('#kpiFollowersSub').textContent = totalFans > 0
    ? `近 30 日净增 ${net30d >= 0 ? '+' : ''}${net30d}（含取关）· ${followScopeText} ${scopedFollowers}`
    : `${followScopeText} ${scopedFollowers}`

  const rev = data.revenue
  const revTotal = rev ? Number(rev.total30d || 0) : Number(data.kpi.totalRevenue || 0)
  $('#kpiRevenueValue').textContent = `¥${revTotal.toFixed(2)}`
  $('#kpiRevenueSub').textContent = rev?.enabled
    ? `曝光 ${fmtNum(rev.exposureCount || 0)} · eCPM ¥${Number(rev.ecpm || 0).toFixed(2)}`
    : '未开通流量主或暂无数据'

  // Honest Delta badges
  const deltas = data.deltas || {}
  const baseShort = deltas.baselineDay ? String(deltas.baselineDay).slice(5) : ''
  const vDelta = state.range === 'all'
    ? Number(deltas.viewsDelta || 0)
    : scoped.reduce((s, a) => s + Number(a.viewsDelta || 0), 0)
  const iDelta = state.range === 'all'
    ? Number(deltas.interactionsDelta || 0)
    : scoped.reduce((s, a) => s + Number(a.interactionsDelta || 0), 0)

  const vBadge = $('#kpiViewsDelta')
  if (baseShort && vDelta > 0) {
    vBadge.textContent = `+${fmtNum(vDelta)} 较 ${baseShort}`
    vBadge.classList.remove('hidden')
  }
  else {
    vBadge.classList.add('hidden')
  }

  const iBadge = $('#kpiInterDelta')
  if (baseShort && iDelta > 0) {
    iBadge.textContent = `+${fmtNum(iDelta)}`
    iBadge.classList.remove('hidden')
  }
  else {
    iBadge.classList.add('hidden')
  }

  const rBadge = $('#kpiRevDelta')
  if (deltas.latestRevenueDay && deltas.latestRevenueDay.amount > 0) {
    rBadge.textContent = `${String(deltas.latestRevenueDay.date).slice(5)} +¥${deltas.latestRevenueDay.amount.toFixed(2)}`
    rBadge.classList.remove('hidden')
  }
  else {
    rBadge.classList.add('hidden')
  }

  renderQuadrantChart(scoped)
  renderWechatRightCard(scoped, data.revenue)
  renderBarChart(scoped)
  renderMoversList(deltas, data.articles)
  renderTable(scoped)
}

function renderAll(data) {
  state.data = data
  $('#syncStatus').textContent = data.updatedAt ? `更新 ${fmtTime(data.updatedAt)}` : '等待同步'

  applyPlatformChrome()
  renderSyncLogs(data.syncLogs)
  if (state.platform === 'overview') {
    renderOverview()
    return
  }
  renderRadarChart(data.radar)
  if (state.platform === 'wechat') {
    renderPersonaAndRevenue(data.audience, data.revenue)
  }
  else {
    $('#personaMeta').textContent = data.updatedAt ? `最近同步于 ${fmtTime(data.updatedAt)}` : '同步 𝕏 数据后自动展示'
  }
  applyRankTab(state.rankTab)
  renderScopedView()
}

async function fetchDashboard({ force = false } = {}) {
  if (state.platform === 'overview') {
    const [wx, x] = await Promise.all([
      getLocalDashboardSummary({ platform: 'wechat' }),
      getLocalDashboardSummary({ platform: 'x' }),
    ])
    state.overviewData = { wechat: wx, x }
    const sig = `ov|${wx.updatedAt || ''}|${x.updatedAt || ''}|${wx.kpi?.articleCount || 0}|${x.kpi?.articleCount || 0}`
    if (!force && sig === state.lastSignature) return
    state.lastSignature = sig
    renderAll(wx)
    return
  }

  const data = await getLocalDashboardSummary({ platform: state.platform })
  const sig = `${state.platform}|${data.updatedAt || ''}|${data.kpi?.totalViews || 0}|${data.kpi?.articleCount || 0}|${data.syncLogs?.[0]?.id || ''}`
  if (!force && sig === state.lastSignature) return
  state.lastSignature = sig
  renderAll(data)
}

function switchPlatform(next) {
  state.platform = ['wechat', 'x', 'overview'].includes(next) ? next : 'wechat'
  state.expandedSlug = null
  state.page = 1
  state.postType = 'non_reply'
  const filterEl = $('#postTypeFilter')
  if (filterEl) filterEl.value = 'non_reply'
  localStorage.setItem('c7s-platform', state.platform)
  applyPlatformChrome()
  fetchDashboard({ force: true })
}

$('#platformTabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.tab')
  if (!btn) return
  switchPlatform(btn.dataset.platform)
})

$('#postTypeFilter')?.addEventListener('change', (e) => {
  state.postType = e.target.value || 'non_reply'
  state.page = 1
  renderScopedView()
})

$('#trendTabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.mini-tab')
  if (!btn || state.platform !== 'wechat') return
  state.trendTab = btn.dataset.trend === 'views' ? 'views' : 'revenue'
  localStorage.setItem('c7s-trend-tab', state.trendTab)
  renderWechatRightCard(state.scopedArticles, state.data?.revenue)
})

// Events
$('#rangeTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab')
  if (!btn) return
  state.range = btn.dataset.range
  state.page = 1
  $('#rangeTabs').querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el === btn))
  renderScopedView()
})

function applyInsightTab(tab) {
  state.insightTab = ['demo', 'region', 'radar'].includes(tab) ? tab : 'demo'
  localStorage.setItem('c7s-insight-tab', state.insightTab)
  $('#insightTabs').querySelectorAll('.mini-tab').forEach(el => el.classList.toggle('active', el.dataset.tab === state.insightTab))
  $('#panelDemo').classList.toggle('hidden', state.insightTab !== 'demo')
  $('#panelRegion').classList.toggle('hidden', state.insightTab !== 'region')
  $('#panelRadar').classList.toggle('hidden', state.insightTab !== 'radar')
}

$('#insightTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.mini-tab')
  if (!btn) return
  applyInsightTab(btn.dataset.tab)
})

function applyPrivacy(enabled) {
  state.privacy = Boolean(enabled)
  document.documentElement.dataset.privacy = state.privacy ? 'on' : 'off'
  localStorage.setItem('c7s-privacy', state.privacy ? 'on' : 'off')
  $('#btnPrivacy').classList.toggle('active', state.privacy)
}

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function exportCsv() {
  const rows = state.scopedArticles || []
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const stamp = new Date().toISOString().slice(0, 10)
  if (state.platform === 'x') {
    const header = ['Hook', '形态', '发布日期', '曝光', '书签', '点赞', '回复', '转发与引用', '详情展开', '主页访问', '外链点击', '看帖涨粉', '互动率(%)', '本地备注']
    const lines = [
      header.map(esc).join(','),
      ...rows.map(a => [
        a.title,
        POST_TYPE_LABELS[a.postType || 'original'] || '原创',
        getArticlePublishedAt(a),
        a.totals.views,
        a.totals.bookmarks || 0,
        a.totals.likes,
        a.totals.comments,
        a.totals.shares,
        a.totals.detailExpands || 0,
        a.totals.profileVisits || 0,
        a.totals.urlClicks || 0,
        a.totals.followers || 0,
        a.totals.views ? (a.interactionRate * 100).toFixed(2) : '',
        a.note || '',
      ].map(esc).join(',')),
    ]
    downloadBlob(`c7s-x-${state.range}-${stamp}.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8')
    return
  }

  const header = ['标题', '发布日期', '阅读量', '点赞', '转发', '读后涨粉', '完读率(%)', '互动率(%)', '本地备注']
  const lines = [
    header.map(esc).join(','),
    ...rows.map(a => [
      a.title,
      getArticlePublishedAt(a),
      a.totals.views,
      a.totals.likes,
      a.totals.shares,
      a.totals.followers,
      a.totals.completionRate ? (a.totals.completionRate * 100).toFixed(1) : '',
      a.totals.views ? (a.interactionRate * 100).toFixed(2) : '',
      a.note || '',
    ].map(esc).join(',')),
  ]
  downloadBlob(`c7s-wechat-${state.range}-${stamp}.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8')
}

function buildWechatMarkdown(data, scoped, rangeLabel, stamp) {
  const valid = (scoped || []).filter(a => a.totals.views > 0)
  const totalViews = valid.reduce((s, a) => s + a.totals.views, 0)
  const totalInter = valid.reduce((s, a) => s + a.interactions, 0)
  const withComp = valid.filter(a => a.totals.completionRate > 0)
  const avgComp = withComp.length ? withComp.reduce((s, a) => s + a.totals.completionRate, 0) / withComp.length : 0
  const medViews = computeMedian(valid.map(a => a.totals.views))
  const deltas = data.deltas || {}
  const movers = Array.isArray(deltas.movers) ? deltas.movers : []

  const lines = [
    `# 微信公众号真实数据上下文（${rangeLabel} · 截止 ${stamp}）`,
    '',
    '## 1. 账号大盘',
    `- 有效文章：${valid.length} 篇（总阅读 ${totalViews.toLocaleString('zh-CN')} · 中位阅读 ${Math.round(medViews)} · 总互动 ${totalInter} · 平均完读率 ${(avgComp * 100).toFixed(1)}%）`,
  ]
  if (deltas.baselineDay && deltas.viewsDelta > 0) {
    lines.push(`- 近期增量（对比 ${deltas.baselineDay}）：阅读 +${deltas.viewsDelta} · 互动 +${deltas.interactionsDelta || 0}`)
  }
  if (!state.privacy) {
    if (data.audience) {
      lines.push(`- 粉丝大盘：总粉 ${data.audience.totalFollowers || 0}（近 30 日净增 ${data.audience.netGain30d >= 0 ? '+' : ''}${data.audience.netGain30d || 0}）`)
    }
    if (data.revenue?.enabled) {
      lines.push(`- 近 30 日流量主：收益 ¥${Number(data.revenue.total30d || 0).toFixed(2)} · 曝光 ${data.revenue.exposureCount || 0} · eCPM ¥${Number(data.revenue.ecpm || 0).toFixed(2)}`)
    }
  }
  if (data.audience?.genders?.length || data.audience?.ages?.length) {
    const gStr = (data.audience.genders || []).map(g => `${g.label}${(g.ratio * 100).toFixed(0)}%`).join(' / ')
    const aStr = (data.audience.ages || []).slice(0, 4).map(a => `${a.label}:${(a.ratio * 100).toFixed(0)}%`).join(', ')
    const pStr = (data.audience.provinces || []).slice(0, 5).map(p => p.label).join('、')
    lines.push(`- 读者画像：性别(${gStr || '—'}) · 主力年龄(${aStr || '—'}) · Top 地域(${pStr || '—'})`)
  }

  if (movers.length > 0) {
    lines.push('', `## 2. 近期起量文章（对比 ${deltas.baselineDay}）`)
    for (const m of movers.slice(0, 7)) {
      lines.push(`- 《${m.title}》（${m.publishedAt || '—'}）：+${m.viewsDelta} 读（总读 ${m.views}）${m.isLongTail ? ' [长尾老文]' : ''}`)
    }
  }

  const sorted = [...valid].sort((a, b) => b.totals.views - a.totals.views)
  lines.push(
    '',
    `## 3. 全部有效文章明细（共 ${sorted.length} 篇，按阅读降序）`,
    '| 标题 | 发布日 | 阅读 | 完读率 | 点赞 | 转发 | 涨粉 | 互动率 | 备注 |',
    '| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
    ...sorted.map(a => `| ${a.title.replace(/\|/g, '｜')} | ${getArticlePublishedAt(a) || '—'} | ${a.totals.views} | ${a.totals.completionRate ? `${(a.totals.completionRate * 100).toFixed(1)}%` : '—'} | ${a.totals.likes} | ${a.totals.shares} | ${a.totals.followers} | ${(a.interactionRate * 100).toFixed(1)}% | ${(a.note || '').replace(/\|/g, '｜').replace(/\n/g, ' ')} |`),
  )
  return lines
}

function buildXMarkdown(data, scoped, rangeLabel, stamp) {
  const valid = (scoped || []).filter(a => a.totals.views > 0)
  const totalImps = valid.reduce((s, a) => s + a.totals.views, 0)
  const totalBm = valid.reduce((s, a) => s + Number(a.totals.bookmarks || 0), 0)
  const totalReplies = valid.reduce((s, a) => s + Number(a.totals.comments || 0), 0)
  const totalShares = valid.reduce((s, a) => s + Number(a.totals.shares || 0), 0)
  const totalExpands = valid.reduce((s, a) => s + Number(a.totals.detailExpands || 0), 0)
  const totalVisits = valid.reduce((s, a) => s + Number(a.totals.profileVisits || 0), 0)
  const totalClicks = valid.reduce((s, a) => s + Number(a.totals.urlClicks || 0), 0)
  const totalFollows = valid.reduce((s, a) => s + Number(a.totals.followers || 0), 0)
  const medImps = computeMedian(valid.map(a => a.totals.views))
  const bmRate = totalImps > 0 ? ((totalBm / totalImps) * 100).toFixed(2) : '0.00'
  const replyRate = totalImps > 0 ? ((totalReplies / totalImps) * 100).toFixed(2) : '0.00'
  const deltas = data.deltas || {}
  const movers = Array.isArray(deltas.movers) ? deltas.movers : []

  const lines = [
    `# 𝕏 (Twitter) 真实数据上下文（${rangeLabel} · 截止 ${stamp}）`,
    '',
    '## 1. 账号与内容大盘',
    `- 有效帖子：${valid.length} 条（总曝光 ${totalImps.toLocaleString('zh-CN')} · 中位曝光 ${Math.round(medImps)} · 书签 ${totalBm} (${bmRate}%) · 回复 ${totalReplies} (${replyRate}%) · 转/引 ${totalShares}）`,
  ]
  if (totalExpands > 0 || totalVisits > 0 || totalClicks > 0 || totalFollows > 0) {
    lines.push(`- 作者深度指标：详情展开 ${totalExpands} · 主页访问 ${totalVisits} · 外链点击 ${totalClicks} · 看帖涨粉 ${totalFollows}`)
  }
  if (!state.privacy && data.audience) {
    lines.push(`- 账号概况：${data.audience.handle || '@x'} · 粉丝 ${data.audience.totalFollowers || 0} · 关注 ${data.audience.following || 0}`)
  }
  if (deltas.baselineDay && deltas.viewsDelta > 0) {
    lines.push(`- 近期增量（对比 ${deltas.baselineDay}）：曝光 +${deltas.viewsDelta} · 互动 +${deltas.interactionsDelta || 0}`)
  }

  if (movers.length > 0) {
    lines.push('', `## 2. 近期起量帖子（对比 ${deltas.baselineDay}）`)
    for (const m of movers.slice(0, 7)) {
      lines.push(`- 「${m.title}」（${m.publishedAt || '—'}）：+${m.viewsDelta} 曝（总曝 ${m.views}）${m.isLongTail ? ' [长尾]' : ''}`)
    }
  }

  const sorted = [...valid].sort((a, b) => b.totals.views - a.totals.views)
  lines.push(
    '',
    `## 3. 帖子明细与 Hook 结构（共 ${sorted.length} 条，按曝光降序）`,
    '| 前两行 Hook | 形态 | 图/链 | 发布日 | 曝光 | 倍率 | 书签 | 书签率 | 赞 | 回复 | 转/引 | 展开 | 备注 |',
    '| :--- | :---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
    ...sorted.map((a) => {
      const pt = POST_TYPE_LABELS[a.postType || 'original'] || '原创'
      const flags = `${a.hasMedia ? '图' : ''}${a.hasLink ? '链' : ''}` || '—'
      const ratio = medImps > 0 ? `${(a.totals.views / medImps).toFixed(2)}x` : '—'
      const bPct = a.totals.views > 0 ? `${(((a.totals.bookmarks || 0) / a.totals.views) * 100).toFixed(2)}%` : '—'
      return `| ${a.title.replace(/\|/g, '｜').replace(/\n/g, ' ')} | ${pt} | ${flags} | ${getArticlePublishedAt(a) || '—'} | ${a.totals.views} | ${ratio} | ${a.totals.bookmarks || 0} | ${bPct} | ${a.totals.likes} | ${a.totals.comments} | ${a.totals.shares} | ${a.totals.detailExpands || 0} | ${(a.note || '').replace(/\|/g, '｜').replace(/\n/g, ' ')} |`
    }),
  )
  return lines
}

function buildAiContextMarkdown() {
  const stamp = new Date().toISOString().slice(0, 10)
  if (state.platform === 'overview') {
    const wx = state.overviewData.wechat
    const x = state.overviewData.x
    const parts = [
      `# c7s 双平台客观数据总览（截止 ${stamp} · 各平台独立口径）`,
      '',
      ...(wx ? buildWechatMarkdown(wx, wx.articles, '全部文章', stamp) : []),
      '',
      ...(x ? buildXMarkdown(x, x.articles, '全部帖子', stamp) : []),
      '',
      '> 由 c7s（Local-First）导出。公众号看阅读/完读/变现，𝕏 看曝光/书签/回复/展开，请分开诊断不要混算均值。',
    ]
    return parts.join('\n')
  }

  const data = state.data
  if (!data) return ''
  if (state.platform === 'x') {
    const rangeLabel = X_RANGE_LABELS[state.range] || '全部帖子'
    const lines = buildXMarkdown(data, state.scopedArticles, rangeLabel, stamp)
    lines.push('', '> 由 c7s（Local-First）一键导出，请基于 Hook、形态、书签率与展开率进行客观测评和下一条改写建议。')
    return lines.join('\n')
  }

  const rangeLabel = RANGE_LABELS[state.range] || '全部文章'
  const lines = buildWechatMarkdown(data, state.scopedArticles, rangeLabel, stamp)
  lines.push('', '> 由 c7s（Local-First）一键导出，可直接基于以上客观数据进行复盘、象限对比或下一篇流量实验分析。')
  return lines.join('\n')
}

async function copyForAi() {
  const btn = $('#btnCopyAi')
  const text = buildAiContextMarkdown()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    if (btn) {
      const orig = btn.textContent
      btn.textContent = '✓ 已复制给 AI'
      setTimeout(() => { btn.textContent = orig }, 1800)
    }
  }
  catch {
    downloadBlob(`c7s-ai-context-${state.range}.md`, text, 'text/markdown;charset=utf-8')
  }
}

function exportMarkdown() {
  const text = buildAiContextMarkdown()
  if (!text) return
  const stamp = new Date().toISOString().slice(0, 10)
  downloadBlob(`c7s-summary-${state.range}-${stamp}.md`, text, 'text/markdown;charset=utf-8')
}

async function exportJsonBackup() {
  const json = await readLocalDb()
  const stamp = new Date().toISOString().slice(0, 10)
  downloadBlob(`c7s-backup-${stamp}.json`, JSON.stringify(json, null, 2), 'application/json;charset=utf-8')
}

function exportShareCardPng() {
  const data = state.data
  if (!data) return
  const isX = state.platform === 'x'
  const scoped = (state.scopedArticles || []).filter(a => a.totals.views > 0)
  const totalViews = scoped.reduce((s, a) => s + a.totals.views, 0)
  const totalInter = scoped.reduce((s, a) => s + a.interactions, 0)
  const totalBm = scoped.reduce((s, a) => s + Number(a.totals.bookmarks || 0), 0)
  const withComp = scoped.filter(a => a.totals.completionRate > 0)
  const avgComp = withComp.length ? withComp.reduce((s, a) => s + a.totals.completionRate, 0) / withComp.length : 0
  const top3 = [...scoped].sort((a, b) => b.totals.views - a.totals.views).slice(0, 3)
  const rangeLabel = (isX ? X_RANGE_LABELS : RANGE_LABELS)[state.range] || '全部'
  const stamp = new Date().toISOString().slice(0, 10)

  const scale = 2
  const W = 720
  const H = 460
  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = H * scale
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)

  // Clean minimal background
  const isDark = document.documentElement.dataset.theme === 'dark'
  ctx.fillStyle = isDark ? '#0f172a' : '#ffffff'
  ctx.fillRect(0, 0, W, H)

  // Subtle top accent bar
  ctx.fillStyle = isX ? '#3b82f6' : '#07c160'
  ctx.fillRect(0, 0, W, 5)

  // Header
  ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a'
  ctx.font = '600 22px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText(`${isX ? '𝕏 (Twitter)' : '微信公众号'}创作复盘 · ${rangeLabel}`, 36, 56)

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
  ctx.font = '400 13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText(`数据截止 ${stamp} · 有效${isX ? '帖子' : '文章'} ${scoped.length} ${isX ? '条' : '篇'}`, 36, 80)

  const avgInterRate = scoped.length ? scoped.reduce((s, a) => s + a.interactionRate, 0) / scoped.length : 0
  const bmRate = totalViews > 0 ? totalBm / totalViews : 0
  // KPI cards row
  const kpis = isX
    ? [
        { label: '总曝光量', val: fmtNum(totalViews) },
        { label: '书签收藏', val: fmtNum(totalBm) },
        { label: '平均书签率', val: `${(bmRate * 100).toFixed(2)}%` },
        { label: '平均互动率', val: fmtPct(avgInterRate) },
      ]
    : [
        { label: '总阅读量', val: fmtNum(totalViews) },
        { label: '总互动量', val: fmtNum(totalInter) },
        { label: '平均完读率', val: fmtPct(avgComp) },
        {
          label: state.privacy ? '互动率均值' : '近30日收益',
          val: state.privacy
            ? fmtPct(avgInterRate)
            : `¥${Number(data.revenue?.total30d || 0).toFixed(2)}`,
        },
      ]
  const cardW = 152
  const gap = 14
  kpis.forEach((k, idx) => {
    const x = 36 + idx * (cardW + gap)
    const y = 104
    ctx.fillStyle = isDark ? '#1e293b' : '#f8fafc'
    ctx.beginPath()
    ctx.roundRect(x, y, cardW, 82, 10)
    ctx.fill()
    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
    ctx.font = '400 12px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(k.label, x + 16, y + 28)
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a'
    ctx.font = '700 24px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(k.val, x + 16, y + 62)
  })

  // Top 3 section
  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
  ctx.font = '500 13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText(isX ? '曝光表现 Top 3' : '阅读表现 Top 3', 36, 224)

  top3.forEach((a, idx) => {
    const y = 242 + idx * 52
    ctx.fillStyle = isDark ? '#1e293b' : '#f8fafc'
    ctx.beginPath()
    ctx.roundRect(36, y, W - 72, 42, 8)
    ctx.fill()

    const title = a.title.length > 26 ? `${a.title.slice(0, 26)}…` : a.title
    ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a'
    ctx.font = '500 14px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(`${idx + 1}. ${title}`, 52, y + 26)

    const rightText = isX
      ? `${fmtNum(a.totals.views)} 曝 · 书签 ${fmtNum(a.totals.bookmarks || 0)}`
      : `${fmtNum(a.totals.views)} 读 · 完读 ${a.totals.completionRate ? fmtPct(a.totals.completionRate) : '—'}`
    ctx.fillStyle = isX ? '#3b82f6' : '#07c160'
    ctx.font = '600 13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(rightText, W - 52, y + 26)
    ctx.textAlign = 'left'
  })

  // Subtle footer watermark
  ctx.fillStyle = isDark ? '#475569' : '#94a3b8'
  ctx.font = '400 12px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText('c7s · Local-First Creator Analytics', 36, H - 24)

  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `c7s-${isX ? 'x' : 'wechat'}-card-${state.range}-${stamp}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
}

// Sync & export popovers
const syncPopover = $('#syncPopover')
const exportPopover = $('#exportPopover')
$('#btnSyncLogs').addEventListener('click', (e) => {
  e.stopPropagation()
  exportPopover.classList.add('hidden')
  syncPopover.classList.toggle('hidden')
})
$('#btnExport').addEventListener('click', (e) => {
  e.stopPropagation()
  syncPopover.classList.add('hidden')
  exportPopover.classList.toggle('hidden')
})
document.addEventListener('click', (e) => {
  if (!syncPopover.classList.contains('hidden') && !e.target.closest('.sync-popover-wrap')) {
    syncPopover.classList.add('hidden')
  }
  if (!exportPopover.classList.contains('hidden') && !e.target.closest('.sync-popover-wrap')) {
    exportPopover.classList.add('hidden')
  }
})

$('#btnCopyAi')?.addEventListener('click', copyForAi)
$('#btnExportCard').addEventListener('click', () => { exportPopover.classList.add('hidden'); exportShareCardPng() })
$('#btnExportCsv').addEventListener('click', () => { exportPopover.classList.add('hidden'); exportCsv() })
$('#btnExportMd').addEventListener('click', () => { exportPopover.classList.add('hidden'); exportMarkdown() })
$('#btnExportJson').addEventListener('click', () => { exportPopover.classList.add('hidden'); exportJsonBackup() })

$('#btnPrivacy').addEventListener('click', () => applyPrivacy(!state.privacy))

$('#rankTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.mini-tab')
  if (!btn) return
  applyRankTab(btn.dataset.rank)
})

$('#searchInput').addEventListener('input', (e) => {
  state.query = e.target.value
  state.page = 1
  renderTable(state.scopedArticles)
})

const hideZeroCheckbox = $('#toggleHideZero')
if (hideZeroCheckbox) {
  hideZeroCheckbox.checked = state.hideZero
  hideZeroCheckbox.addEventListener('change', (e) => {
    state.hideZero = e.target.checked
    state.page = 1
    localStorage.setItem('c7s-hide-zero', String(state.hideZero))
    renderTable(state.scopedArticles)
  })
}

$('#btnPrevPage')?.addEventListener('click', () => {
  if (state.page <= 1) return
  state.page -= 1
  renderTable(state.scopedArticles)
})

$('#btnNextPage')?.addEventListener('click', () => {
  state.page += 1
  renderTable(state.scopedArticles)
})

$('#pageSizeSelect')?.addEventListener('change', (e) => {
  const next = Number(e.target.value || 20)
  state.pageSize = [20, 50, 100].includes(next) ? next : 20
  state.page = 1
  renderTable(state.scopedArticles)
})

document.querySelectorAll('.data-table th.sortable').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort
    if (!key) return
    if (state.sortBy === key) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc'
    }
    else {
      state.sortBy = key
      state.sortDir = 'desc'
    }
    state.page = 1
    renderTable(state.scopedArticles)
  })
})

// Esc collapses any expanded inline row
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeArticleDrawer()
})

$('#btnRefresh').addEventListener('click', () => fetchDashboard({ force: true }))


$('#btnTheme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  localStorage.setItem('doocs-analytics-theme', next)
})


// Init theme, privacy, persisted tab & smart refresh
if (localStorage.getItem('doocs-analytics-theme') === 'dark') {
  document.documentElement.dataset.theme = 'dark'
}
applyPrivacy(state.privacy)
applyInsightTab(state.insightTab)
applyRankTab(state.rankTab)
fetchDashboard({ force: true })
setInterval(() => fetchDashboard({ force: false }), 15000)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    fetchDashboard({ force: false })
  }
})

// Extension-native Sync Now button (dispatches WeChat, X with progressive permission, or both on Overview)
const btnSyncNow = $('#btnSyncNow')
if (btnSyncNow) {
  btnSyncNow.addEventListener('click', async () => {
    btnSyncNow.disabled = true
    btnSyncNow.textContent = '同步中…'
    try {
      if (state.platform === 'x') {
        const hasPerm = await chrome.permissions.contains({ permissions: ['cookies'], origins: ['https://x.com/*'] })
        if (!hasPerm) {
          const granted = await chrome.permissions.request({ permissions: ['cookies'], origins: ['https://x.com/*'] })
          if (!granted) {
            alert('未授予 x.com 访问权限，无法读取当前浏览器的 X 登录态。')
            return
          }
        }
        const res = await chrome.runtime.sendMessage({ type: 'SYNC_X' })
        if (res?.ok) {
          await fetchDashboard({ force: true })
        }
        else if (res?.message) {
          alert(res.message)
        }
      }
      else if (state.platform === 'overview') {
        const wxRes = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
        const hasX = await chrome.permissions.contains({ permissions: ['cookies'], origins: ['https://x.com/*'] })
        const xRes = hasX ? await chrome.runtime.sendMessage({ type: 'SYNC_X' }) : null
        await fetchDashboard({ force: true })
        if (!wxRes?.ok && xRes && !xRes.ok && wxRes?.message) {
          alert(wxRes.message)
        }
      }
      else {
        const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
        if (res?.ok) {
          await fetchDashboard({ force: true })
        }
        else if (res?.message) {
          alert(res.message)
        }
      }
    }
    finally {
      btnSyncNow.disabled = false
      btnSyncNow.textContent = '立即同步'
    }
  })
}

// Import JSON backup (supports migrating existing metrics.json directly)
const importInput = $('#importJsonInput')
$('#btnImportJson')?.addEventListener('click', () => {
  exportPopover.classList.add('hidden')
  importInput?.click()
})
importInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    const json = JSON.parse(text)
    const res = await importLocalDbBackup(json)
    await fetchDashboard({ force: true })
    alert(`导入成功：已恢复 ${res.snapshots} 条历史快照`)
  }
  catch (err) {
    alert(`导入失败：${err instanceof Error ? err.message : String(err)}`)
  }
  finally {
    importInput.value = ''
  }
})

// Live refresh when background.js finishes a sync
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'C7S_DATA_UPDATED') {
    fetchDashboard({ force: true })
  }
})
