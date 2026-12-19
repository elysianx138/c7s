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
  const dashUrl = chrome.runtime.getURL('dashboard.html')
  const tabs = await chrome.tabs.query({ url: dashUrl })
  if (tabs.length > 0 && tabs[0].id) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true })
  }
  else {
    await chrome.tabs.create({ url: dashUrl })
  }
})

// Inspect only the active tab. No content script or page access to account data.
async function activeDemoTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.url || tab.pendingUrl) return null
  const { protocol, host, pathname } = new URL(tab.url)
  if (protocol !== 'https:' || !['eidooc.com', 'elysianx138.github.io'].includes(host)) return null
  return ['/c7s/', '/c7s/index.html'].includes(pathname) ? tab : null
}

btnSync.addEventListener('click', async () => {
  btnSync.disabled = true
  btnSync.textContent = '正在同步…'
  try {
    const demo = await activeDemoTab().catch(() => null)
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
    renderLastSync(res)
    if (res?.ok && demo) {
      const current = await activeDemoTab().catch(() => null)
      if (current?.id === demo.id && current?.url === demo.url) {
        await chrome.tabs.update(demo.id, { url: chrome.runtime.getURL('dashboard.html#wechat') })
      }
    }
  }
  finally {
    btnSync.disabled = false
    btnSync.textContent = '立即同步公众号数据'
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
