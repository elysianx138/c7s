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

btnSync.addEventListener('click', async () => {
  btnSync.disabled = true
  btnSync.textContent = '正在同步…'
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })
    renderLastSync(res)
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
