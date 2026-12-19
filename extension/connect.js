import { dashboardOrigin } from './demo-handoff.js'
import { source } from './dashboard-source.js'

const params = new URLSearchParams(location.search)
const page = params.get('page')
const origin = dashboardOrigin(page)
const tabId = Number(params.get('tab'))
const platform = params.get('platform')
const names = { view: '', wechat: '公众号', x: 'X', overview: '已授权平台' }
if (!origin || !Object.hasOwn(names, platform)) throw new Error('Invalid connection')
const key = 'c7sView:' + origin
const el = id => document.getElementById(id)
el('origin').textContent = origin
el('sync').hidden = platform === 'view'
if (platform !== 'view') el('allow').before(el('sync'))
el('sync').textContent = '同步' + names[platform] + '并连接'
if (platform !== 'view') {
  el('sync').classList.add('btn-primary')
  el('allow').classList.remove('btn-primary')
}
el('cancel').onclick = () => window.close()
async function checkTab() {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== page || tab.pendingUrl) throw new Error('原网页已变更，请重新连接。')
}
async function connect(sync) {
  try {
    el('sync').disabled = el('allow').disabled = true
    await checkTab()
    if (sync) {
      el('status').textContent = '正在同步…'
      const result = await source.sync(platform)
      if (result.denied || result.message || !result.refresh) {
        throw new Error(result.message || '同步未完成，请检查平台授权。')
      }
    }
    await checkTab()
    await chrome.storage.local.set({ [key]: true })
    const back = new URL(page)
    back.hash = 'c7s-ready-' + chrome.runtime.id
    await chrome.tabs.update(tabId, { url: back.href })
    window.close()
  }
  catch (err) {
    el('status').textContent = err.message
    el('sync').disabled = el('allow').disabled = false
  }
}
el('allow').onclick = () => connect(false)
el('sync').onclick = () => connect(true)
