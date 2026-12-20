import { dashboardOrigin } from './demo-handoff.js'
import { source } from './dashboard-source.js'

const params = new URLSearchParams(location.search)
const page = params.get('page')
const origin = dashboardOrigin(page)
const tabId = Number(params.get('tab'))
const platform = params.get('platform')
const names = { view: '', wechat: '公众号', wechat_note: '贴图号', wechat_channels: '视频号', x: 'X', overview: '公众号' }
const namesEn = { view: '', wechat: 'WeChat', wechat_note: 'Image Notes', wechat_channels: 'Channels', x: 'X', overview: 'WeChat' }
if (!origin || !Object.hasOwn(names, platform)) throw new Error('Invalid connection')
const key = 'c7sView:' + origin
const el = id => document.getElementById(id)

function detectInitialLang() {
  const saved = localStorage.getItem('c7s-lang')
  if (saved === 'en' || saved === 'zh') return saved
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

let lang = detectInitialLang()
let hasPartialSync = false
const isEn = () => lang === 'en'
const t = (zh, en) => (isEn() ? en : zh)

function syncButtonLabel() {
  if (platform === 'overview' && el('includeX').checked) {
    return t('同步公众号和 X 并连接', 'Sync WeChat & X and connect')
  }
  return t('同步' + names[platform] + '并连接', 'Sync ' + namesEn[platform] + ' & connect')
}

function applyLang(nextLang) {
  lang = nextLang === 'en' ? 'en' : 'zh'
  localStorage.setItem('c7s-lang', lang)
  document.documentElement.lang = isEn() ? 'en' : 'zh-CN'
  document.title = t('c7s · 连接网页看板', 'c7s · Connect Web Dashboard')
  el('title').textContent = t('c7s · 连接网页看板', 'c7s · Connect Web Dashboard')
  el('btnLang').textContent = isEn() ? '中文' : 'EN'
  el('btnLang').title = isEn() ? '切换为中文' : 'Switch to English'
  el('descPermission').textContent = t(
    '允许此站点读取公众号和 X 的内容标题、表现、画像与收益。信任整个域名后再允许。下次自动连接，可在插件里撤销。',
    'Allow this site to read your WeChat and X post titles, metrics, audience demographics, and revenue summaries. Only allow origins you trust. You can revoke access anytime in the extension popup.',
  )
  el('descPrivacy').textContent = t(
    '不共享登录凭证、备注或完整备份。',
    'Login cookies, private notes, and full JSON backups are never shared.',
  )
  el('includeXLabel').textContent = t('同时同步 X', 'Also sync X')
  el('allow').textContent = hasPartialSync
    ? t('查看已同步的数据', 'View synced data')
    : t('显示已有数据', 'Show existing data')
  el('sync').textContent = syncButtonLabel()
  el('cancel').textContent = t('取消', 'Cancel')
}

el('origin').textContent = origin
el('sync').hidden = platform === 'view'
if (platform === 'overview') {
  source.hasXAccess().then(granted => { el('scope').hidden = !granted })
  el('includeX').onchange = () => {
    el('sync').textContent = syncButtonLabel()
  }
}
if (platform !== 'view') el('allow').before(el('sync'))
if (platform !== 'view') {
  el('sync').classList.add('btn-primary')
  el('allow').classList.remove('btn-primary')
}
el('btnLang')?.addEventListener('click', () => applyLang(isEn() ? 'zh' : 'en'))
el('cancel').onclick = () => window.close()
applyLang(lang)

async function checkTab() {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== page || tab.pendingUrl) throw new Error(t('原网页已变更，请重新连接。', 'The originating tab changed. Please reconnect.'))
}
async function connect(sync) {
  try {
    el('includeX').disabled = el('sync').disabled = el('allow').disabled = true
    await checkTab()
    if (sync) {
      el('status').textContent = t('正在同步…', 'Syncing…')
      const result = await source.sync(platform, el('includeX').checked)
      if (result.refresh && result.message) {
        hasPartialSync = true
        el('status').textContent = result.message + t('。未更新的平台保留上次数据。', ' (other platforms kept previous data).')
        el('allow').textContent = t('查看已同步的数据', 'View synced data')
        el('allow').disabled = false
        return
      }
      if (result.denied || result.message || !result.refresh) {
        throw new Error(result.message || t('同步未完成，请检查平台授权。', 'Sync did not finish. Please check platform permissions.'))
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
    el('includeX').disabled = el('sync').disabled = el('allow').disabled = false
  }
}
el('allow').onclick = () => connect(false)
el('sync').onclick = () => connect(true)
