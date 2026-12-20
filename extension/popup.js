const wechatState = document.getElementById('wechatState')
const btnOpenDashboard = document.getElementById('btnOpenDashboard')
const btnSync = document.getElementById('btnSync')
const scheduleSelect = document.getElementById('scheduleSelect')
const lastSyncBox = document.getElementById('lastSyncBox')

function renderLastSync(lastSync) {
  if (!lastSync) {
    lastSyncBox.textContent = '尚未同步。请先登录公众号后台，再点击「立即同步」。'
    return
  }
  const time = new Date(lastSync.at).toLocaleTimeString('zh-CN', { hour12: false })
  lastSyncBox.textContent = `[${time}] ${lastSync.message}`
}

async function refreshStatus() {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  if (status?.hasToken) {
    wechatState.textContent = '已就绪'
    wechatState.className = 'pill pill-ok'
  }
  else {
    wechatState.textContent = '需登录后台'
    wechatState.className = 'pill pill-warn'
  }
  scheduleSelect.value = String(status?.intervalMinutes ?? 60)
  renderLastSync(status?.lastSync)
}

btnOpenDashboard.addEventListener('click', async () => {
  const [key] = await webKeys()
  const origin = key?.slice('c7sView:'.length)
  const fallbackUrl = chrome.runtime.getURL('dashboard.html')
  const dashUrl = origin ? origin + (origin.startsWith('https:') ? '/c7s/' : '/') : fallbackUrl
  const tabs = await chrome.tabs.query({ url: dashUrl })
  if (tabs.length > 0 && tabs[0].id) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true })
  }
  else {
    await chrome.tabs.create({ url: origin ? dashUrl + '#c7s-ready-' + chrome.runtime.id : dashUrl })
  }
})

const forget = document.getElementById('forgetWeb')
async function webKeys() {
  const matches = chrome.runtime.getManifest().externally_connectable.matches
  const keys = matches.map(pattern => {
    const url = new URL(pattern)
    if (url.hostname === '127.0.0.1') url.port = '8817'
    return 'c7sView:' + url.origin
  })
  const values = await chrome.storage.local.get(keys)
  return keys.filter(key => values[key] === true).reverse()
}
const offline = document.getElementById('openOffline')
offline.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }))
webKeys().then(keys => {
  offline.hidden = forget.hidden = !keys.length
  if (keys.length) btnOpenDashboard.textContent = '打开网页看板'
})
forget.addEventListener('click', async () => {
  await chrome.storage.local.remove(await webKeys())
  offline.hidden = forget.hidden = true
  btnOpenDashboard.textContent = '打开数据看板'
})

btnSync.addEventListener('click', async () => {
  btnSync.disabled = true
  btnSync.textContent = '正在同步…'
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
    renderLastSync(res)
  }
  finally {
    btnSync.disabled = false
    btnSync.textContent = '立即同步微信数据'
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
