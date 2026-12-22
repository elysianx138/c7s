const manifest = chrome.runtime.getManifest()
const extVersion = document.getElementById('extVersion')
const wechatDot = document.getElementById('wechatDot')
const wechatState = document.getElementById('wechatState')
const xDot = document.getElementById('xDot')
const xState = document.getElementById('xState')
const btnOpenDashboard = document.getElementById('btnOpenDashboard')
const btnSync = document.getElementById('btnSync')
const scheduleSelect = document.getElementById('scheduleSelect')
const lastSyncBox = document.getElementById('lastSyncBox')
const connectedActions = document.getElementById('connectedActions')
const offline = document.getElementById('openOffline')
const forget = document.getElementById('forgetWeb')
const btnLang = document.getElementById('btnLang')
const statusCard = document.getElementById('statusCard')
const wechatLabel = document.getElementById('wechatLabel')
const moreLabel = document.getElementById('moreLabel')
const scheduleLabel = document.getElementById('scheduleLabel')
const mirrorTokenLabel = document.getElementById('mirrorTokenLabel')
const mirrorTokenInput = document.getElementById('mirrorTokenInput')
const allowMcpSyncLabel = document.getElementById('allowMcpSyncLabel')
const allowMcpSync = document.getElementById('allowMcpSync')
const linkWechatAdmin = document.getElementById('linkWechatAdmin')
const trustTag = document.getElementById('trustTag')
const ghStarTop = document.getElementById('ghStarTop')

function detectInitialLang() {
  const saved = localStorage.getItem('c7s-lang')
  if (saved === 'en' || saved === 'zh') return saved
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

let lang = detectInitialLang()
let lastStatus = null
let syncing = false
const isEn = () => lang === 'en'
const t = (zh, en) => (isEn() ? en : zh)

function formatSyncMessage(message) {
  if (!message || !isEn()) return message || ''
  let out = String(message)
  out = out.replace(/^同步成功：/, 'Synced: ')
  out = out.replace(/^同步失败：/, 'Sync failed: ')
  out = out.replace(/^部分同步：/, 'Partial sync: ')
  out = out.replace(/(\d+)\s*篇长文/, '$1 articles')
  out = out.replace(/（(\d+)\s*篇有阅读）/, ' ($1 with views)')
  out = out.replace(/\+\s*(\d+)\s*篇贴图/, '+ $1 notes')
  out = out.replace(/\+\s*(\d+)\s*条视频/, '+ $1 videos')
  out = out.replace(/\+\s*画像/, '+ audience')
  out = out.replace(/·\s*收益\s*/, '· rev ')
  return out
}

function applyLang(nextLang) {
  lang = nextLang === 'en' ? 'en' : 'zh'
  localStorage.setItem('c7s-lang', lang)
  document.documentElement.lang = isEn() ? 'en' : 'zh-CN'

  if (btnLang) {
    btnLang.textContent = isEn() ? '中文' : 'EN'
    btnLang.title = isEn() ? '切换为中文' : 'Switch to English'
  }
  if (ghStarTop) ghStarTop.title = t('在 GitHub 上 Star 支持 c7s', 'Star c7s on GitHub')
  if (statusCard) statusCard.setAttribute('aria-label', t('平台状态', 'Platform status'))
  if (wechatLabel) wechatLabel.textContent = t('微信公众号', 'WeChat Official')
  if (btnOpenDashboard) btnOpenDashboard.textContent = t('打开网页看板', 'Open Dashboard')
  if (btnSync) {
    btnSync.title = t('立即拉取微信数据', 'Sync WeChat data now')
    const syncSpan = btnSync.querySelector('span')
    if (syncSpan) syncSpan.textContent = syncing ? t('同步中', 'Syncing') : t('同步', 'Sync')
  }
  if (moreLabel) moreLabel.textContent = t('更多设置', 'More settings')
  if (scheduleLabel) scheduleLabel.textContent = t('定时自动拉取', 'Auto-sync interval')
  if (mirrorTokenLabel) mirrorTokenLabel.textContent = t('镜像令牌', 'Mirror token')
  if (mirrorTokenInput) mirrorTokenInput.placeholder = t('可选 Bearer Token', 'Optional Bearer token')
  if (allowMcpSyncLabel) allowMcpSyncLabel.textContent = t('允许 MCP 触发同步', 'Allow MCP-triggered sync')
  if (scheduleSelect) {
    const labels = {
      0: t('仅手动', 'Manual only'),
      30: t('每 30 分钟', 'Every 30 min'),
      60: t('每 1 小时', 'Every 1 hour'),
      240: t('每 4 小时', 'Every 4 hours'),
    }
    for (const opt of scheduleSelect.options) {
      if (labels[opt.value]) opt.textContent = labels[opt.value]
    }
  }
  if (linkWechatAdmin) linkWechatAdmin.textContent = t('公众号后台 ↗', 'WeChat MP ↗')
  if (offline) offline.textContent = t('本地备注与备份', 'Local notes & backup')
  if (forget) forget.textContent = t('撤销网页授权', 'Revoke web access')
  if (trustTag) trustTag.textContent = t('Local-First · 零云端上传', 'Local-First · Zero cloud upload')

  renderStatusFields(lastStatus)
}

function renderStatusFields(status) {
  if (!status) {
    wechatDot.className = 'dot dot-muted'
    wechatState.textContent = t('检测中…', 'Checking…')
    wechatState.className = 'state-text'
    xDot.className = 'dot dot-muted'
    xState.textContent = t('按需授权', 'On-demand')
    xState.className = 'state-text'
    renderLastSync(null)
    return
  }

  if (status?.hasToken) {
    wechatDot.className = 'dot dot-ok'
    wechatState.textContent = t('已就绪', 'Ready')
    wechatState.className = 'state-text state-ok'
  }
  else {
    wechatDot.className = 'dot dot-warn'
    wechatState.textContent = t('需登录', 'Sign in')
    wechatState.className = 'state-text state-warn'
  }

  if (status?.hasXPermission) {
    xDot.className = 'dot dot-ok'
    xState.textContent = t('已授权', 'Authorized')
    xState.className = 'state-text state-ok'
  }
  else {
    xDot.className = 'dot dot-muted'
    xState.textContent = t('按需授权', 'On-demand')
    xState.className = 'state-text'
  }

  scheduleSelect.value = String(status?.intervalMinutes ?? 0)
  renderLastSync(status?.lastSync)
}

// Single source of truth: read version & repo URL from manifest
if (extVersion && manifest.version) {
  extVersion.textContent = `v${manifest.version}`
}
if (manifest.homepage_url) {
  for (const id of ['ghStarTop', 'ghStarFoot']) {
    const el = document.getElementById(id)
    if (el) el.href = manifest.homepage_url
  }
}

function renderLastSync(lastSync) {
  if (!lastSync) {
    lastSyncBox.textContent = t('尚未同步 · 登录后点击「同步」即可开始', 'Not synced yet · Sign in and click Sync to start')
    return
  }
  const time = new Date(lastSync.at).toLocaleTimeString(isEn() ? 'en-US' : 'zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  lastSyncBox.textContent = `${time} · ${formatSyncMessage(lastSync.message)}`
}

async function refreshStatus() {
  lastStatus = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  renderStatusFields(lastStatus)
}

async function webKeys() {
  const matches = manifest.externally_connectable.matches
  const keys = matches.map(pattern => {
    const url = new URL(pattern)
    if (url.hostname === '127.0.0.1') url.port = '8817'
    return 'c7sView:' + url.origin
  })
  const values = await chrome.storage.local.get(keys)
  return keys.filter(key => values[key] === true).reverse()
}

function defaultWebOrigin() {
  const matches = manifest.externally_connectable?.matches || []
  const httpsMatch = matches.find(p => p.startsWith('https://'))
  if (httpsMatch) return new URL(httpsMatch).origin
  const first = matches[0] ? new URL(matches[0]) : null
  if (!first) return null
  if (first.hostname === '127.0.0.1') first.port = '8817'
  return first.origin
}

function dashboardUrlForOrigin(origin) {
  return origin ? origin + (origin.startsWith('https:') ? '/c7s/' : '/') : chrome.runtime.getURL('dashboard.html')
}

btnOpenDashboard.addEventListener('click', async () => {
  const [key] = await webKeys()
  const authorizedOrigin = key?.slice('c7sView:'.length)
  const targetOrigin = authorizedOrigin || defaultWebOrigin()
  const dashUrl = dashboardUrlForOrigin(targetOrigin)
  const tabs = await chrome.tabs.query({ url: dashUrl })
  if (tabs.length > 0 && tabs[0].id) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true })
  }
  else {
    await chrome.tabs.create({
      url: authorizedOrigin ? dashUrl + '#c7s-ready-' + chrome.runtime.id : dashUrl,
    })
  }
})

