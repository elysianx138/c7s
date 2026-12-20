import { getLocalDashboardSummary, readLocalDb } from './local-store.js'

const xAccess = { permissions: ['cookies'], origins: ['https://x.com/*'] }
const channelsAccess = { origins: ['https://channels.weixin.qq.com/*'] }

async function send(type, payload = {}) {
  try {
    return await chrome.runtime.sendMessage({ type, ...payload }) ?? { ok: false }
  }
  catch (err) {
    return { ok: false, message: err.message }
  }
}

async function saveNote({ articleSlug, note }) {
  const result = await send('SAVE_NOTE', { articleSlug, note })
  if (!result.ok) throw new Error(result.message || '保存失败')
  return result
}

async function importData(backup) {
  const result = await send('IMPORT_BACKUP', { backup })
  if (!result.ok) throw new Error(result.message || '导入失败')
  return result
}

async function sync(platform, includeX = false) {
  if (platform === 'overview' && includeX) {
    const hasX = await chrome.permissions.contains(xAccess)
    const wechat = await send('SYNC_NOW')
    const x = hasX ? await send('SYNC_X') : { ok: false, message: '未授权，已跳过' }
    const isPartial = result => Boolean(result.partial || result.truncated || result.audienceUpdated === false)
    const hasIssue = result => !result.ok || isPartial(result) || Boolean(result.mirrorWarning)
    const describe = (name, result) => {
      if (!result.ok) return name + '未更新：' + (result.message || '同步失败')
      if (isPartial(result)) return name + (result.message || '部分同步') + (result.mirrorWarning && !String(result.message || '').includes(result.mirrorWarning) ? ` · ${result.mirrorWarning}` : '')
      if (result.mirrorWarning) return name + '本地已同步，但' + result.mirrorWarning
      return name + '同步成功'
    }
    const message = (!hasIssue(wechat) && !hasIssue(x))
      ? ''
      : [describe('公众号', wechat), describe('X', x)].join('\n')
    return { refresh: Boolean(wechat.ok || x.ok), message, results: { wechat, x } }
  }
  if (platform === 'x' && !await chrome.permissions.contains(xAccess)) {
    if (!await chrome.permissions.request(xAccess)) return { denied: true }
  }
  if (platform === 'wechat_channels' && !await chrome.permissions.contains(channelsAccess)) {
    if (!await chrome.permissions.request(channelsAccess)) return { denied: true, message: '未授予视频号助手访问权限，无法读取当前浏览器的登录态。' }
  }
  const msgType = platform === 'x'
    ? 'SYNC_X'
    : (platform === 'wechat_channels' ? 'SYNC_CHANNELS' : 'SYNC_NOW')
  const result = await send(msgType)
  const partial = Boolean(result.partial || result.truncated || result.audienceUpdated === false || result.mirrorWarning)
  return {
    refresh: Boolean(result.ok),
    message: result.ok
      ? (partial ? (result.message || result.mirrorWarning || '') : '')
      : result.message || '同步失败',
  }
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
  saveNote,
  exportData: readLocalDb,
  importData,
  sync,
  onUpdate(refresh) {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg?.type === 'C7S_DATA_UPDATED') refresh()
    })
  },
}
