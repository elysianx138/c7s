import { summarizeDashboard } from './dashboard-summary.js?v=8746e0ead7f1'

// Synthetic fixtures only. The clock is fixed for the lifetime of this tab.
const now = Date.now()
const iso = days => new Date(now - days * 86400000).toISOString()
const date = days => iso(days).slice(0, 10)
const titles = [
  '发布第一个浏览器插件之后，我收到了哪些反馈？', '我用一周时间，把三个重复步骤交给了脚本',
  '把公众号文章改写成短帖，我试了三种开头', '一个人做产品，每周复盘哪些数据？',
  '我把写作工作流搬回了本地', '开源项目的第一份使用说明怎么写',
  '从读者留言里找到的五个选题', '做了一个月独立开发，时间都花在哪了？',
  '用 Markdown 管理选题和草稿', '为什么我把注册页删掉了',
  '给旧电脑搭了一个本地知识库', '把读者访谈变成产品改动',
  '我的第一笔流量主收入', '我是怎么整理一百篇旧文章的',
  '用 AI 整理访谈记录的三个细节', '第一个付费用户从哪里来',
  '一次失败的周末发布', '我用表格算了算自己的创作成本',
  '写了半年公众号，我保留了哪些习惯', '把一篇教程写成可运行的示例',
  '我给自己的插件加上了隐私模式', '做产品之前，我先画了一张草图',
  '如何在本地备份创作数据', '从零搭建个人博客的第一周',
]
const distribution = values => Object.entries(values).map(([label, count]) => ({ label, count, ratio: count / 268 }))
const daily = Array.from({ length: 30 }, (_, i) => ({
  date: date(29 - i), amount: (4 + i * 17 % 37 + (i % 6) * 9) / 100, exposureCount: 32 + i * 41 % 120,
}))
const exposureCount = daily.reduce((n, d) => n + d.exposureCount, 0)
const total30d = daily.reduce((n, d) => n + d.amount, 0)
const db = {
  version: 2, updatedAt: iso(0), snapshots: [], syncLogs: [], notesBySlug: {}, bindings: {},
  audienceByPlatform: {
    wechat: {
      capturedAt: iso(0), totalFollowers: 268, netGain30d: 19,
      genders: distribution({ 男: 146, 女: 120, 未知: 2 }),
      ages: distribution({ '18-25': 53, '26-35': 132, '36-45': 64, '46-60': 19 }),
      provinces: distribution({ 广东: 76, 浙江: 53, 北京: 48, 上海: 41, 江苏: 50 }),
    },
    x: { capturedAt: iso(0), totalFollowers: 182, following: 93, handle: 'c7s_demo', verifiedFollowers: 14, activeFollowers: 38 },
  },
  revenueByPlatform: { wechat: { enabled: true, daily, exposureCount, total30d, ecpm: total30d * 1000 / exposureCount } },
}

for (const platform of ['wechat', 'x']) {
  const x = platform === 'x'
  titles.forEach((title, i) => {
    const age = 1 + i * 2
    const peak = i === (x ? 4 : 6) ? 1860 : 48 + (i * (x ? 173 : 97) + 103) % 425
    const postType = x ? ['original', 'thread', 'original', 'quote', 'reply'][i % 5] : ''
    for (let day = Math.min(13, age); day >= 0; day--) {
      const views = Math.round(peak * (1 - 0.68 * Math.exp((day - age) / 2)) - day) + (i === 8 && !day ? 71 : 0)
      const count = rate => Math.floor(views * rate)
      const metrics = {
        views, likes: count(0.013 + i % 7 / 450), comments: count(0.003), shares: count(0.006),
        followers: count(0.002 + i % 4 / 460),
        ...(x ? { bookmarks: count(0.009), detailExpands: count(0.074), profileVisits: count(0.024),
          urlClicks: count(0.008), engagements: count(0.15), reposts: count(0.005), quotes: count(0.001) }
          : { completionRate: (17 + i * 19 % 49) / 100 }),
      }
      db.snapshots.push({
        source: 'demo', platform, articleSlug: 'demo-' + platform + '-' + i, platformArticleId: String(i + 1),
        title: x ? '开发手记 · ' + title : title, postType, publishedAt: date(age), capturedAt: iso(day), metrics,
      })
    }
  })
}

export const source = {
  getDashboard: ({ platform }) => summarizeDashboard(db, platform),
  saveNote({ articleSlug, note }) { db.notesBySlug[articleSlug] = note },
  exportData: () => structuredClone(db),
}

// The extension ID is a routing hint only. Authorization lives in the extension.
const connectionKey = 'c7s-web-extension'
function rememberExtension() {
  const match = /^#c7s-ready-([a-p]{32})$/.exec(location.hash)
  if (!match) return false
  localStorage.setItem(connectionKey, match[1])
  history.replaceState(null, '', location.pathname + location.search)
  return true
}
rememberExtension()
window.addEventListener('hashchange', () => {
  if (rememberExtension()) location.reload()
})

const companion = localStorage.getItem(connectionKey)
async function readView(platform) {
  if (!companion || window !== top || !globalThis.chrome?.runtime?.sendMessage) return null
  try {
    return await globalThis.chrome.runtime.sendMessage(companion, { type: 'C7S_VIEW', platform })
  }
  catch { return null }
}

if (companion) {
  const first = await readView('wechat')
  if (first?.platform === 'wechat') {
    source.connected = true
    delete source.saveNote
    delete source.exportData
    source.getDashboard = async ({ platform }) => {
      const result = await readView(platform)
      if (result?.platform === platform) return result
      document.body.replaceChildren('连接已断开，请刷新网页。 / Disconnected. Reload the page.')
      throw new Error('Disconnected')
    }
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload() })
  }
}
