import { source } from './dashboard-source.js?v=ee9877495fdb'

const state = {
  platform: source.initialPlatform?.() ?? (['wechat', 'wechat_note', 'wechat_channels', 'x', 'overview'].includes(localStorage.getItem('c7s-platform'))
    ? localStorage.getItem('c7s-platform')
    : 'wechat'),
  lastWechatTab: ['wechat', 'wechat_note', 'wechat_channels'].includes(localStorage.getItem('c7s-platform'))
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
  lang: localStorage.getItem('c7s-lang') === 'en' ? 'en' : 'zh',
  privacy: localStorage.getItem('c7s-privacy') === 'on',
  expandedSlug: null,
  data: null,
  overviewData: { wechat: null, wechat_note: null, wechat_channels: null, x: null },
  lastSignature: '',
  scopedArticles: [],
}

const isEn = () => state.lang === 'en'
const t = (zh, en) => (state.lang === 'en' ? en : zh)

function getRangeLabel(platform, range) {
  if (platform === 'x') {
    if (range === '30d') return t('近 30 天', 'Last 30D')
    if (range === '7d') return t('近 7 天', 'Last 7D')
    return t('全部帖子', 'All Posts')
  }
  if (platform === 'wechat_note') {
    if (range === '30d') return t('近 30 天贴图', 'Last 30D')
    if (range === '7d') return t('近 7 天贴图', 'Last 7D')
    return t('全部贴图', 'All Notes')
  }
  if (platform === 'wechat_channels') {
    if (range === '30d') return t('近 30 天视频', 'Last 30D')
    if (range === '7d') return t('近 7 天视频', 'Last 7D')
    return t('全部视频', 'All Videos')
  }
  if (range === '30d') return t('近 30 天发文', 'Last 30D')
  if (range === '7d') return t('近 7 天发文', 'Last 7D')
  return t('全部文章', 'All Posts')
}

function getPlatformName(p) {
  if (p === 'wechat') return t('公众号', 'WeChat')
  if (p === 'wechat_note') return t('贴图号', 'Image Note')
  if (p === 'wechat_channels') return t('视频号', 'Channels')
  if (p === 'x') return '𝕏'
  return p
}

