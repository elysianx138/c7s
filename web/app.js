const state = {
  platform: 'all',
  query: '',
  data: null,
}

const PLATFORM_NAMES = {
  wechat: '公众号',
  toutiao: '头条',
  sohu: '搜狐',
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
  const x = Math.min(window.innerWidth - 200, evt.clientX + 12)
  const y = Math.max(12, evt.clientY - 36)
  tooltip.style.left = `${x}px`
  tooltip.style.top = `${y}px`
}

function hideTooltip() {
  tooltip.classList.add('hidden')
}

// 1. Line Chart (SVG)
function renderLineChart(trend) {
  const box = $('#lineChart')
  if (!trend || trend.length === 0) {
    box.innerHTML = '<div class="empty-state">暂无趋势数据，点击右上角「加载示例数据」或通过插件同步公众号数据</div>'
    return
  }

  const W = 620
  const H = 240
  const pad = { top: 20, right: 20, bottom: 32, left: 48 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom

  const maxV = Math.max(...trend.map(t => t.views), 10)
  const maxI = Math.max(...trend.map(t => t.interactions), 10)
  const xOf = idx => pad.left + (trend.length === 1 ? innerW / 2 : (idx / (trend.length - 1)) * innerW)
  const yViews = v => pad.top + innerH - (v / maxV) * innerH
  const yInter = v => pad.top + innerH - (v / maxI) * innerH * 0.72

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((r) => {
    const y = pad.top + innerH * (1 - r)
    const val = Math.round(maxV * r)
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${fmtNum(val)}</text>
    `
  }).join('')

  const viewsPts = trend.map((t, i) => `${xOf(i)},${yViews(t.views)}`).join(' ')
  const interPts = trend.map((t, i) => `${xOf(i)},${yInter(t.interactions)}`).join(' ')
  const areaPath = `M ${xOf(0)},${pad.top + innerH} L ${trend.map((t, i) => `${xOf(i)},${yViews(t.views)}`).join(' L ')} L ${xOf(trend.length - 1)},${pad.top + innerH} Z`

  const xLabels = trend.map((t, i) => {
    if (trend.length > 8 && i % 2 === 1 && i !== trend.length - 1) return ''
    return `<text x="${xOf(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${t.date.slice(5)}</text>`
  }).join('')

  const dots = trend.map((t, i) => `
    <circle class="pt" data-idx="${i}" cx="${xOf(i)}" cy="${yViews(t.views)}" r="4" fill="var(--primary)" stroke="var(--surface)" stroke-width="2" />
    <circle class="pt" data-idx="${i}" cx="${xOf(i)}" cy="${yInter(t.interactions)}" r="3.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="1.5" />
  `).join('')

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="viewsFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--primary)" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#viewsFill)" />
      <polyline points="${viewsPts}" fill="none" stroke="var(--primary)" stroke-width="2.2" stroke-linejoin="round" />
      <polyline points="${interPts}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 3" stroke-linejoin="round" />
      ${xLabels}
      ${dots}
    </svg>
  `

  box.querySelectorAll('.pt').forEach((el) => {
    el.addEventListener('mousemove', (evt) => {
      const t = trend[Number(el.dataset.idx)]
      showTooltip(evt, `<strong>${t.date}</strong><br/>阅读：${fmtNum(t.views)} · 互动：${fmtNum(t.interactions)}`)
    })
    el.addEventListener('mouseleave', hideTooltip)
  })
}

// 2. Radar Chart (SVG)
function renderRadarChart(radar) {
  const box = $('#radarChart')
  if (!radar || radar.length === 0) {
    box.innerHTML = '<div class="empty-state">暂无雷达数据</div>'
    return
  }

  const size = 260
  const cx = size / 2
  const cy = size / 2
  const radius = 84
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
    <svg viewBox="0 0 ${size} ${size}" style="max-width:270px">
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

// 3. Horizontal Bar Chart (SVG)
function renderBarChart(articles) {
  const box = $('#barChart')
  const top = (articles || []).filter(a => a.totals.views > 0).slice(0, 7)
  if (top.length === 0) {
    box.innerHTML = '<div class="empty-state">同步数据后将在这里展示各篇文章阅读排行</div>'
    return
  }

  const W = 620
  const rowH = 34
  const H = top.length * rowH + 16
  const labelW = 195
  const rightPad = 62
  const barMaxW = W - labelW - rightPad
  const maxV = Math.max(...top.map(a => a.totals.views), 1)

  const rows = top.map((a, idx) => {
    const y = 10 + idx * rowH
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
    el.addEventListener('mousemove', (evt) => {
      const a = top[Number(el.dataset.idx)]
      showTooltip(evt, `<strong>${escapeHtml(a.title)}</strong><br/>阅读：${fmtNum(a.totals.views)} · 互动：${fmtNum(a.interactions)} · 完读：${fmtPct(a.totals.completionRate)}`)
    })
    el.addEventListener('mouseleave', hideTooltip)
  })
}

function renderSyncLogs(logs) {
  const box = $('#syncLogs')
  if (!logs || logs.length === 0) {
    box.innerHTML = '<div class="empty-state">暂无同步记录<br/>安装浏览器插件后可一键或定时拉取公众号数据</div>'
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

function renderTable(articles) {
  const tbody = $('#articleTableBody')
  const q = state.query.trim().toLowerCase()
  const rows = (articles || []).filter(a => !q || a.title.toLowerCase().includes(q))

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-state">没有匹配的文章</td></tr>'
    return
  }

  tbody.innerHTML = rows.map((a) => {
    const pKeys = Object.keys(a.platforms || {})
    const badges = pKeys.length
      ? pKeys.map(p => `<span class="badge badge-${p}">${PLATFORM_NAMES[p] || p}</span>`).join('')
      : '<span class="badge badge-muted">未同步</span>'
    const lastSync = pKeys.length
      ? fmtTime(Math.max(...pKeys.map(p => new Date(a.platforms[p].capturedAt).getTime())))
      : '—'
    const meta = a.isLocal
      ? `本地稿件 · ${a.wordCount} 字 · ${a.imageCount} 图`
      : '平台抓取（未绑定本地稿件）'

    return `
      <tr>
        <td>
          <div class="article-title">${escapeHtml(a.title)}</div>
          <div class="article-meta">${meta}</div>
        </td>
        <td><div class="platform-badges">${badges}</div></td>
        <td class="num"><strong>${fmtNum(a.totals.views)}</strong></td>
        <td class="num">${fmtNum(a.totals.likes)}</td>
        <td class="num">${fmtNum(a.totals.shares)}</td>
        <td class="num">${fmtNum(a.totals.favorites)}</td>
        <td class="num">${a.totals.completionRate ? fmtPct(a.totals.completionRate) : '—'}</td>
        <td class="num">${a.totals.views ? fmtPct(a.interactionRate) : '—'}</td>
        <td style="color:var(--text-muted);white-space:nowrap">${lastSync}</td>
      </tr>
    `
  }).join('')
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
    personaMeta.textContent = `最近画像同步：${fmtTime(audience.capturedAt)}`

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
    revenueBadge.textContent = `近30日 ¥${Number(revenue.total30d || 0).toFixed(2)}`
    revenueBadge.className = revenue.enabled ? 'badge badge-wechat' : 'badge badge-muted'
    const parts = []
    if (revenue.exposureCount > 0) parts.push(`曝光 ${fmtNum(revenue.exposureCount)}`)
    if (revenue.clickCount > 0 || revenue.exposureCount > 0) parts.push(`点击 ${fmtNum(revenue.clickCount || 0)}`)
    if (revenue.ecpm > 0) parts.push(`eCPM ¥${Number(revenue.ecpm).toFixed(2)}`)
    revenueMeta.textContent = parts.length > 0
      ? `微信流量主 · ${parts.join(' · ')}`
      : (revenue.note || '按平台原生变现/流量主接口拉取')
  }
  else {
    revenueBadge.textContent = '¥0.00'
    revenueBadge.className = 'badge badge-muted'
    revenueMeta.textContent = '按平台原生变现/流量主接口拉取'
  }
}

function renderAll(data) {
  state.data = data
  $('#kpiViews').textContent = fmtNum(data.kpi.totalViews)
  $('#kpiTracked').textContent = `已追踪 ${data.kpi.trackedCount} / ${data.kpi.articleCount} 篇文章`
  $('#kpiInteractions').textContent = fmtNum(data.kpi.totalInteractions)
  $('#kpiShares').textContent = `其中转发 ${fmtNum(data.kpi.totalShares)} 次`
  $('#kpiCompletion').textContent = fmtPct(data.kpi.avgCompletionRate)
  $('#kpiFollowers').textContent = fmtNum(data.kpi.totalFollowers)
  $('#kpiRevenue').textContent = `预估收益 ¥${Number(data.kpi.totalRevenue || 0).toFixed(2)}`

  $('#syncStatus').textContent = data.updatedAt ? `最近更新 ${fmtTime(data.updatedAt)}` : '等待数据同步'
  $('#btnDemo').textContent = data.hasDemoData ? '清空示例数据' : '加载示例数据'

  renderLineChart(data.trend)
  renderRadarChart(data.radar)
  renderBarChart(data.articles)
  renderSyncLogs(data.syncLogs)
  renderPersonaAndRevenue(data.audience, data.revenue)
  renderTable(data.articles)

  // Populate manual modal select
  const sel = $('#manualArticleSelect')
  const localOnly = data.articles.filter(a => a.isLocal)
  sel.innerHTML = localOnly.map(a => `<option value="${escapeHtml(a.slug)}">${escapeHtml(a.title)}</option>`).join('')
}

async function fetchDashboard() {
  const res = await fetch(`/api/dashboard?platform=${encodeURIComponent(state.platform)}`)
  const data = await res.json()
  renderAll(data)
}

// Events
$('#platformTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab')
  if (!btn) return
  state.platform = btn.dataset.platform
  document.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el === btn))
  fetchDashboard()
})

$('#searchInput').addEventListener('input', (e) => {
  state.query = e.target.value
  if (state.data) renderTable(state.data.articles)
})

$('#btnRefresh').addEventListener('click', fetchDashboard)

$('#btnDemo').addEventListener('click', async () => {
  const endpoint = state.data?.hasDemoData ? '/api/demo/clear' : '/api/demo/seed'
  await fetch(endpoint, { method: 'POST' })
  await fetchDashboard()
})

$('#btnTheme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  localStorage.setItem('doocs-analytics-theme', next)
})

// Manual modal
const modal = $('#manualModal')
$('#btnManual').addEventListener('click', () => modal.classList.remove('hidden'))
$('#btnCloseModal').addEventListener('click', () => modal.classList.add('hidden'))
$('#btnCancelModal').addEventListener('click', () => modal.classList.add('hidden'))

$('#manualForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const fd = new FormData(e.target)
  const slug = fd.get('articleSlug')
  const article = state.data?.articles.find(a => a.slug === slug)
  const payload = {
    platform: fd.get('platform'),
    source: 'manual',
    items: [{
      platformArticleId: `manual_${slug}`,
      articleSlug: slug,
      title: article?.title || slug,
      views: Number(fd.get('views') || 0),
      likes: Number(fd.get('likes') || 0),
      shares: Number(fd.get('shares') || 0),
      favorites: Number(fd.get('favorites') || 0),
      comments: Number(fd.get('comments') || 0),
      followers: Number(fd.get('followers') || 0),
      completionRate: Number(fd.get('completionPct') || 0) / 100,
      revenue: Number(fd.get('revenue') || 0),
    }],
  }
  await fetch('/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  modal.classList.add('hidden')
  await fetchDashboard()
})

// Init theme & load
if (localStorage.getItem('doocs-analytics-theme') === 'dark') {
  document.documentElement.dataset.theme = 'dark'
}
fetchDashboard()
setInterval(fetchDashboard, 15000)
