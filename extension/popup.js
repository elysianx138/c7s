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
    lastSyncBox.textContent = '尚未同步 · 登录后点击「同步」即可开始'
    return
  }
  const time = new Date(lastSync.at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  lastSyncBox.textContent = `${time} · ${lastSync.message}`
}

async function refreshStatus() {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  if (status?.hasToken) {
    wechatDot.className = 'dot dot-ok'
    wechatState.textContent = '已就绪'
    wechatState.className = 'state-text state-ok'
  }
  else {
    wechatDot.className = 'dot dot-warn'
    wechatState.textContent = '需登录'
    wechatState.className = 'state-text state-warn'
  }

  if (status?.hasXPermission) {
    xDot.className = 'dot dot-ok'
    xState.textContent = '已授权'
    xState.className = 'state-text state-ok'
  }
  else {
    xDot.className = 'dot dot-muted'
    xState.textContent = '按需授权'
    xState.className = 'state-text'
  }

  scheduleSelect.value = String(status?.intervalMinutes ?? 0)
  renderLastSync(status?.lastSync)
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

btnOpenDashboard.addEventListener('click', async () => {
  const [key] = await webKeys()
  const origin = key?.slice('c7sView:'.length)
  const dashUrl = origin
    ? origin + (origin.startsWith('https:') ? '/c7s/' : '/')
    : chrome.runtime.getURL('dashboard.html')
  const tabs = await chrome.tabs.query({ url: dashUrl })
  if (tabs.length > 0 && tabs[0].id) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true })
  }
  else {
    await chrome.tabs.create({ url: origin ? dashUrl + '#c7s-ready-' + chrome.runtime.id : dashUrl })
  }
})

offline.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }))

webKeys().then(keys => {
  const hasWeb = keys.length > 0
  connectedActions.hidden = !hasWeb
  offline.hidden = forget.hidden = !hasWeb
  btnOpenDashboard.textContent = hasWeb ? '打开网页看板' : '打开数据看板'
})

forget.addEventListener('click', async () => {
  await chrome.storage.local.remove(await webKeys())
  connectedActions.hidden = true
  offline.hidden = forget.hidden = true
  btnOpenDashboard.textContent = '打开数据看板'
})

btnSync.addEventListener('click', async () => {
  const label = btnSync.querySelector('span')
  btnSync.disabled = true
  if (label) label.textContent = '同步中'
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
    renderLastSync(res)
  }
  finally {
    btnSync.disabled = false
    if (label) label.textContent = '同步'
    await refreshStatus()
  }
})

scheduleSelect.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'SET_SCHEDULE',
    intervalMinutes: Number(scheduleSelect.value),
  })
})

refreshStatus()
