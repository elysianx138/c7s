const wechatState = document.getElementById('wechatState')
const hubState = document.getElementById('hubState')
const btnSync = document.getElementById('btnSync')
const scheduleSelect = document.getElementById('scheduleSelect')
const lastSyncBox = document.getElementById('lastSyncBox')

async function checkHub(hubUrl) {
  try {
    const res = await fetch(`${hubUrl}/api/health`)
    const text = await res.text()
    if (res.ok && text === 'doocs-analytics-hub') {
      hubState.textContent = '已连接'
      hubState.className = 'pill pill-ok'
      return true
    }
  }
  catch {}
  hubState.textContent = '未启动'
  hubState.className = 'pill pill-warn'
  return false
}

function renderLastSync(lastSync) {
  if (!lastSync) {
    lastSyncBox.textContent = '尚未同步。请先登录公众号后台，再点击上方按钮同步。'
    return
  }
  const time = new Date(lastSync.at).toLocaleTimeString('zh-CN', { hour12: false })
  lastSyncBox.textContent = `[${time}] ${lastSync.message}`
}

async function refreshStatus() {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' })
  if (status.hasToken) {
    wechatState.textContent = '已就绪'
    wechatState.className = 'pill pill-ok'
  }
  else {
    wechatState.textContent = '需登录后台'
    wechatState.className = 'pill pill-warn'
  }
  scheduleSelect.value = String(status.intervalMinutes ?? 60)
  renderLastSync(status.lastSync)
  await checkHub(status.hubUrl || 'http://127.0.0.1:8810')
}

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
