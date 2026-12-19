import { getLocalDashboardSummary } from './local-store.js'

export function dashboardOrigin(raw) {
  if (!raw) return null
  const url = new URL(raw)
  if (url.username || url.password) return null
  if (url.origin === 'http://127.0.0.1:8817' && ['/', '/index.html'].includes(url.pathname)) return url.origin
  if (url.protocol === 'https:' && url.host === 'eidooc.com' && ['/c7s/', '/c7s/index.html'].includes(url.pathname)) return url.origin
  return null
}

export function demoPlatform(raw) {
  if (!dashboardOrigin(raw)) return null
  return /^#c7s-sync-(wechat|x|overview|view)-[0-9]+$/.exec(new URL(raw).hash)?.[1] ?? null
}

// Imported backups can include extra fields. Never forward their nested objects.
function fields(row, names) {
  return Object.fromEntries(names.filter(name =>
    ['string', 'number', 'boolean'].includes(typeof row?.[name])
  ).map(name => [name, row[name]]))
}

function webSummary(view) {
  for (const article of view.articles) {
    delete article.note
    delete article.fullText
    for (const [key, item] of Object.entries(article.platforms)) {
      article.platforms[key] = fields(item, ['publishedAt', 'capturedAt'])
    }
  }
  const { audience, revenue } = view
  if (audience) {
    view.audience = fields(audience, ['capturedAt', 'totalFollowers', 'netGain30d', 'handle',
      'following', 'isBlueVerified', 'totalPosts', 'verifiedFollowers', 'activeFollowers24h'])
    for (const name of ['genders', 'ages', 'provinces']) {
      view.audience[name] = (audience[name] || []).map(row => fields(row, ['label', 'count', 'ratio']))
    }
  }
  if (revenue) {
    view.revenue = fields(revenue, ['enabled', 'capturedAt', 'total30d', 'exposureCount', 'clickCount', 'ecpm'])
    view.revenue.daily = (revenue.daily || []).map(row => fields(row, ['date', 'amount', 'exposureCount', 'clickCount', 'ecpm']))
  }
  view.syncLogs = view.syncLogs.map(row => fields(row, ['id', 'capturedAt', 'platform', 'source', 'accepted']))
  return view
}

// Read-only. No direct access to credentials, sync commands, backups or notes.
export async function answerDashboard(message, sender) {
  if (sender.id || sender.frameId !== 0 || !sender.tab || message?.type !== 'C7S_VIEW') return null
  const origin = dashboardOrigin(sender.url)
  if (!origin || sender.origin !== origin || dashboardOrigin(sender.tab.url) !== origin) return null
  if (!['wechat', 'x'].includes(message.platform)) return null
  const key = 'c7sView:' + origin
  if ((await chrome.storage.local.get(key))[key] !== true) return null
  const view = await getLocalDashboardSummary({ platform: message.platform })
  return (await chrome.storage.local.get(key))[key] === true ? webSummary(view) : null
}

export async function handleDemoNavigation(id, change, tab) {
  if (!tab.active || !change.url?.includes('#c7s-sync-')) return
  const platform = demoPlatform(change.url)
  if (!platform) return
  const current = await chrome.tabs.get(id)
  if (!current.active || current.url !== change.url || current.pendingUrl) return
  const target = new URL(change.url)
  target.hash = 'c7s-wait-' + Date.now()
  await chrome.tabs.update(id, { url: target.href })
  const params = new URLSearchParams({ tab: id, platform, page: target.href })
  await chrome.windows.create({
    type: 'popup', width: 480, height: 420, focused: true,
    url: chrome.runtime.getURL('connect.html?' + params),
  })
}
