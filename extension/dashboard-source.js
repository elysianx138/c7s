import { getLocalDashboardSummary, importLocalDbBackup, readLocalDb, saveLocalNote } from './local-store.js'

const xAccess = { permissions: ['cookies'], origins: ['https://x.com/*'] }

async function sync(platform) {
  const send = type => chrome.runtime.sendMessage({ type })
  if (platform === 'overview') {
    // Overview never prompts for optional X access.
    const hasX = await chrome.permissions.contains(xAccess)
    const results = await Promise.all(hasX ? [send('SYNC_NOW'), send('SYNC_X')] : [send('SYNC_NOW')])
    const message = results.some(r => r?.ok) ? '' : results.map(r => r?.message).filter(Boolean).join('\n')
    return { refresh: true, message }
  }
  if (platform === 'x' && !await chrome.permissions.contains(xAccess)) {
    if (!await chrome.permissions.request(xAccess)) return { denied: true }
  }
  const result = await send(platform === 'x' ? 'SYNC_X' : 'SYNC_NOW')
  return { refresh: Boolean(result?.ok), message: result?.ok ? '' : result?.message }
}

function initialPlatform() {
  if (location.hash !== '#wechat') return
  history.replaceState(null, '', location.pathname)
  return 'wechat'
}

export const source = {
  initialPlatform,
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