function getPostTypeLabel(pt) {
  const map = {
    original: t('原创', 'Original'),
    thread: 'Thread',
    quote: t('引用', 'Quote'),
    reply: t('回复', 'Reply'),
  }
  return map[pt] || pt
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
  if (isEn()) {
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
    if (v >= 10000) return `${(v / 1000).toFixed(1)}k`
    return v.toLocaleString('en-US')
  }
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
    const yLabel = hasBookmarks ? t('书签率', 'Bookmark Rate') : t('互动率', 'Eng. Rate')
    const yShort = hasBookmarks ? t('书签率', 'Bookmark') : t('互动率', 'Eng.')

    if (pts.length === 0) {
      box.innerHTML = `<div class="empty-state">${t('当前范围内暂无包含曝光数据的帖子', 'No posts with impressions in this range')}</div>`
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
      desc.textContent = isEn()
        ? `Baseline: Median ${fmtNum(Math.round(medViews))} impr. · Avg ${yLabel} ${(avgY * 100).toFixed(2)}% · Click dot for details`
        : `基准线：中位曝光 ${fmtNum(Math.round(medViews))} · 均值${yLabel} ${(avgY * 100).toFixed(2)}% · 点击圆点看详情`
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
      <text x="${W - pad.right - 4}" y="${pad.top + 12}" text-anchor="end" font-size="11" fill="var(--primary)" opacity="0.85">${isEn() ? `High Impr. · High ${yShort}` : `高曝光 · 高${yLabel}`}</text>
      <text x="${pad.left + 6}" y="${pad.top + 12}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.85">${isEn() ? `Low Impr. · High ${yShort}` : `低曝光 · 高${yLabel}`}</text>
      <text x="${W - pad.right - 4}" y="${pad.top + innerH - 6}" text-anchor="end" font-size="11" fill="var(--text-muted)" opacity="0.85">${isEn() ? `High Impr. · Low ${yShort}` : `高曝光 · 低${yLabel}`}</text>
      <text x="${pad.left + 6}" y="${pad.top + innerH - 6}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.75">${isEn() ? `Low Impr. · Low ${yShort}` : `低曝光 · 低${yLabel}`}</text>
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
        showTooltip(evt, isEn()
          ? `<strong>${escapeHtml(a.title)}</strong><br/>Impr.: ${fmtNum(a.totals.views)} · Bookmarks: ${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%)<br/>Likes ${fmtNum(a.totals.likes)} · Replies ${fmtNum(a.totals.comments)} · Reposts ${fmtNum(a.totals.shares)}`
          : `<strong>${escapeHtml(a.title)}</strong><br/>曝光：${fmtNum(a.totals.views)} · 书签：${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%)<br/>赞 ${fmtNum(a.totals.likes)} · 回复 ${fmtNum(a.totals.comments)} · 转/引 ${fmtNum(a.totals.shares)}`)
      })
      el.addEventListener('mouseleave', hideTooltip)
      el.addEventListener('click', () => openArticleDrawer(a))
    })
    return
  }

  const pts = (articles || []).filter(a => Number(a.totals?.views || 0) > 0 && Number(a.totals?.completionRate || 0) > 0)

  if (pts.length === 0) {
    if (desc) desc.textContent = t('当前范围内暂无数据', 'No data in this range')
    const emptyText = state.platform === 'wechat_channels'
      ? t('当前时间范围内暂无视频播放数据', 'No video play data in this range')
      : (state.platform === 'wechat_note'
          ? t('当前时间范围内暂无贴图阅读数据', 'No image note view data in this range')
          : t('当前时间范围内暂无同时包含阅读量与完读率的文章', 'No articles with both views and completion rate in this range'))
    box.innerHTML = `<div class="empty-state">${emptyText}</div>`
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
    desc.textContent = isEn()
      ? `Baseline: Median ${fmtNum(Math.round(medViews))} views · Avg completion ${fmtPct(avgComp)} · Click dot for details`
      : `基准线：中位阅读 ${fmtNum(Math.round(medViews))} · 均值完读 ${fmtPct(avgComp)} · 点击圆点看详情`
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
    <text x="${W - pad.right - 4}" y="${pad.top + 12}" text-anchor="end" font-size="11" fill="var(--primary)" opacity="0.85">${t('高阅读 · 高完读', 'High Views · High Completion')}</text>
    <text x="${pad.left + 6}" y="${pad.top + 12}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.85">${t('低阅读 · 高完读', 'Low Views · High Completion')}</text>
    <text x="${W - pad.right - 4}" y="${pad.top + innerH - 6}" text-anchor="end" font-size="11" fill="var(--text-muted)" opacity="0.85">${t('高阅读 · 低完读', 'High Views · Low Completion')}</text>
    <text x="${pad.left + 6}" y="${pad.top + innerH - 6}" text-anchor="start" font-size="11" fill="var(--text-muted)" opacity="0.75">${t('低阅读 · 低完读', 'Low Views · Low Completion')}</text>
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
      showTooltip(evt, isEn()
        ? `<strong>${escapeHtml(a.title)}</strong><br/>Views: ${fmtNum(a.totals.views)} · Completion: ${fmtPct(a.totals.completionRate)} · Eng.: ${fmtNum(a.interactions)}`
        : `<strong>${escapeHtml(a.title)}</strong><br/>阅读：${fmtNum(a.totals.views)} · 完读：${fmtPct(a.totals.completionRate)} · 互动：${fmtNum(a.interactions)}`)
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
    box.innerHTML = `<div class="empty-state" style="padding:28px 12px">${t('暂无近 30 日流量主每日收益明细', 'No 30D daily ad revenue breakdown yet')}</div>`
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

  const step = Math.max(1, Math.ceil(daily.length / 7))
  const xLabels = daily.map((d, i) => {
    const isLast = i === daily.length - 1
    if (!isLast && (i % step !== 0 || (daily.length - 1 - i) < step)) return ''
    return `<text x="${cxOf(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${escapeHtml(String(d.date || '').slice(5))}</text>`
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
      showTooltip(evt, isEn()
        ? `<strong>${escapeHtml(d.date)}</strong><br/>Revenue: ¥${amt.toFixed(2)} · Impr.: ${fmtNum(exp)}<br/>Clicks: ${fmtNum(clk)} · eCPM: ¥${dayEcpm}`
        : `<strong>${escapeHtml(d.date)}</strong><br/>收益：¥${amt.toFixed(2)} · 曝光：${fmtNum(exp)}<br/>点击：${fmtNum(clk)} · eCPM：¥${dayEcpm}`)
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

  const isChannels = state.platform === 'wechat_channels'
  const isNote = state.platform === 'wechat_note'
  const itemUnit = isChannels ? t('视频', 'Video') : (isNote ? t('贴图', 'Note') : t('文章', 'Article'))
  const viewUnit = isChannels ? t('播放', 'Plays') : t('阅读', 'Views')
  if (titleEl) {
    titleEl.textContent = isChannels
      ? t('视频播放与互动趋势', 'Video Plays & Engagement Trend')
      : (isNote ? t('贴图阅读与互动趋势', 'Note Views & Engagement Trend') : t('文章阅读与互动趋势', 'Article Views & Engagement Trend'))
  }
  if (badge) {
    badge.textContent = `${fmtNum(totalV)} ${viewUnit}`
    badge.className = 'badge badge-wechat'
  }
  if (meta) {
    meta.textContent = series.length > 0
      ? (isEn()
          ? `By publish date (last ${series.length} publishing days · Bars: ${viewUnit.toLowerCase()} / Line: eng.)`
          : `按${itemUnit}发布日统计（最近 ${series.length} 个发布日 · 柱状${viewUnit} / 折线互动）`)
      : (isEn()
          ? `No publishing days with ${viewUnit.toLowerCase()} in this range`
          : `当前时间范围内暂无有${viewUnit}数据的发布日`)
  }

  if (series.length === 0) {
    const emptyTrend = isChannels
      ? t('当前时间范围内暂无视频播放趋势', 'No video play trend in this range')
      : (isNote
          ? t('当前时间范围内暂无贴图阅读趋势', 'No image note trend in this range')
          : t('当前时间范围内暂无可读文章趋势', 'No article trend data in this range'))
    box.innerHTML = `<div class="empty-state" style="padding:28px 12px">${emptyTrend}</div>`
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
  const step = Math.max(1, Math.ceil(series.length / 7))
  const xLabels = series.map((d, i) => {
    const isLast = i === series.length - 1
    if (!isLast && (i % step !== 0 || (series.length - 1 - i) < step)) return ''
    return `<text x="${cxOf(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${escapeHtml(String(d.date || '').slice(5))}</text>`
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
      showTooltip(evt, isEn()
        ? `<strong>${escapeHtml(d.date)}</strong> (${d.count} posts)<br/>Views: ${fmtNum(d.views)} · Eng.: ${fmtNum(d.interactions)}`
        : `<strong>${escapeHtml(d.date)}</strong>（发文 ${d.count} 篇）<br/>阅读：${fmtNum(d.views)} · 互动：${fmtNum(d.interactions)}`)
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
    $('#revenueCardTitle').textContent = t('流量主收益与曝光（近 30 日）', 'Ad Revenue & Exposure (30D)')
    const badge = $('#revenueBadge')
    const meta = $('#revenueMeta')
    if (revenue) {
      badge.textContent = `¥${Number(revenue.total30d || 0).toFixed(2)}`
      badge.className = `badge ${revenue.enabled ? 'badge-wechat' : 'badge-muted'} sensitive`
      const parts = []
      if (revenue.exposureCount > 0) parts.push(`${t('曝光', 'Impr.')} ${fmtNum(revenue.exposureCount)}`)
      if (revenue.clickCount > 0 || revenue.exposureCount > 0) parts.push(`${t('点击', 'Clicks')} ${fmtNum(revenue.clickCount || 0)}`)
      if (revenue.ecpm > 0) parts.push(`eCPM ¥${Number(revenue.ecpm).toFixed(2)}`)
      meta.textContent = parts.length > 0
        ? `${t('微信流量主', 'WeChat Ads')} · ${parts.join(' · ')}`
        : (revenue.note || t('按平台原生流量主接口拉取', 'Synced from native creator monetization API'))
    }
    else {
      badge.textContent = '¥0.00'
      badge.className = 'badge badge-muted sensitive'
      meta.textContent = t('按平台原生流量主接口拉取', 'Synced from native creator monetization API')
    }
    renderRevenueChart(revenue)
    return
  }

  renderWechatTrendChart(scoped)
}

// 2b. X Engagement & Conversion Breakdown (renders inside #revenueChart when platform === 'x')
function renderXBreakdownChart(scoped) {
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
    badge.textContent = isEn() ? `Bookmark ${bmRate}%` : `书签率 ${bmRate}%`
    badge.className = 'badge badge-x'
  }
  if (meta) {
    meta.textContent = hasDeep
      ? t('公开互动 + 作者后台深度转化（展开 / 主页 / 外链 / 涨粉）', 'Public engagement + Creator Analytics conversion (Expands / Profile / URL / Follows)')
      : t('公开互动结构占比（相对当前范围总曝光）', 'Public engagement breakdown vs. total impressions')
  }

  if (list.length === 0 || totalImps === 0) {
    box.innerHTML = `<div class="empty-state" style="padding:28px 12px">${t('暂无 𝕏 帖子数据，请通过扩展同步', 'No 𝕏 post data yet — sync via extension')}</div>`
    return
  }

  const rows = [
    { label: t('详情展开', 'Detail Expands'), count: expands, color: '#0ea5e9', show: hasDeep },
    { label: t('点赞', 'Likes'), count: likes, color: 'var(--accent)', show: true },
    { label: t('书签收藏', 'Bookmarks'), count: bookmarks, color: 'var(--primary)', show: true },
    { label: t('讨论回复', 'Replies'), count: comments, color: '#8b5cf6', show: true },
    { label: t('转发 + 引用', 'Reposts & Quotes'), count: shares, color: '#f59e0b', show: true },
    { label: t('主页访问', 'Profile Visits'), count: visits, color: '#ec4899', show: hasDeep },
    { label: t('外链点击', 'Link Clicks'), count: clicks, color: '#14b8a6', show: hasDeep },
    { label: t('看帖涨粉', 'New Follows'), count: follows, color: '#22c55e', show: hasDeep },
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

const RADAR_EN_LABELS = {
  reach: 'Reach',
  bookmark: 'Bookmarks',
  reply: 'Replies',
  share: 'Shares',
  expand: 'Expands',
  completion: 'Completion',
  interaction: 'Engagement',
  growth: 'Growth',
}

function getRadarLabel(item) {
  return isEn() ? (RADAR_EN_LABELS[item.key] || item.label) : item.label
}

function getRadarRaw(item) {
  const s = String(item.raw || '')
  return isEn() ? s.replace(/\s*均[曝读]/, ' avg') : s
}

// 3. Radar Chart (SVG)
function renderRadarChart(radar) {
  const box = $('#radarChart')
  if (!radar || radar.length === 0) {
    box.innerHTML = `<div class="empty-state">${t('暂无雷达数据', 'No radar metrics yet')}</div>`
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
      <text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${escapeHtml(getRadarLabel(item))}</text>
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
      const lbl = getRadarLabel(item)
      const raw = getRadarRaw(item)
      showTooltip(evt, isEn()
        ? `<strong>${escapeHtml(lbl)}</strong>: ${item.value}/100 (${escapeHtml(raw)})`
        : `<strong>${escapeHtml(lbl)}</strong>：${item.value} 分 (${escapeHtml(raw)})`)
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
    const emptyRank = state.platform === 'wechat_channels'
      ? t('当前时间范围内暂无播放排行数据', 'No play ranking data in this range')
      : t('当前时间范围内暂无阅读排行数据', 'No ranking data in this range')
    box.innerHTML = `<div class="empty-state">${emptyRank}</div>`
    return
  }

  const W = 620
  const rowH = 34
  const H = top.length * rowH + 14
  const labelW = 195
  const rightPad = 62
  const barMaxW = W - labelW - rightPad
  const maxV = Math.max(...top.map(a => a.totals.views), 1)
  const maxChars = isEn() ? 24 : 14

  const rows = top.map((a, idx) => {
    const y = 8 + idx * rowH
    const bw = Math.max(4, (a.totals.views / maxV) * barMaxW)
    const shortTitle = a.title.length > maxChars ? `${a.title.slice(0, maxChars)}…` : a.title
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
        showTooltip(evt, isEn()
          ? `<strong>${escapeHtml(a.title)}</strong><br/>Impr.: ${fmtNum(a.totals.views)} · Bookmarks: ${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%) · Replies: ${fmtNum(a.totals.comments)}`
          : `<strong>${escapeHtml(a.title)}</strong><br/>曝光：${fmtNum(a.totals.views)} · 书签：${fmtNum(a.totals.bookmarks || 0)} (${bRate.toFixed(2)}%) · 回复：${fmtNum(a.totals.comments)}`)
      }
      else {
        showTooltip(evt, isEn()
          ? `<strong>${escapeHtml(a.title)}</strong><br/>Views: ${fmtNum(a.totals.views)} · Eng.: ${fmtNum(a.interactions)} · Completion: ${fmtPct(a.totals.completionRate)}`
          : `<strong>${escapeHtml(a.title)}</strong><br/>阅读：${fmtNum(a.totals.views)} · 互动：${fmtNum(a.interactions)} · 完读：${fmtPct(a.totals.completionRate)}`)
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
    box.innerHTML = `<div class="empty-state">${isEn()
      ? `After 2+ days of snapshots, recent ${state.platform === 'x' ? 'impression' : 'view'} movers &amp; long-tail resurfaces will appear here`
      : `积累两天以上同步快照后，将自动展示近期${state.platform === 'x' ? '曝光起量与长尾' : '阅读起量与长尾翻红'}内容`}</div>`
    return
  }

  const baseShort = String(deltas.baselineDay).slice(5)
  const bySlug = new Map((allArticles || []).map(a => [a.slug, a]))
  box.innerHTML = movers.map((m, idx) => `
    <div class="mover-row" data-idx="${idx}">
      <div class="mover-main">
        <div class="mover-title">${escapeHtml(m.title)}</div>
        <div class="mover-sub">${isEn()
          ? `Published ${escapeHtml(m.publishedAt || '—')} · Total ${state.platform === 'x' ? 'impr.' : 'views'} ${fmtNum(m.views)} · vs ${escapeHtml(baseShort)}`
          : `发布于 ${escapeHtml(m.publishedAt || '—')} · 当前${state.platform === 'x' ? '曝光' : '总读'} ${fmtNum(m.views)} · 对比 ${escapeHtml(baseShort)}`}</div>
      </div>
      <div class="mover-right">
        ${m.isLongTail ? `<span class="badge badge-${state.platform === 'x' ? 'x' : 'wechat'}">${t('长尾', 'Long-tail')} +${fmtNum(m.viewsDelta)}</span>` : `<span class="delta-badge">+${fmtNum(m.viewsDelta)}</span>`}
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
  const unit = state.platform === 'x' ? t('曝光', 'impression') : t('阅读', 'view')
  if (state.rankTab === 'movers') {
    const base = state.data?.deltas?.baselineDay
    titleEl.textContent = state.platform === 'x' ? t('近期起量帖子', 'Recent Movers') : t('近期起量文章', 'Recent Movers')
    descEl.textContent = isEn()
      ? (base ? `True ${unit} gain vs ${base} · Posts >7D marked "Long-tail"` : `Cross-day ${unit} deltas from local snapshots`)
      : (base ? `对比 ${base} 的真实${unit}增量 · 发布超 7 天标注为「长尾」` : `按跨日同步快照自动捕捉${unit}增量`)
  }
  else {
    titleEl.textContent = state.platform === 'x' ? t('单帖曝光排行', 'Top Posts') : t('单篇阅读排行', 'Top Articles')
    descEl.textContent = t('当前时间范围内 Top 7 · 点击条目查看详情', 'Top 7 in selected range · Click row for details')
  }
}

function renderSyncLogs(logs) {
  const box = $('#syncLogs')
  if (!logs || logs.length === 0) {
    box.innerHTML = `<div class="empty-state" style="padding:18px 8px">${t('暂无同步记录', 'No sync logs yet')}</div>`
    return
  }
  const sourceLabel = {
    extension: t('插件手动', 'Extension'),
    schedule: t('定时拉取', 'Scheduled'),
    manual: t('手动录入', 'Manual'),
    demo: t('示例数据', 'Demo'),
  }
  box.innerHTML = logs.map(log => `
    <div class="sync-log-item">
      <div class="sync-log-left">
        <span class="badge badge-${escapeHtml(String(log.platform || ''))}">${escapeHtml(getPlatformName(log.platform))}</span>
        <span>${escapeHtml(sourceLabel[log.source] || String(log.source || ''))} · <strong>${escapeHtml(String(Number(log.accepted || 0)))}</strong> ${t('篇', 'items')}</span>
      </div>
      <span style="color:var(--text-muted)">${escapeHtml(fmtTime(log.capturedAt))}</span>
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
    return `<div class="empty-state" style="padding:18px 8px;font-size:12px">${t('暂无同步快照记录', 'No snapshot history yet')}</div>`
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
        <text x="${cx}" y="${cy - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${fmtNum(p.views)} ${t('读（首日基准）', 'views (Day 1 baseline)')}</text>
        <text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(label)} · ${t('下次同步自动连线', 'Next sync plots curve')}</text>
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
        label: isEn()
          ? `Impressions (Avg ${fmtNum(Math.round(avgViews))} · Med ${fmtNum(Math.round(medViews))})`
          : `曝光量（均值 ${fmtNum(Math.round(avgViews))} · 中位 ${fmtNum(Math.round(medViews))}）`,
        text: avgViews > 0 ? `${viewRatio.toFixed(2)}x` : '—',
        cls: viewRatio >= 1 ? 'compare-pos' : 'compare-neg',
      },
      {
        label: isEn()
          ? `Bookmark Rate (Avg ${(avgBookmarkRate * 100).toFixed(2)}%)`
          : `书签率（均值 ${(avgBookmarkRate * 100).toFixed(2)}%）`,
        text: bDiff !== null ? `${bDiff >= 0 ? '+' : ''}${bDiff.toFixed(2)} pp` : `${(bRate * 100).toFixed(2)}%`,
        cls: bDiff === null ? 'compare-neu' : (bDiff >= 0 ? 'compare-pos' : 'compare-neg'),
      },
      {
        label: isEn()
          ? `Eng. Rate (Avg ${(avgInter * 100).toFixed(2)}%)`
          : `互动率（均值 ${(avgInter * 100).toFixed(2)}%）`,
        text: interDiff !== null ? `${interDiff >= 0 ? '+' : ''}${interDiff.toFixed(2)} pp` : '—',
        cls: interDiff === null ? 'compare-neu' : (interDiff >= 0 ? 'compare-pos' : 'compare-neg'),
      },
    ]

    const hasDeep = article.totals.detailExpands > 0 || article.totals.profileVisits > 0 || article.totals.urlClicks > 0 || article.totals.followers > 0
    const deepPills = hasDeep
      ? `
        <span class="inline-stat-pill">${t('详情展开', 'Expands')}<strong>${fmtNum(article.totals.detailExpands || 0)}</strong></span>
        <span class="inline-stat-pill">${t('主页访问', 'Profile')}<strong>${fmtNum(article.totals.profileVisits || 0)}</strong></span>
        <span class="inline-stat-pill">${t('外链点击', 'Clicks')}<strong>${fmtNum(article.totals.urlClicks || 0)}</strong></span>
        <span class="inline-stat-pill">${t('看帖涨粉', 'Follows')}<strong>${fmtNum(article.totals.followers || 0)}</strong></span>
      `
      : `
        <span class="inline-stat-pill">${t('转帖', 'Reposts')}<strong>${fmtNum(article.totals.reposts || 0)}</strong></span>
        <span class="inline-stat-pill">${t('引用', 'Quotes')}<strong>${fmtNum(article.totals.quotes || 0)}</strong></span>
        <span class="inline-stat-pill">${t('书签率', 'BM Rate')}<strong>${article.totals.views ? `${(bRate * 100).toFixed(2)}%` : '—'}</strong></span>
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
              <div class="sub-label" style="margin-bottom:0">${t('单帖曝光走势（按同步日快照）', 'Post Impression History (Daily Snapshots)')}</div>
              <div class="drawer-history-box">${buildHistorySvg(article.history)}</div>
            </div>
            <div class="inline-col">
              <div class="sub-label-row">
                <span class="sub-label">${t('本地实验备注（仅自己可见）', 'Local Experiment Note (Private)')}</span>
                <span class="note-status inline-note-status"></span>
              </div>
              <textarea class="input note-textarea inline-note-input" rows="3" placeholder="${t('记录 Hook / 配图 / 发布时间实验备注...', 'Log hook, media, or timing experiment notes...')}">${escapeHtml(article.note || '')}</textarea>
              <div class="inline-actions">
                ${url ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${t('打开原帖 ↗', 'Open Post ↗')}</a>` : '<span></span>'}
                <button type="button" class="btn btn-xs btn-ghost inline-save-note">${t('保存备注', 'Save Note')}</button>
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
      label: isEn() ? `Views (Avg ${fmtNum(Math.round(avgViews))})` : `阅读量（均值 ${fmtNum(Math.round(avgViews))}）`,
      text: avgViews > 0 ? `${viewRatio.toFixed(2)}x` : '—',
      cls: viewRatio >= 1 ? 'compare-pos' : 'compare-neg',
    },
    {
      label: isEn() ? `Completion (Avg ${fmtPct(avgComp)})` : `完读率（均值 ${fmtPct(avgComp)}）`,
      text: compDiff !== null ? `${compDiff >= 0 ? '+' : ''}${compDiff.toFixed(1)} pp` : '—',
      cls: compDiff === null ? 'compare-neu' : (compDiff >= 0 ? 'compare-pos' : 'compare-neg'),
    },
    {
      label: isEn() ? `Eng. Rate (Avg ${fmtPct(avgInter)})` : `互动率（均值 ${fmtPct(avgInter)}）`,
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
              <span class="inline-stat-pill">${t('读后涨粉', 'New Followers')}<strong>${fmtNum(article.totals.followers)}</strong></span>
              <span class="inline-stat-pill">${t('转发率', 'Share Rate')}<strong>${article.totals.views ? fmtPct(shareRate) : '—'}</strong></span>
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
            <div class="sub-label" style="margin-bottom:0">${t('单篇阅读走势（按同步日快照）', 'Article View History (Daily Snapshots)')}</div>
            <div class="drawer-history-box">${buildHistorySvg(article.history)}</div>
          </div>
          <div class="inline-col">
            <div class="sub-label-row">
              <span class="sub-label">${t('本地备注（仅自己可见）', 'Local Note (Private)')}</span>
              <span class="note-status inline-note-status"></span>
            </div>
            <textarea class="input note-textarea inline-note-input" rows="3" placeholder="${t('记录客观动作，例如：12-14 修改了标题 / 更换封面...', 'Log objective changes, e.g. 12-14 updated headline...')}">${escapeHtml(article.note || '')}</textarea>
            <div class="inline-actions">
              ${url ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${t('打开原文 ↗', 'Open Article ↗')}</a>` : '<span></span>'}
              <button type="button" class="btn btn-xs btn-ghost inline-save-note">${t('保存备注', 'Save Note')}</button>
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
    if (isEn()) {
      const zeroNote = state.hideZero && hiddenZeroCount > 0 ? ` (${hiddenZeroCount} zero-${isX ? 'impr.' : 'view'} hidden)` : ''
      summaryEl.textContent = `${rows.length} / ${allList.length} ${isX ? 'posts' : 'articles'}${zeroNote} · Click header to sort · Click row to expand`
    }
    else {
      summaryEl.textContent = `共 ${rows.length} / ${allList.length} ${isX ? '条' : '篇'}${state.hideZero && hiddenZeroCount > 0 ? `（已隐藏 ${hiddenZeroCount} 条 0 ${isX ? '曝光' : '阅读'}记录）` : ''} · 点击表头排序 · 点击行原地展开详情`
    }
  }

  if (pagerEl) {
    pagerEl.classList.toggle('hidden', totalRows === 0)
    if (totalRows > 0) {
      const from = startIdx + 1
      const to = startIdx + pageRows.length
      $('#paginationInfo').textContent = isEn()
        ? `${from}–${to} of ${totalRows}`
        : `第 ${from}-${to} ${isX ? '条' : '篇'}，共 ${totalRows} ${isX ? '条' : '篇'}`
      $('#pageIndicator').textContent = `${state.page} / ${totalPages}`
      $('#btnPrevPage').disabled = state.page <= 1
      $('#btnNextPage').disabled = state.page >= totalPages
    }
  }

  if (pageRows.length === 0) {
    const isChannels = state.platform === 'wechat_channels'
    const isNote = state.platform === 'wechat_note'
    const emptyMsg = isEn()
      ? (isX
          ? 'No matching posts (sync 𝕏 data via the browser extension first)'
          : (isChannels
              ? 'No matching videos (switch range or uncheck "Hide 0 plays")'
              : (isNote
                  ? 'No matching image notes (switch range or uncheck "Hide 0 views")'
                  : 'No matching articles (switch range or uncheck "Hide 0 views")')))
      : (isX
          ? '没有匹配的帖子（请先通过浏览器扩展同步 X 数据）'
          : (isChannels
              ? '没有匹配的视频（可切换时间范围或取消勾选「隐藏 0 播放」）'
              : (isNote
                  ? '没有匹配的贴图（可切换时间范围或取消勾选「隐藏 0 阅读」）'
                  : '没有匹配的文章（可切换时间范围或取消勾选「隐藏 0 阅读」）')))
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">${emptyMsg}</td></tr>`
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
      const ptBadge = `<span class="badge badge-x">${escapeHtml(getPostTypeLabel(pt))}</span>`
      const chips = `${a.hasMedia ? `<span class="tag-chip">${t('图', 'Media')}</span>` : ''}${a.hasLink ? `<span class="tag-chip">${t('链', 'Link')}</span>` : ''}`
      const charCount = a.fullText ? a.fullText.length : 0
      const metaParts = [a.authorHandle || '@x', isEn() ? `${charCount} chars` : `${charCount} 字`]
      if (a.totals.detailExpands > 0) metaParts.push(`${t('展开', 'Expands')} ${fmtNum(a.totals.detailExpands)}`)
      const bRate = a.totals.views > 0 ? (a.totals.bookmarks || 0) / a.totals.views : 0
      return `
        <tr class="article-row${isExpanded ? ' expanded' : ''}" data-row-idx="${idx}" data-slug="${escapeHtml(a.slug)}">
          <td>
            <div class="article-title"><span class="row-chevron">▸</span>${escapeHtml(a.title)}${chips}${a.note ? `<span class="note-dot" title="${t('有本地备注', 'Has local note')}"></span>` : ''}</div>
            <div class="article-meta" style="padding-left:18px">${escapeHtml(metaParts.join(' · '))}</div>
          </td>
          <td><div class="platform-badges">${ptBadge}</div></td>
          <td style="color:var(--text-muted);white-space:nowrap;font-variant-numeric:tabular-nums">${escapeHtml(publishedAt)}</td>
          <td class="num"><strong>${fmtNum(a.totals.views)}</strong></td>
          <td class="num">${fmtNum(a.totals.likes)}</td>
          <td class="num">${fmtNum(a.totals.bookmarks || 0)}</td>
          <td class="num">${fmtNum(a.totals.comments)} / ${fmtNum(a.totals.shares)}</td>
          <td class="num" title="${t('书签率', 'Bookmark Rate')} ${(bRate * 100).toFixed(2)}%">${a.totals.views ? fmtPct(a.interactionRate) : '—'}</td>
          <td style="color:var(--text-muted);white-space:nowrap">${lastSync}</td>
        </tr>
        ${isExpanded ? buildInlineDrawerHtml(a) : ''}
      `
    }

    const badges = pKeys.length
      ? pKeys.map(p => `<span class="badge badge-${p}">${escapeHtml(getPlatformName(p))}</span>`).join('')
      : `<span class="badge badge-muted">${t('未同步', 'Unsynced')}</span>`
    const meta = a.isLocal
      ? (isEn() ? `Local draft · ${a.wordCount} words · ${a.imageCount} imgs` : `本地稿件 · ${a.wordCount} 字 · ${a.imageCount} 图`)
      : t('平台抓取（未绑定本地稿件）', 'Synced from platform')

    return `
      <tr class="article-row${isExpanded ? ' expanded' : ''}" data-row-idx="${idx}" data-slug="${escapeHtml(a.slug)}">
        <td>
          <div class="article-title"><span class="row-chevron">▸</span>${escapeHtml(a.title)}${a.note ? `<span class="note-dot" title="${t('有本地备注', 'Has local note')}"></span>` : ''}</div>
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
    if (saveBtn && art && source.saveNote) {
      saveBtn.addEventListener('click', async (e) => {
        e.stopPropagation()
        const note = textarea.value.trim()
        statusEl.textContent = t('保存中...', 'Saving...')
        try {
          await source.saveNote({ articleSlug: art.slug, note })
          art.note = note
          statusEl.textContent = t('已保存到本地', 'Saved locally')
          const titleEl = tbody.querySelector(`tr.article-row[data-slug="${CSS.escape(art.slug)}"] .article-title`)
          if (titleEl) {
            const existingDot = titleEl.querySelector('.note-dot')
            if (note && !existingDot) titleEl.insertAdjacentHTML('beforeend', `<span class="note-dot" title="${t('有本地备注', 'Has local note')}"></span>`)
            if (!note && existingDot) existingDot.remove()
          }
        }
        catch {
          statusEl.textContent = t('保存失败', 'Save failed')
        }
      })
    }
  }
}

const GENDER_EN = { 男: 'Male', 女: 'Female', 未知: 'Unknown' }
const AGE_EN = {
  '18岁以下': '<18',
  '18岁到25岁': '18–25',
  '26岁到35岁': '26–35',
  '36岁到45岁': '36–45',
  '46岁到60岁': '46–60',
  '60岁以上': '60+',
  未知: 'Unknown',
}

function renderDistBars(container, list, color = 'var(--primary)', labelMap = null) {
  if (!list || list.length === 0) {
    container.innerHTML = `<div class="empty-state" style="padding:18px 8px">${t('暂无画像数据，通过插件同步即可拉取', 'No audience data yet — sync via extension')}</div>`
    return
  }
  const maxR = Math.max(...list.map(i => i.ratio || 0), 0.01)
  container.innerHTML = `<div class="dist-list">${list.map((item) => {
    const lbl = isEn() && labelMap ? (labelMap[item.label] || item.label) : item.label
    return `
    <div class="dist-row">
      <span>${escapeHtml(lbl)}</span>
      <div class="dist-track"><div class="dist-fill" style="width:${Math.max(4, (item.ratio / maxR) * 100)}%;background:${color}"></div></div>
      <span class="dist-val">${(item.ratio * 100).toFixed(1)}%</span>
    </div>
  `
  }).join('')}</div>`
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
      ? `${t('粉丝', 'Followers')} ${fmtNum(totalF)}${netF ? ` (${netF > 0 ? '+' : ''}${netF})` : ''}`
      : `${t('近30日净增', '30D Net')} ${netF}`
    personaMeta.textContent = isEn()
      ? `Synced at ${fmtTime(audience.capturedAt)}`
      : `画像同步于 ${fmtTime(audience.capturedAt)}`

    if (audience.genders && audience.genders.length > 0) {
      const colors = { 男: '#3b82f6', 女: '#ec4899', 未知: '#94a3b8' }
      const segs = audience.genders.map(g =>
        `<div style="width:${(g.ratio * 100).toFixed(1)}%;background:${colors[g.label] || 'var(--primary)'}"></div>`,
      ).join('')
      const legends = audience.genders.map(g =>
        `<span class="legend-item"><i class="dot" style="background:${colors[g.label] || 'var(--primary)'}"></i>${escapeHtml(isEn() ? (GENDER_EN[g.label] || g.label) : g.label)} ${(g.ratio * 100).toFixed(1)}% (${fmtNum(g.count)})</span>`,
      ).join('')
      genderEl.innerHTML = `<div class="gender-bar">${segs}</div><div class="gender-legend">${legends}</div>`
    }
    else {
      genderEl.innerHTML = `<div class="empty-state" style="padding:12px 0">${t('暂无性别分布数据', 'No gender distribution data')}</div>`
    }

    renderDistBars(ageEl, audience.ages, 'var(--accent)', AGE_EN)
    renderDistBars(provEl, audience.provinces, 'var(--primary)')
  }
  else {
    followerBadge.textContent = t('粉丝 —', 'Followers —')
    personaMeta.textContent = t('同步平台用户属性后自动展示', 'Shown automatically after syncing audience stats')
    genderEl.innerHTML = `<div class="empty-state" style="padding:12px 0">${t('暂无性别分布数据', 'No gender distribution data')}</div>`
    renderDistBars(ageEl, [])
    renderDistBars(provEl, [])
  }

  if (revenue) {
    revenueBadge.textContent = `¥${Number(revenue.total30d || 0).toFixed(2)}`
    revenueBadge.className = revenue.enabled ? 'badge badge-wechat' : 'badge badge-muted'
    const parts = []
    if (revenue.exposureCount > 0) parts.push(`${t('曝光', 'Impr.')} ${fmtNum(revenue.exposureCount)}`)
    if (revenue.clickCount > 0 || revenue.exposureCount > 0) parts.push(`${t('点击', 'Clicks')} ${fmtNum(revenue.clickCount || 0)}`)
    if (revenue.ecpm > 0) parts.push(`eCPM ¥${Number(revenue.ecpm).toFixed(2)}`)
    revenueMeta.textContent = parts.length > 0
      ? `${t('微信流量主', 'WeChat Ads')} · ${parts.join(' · ')}`
      : (revenue.note || t('按平台原生流量主接口拉取', 'Synced from native creator monetization API'))
  }
  else {
    revenueBadge.textContent = '¥0.00'
    revenueBadge.className = 'badge badge-muted'
    revenueMeta.textContent = t('按平台原生流量主接口拉取', 'Synced from native creator monetization API')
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
        label: isEn()
          ? `${getPostTypeLabel(k)} (${st.count} · avg ${fmtNum(Math.round(st.views / st.count))})`
          : `${getPostTypeLabel(k)} (${st.count} · 均曝 ${fmtNum(Math.round(st.views / st.count))})`,
        ratio: st.count / total,
      }
    })
  renderDistBars(box, list, 'var(--primary)')
  if (!list.length) {
    box.innerHTML = `<div class="empty-state" style="padding:18px 8px">${t('暂无 𝕏 形态分布数据', 'No 𝕏 format breakdown data')}</div>`
  }
}

function applyPlatformChrome() {
  const p = state.platform
  const isOverview = p === 'overview'
  const isNote = p === 'wechat_note'
  const isChannels = p === 'wechat_channels'
  const isWechatFamily = p === 'wechat' || isNote || isChannels
  $('#syncScope').classList.toggle('hidden', !isOverview || !state.hasXAccess)
  if (!isOverview) $('#includeX').checked = false
  const isX = p === 'x'

  $('#platformTabs')?.querySelectorAll('.tab').forEach(el => {
    const target = el.dataset.platform
    el.classList.toggle('active', target === 'wechat' ? isWechatFamily : target === p)
  })
  $('#wechatSubTabs')?.classList.toggle('hidden', !isWechatFamily)
  $('#wechatSubTabs')?.querySelectorAll('.sub-tab[data-subplatform]').forEach(el => {
    el.classList.toggle('active', el.dataset.subplatform === p)
  })
  $('#overviewSection')?.classList.toggle('hidden', !isOverview)
  $('#mainDashboard')?.classList.toggle('hidden', isOverview)
  $('#rangeTabs')?.classList.toggle('hidden', isOverview)
  $('#postTypeFilter')?.classList.toggle('hidden', !isX)
  $('#trendTabs')?.classList.toggle('hidden', isX || isNote || isChannels)

  const linkEl = $('#btnPlatformLink')
  if (linkEl) {
    linkEl.href = isX
      ? 'https://x.com/i/account_analytics/content'
      : (isChannels ? 'https://channels.weixin.qq.com/platform' : 'https://mp.weixin.qq.com/')
    linkEl.textContent = isX
      ? t('𝕏 后台', '𝕏 Studio')
      : (isChannels ? t('视频号后台', 'Channels') : t('公众号后台', 'WeChat MP'))
  }

  if (isOverview) return

  $('#kpiRevenueValue')?.classList.toggle('sensitive', !isX && !isNote && !isChannels)
  $('#kpiRevenueSub')?.classList.toggle('sensitive', !isX && !isNote && !isChannels)
  $('#kpiRevDelta')?.classList.toggle('sensitive', !isX && !isNote && !isChannels)
  if (isX || isNote || isChannels) {
    $('#revenueBadge')?.classList.remove('sensitive')
    $('#revenueChart')?.classList.remove('sensitive')
  }

  $('#kpiLabelViews').textContent = isX
    ? t('总曝光量', 'Impressions')
    : (isChannels ? t('总播放量', 'Total Plays') : t('总阅读量', 'Total Views'))
  $('#kpiLabelInter').textContent = isX
    ? t('书签收藏', 'Bookmarks')
    : (isNote ? t('贴图互动', 'Note Interactions') : (isChannels ? t('视频互动', 'Interactions') : t('总互动量', 'Interactions')))
  $('#kpiLabelComp').textContent = isX || isNote
    ? t('平均互动率', 'Avg Eng. Rate')
    : (isChannels ? t('平均完播率', 'Avg Finish Rate') : t('平均完读率', 'Avg Completion'))
  $('#kpiLabelFollowers').textContent = isNote ? t('带来涨粉', 'New Followers') : t('粉丝总数', 'Followers')
  const fixedScope = document.querySelector('#kpiLabelFollowers')?.closest('.kpi-head')?.querySelector('.kpi-scope-fixed')
  if (fixedScope) fixedScope.textContent = isNote ? t('贴图汇总', 'Notes') : (isChannels ? t('视频号大盘', 'Channels') : t('账号大盘', 'Account'))
  $('#quadrantTitle').textContent = isX
    ? t('曝光 × 书签/互动分布', 'Impressions × Engagement Matrix')
    : (isChannels
        ? t('播放 × 完播/互动分布', 'Plays × Retention / Eng. Matrix')
        : (isNote ? t('阅读 × 互动率分布', 'Views × Engagement Matrix') : t('阅读 × 完读率分布', 'Views × Completion Matrix')))
  $('#quadrantLegendPrimary').innerHTML = `<i class="dot dot-primary"></i>${isX
    ? t('高曝光 · 高书签', 'High Impr. · High Bookmark')
    : (isChannels
        ? t('高播放 · 高互动', 'High Plays · High Eng.')
        : (isNote ? t('高阅读 · 高互动', 'High Views · High Eng.') : t('高阅读 · 高完读', 'High Views · High Completion')))}`
  $('#quadrantLegendOther').innerHTML = `<i class="dot dot-accent"></i>${isX
    ? t('其他帖子', 'Other Posts')
    : (isChannels ? t('其他视频', 'Other Videos') : (isNote ? t('其他贴图', 'Other Notes') : t('其他文章', 'Other Articles')))}`
  $('#revenueCardTitle').textContent = isX
    ? t('互动与转化漏斗', 'Engagement & Conversion Funnel')
    : (isChannels
        ? t('视频播放与互动趋势', 'Video Plays & Engagement Trend')
        : (isNote ? t('贴图阅读与互动趋势', 'Note Views & Engagement Trend') : t('流量主收益与曝光（近 30 日）', 'Ad Revenue & Exposure (30D)')))
  $('#insightCardTitle').textContent = isX
    ? t('发帖形态 & 维度雷达', 'Post Format & Dimension Radar')
    : (isChannels ? t('观众画像 & 视频雷达', 'Audience & Video Radar') : t('读者画像 & 维度概览', 'Audience & Dimension Radar'))
  $('#personaSub1') && ($('#personaSub1').textContent = t('性别分布', 'Gender'))
  $('#personaSub2') && ($('#personaSub2').textContent = t('年龄分布', 'Age Distribution'))

  const regionTabBtn = $('#insightTabs')?.querySelector('[data-tab="region"]')
  const demoTabBtn = $('#insightTabs')?.querySelector('[data-tab="demo"]')
  if (regionTabBtn) regionTabBtn.classList.toggle('hidden', isX)
  if (demoTabBtn) demoTabBtn.textContent = isX ? t('形态分布', 'Formats') : t('性别/年龄', 'Audience')
  if (isX && state.insightTab === 'region') {
    applyInsightTab('demo')
  }

  $('#personaBody')?.classList.toggle('hidden', isX)
  $('#xFormatChart')?.classList.toggle('hidden', !isX)

  $('#tableTitle').textContent = isX
    ? t('推文数据明细', 'Post Metrics')
    : (isChannels ? t('视频数据明细', 'Video Metrics') : (isNote ? t('贴图数据明细', 'Note Metrics') : t('文章数据明细', 'Article Metrics')))
  $('#hideZeroLabel').textContent = isX
    ? t('隐藏 0 曝光', 'Hide 0 impr.')
    : (isChannels ? t('隐藏 0 播放', 'Hide 0 plays') : t('隐藏 0 阅读', 'Hide 0 views'))
  $('#searchInput').placeholder = isX
    ? t('搜索推文 Hook 或正文...', 'Search hooks or post text...')
    : (isChannels
        ? t('搜索视频标题或描述...', 'Search video titles or captions...')
        : (isNote ? t('搜索贴图标题或文案...', 'Search note titles or captions...') : t('搜索文章标题...', 'Search article titles...')))
  $('#thTitle').textContent = isX
    ? t('推文 Hook', 'Post Hook')
    : (isChannels ? t('视频标题', 'Video Title') : (isNote ? t('贴图标题', 'Note Title') : t('文章标题', 'Article Title')))
  $('#thPlatform').textContent = isX ? t('形态', 'Type') : t('平台', 'Platform')
  $('#thViews').textContent = isX ? t('曝光', 'Impressions') : (isChannels ? t('播放量', 'Plays') : t('阅读量', 'Views'))
  $('#thLikes').textContent = t('点赞', 'Likes')
  $('#thShares').textContent = isX ? t('书签', 'Bookmarks') : t('转发', 'Shares')
  $('#thComp').textContent = isX
    ? t('回复 / 转', 'Replies / Shares')
    : (isChannels ? t('推荐', 'Recommend') : (isNote ? t('评论', 'Comments') : t('完读率', 'Completion')))
  $('#thInter').textContent = t('互动率', 'Eng. Rate')
  $('#thShares')?.closest('th')?.setAttribute('data-sort', isX ? 'bookmarks' : 'shares')
  $('#thComp')?.closest('th')?.setAttribute('data-sort', isX || isChannels ? 'bookmarks' : (isNote ? 'comments' : 'completionRate'))
}

function renderOverview() {
  const sec = $('#overviewSection')
  if (!sec) return
  const wx = state.overviewData.wechat
  const wxNote = state.overviewData.wechat_note
  const wxChannels = state.overviewData.wechat_channels
  const x = state.overviewData.x

  const wxArticles = (wx?.articles || []).filter(a => a.totals.views > 0)
  const wxViews = wxArticles.reduce((s, a) => s + a.totals.views, 0)
  const wxCompList = wxArticles.filter(a => a.totals.completionRate > 0)
  const wxAvgComp = wxCompList.length ? wxCompList.reduce((s, a) => s + a.totals.completionRate, 0) / wxCompList.length : 0
  const wxRev = Number(wx?.revenue?.total30d || 0)
  const wxFans = Number(wx?.audience?.totalFollowers || 0)
  const wxMovers = Array.isArray(wx?.deltas?.movers) ? wx.deltas.movers.slice(0, 4) : []

  const wxNotePosts = (wxNote?.articles || []).filter(a => a.totals.views > 0)
  const wxNoteViews = wxNotePosts.reduce((s, a) => s + a.totals.views, 0)
  const wxNoteInter = wxNotePosts.reduce((s, a) => s + Number(a.interactions || 0), 0)
  const wxNoteFollowers = wxNotePosts.reduce((s, a) => s + Number(a.totals.followers || 0), 0)
  const wxNoteAvgInter = wxNotePosts.length ? wxNotePosts.reduce((s, a) => s + a.interactionRate, 0) / wxNotePosts.length : 0
  const wxNoteMovers = Array.isArray(wxNote?.deltas?.movers) ? wxNote.deltas.movers.slice(0, 4) : []

  const chVideos = (wxChannels?.articles || []).filter(a => a.totals.views > 0)
  const chViews = chVideos.reduce((s, a) => s + a.totals.views, 0)
  const chInter = chVideos.reduce((s, a) => s + Number(a.interactions || 0), 0)
  const chFans = Number(wxChannels?.audience?.totalFollowers || 0)
  const chAvgInter = chVideos.length ? chVideos.reduce((s, a) => s + a.interactionRate, 0) / chVideos.length : 0
  const chMovers = Array.isArray(wxChannels?.deltas?.movers) ? wxChannels.deltas.movers.slice(0, 4) : []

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
    : `<div class="empty-state" style="padding:14px 8px">${t('积累两天快照后自动展示跨日增量', 'Cross-day deltas appear after 2+ snapshot days')}</div>`)

  sec.innerHTML = `
    <div class="overview-grid">
      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">${t('微信公众号', 'WeChat Official Account')}</h2>
            <p class="card-desc">${isEn() ? `Long-form depth & monetization · ${wxArticles.length} tracked articles` : `长文沉淀与变现口径 · 共 ${wxArticles.length} 篇有效文章`}</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="wechat">${t('进入看板 →', 'Open →')}</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('累计阅读', 'Total Views')}</div><div class="overview-mini-val">${fmtNum(wxViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('平均完读率', 'Avg Completion')}</div><div class="overview-mini-val">${fmtPct(wxAvgComp)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">${t('粉丝总数', 'Followers')}</div><div class="overview-mini-val">${fmtNum(wxFans)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">${t('近 30 日收益', '30D Revenue')}</div><div class="overview-mini-val">¥${wxRev.toFixed(2)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">${t('近期起量文章', 'Recent Article Movers')}</div>
          <div class="overview-mover-list">${moverListHtml(wxMovers, t('读', 'views'))}</div>
        </div>
      </article>

      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">${t('微信贴图号', 'WeChat Image Notes')}</h2>
            <p class="card-desc">${isEn() ? `Image posts · ${wxNotePosts.length} tracked` : `图片消息独立统计 · 共 ${wxNotePosts.length} 条贴图`}</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="wechat_note">${t('进入看板 →', 'Open →')}</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('累计阅读', 'Total Views')}</div><div class="overview-mini-val">${fmtNum(wxNoteViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('贴图互动', 'Interactions')}</div><div class="overview-mini-val">${fmtNum(wxNoteInter)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('平均互动率', 'Avg Eng. Rate')}</div><div class="overview-mini-val">${fmtPct(wxNoteAvgInter)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">${t('带来涨粉', 'New Followers')}</div><div class="overview-mini-val">${fmtNum(wxNoteFollowers)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">${wxNotePosts.length ? t('近期起量贴图', 'Recent Note Movers') : t('暂无数据', 'No Data Yet')}</div>
          ${wxNotePosts.length
            ? `<div class="overview-mover-list">${moverListHtml(wxNoteMovers, t('读', 'views'))}</div>`
            : `<div class="empty-state" style="padding:14px 8px">${t('暂无贴图内容，同步微信后台后自动归入此处', 'Image posts will appear here automatically after syncing WeChat MP')}</div>`}
        </div>
      </article>

      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">${t('微信视频号', 'WeChat Channels')}</h2>
            <p class="card-desc">${isEn() ? `Video plays & engagement · ${chVideos.length} tracked videos` : `短视频独立统计 · 共 ${chVideos.length} 条有效视频`}</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="wechat_channels">${t('进入看板 →', 'Open →')}</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('累计播放', 'Total Plays')}</div><div class="overview-mini-val">${fmtNum(chViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('视频互动', 'Interactions')}</div><div class="overview-mini-val">${fmtNum(chInter)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('平均互动率', 'Avg Eng. Rate')}</div><div class="overview-mini-val">${fmtPct(chAvgInter)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">${t('粉丝总数', 'Followers')}</div><div class="overview-mini-val">${fmtNum(chFans)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">${chVideos.length ? t('近期起量视频', 'Recent Video Movers') : t('暂无数据', 'No Data Yet')}</div>
          ${chVideos.length
            ? `<div class="overview-mover-list">${moverListHtml(chMovers, t('播', 'plays'))}</div>`
            : `<div class="empty-state" style="padding:14px 8px">${t('登录视频号助手后，切换到「视频号」点击立即同步即可接入', 'Sign in to WeChat Channels and click Sync Now in the Channels tab')}</div>`}
        </div>
      </article>

      <article class="card overview-card">
        <div class="overview-card-head">
          <div>
            <h2 class="card-title">𝕏 (Twitter)</h2>
            <p class="card-desc">${isEn() ? `Feed reach & bookmark retention · ${xPosts.length} tracked posts` : `信息流扩散与干货留存口径 · 共 ${xPosts.length} 条有效帖子`}</p>
          </div>
          <button class="btn btn-xs btn-ghost" data-go-platform="x">${t('进入看板 →', 'Open →')}</button>
        </div>
        <div class="overview-kpi-row">
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('累计曝光', 'Impressions')}</div><div class="overview-mini-val">${fmtNum(xViews)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('书签收藏', 'Bookmarks')}</div><div class="overview-mini-val">${fmtNum(xBookmarks)}</div></div>
          <div class="overview-mini-stat"><div class="overview-mini-label">${t('平均互动率', 'Avg Eng. Rate')}</div><div class="overview-mini-val">${fmtPct(xAvgInter)}</div></div>
          <div class="overview-mini-stat sensitive"><div class="overview-mini-label">${t('粉丝总数', 'Followers')}</div><div class="overview-mini-val">${fmtNum(xFans)}</div></div>
        </div>
        <div>
          <div class="sub-label" style="margin-bottom:6px">${xPosts.length ? t('近期起量帖子', 'Recent Post Movers') : t('同步说明', 'Sync Status')}</div>
          ${xPosts.length
            ? `<div class="overview-mover-list">${moverListHtml(xMovers, t('曝', 'impr.'))}</div>`
            : `<div class="empty-state" style="padding:14px 8px">${t('在扩展看板同步 𝕏 数据并开启本地镜像服务后自动展示', 'Sync 𝕏 data via the browser extension to populate')}</div>`}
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

    const rangeLabel = getRangeLabel('x', state.range)
    $('#kpiScopeViews').textContent = rangeLabel
    $('#kpiScopeInter').textContent = rangeLabel
    $('#kpiScopeComp').textContent = rangeLabel

    $('#kpiViews').textContent = fmtNum(totalViews)
    $('#kpiTracked').textContent = isEn()
      ? `${withViews.length} active · ${scoped.length} total posts`
      : `有效曝光 ${withViews.length} 条 · 共 ${scoped.length} 条`
    $('#kpiInteractions').textContent = fmtNum(totalBookmarks)
    $('#kpiShares').textContent = isEn()
      ? `Bookmark rate ${bmRate.toFixed(2)}% · High-intent saves`
      : `书签率 ${bmRate.toFixed(2)}% · 干货留存`
    $('#kpiCompletion').textContent = fmtPct(avgInter)
    $('#kpiCompletionSub').textContent = isEn()
      ? `${fmtNum(totalInteractions)} total engagements (likes/replies/reposts/BM)`
      : `总互动 ${fmtNum(totalInteractions)}（赞/评/转/书签）`

    const totalFans = Number(data.audience?.totalFollowers || 0)
    const following = Number(data.audience?.following || 0)
    const handle = data.audience?.handle || ''
    const verifiedTag = data.audience?.isBlueVerified ? t(' · 蓝标', ' · Verified') : ''
    const qParts = []
    if (data.audience?.verifiedFollowers > 0) {
      const vf = Number(data.audience.verifiedFollowers || 0)
      const vfPct = totalFans > 0 ? ` (${((vf / totalFans) * 100).toFixed(1)}%)` : ''
      qParts.push(`${t('蓝标粉', 'Verified')} ${fmtNum(vf)}${vfPct}`)
    }
    if (data.audience?.activeFollowers24h > 0) {
      const af = Number(data.audience.activeFollowers24h || 0)
      const afPct = totalFans > 0 ? ` (${((af / totalFans) * 100).toFixed(1)}%)` : ''
      qParts.push(`${t('24h活粉', '24h Active')} ${fmtNum(af)}${afPct}`)
    }
    const qStr = qParts.length ? ` · ${qParts.join(' · ')}` : ''
    $('#kpiFollowers').textContent = fmtNum(totalFans)
    $('#kpiFollowersSub').textContent = handle
      ? `${handle} · ${t('关注', 'Following')} ${fmtNum(following)}${verifiedTag}${qStr}`
      : t('同步 𝕏 账号后自动展示', 'Shown automatically after syncing 𝕏')

    const hasDeep = totalExpands > 0 || totalVisits > 0 || totalClicks > 0 || totalFollows > 0
    $('#kpiLabelFifth').textContent = hasDeep ? t('详情展开', 'Detail Expands') : t('转发与引用', 'Reposts & Quotes')
    $('#kpiScopeFifth').textContent = hasDeep ? t('作者分析', 'Analytics') : rangeLabel
    $('#kpiRevenueValue').textContent = fmtNum(hasDeep ? totalExpands : totalShares)
    $('#kpiRevenueSub').textContent = hasDeep
      ? (isEn()
          ? `Profile ${fmtNum(totalVisits)} · Links ${fmtNum(totalClicks)} · Follows +${fmtNum(totalFollows)}`
          : `主页 ${fmtNum(totalVisits)} · 外链 ${fmtNum(totalClicks)} · 涨粉 ${fmtNum(totalFollows)}`)
      : (isEn()
          ? `Reposts ${fmtNum(totalReposts)} · Quotes ${fmtNum(totalQuotes)}`
          : `转帖 ${fmtNum(totalReposts)} · 引用 ${fmtNum(totalQuotes)}`)
    $('#kpiRevDelta')?.classList.add('hidden')

    const deltas = data.deltas || {}
    const baseShort = deltas.baselineDay ? String(deltas.baselineDay).slice(5) : ''
    const vDelta = state.range === 'all' && state.postType === 'all'
      ? Number(deltas.viewsDelta || 0)
      : scoped.reduce((s, a) => s + Number(a.viewsDelta || 0), 0)
    const vBadge = $('#kpiViewsDelta')
    if (baseShort && vDelta > 0) {
      vBadge.textContent = `+${fmtNum(vDelta)} ${t('较', 'vs')} ${baseShort}`
      vBadge.classList.remove('hidden')
    }
    else {
      vBadge.classList.add('hidden')
    }
    $('#kpiInterDelta')?.classList.add('hidden')

    renderQuadrantChart(scoped)
    renderXBreakdownChart(scoped)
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

  const rangeLabel = getRangeLabel(state.platform, state.range)
  $('#kpiScopeViews').textContent = rangeLabel
  $('#kpiScopeInter').textContent = rangeLabel
  $('#kpiScopeComp').textContent = rangeLabel

  if (state.platform === 'wechat_note') {
    const totalLikes = scoped.reduce((s, a) => s + Number(a.totals.likes || 0), 0)
    const totalComments = scoped.reduce((s, a) => s + Number(a.totals.comments || 0), 0)
    const avgInter = withViews.length
      ? withViews.reduce((s, a) => s + Number(a.interactionRate || 0), 0) / withViews.length
      : 0
    $('#kpiViews').textContent = fmtNum(totalViews)
    $('#kpiTracked').textContent = isEn()
      ? `${withViews.length} active · ${scoped.length} total notes`
      : `有效贴图 ${withViews.length} 条 · 共 ${scoped.length} 条`
    $('#kpiInteractions').textContent = fmtNum(totalInteractions)
    $('#kpiShares').textContent = isEn()
      ? `${fmtNum(totalShares)} shares included`
      : `其中转发 ${fmtNum(totalShares)} 次`
    $('#kpiCompletion').textContent = fmtPct(avgInter)
    $('#kpiCompletionSub').textContent = withViews.length > 0
      ? (isEn() ? `Across ${withViews.length} notes with views` : `基于 ${withViews.length} 条有阅读贴图`)
      : t('当前范围暂无互动数据', 'No engagement data in range')
    $('#kpiFollowers').textContent = fmtNum(scopedFollowers)
    $('#kpiFollowersSub').textContent = isEn()
      ? `Total follows from notes: ${scopedFollowers}`
      : `贴图累计带来关注 ${scopedFollowers}`
    $('#kpiLabelFifth').textContent = t('点赞与评论', 'Likes & Comments')
    $('#kpiScopeFifth').textContent = rangeLabel
    $('#kpiRevenueValue').textContent = fmtNum(totalLikes)
    $('#kpiRevenueSub').textContent = isEn()
      ? `Comments ${fmtNum(totalComments)} · Shares ${fmtNum(totalShares)}`
      : `评论 ${fmtNum(totalComments)} · 转发 ${fmtNum(totalShares)}`
    $('#kpiRevDelta')?.classList.add('hidden')
    $('#kpiViewsDelta')?.classList.add('hidden')
    $('#kpiInterDelta')?.classList.add('hidden')
    renderQuadrantChart(scoped)
    renderWechatTrendChart(scoped)
    renderBarChart(scoped)
    renderMoversList(data.deltas || {}, data.articles)
    renderTable(scoped)
    return
  }

  if (state.platform === 'wechat_channels') {
    const totalLikes = scoped.reduce((s, a) => s + Number(a.totals.likes || 0), 0)
    const totalComments = scoped.reduce((s, a) => s + Number(a.totals.comments || 0), 0)
    const totalFavs = scoped.reduce((s, a) => s + Number(a.totals.bookmarks || 0), 0)
    const avgInter = withViews.length
      ? withViews.reduce((s, a) => s + Number(a.interactionRate || 0), 0) / withViews.length
      : 0
    $('#kpiViews').textContent = fmtNum(totalViews)
    $('#kpiTracked').textContent = isEn()
      ? `${withViews.length} active · ${scoped.length} total videos`
      : `有效视频 ${withViews.length} 条 · 共 ${scoped.length} 条`
    $('#kpiInteractions').textContent = fmtNum(totalInteractions)
    $('#kpiShares').textContent = isEn()
      ? `${fmtNum(totalShares)} forwards included`
      : `其中转发 ${fmtNum(totalShares)} 次`
    if (withComp.length > 0) {
      $('#kpiLabelComp').textContent = t('平均完播率', 'Avg Finish Rate')
      $('#kpiCompletion').textContent = fmtPct(avgComp)
      $('#kpiCompletionSub').textContent = isEn()
        ? `Across ${withComp.length} videos with finish rate`
        : `基于 ${withComp.length} 条有完播率视频`
    }
    else {
      $('#kpiLabelComp').textContent = t('平均互动率', 'Avg Eng. Rate')
      $('#kpiCompletion').textContent = fmtPct(avgInter)
      $('#kpiCompletionSub').textContent = withViews.length > 0
        ? (isEn() ? `Across ${withViews.length} videos with plays` : `基于 ${withViews.length} 条有播放视频`)
        : t('当前范围暂无视频播放数据', 'No video play data in range')
    }
    const chFans = Number(data.audience?.totalFollowers || 0)
    const chNet = Number(data.audience?.netGain30d || 0)
    $('#kpiFollowers').textContent = fmtNum(chFans)
    $('#kpiFollowersSub').textContent = chFans > 0
      ? (isEn()
          ? `30D net ${chNet >= 0 ? '+' : ''}${chNet}`
          : `近 30 日净增 ${chNet >= 0 ? '+' : ''}${chNet}`)
      : t('同步视频号后自动展示', 'Shown automatically after syncing Channels')
    $('#kpiLabelFifth').textContent = t('推荐（♡）', 'Recommends (♡)')
    $('#kpiScopeFifth').textContent = rangeLabel
    $('#kpiRevenueValue').textContent = fmtNum(totalFavs)
    $('#kpiRevenueSub').textContent = isEn()
      ? `Likes ${fmtNum(totalLikes)} · Comments ${fmtNum(totalComments)} · Forwards ${fmtNum(totalShares)}`
      : `点赞 ${fmtNum(totalLikes)} · 评论 ${fmtNum(totalComments)} · 转发 ${fmtNum(totalShares)}`
    $('#kpiRevDelta')?.classList.add('hidden')
    $('#kpiViewsDelta')?.classList.add('hidden')
    $('#kpiInterDelta')?.classList.add('hidden')
    renderQuadrantChart(scoped)
    renderWechatTrendChart(scoped)
    renderBarChart(scoped)
    renderMoversList(data.deltas || {}, data.articles)
    renderTable(scoped)
    return
  }

  $('#kpiLabelFifth').textContent = t('流量主收入', 'Ad Revenue')
  $('#kpiScopeFifth').textContent = t('近 30 日', 'Last 30D')

  $('#kpiViews').textContent = fmtNum(totalViews)
  $('#kpiTracked').textContent = isEn()
    ? `${withViews.length} active · ${scoped.length} total articles`
    : `有效阅读 ${withViews.length} 篇 · 共 ${scoped.length} 篇`
  $('#kpiInteractions').textContent = fmtNum(totalInteractions)
  $('#kpiShares').textContent = isEn()
    ? `${fmtNum(totalShares)} shares included`
    : `其中转发 ${fmtNum(totalShares)} 次`
  $('#kpiCompletion').textContent = fmtPct(avgComp)
  $('#kpiCompletionSub').textContent = withComp.length > 0
    ? (isEn() ? `Across ${withComp.length} tracked articles` : `基于 ${withComp.length} 篇有完读率文章`)
    : t('当前范围暂无完读率数据', 'No completion rate data in range')

  const totalFans = Number(data.audience?.totalFollowers || 0)
  const net30d = Number(data.audience?.netGain30d || 0)
  const followScopeText = state.range === 'all' ? t('累计读后涨粉', 'Total post-read follows') : `${rangeLabel} ${t('读后涨粉', 'follows')}`
  $('#kpiFollowers').textContent = fmtNum(totalFans > 0 ? totalFans : scopedFollowers)
  $('#kpiFollowersSub').textContent = totalFans > 0
    ? (isEn()
        ? `30D net ${net30d >= 0 ? '+' : ''}${net30d} · Post-read +${scopedFollowers}`
        : `近 30 日净增 ${net30d >= 0 ? '+' : ''}${net30d}（含取关）· ${followScopeText} ${scopedFollowers}`)
    : `${followScopeText} ${scopedFollowers}`

  const rev = data.revenue
  const revTotal = rev ? Number(rev.total30d || 0) : Number(data.kpi.totalRevenue || 0)
  $('#kpiRevenueValue').textContent = `¥${revTotal.toFixed(2)}`
  $('#kpiRevenueSub').textContent = rev?.enabled
    ? `${t('曝光', 'Impr.')} ${fmtNum(rev.exposureCount || 0)} · eCPM ¥${Number(rev.ecpm || 0).toFixed(2)}`
    : t('未开通流量主或暂无数据', 'Ad monetization inactive or no data')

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
    vBadge.textContent = `+${fmtNum(vDelta)} ${t('较', 'vs')} ${baseShort}`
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
  $('#syncStatus').textContent = data.updatedAt
    ? `${t('更新', 'Updated')} ${fmtTime(data.updatedAt)}`
    : t('等待同步', 'Awaiting Sync')

  applyPlatformChrome()
  renderSyncLogs(data.syncLogs)
  if (state.platform === 'overview') {
    renderOverview()
    return
  }
  renderRadarChart(data.radar)
  if (state.platform === 'wechat' || state.platform === 'wechat_note' || state.platform === 'wechat_channels') {
    renderPersonaAndRevenue(data.audience, data.revenue)
  }
  else {
    $('#personaMeta').textContent = data.updatedAt
      ? `${t('最近同步于', 'Synced')} ${fmtTime(data.updatedAt)}`
      : t('同步 𝕏 数据后自动展示', 'Shown automatically after syncing 𝕏')
  }
  applyRankTab(state.rankTab)
  renderScopedView()
}

let dashboardFetchSeq = 0

async function fetchDashboard({ force = false } = {}) {
  const reqId = ++dashboardFetchSeq
  const reqPlatform = state.platform
  if (reqPlatform === 'overview') {
    const [wx, wxNote, wxChannels, x] = await Promise.all([
      source.getDashboard({ platform: 'wechat' }),
      source.getDashboard({ platform: 'wechat_note' }),
      source.getDashboard({ platform: 'wechat_channels' }),
      source.getDashboard({ platform: 'x' }),
    ])
    if (reqId !== dashboardFetchSeq || state.platform !== reqPlatform) return
    state.overviewData = { wechat: wx, wechat_note: wxNote, wechat_channels: wxChannels, x }
    const sig = `ov|${wx.updatedAt || ''}|${wxNote.updatedAt || ''}|${wxChannels.updatedAt || ''}|${x.updatedAt || ''}|${wx.kpi?.articleCount || 0}|${wxNote.kpi?.articleCount || 0}|${wxChannels.kpi?.articleCount || 0}|${x.kpi?.articleCount || 0}`
    if (!force && sig === state.lastSignature) return
    state.lastSignature = sig
    renderAll(wx)
    return
  }

  const data = await source.getDashboard({ platform: reqPlatform })
  if (reqId !== dashboardFetchSeq || state.platform !== reqPlatform) return
  const sig = `${reqPlatform}|${data.updatedAt || ''}|${data.kpi?.totalViews || 0}|${data.kpi?.articleCount || 0}|${data.syncLogs?.[0]?.id || ''}`
  if (!force && sig === state.lastSignature) return
  state.lastSignature = sig
  renderAll(data)
}

function switchPlatform(next) {
  state.platform = ['wechat', 'wechat_note', 'wechat_channels', 'x', 'overview'].includes(next) ? next : 'wechat'
  if (state.platform === 'wechat' || state.platform === 'wechat_note' || state.platform === 'wechat_channels') {
    state.lastWechatTab = state.platform
  }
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
  const target = btn.dataset.platform
  switchPlatform(target === 'wechat' ? state.lastWechatTab : target)
})

$('#wechatSubTabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.sub-tab[data-subplatform]')
  if (!btn) return
  switchPlatform(btn.dataset.subplatform)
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

const STATIC_I18N = [
  ['#platformTabs [data-platform="wechat"]', '微信', 'WeChat'],
  ['#platformTabs [data-platform="overview"]', '总览', 'Overview'],
  ['#rangeTabs [data-range="all"]', '全部', 'All'],
  ['#rangeTabs [data-range="30d"]', '近 30 天', '30D'],
  ['#rangeTabs [data-range="7d"]', '近 7 天', '7D'],
  ['#syncPopover .popover-head span', '数据同步记录', 'Sync Logs'],
  ['#btnRefresh', '刷新', 'Refresh'],
  ['#btnCopyAi', '复制给 AI', 'Copy for AI'],
  ['#btnExportCard', '生成复盘卡片 (PNG)', 'Summary Card (PNG)'],
  ['#btnExportCsv', '导出明细表格 (CSV)', 'Export Metrics (CSV)'],
  ['#btnExportMd', '导出复盘摘要 (Markdown)', 'Export Summary (MD)'],
  ['#btnExportJson', '全量数据备份 (JSON)', 'Full Backup (JSON)'],
  ['#btnImportJson', '导入 JSON 备份恢复…', 'Restore JSON Backup…'],
  ['#btnSyncNow', '立即同步', 'Sync Now'],
  ['#includeXLabel', '同时同步 X', 'Also sync X'],
  ['#trendTabs [data-trend="revenue"]', '收益与曝光', 'Revenue & Ads'],
  ['#trendTabs [data-trend="views"]', '阅读趋势', 'Views Trend'],
  ['#rankTabs [data-rank="top"]', '总排行', 'Top'],
  ['#rankTabs [data-rank="movers"]', '近期起量', 'Movers'],
  ['#insightTabs [data-tab="region"]', '地域', 'Region'],
  ['#insightTabs [data-tab="radar"]', '雷达', 'Radar'],
  ['#postTypeFilter option[value="non_reply"]', '原创/串推/引用（不含评论）', 'Original / Thread / Quote'],
  ['#postTypeFilter option[value="all"]', '全部形态（含评论）', 'All Post Types'],
  ['#postTypeFilter option[value="original"]', '仅原创', 'Originals Only'],
  ['#postTypeFilter option[value="thread"]', '仅串推', 'Threads Only'],
  ['#postTypeFilter option[value="quote"]', '仅引用', 'Quotes Only'],
  ['#postTypeFilter option[value="reply"]', '仅评论回复', 'Replies Only'],
  ['#pageSizeSelect option[value="20"]', '20 条/页', '20 / page'],
  ['#pageSizeSelect option[value="50"]', '50 条/页', '50 / page'],
  ['#pageSizeSelect option[value="100"]', '100 条/页', '100 / page'],
  ['#btnPrevPage', '上一页', 'Prev'],
  ['#btnNextPage', '下一页', 'Next'],
]

function applyLang(lang) {
  state.lang = lang === 'en' ? 'en' : 'zh'
  localStorage.setItem('c7s-lang', state.lang)
  document.documentElement.lang = isEn() ? 'en' : 'zh-CN'
  document.title = t('c7s · 创作者本地数据看板', 'c7s · Local-First Creator Analytics')

  const btn = $('#btnLang')
  if (btn) btn.textContent = isEn() ? '中文' : 'EN'

  for (const [sel, zh, en] of STATIC_I18N) {
    const el = $(sel)
    if (el) el.textContent = isEn() ? en : zh
  }

  const exportBtn = $('#btnExport')
  if (exportBtn) {
    exportBtn.textContent = $('#btnImportJson')
      ? t('数据 ▾', 'Data ▾')
      : t('导出 ▾', 'Export ▾')
  }

  const pubTh = document.querySelector('.data-table th[data-sort="publishedAt"]')
  if (pubTh && pubTh.firstChild?.nodeType === Node.TEXT_NODE) {
    pubTh.firstChild.textContent = `${t('发布日期', 'Date')} `
  }
  const lastTh = document.querySelector('.data-table thead tr th:last-child')
  if (lastTh) lastTh.textContent = t('最近同步', 'Synced')

  applyPlatformChrome()
  if (state.platform === 'overview' && (state.overviewData.wechat || state.overviewData.x)) {
    renderOverview()
  }
  else if (state.data) {
    renderAll(state.data)
  }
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
    const header = isEn()
      ? ['Hook', 'Type', 'Published', 'Impressions', 'Bookmarks', 'Likes', 'Replies', 'Reposts & Quotes', 'Detail Expands', 'Profile Visits', 'URL Clicks', 'Follows', 'Eng Rate (%)', 'Note']
      : ['Hook', '形态', '发布日期', '曝光', '书签', '点赞', '回复', '转发与引用', '详情展开', '主页访问', '外链点击', '看帖涨粉', '互动率(%)', '本地备注']
    const lines = [
      header.map(esc).join(','),
      ...rows.map(a => [
        a.title,
        getPostTypeLabel(a.postType || 'original'),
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

  const header = isEn()
    ? ['Title', 'Published', 'Views', 'Likes', 'Shares', 'Follows', 'Completion (%)', 'Eng Rate (%)', 'Note']
    : ['标题', '发布日期', '阅读量', '点赞', '转发', '读后涨粉', '完读率(%)', '互动率(%)', '本地备注']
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
    isEn()
      ? `# WeChat Official Account Verified Data Context (${rangeLabel} · As of ${stamp})`
      : `# 微信公众号真实数据上下文（${rangeLabel} · 截止 ${stamp}）`,
    '',
    isEn() ? '## 1. Account Overview' : '## 1. 账号大盘',
    isEn()
      ? `- Tracked articles: ${valid.length} (Total Views ${totalViews.toLocaleString('en-US')} · Median ${Math.round(medViews)} · Engagements ${totalInter} · Avg Completion ${(avgComp * 100).toFixed(1)}%)`
      : `- 有效文章：${valid.length} 篇（总阅读 ${totalViews.toLocaleString('zh-CN')} · 中位阅读 ${Math.round(medViews)} · 总互动 ${totalInter} · 平均完读率 ${(avgComp * 100).toFixed(1)}%）`,
  ]
  if (deltas.baselineDay && deltas.viewsDelta > 0) {
    lines.push(isEn()
      ? `- Recent delta (vs ${deltas.baselineDay}): Views +${deltas.viewsDelta} · Engagements +${deltas.interactionsDelta || 0}`
      : `- 近期增量（对比 ${deltas.baselineDay}）：阅读 +${deltas.viewsDelta} · 互动 +${deltas.interactionsDelta || 0}`)
  }
  if (!state.privacy) {
    if (data.audience) {
      lines.push(isEn()
        ? `- Audience: ${data.audience.totalFollowers || 0} followers (30D net ${data.audience.netGain30d >= 0 ? '+' : ''}${data.audience.netGain30d || 0})`
        : `- 粉丝大盘：总粉 ${data.audience.totalFollowers || 0}（近 30 日净增 ${data.audience.netGain30d >= 0 ? '+' : ''}${data.audience.netGain30d || 0}）`)
    }
    if (data.revenue?.enabled) {
      lines.push(isEn()
        ? `- 30D Ad Revenue: ¥${Number(data.revenue.total30d || 0).toFixed(2)} · Impr. ${data.revenue.exposureCount || 0} · eCPM ¥${Number(data.revenue.ecpm || 0).toFixed(2)}`
        : `- 近 30 日流量主：收益 ¥${Number(data.revenue.total30d || 0).toFixed(2)} · 曝光 ${data.revenue.exposureCount || 0} · eCPM ¥${Number(data.revenue.ecpm || 0).toFixed(2)}`)
    }
  }
  if (data.audience?.genders?.length || data.audience?.ages?.length) {
    const gStr = (data.audience.genders || []).map(g => `${isEn() ? (GENDER_EN[g.label] || g.label) : g.label} ${(g.ratio * 100).toFixed(0)}%`).join(' / ')
    const aStr = (data.audience.ages || []).slice(0, 4).map(a => `${isEn() ? (AGE_EN[a.label] || a.label) : a.label}:${(a.ratio * 100).toFixed(0)}%`).join(', ')
    const pStr = (data.audience.provinces || []).slice(0, 5).map(p => p.label).join(', ')
    lines.push(isEn()
      ? `- Demographics: Gender(${gStr || '—'}) · Top Ages(${aStr || '—'}) · Top Regions(${pStr || '—'})`
      : `- 读者画像：性别(${gStr || '—'}) · 主力年龄(${aStr || '—'}) · Top 地域(${pStr || '—'})`)
  }

  if (movers.length > 0) {
    lines.push('', isEn() ? `## 2. Recent Movers (vs ${deltas.baselineDay})` : `## 2. 近期起量文章（对比 ${deltas.baselineDay}）`)
    for (const m of movers.slice(0, 7)) {
      lines.push(isEn()
        ? `- "${m.title}" (${m.publishedAt || '—'}): +${m.viewsDelta} views (Total ${m.views})${m.isLongTail ? ' [Long-tail]' : ''}`
        : `- 《${m.title}》（${m.publishedAt || '—'}）：+${m.viewsDelta} 读（总读 ${m.views}）${m.isLongTail ? ' [长尾老文]' : ''}`)
    }
  }

  const sorted = [...valid].sort((a, b) => b.totals.views - a.totals.views)
  lines.push(
    '',
    isEn()
      ? `## 3. Tracked Articles Breakdown (${sorted.length} items, sorted by views)`
      : `## 3. 全部有效文章明细（共 ${sorted.length} 篇，按阅读降序）`,
    isEn()
      ? '| Title | Published | Views | Completion | Likes | Shares | Follows | Eng Rate | Note |'
      : '| 标题 | 发布日 | 阅读 | 完读率 | 点赞 | 转发 | 涨粉 | 互动率 | 备注 |',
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
    isEn()
      ? `# 𝕏 (Twitter) Verified Data Context (${rangeLabel} · As of ${stamp})`
      : `# 𝕏 (Twitter) 真实数据上下文（${rangeLabel} · 截止 ${stamp}）`,
    '',
    isEn() ? '## 1. Account & Content Overview' : '## 1. 账号与内容大盘',
    isEn()
      ? `- Tracked posts: ${valid.length} (Impressions ${totalImps.toLocaleString('en-US')} · Median ${Math.round(medImps)} · Bookmarks ${totalBm} (${bmRate}%) · Replies ${totalReplies} (${replyRate}%) · Reposts/Quotes ${totalShares})`
      : `- 有效帖子：${valid.length} 条（总曝光 ${totalImps.toLocaleString('zh-CN')} · 中位曝光 ${Math.round(medImps)} · 书签 ${totalBm} (${bmRate}%) · 回复 ${totalReplies} (${replyRate}%) · 转/引 ${totalShares}）`,
  ]
  if (totalExpands > 0 || totalVisits > 0 || totalClicks > 0 || totalFollows > 0) {
    lines.push(isEn()
      ? `- Creator Analytics depth: Detail Expands ${totalExpands} · Profile Visits ${totalVisits} · URL Clicks ${totalClicks} · Follows +${totalFollows}`
      : `- 作者深度指标：详情展开 ${totalExpands} · 主页访问 ${totalVisits} · 外链点击 ${totalClicks} · 看帖涨粉 ${totalFollows}`)
  }
  if (!state.privacy && data.audience) {
    lines.push(isEn()
      ? `- Account: ${data.audience.handle || '@x'} · Followers ${data.audience.totalFollowers || 0} · Following ${data.audience.following || 0}`
      : `- 账号概况：${data.audience.handle || '@x'} · 粉丝 ${data.audience.totalFollowers || 0} · 关注 ${data.audience.following || 0}`)
  }
  if (deltas.baselineDay && deltas.viewsDelta > 0) {
    lines.push(isEn()
      ? `- Recent delta (vs ${deltas.baselineDay}): Impressions +${deltas.viewsDelta} · Engagements +${deltas.interactionsDelta || 0}`
      : `- 近期增量（对比 ${deltas.baselineDay}）：曝光 +${deltas.viewsDelta} · 互动 +${deltas.interactionsDelta || 0}`)
  }

  if (movers.length > 0) {
    lines.push('', isEn() ? `## 2. Recent Post Movers (vs ${deltas.baselineDay})` : `## 2. 近期起量帖子（对比 ${deltas.baselineDay}）`)
    for (const m of movers.slice(0, 7)) {
      lines.push(isEn()
        ? `- "${m.title}" (${m.publishedAt || '—'}): +${m.viewsDelta} impr. (Total ${m.views})${m.isLongTail ? ' [Long-tail]' : ''}`
        : `- 「${m.title}」（${m.publishedAt || '—'}）：+${m.viewsDelta} 曝（总曝 ${m.views}）${m.isLongTail ? ' [长尾]' : ''}`)
    }
  }

  const sorted = [...valid].sort((a, b) => b.totals.views - a.totals.views)
  lines.push(
    '',
    isEn()
      ? `## 3. Post Breakdown & Hooks (${sorted.length} items, sorted by impressions)`
      : `## 3. 帖子明细与 Hook 结构（共 ${sorted.length} 条，按曝光降序）`,
    isEn()
      ? '| Hook | Type | Media/Link | Published | Impr. | Ratio | Bookmarks | BM Rate | Likes | Replies | Reposts | Expands | Note |'
      : '| 前两行 Hook | 形态 | 图/链 | 发布日 | 曝光 | 倍率 | 书签 | 书签率 | 赞 | 回复 | 转/引 | 展开 | 备注 |',
    '| :--- | :---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
    ...sorted.map((a) => {
      const pt = getPostTypeLabel(a.postType || 'original')
      const flags = isEn()
        ? (`${a.hasMedia ? 'M' : ''}${a.hasLink ? 'L' : ''}` || '—')
        : (`${a.hasMedia ? '图' : ''}${a.hasLink ? '链' : ''}` || '—')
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
      isEn()
        ? `# c7s Cross-Platform Verified Overview (As of ${stamp} · Separate Platform Scopes)`
        : `# c7s 双平台客观数据总览（截止 ${stamp} · 各平台独立口径）`,
      '',
      ...(wx ? buildWechatMarkdown(wx, wx.articles, getRangeLabel('wechat', 'all'), stamp) : []),
      '',
      ...(x ? buildXMarkdown(x, x.articles, getRangeLabel('x', 'all'), stamp) : []),
      '',
      t(
        '> 由 c7s（Local-First）导出。公众号看阅读/完读/变现，𝕏 看曝光/书签/回复/展开，请分开诊断不要混算均值。',
        '> Exported by c7s (Local-First). Evaluate WeChat (views/completion/revenue) and 𝕏 (impressions/bookmarks/replies/expands) separately without mixing averages.',
      ),
    ]
    return parts.join('\n')
  }

  const data = state.data
  if (!data) return ''
  if (state.platform === 'x') {
    const rangeLabel = getRangeLabel('x', state.range)
    const lines = buildXMarkdown(data, state.scopedArticles, rangeLabel, stamp)
    lines.push('', t(
      '> 由 c7s（Local-First）一键导出，请基于 Hook、形态、书签率与展开率进行客观测评和下一条改写建议。',
      '> Exported by c7s (Local-First). Analyze hook patterns, post format, bookmark rate, and detail-expand conversion objectively.',
    ))
    return lines.join('\n')
  }

  const rangeLabel = getRangeLabel('wechat', state.range)
  const lines = buildWechatMarkdown(data, state.scopedArticles, rangeLabel, stamp)
  lines.push('', t(
    '> 由 c7s（Local-First）一键导出，可直接基于以上客观数据进行复盘、象限对比或下一篇流量实验分析。',
    '> Exported by c7s (Local-First). Use these verified metrics for quadrant comparison, long-tail tracking, and title experiments.',
  ))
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
      btn.textContent = t('✓ 已复制给 AI', '✓ Copied for AI')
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
  const json = await source.exportData()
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
  const rangeLabel = getRangeLabel(isX ? 'x' : 'wechat', state.range)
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
  ctx.fillText(isEn()
    ? `${isX ? '𝕏 (Twitter)' : 'WeChat'} Analytics Recap · ${rangeLabel}`
    : `${isX ? '𝕏 (Twitter)' : '微信公众号'}创作复盘 · ${rangeLabel}`, 36, 56)

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
  ctx.font = '400 13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText(isEn()
    ? `As of ${stamp} · ${scoped.length} active ${isX ? 'posts' : 'articles'}`
    : `数据截止 ${stamp} · 有效${isX ? '帖子' : '文章'} ${scoped.length} ${isX ? '条' : '篇'}`, 36, 80)

  const avgInterRate = scoped.length ? scoped.reduce((s, a) => s + a.interactionRate, 0) / scoped.length : 0
  const bmRate = totalViews > 0 ? totalBm / totalViews : 0
  // KPI cards row
  const kpis = isX
    ? [
        { label: t('总曝光量', 'Impressions'), val: fmtNum(totalViews) },
        { label: t('书签收藏', 'Bookmarks'), val: fmtNum(totalBm) },
        { label: t('平均书签率', 'Bookmark Rate'), val: `${(bmRate * 100).toFixed(2)}%` },
        { label: t('平均互动率', 'Eng. Rate'), val: fmtPct(avgInterRate) },
      ]
    : [
        { label: t('总阅读量', 'Total Views'), val: fmtNum(totalViews) },
        { label: t('总互动量', 'Interactions'), val: fmtNum(totalInter) },
        { label: t('平均完读率', 'Completion'), val: fmtPct(avgComp) },
        {
          label: state.privacy ? t('互动率均值', 'Eng. Rate') : t('近30日收益', '30D Revenue'),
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
  ctx.fillText(isX ? t('曝光表现 Top 3', 'Top 3 by Impressions') : t('阅读表现 Top 3', 'Top 3 by Views'), 36, 224)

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
      ? (isEn() ? `${fmtNum(a.totals.views)} impr · ${fmtNum(a.totals.bookmarks || 0)} BM` : `${fmtNum(a.totals.views)} 曝 · 书签 ${fmtNum(a.totals.bookmarks || 0)}`)
      : (isEn() ? `${fmtNum(a.totals.views)} views · ${a.totals.completionRate ? fmtPct(a.totals.completionRate) : '—'} comp` : `${fmtNum(a.totals.views)} 读 · 完读 ${a.totals.completionRate ? fmtPct(a.totals.completionRate) : '—'}`)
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
$('#btnLang')?.addEventListener('click', () => {
  applyLang(state.lang === 'en' ? 'zh' : 'en')
})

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

// Only show actions supported by the current data source.
if (source.sync) $('#btnSyncNow').classList.remove('hidden')
else $('#btnSyncNow').remove()
if (source.importData) $('#btnImportJson').classList.remove('hidden')
else {
  $('#btnImportJson').remove()
  $('#importJsonInput').remove()
}

// Init theme, privacy, persisted tab & smart refresh
if (localStorage.getItem('doocs-analytics-theme') === 'dark') {
  document.documentElement.dataset.theme = 'dark'
}
applyPrivacy(state.privacy)
applyLang(state.lang)
applyInsightTab(state.insightTab)
applyRankTab(state.rankTab)
fetchDashboard({ force: true })
setInterval(() => fetchDashboard({ force: false }), 15000)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    fetchDashboard({ force: false })
  }
})

const btnSyncNow = $('#btnSyncNow')
if (source.hasXAccess) {
  source.hasXAccess().then(granted => {
    state.hasXAccess = granted
    $('#syncScope').classList.toggle('hidden', state.platform !== 'overview' || !granted)
  })
}
btnSyncNow?.addEventListener('click', async () => {
  const syncPlatform = state.platform
  const includeX = $('#includeX').checked
  btnSyncNow.disabled = true
  btnSyncNow.textContent = t('同步中…', 'Syncing…')
  try {
    const result = await source.sync(syncPlatform, includeX)
    if (syncPlatform === 'x' && !result.denied) {
      state.hasXAccess = source.hasXAccess ? await source.hasXAccess() : true
      $('#syncScope').classList.toggle('hidden', state.platform !== 'overview' || !state.hasXAccess)
    }
    if (result.refresh) await fetchDashboard({ force: true })
    if (result.denied) {
      alert(result.message || t('未授予 x.com 访问权限，无法读取当前浏览器的 X 登录态。', 'Permission to access x.com was denied. Cannot read your local X session.'))
    }
    else if (result.message) alert(result.message)
  }
  catch (err) {
    alert(err instanceof Error ? err.message : String(err))
  }
  finally {
    btnSyncNow.disabled = false
    btnSyncNow.textContent = t('立即同步', 'Sync Now')
  }
})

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
    const res = await source.importData(json)
    await fetchDashboard({ force: true })
    alert(isEn()
      ? `Imported: restored ${res.snapshots} historical snapshots`
      : `导入成功：已恢复 ${res.snapshots} 条历史快照`)
  }
  catch (err) {
    alert(`${t('导入失败：', 'Import failed: ')}${err instanceof Error ? err.message : String(err)}`)
  }
  finally {
    importInput.value = ''
  }
})

source.onUpdate?.(() => fetchDashboard({ force: true }))

// Pages only. Consent and sync run in the extension.
const demoLogin = document.getElementById('demoLogin')
const syncGuide = document.getElementById('syncGuide')
function activeDemoPlatform() {
  const top = document.querySelector('#platformTabs .active')?.dataset.platform || 'wechat'
  if (top === 'wechat') {
    return document.querySelector('#wechatSubTabs .sub-tab.active')?.dataset.subplatform || 'wechat'
  }
  return top
}
function updateGuide() {
  const active = activeDemoPlatform()
  const x = active === 'x'
  const ch = active === 'wechat_channels'
  const note = active === 'wechat_note'
  const en = document.documentElement.lang === 'en'
  demoLogin.href = x ? 'https://x.com/' : (ch ? 'https://channels.weixin.qq.com/platform' : 'https://mp.weixin.qq.com/')
  demoLogin.textContent = x ? (en ? '② Sign in to X ↗' : '② 登录 X ↗')
    : (ch ? (en ? '② Sign in to Channels ↗' : '② 登录视频号助手 ↗') : (en ? '② Sign in to WeChat MP ↗' : '② 登录公众号 ↗'))
  const platform = x ? 'X' : (ch ? (en ? 'Channels' : '视频号') : (note ? (en ? 'Notes' : '贴图号') : (en ? 'WeChat' : '公众号')))
  document.getElementById('guidePlatform').textContent = en
    ? 'Select ' + platform + ' → Sync Now' : '选「' + platform + '」→「立即同步」'
}
updateGuide()
document.getElementById('platformTabs').addEventListener('click', () => queueMicrotask(updateGuide))
document.getElementById('wechatSubTabs')?.addEventListener('click', () => queueMicrotask(updateGuide))
document.getElementById('btnLang').addEventListener('click', updateGuide)
const demoTrigger = document.getElementById('demoSync')
demoTrigger.addEventListener('click', () => requestConnection(activeDemoPlatform()))
function requestConnection(platform) {
  demoTrigger.disabled = connectOnly.disabled = true
  const original = location.pathname + location.search
  // Same-document navigation wakes the unpacked extension regardless of its ID.
  location.replace(original + '#c7s-sync-' + platform + '-' + Date.now())
  setTimeout(() => {
    demoTrigger.disabled = connectOnly.disabled = false
    if (!location.hash.startsWith('#c7s-sync-')) return
    history.replaceState(null, '', original)
    syncGuide.showModal()
  }, 2200)
}
window.addEventListener('pageshow', () => {
  demoTrigger.disabled = connectOnly.disabled = false
  if (location.hash.startsWith('#c7s-sync-')) history.replaceState(null, '', location.pathname + location.search)
})

const enUi = () => document.documentElement.lang === 'en'
const guide = document.querySelector('section.demo-guide')
const tag = document.querySelector('.brand-tag')
const connectOnly = document.getElementById('connectOnly')
if (source.connected) {
  tag.textContent = '本地数据 · Local'
  demoTrigger.id = 'btnSyncNow'
  demoTrigger.textContent = enUi() ? 'Sync Now' : '立即同步'
  document.getElementById('btnPlatformLink').before(demoTrigger)
  guide.remove()
  document.getElementById('btnExportJson').hidden = true
  document.body.classList.add('web-connected')
}
else {
  guide.classList.remove('hidden')
  if (localStorage.getItem('c7s-web-extension')) {
    guide.querySelector('strong').textContent = '连接已断开 · Demo'
  }
  connectOnly.onclick = () => requestConnection('view')
}
const mcpStatus = document.getElementById('mcpStatus')
const mcpFallback = document.getElementById('mcpFallback')
document.getElementById('btnMcp').onclick = () => {
  mcpStatus.textContent = ''
  mcpFallback.hidden = true
  document.getElementById('mcpGuide').showModal()
}

function setupPrompt() {
  return enUi() ? `Set up c7s MCP in my current AI client on this computer. Follow the MCP section of llms.txt in https://github.com/elysianx138/c7s. Reuse an existing checkout or clone the official project. Locate Node.js 22+ and the client configuration. Preserve existing settings and data.
Register c7s via stdio with absolute paths to node and server/mcp.mjs. Set C7S_DATA_FILE to the existing c7s metrics file or the project's data/metrics.json. If data is only in the extension, reuse or start the local mirror with node server/index.mjs and remind me to sync once. Keep data local and do not add demo records.
Verify initialize and tools/list including get_account_overview. Report client connectivity and real data availability separately, including any required restart or sync.`
    : `请直接在我的电脑上为当前 AI 客户端配置 c7s MCP，并验证连接。
参考官方仓库 https://github.com/elysianx138/c7s 的 llms.txt 中的 MCP 说明。优先复用本机已有项目，缺少时再克隆。自动定位 Node.js 22+ 和客户端配置文件，保留原有设置和数据。
按客户端格式注册 c7s，通过 stdio 使用 node 和 server/mcp.mjs 的绝对路径启动。C7S_DATA_FILE 指向已有的 c7s 数据文件或项目内 data/metrics.json。
如果数据只在扩展里，复用或启动本地镜像（node server/index.mjs），提醒我在服务运行时点一次插件同步。数据仅保留在本地，不填充示例记录。
验证 initialize 和 tools/list，确认包含 get_account_overview。分别报告客户端连接状态、真实数据是否可用，以及是否还需重启客户端或同步。`
}

document.getElementById('mcpCopy').onclick = async () => {
  const text = setupPrompt()
  mcpFallback.hidden = true
  try {
    await navigator.clipboard.writeText(text)
    mcpStatus.textContent = enUi() ? 'Copied. Paste into your AI assistant.' : '已复制，粘贴给 AI 助手即可。'
  }
  catch {
    mcpStatus.textContent = enUi() ? 'Copy the selected prompt manually.' : '请手动复制下方已选中的指令。'
    mcpFallback.value = text
    mcpFallback.hidden = false
    mcpFallback.focus()
    mcpFallback.select()
  }
}
