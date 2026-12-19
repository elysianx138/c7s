import { getLocalDashboardSummary, importLocalDbBackup, readLocalDb, saveLocalNote } from './local-store.js'

const xAccess = { permissions: ['cookies'], origins: ['https://x.com/*'] }

async function send(type) {
  try {
    return await chrome.runtime.sendMessage({ type }) ?? { ok: false }
  }
  catch (err) {
    return { ok: false, message: err.message }
  }
}

async function sync(platform, includeX = false) {
  if (platform === 'overview' && includeX) {
    const hasX = await chrome.permissions.contains(xAccess)
    const [wechat, x] = await Promise.all([
      send('SYNC_NOW'),
      hasX ? send('SYNC_X') : { ok: false, message: '未授权，已跳过' },
    ])
    const describe = (name, result) => result.ok ? name + '同步成功'
      : name + '未更新：' + (result.message || '同步失败')
    const message = wechat.ok && x.ok ? '' : [describe('公众号', wechat), describe('X', x)].join('\n')
    return { refresh: Boolean(wechat.ok || x.ok), message, results: { wechat, x } }
  }
  if (platform === 'x' && !await chrome.permissions.contains(xAccess)) {
    if (!await chrome.permissions.request(xAccess)) return { denied: true }
  }
  const result = await send(platform === 'x' ? 'SYNC_X' : 'SYNC_NOW')
  return { refresh: Boolean(result.ok), message: result.ok ? '' : result.message || '同步失败' }
}

function initialPlatform() {
  if (location.hash !== '#wechat') return
  history.replaceState(null, '', location.pathname)
  return 'wechat'
}

export const source = {
  initialPlatform,
  hasXAccess: () => chrome.permissions.contains(xAccess),
  getDashboard: getLocalDashboardSummary,
  saveNote: saveLocalNote,
  exportData: readLocalDb,
  importData: importLocalDbBackup,
  sync,
  onUpdate(refresh) {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg?.type === 'C7S_DATA_UPDATED') refresh()
    })
  },
}