offline.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }))

webKeys().then(keys => {
  const hasWeb = keys.length > 0
  forget.hidden = !hasWeb
  connectedActions.hidden = false
  offline.hidden = false
  btnOpenDashboard.textContent = t('打开网页看板', 'Open Dashboard')
})

forget.addEventListener('click', async () => {
  await chrome.storage.local.remove(await webKeys())
  forget.hidden = true
  connectedActions.hidden = false
  offline.hidden = false
  btnOpenDashboard.textContent = t('打开网页看板', 'Open Dashboard')
})

btnSync.addEventListener('click', async () => {
  const label = btnSync.querySelector('span')
  syncing = true
  btnSync.disabled = true
  if (label) label.textContent = t('同步中', 'Syncing')
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
    lastStatus = { ...(lastStatus || {}), lastSync: res }
    renderLastSync(res)
  }
  finally {
    syncing = false
    btnSync.disabled = false
    if (label) label.textContent = t('同步', 'Sync')
    await refreshStatus()
  }
})

scheduleSelect.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'SET_SCHEDULE',
    intervalMinutes: Number(scheduleSelect.value),
  })
})

if (mirrorTokenInput) {
  chrome.storage.local.get({ mirrorToken: '' }).then(({ mirrorToken }) => {
    mirrorTokenInput.value = String(mirrorToken || '')
  })
  mirrorTokenInput.addEventListener('change', async () => {
    await chrome.storage.local.set({ mirrorToken: mirrorTokenInput.value.trim() })
  })
}

if (allowMcpSync) {
  chrome.storage.local.get({ allowMcpSync: true }).then((res) => {
    allowMcpSync.checked = res.allowMcpSync !== false
  })
  allowMcpSync.addEventListener('change', async () => {
    await chrome.storage.local.set({ allowMcpSync: allowMcpSync.checked })
  })
}

btnLang?.addEventListener('click', () => {
  applyLang(isEn() ? 'zh' : 'en')
})

applyLang(lang)
refreshStatus()
