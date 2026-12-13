// Content script injected into https://mp.weixin.qq.com/*
// 1) Captures WeChat MP session token from URL and stores it locally
// 2) Provides resilient DOM extraction fallback when user is viewing published articles / analytics pages

function captureToken() {
  try {
    const params = new URLSearchParams(window.location.search)
    const token = params.get('token')
    if (token && /^\d+$/.test(token)) {
      chrome.storage.local.set({
        wechatToken: token,
        wechatTokenUpdatedAt: new Date().toISOString(),
      })
    }
  }
  catch {}
}

function parseIntSafe(text) {
  if (!text) return 0
  const cleaned = String(text).replace(/,/g, '').trim()
  const wanMatch = cleaned.match(/([\d.]+)\s*[wW万]/)
  if (wanMatch) return Math.round(Number(wanMatch[1]) * 10000)
  const numMatch = cleaned.match(/\d+/)
  return numMatch ? Number(numMatch[0]) : 0
}

function scrapeVisibleWechatArticles() {
  const items = []
  const seen = new Set()

  // Pattern A: WeChat MP "发表记录 / 首页近期发表" cards
  const blocks = document.querySelectorAll('.weui-desktop-mass__item, .publish_record_item, .weui-desktop-table tbody tr')
  blocks.forEach((el, idx) => {
    const titleEl = el.querySelector('.weui-desktop-mass-appmsg__title, .weui-desktop-mass-media__title, a[title], td:first-child')
    const title = titleEl?.textContent?.trim()
    if (!title || title.length < 2 || seen.has(title)) return
    seen.add(title)

    const linkEl = el.querySelector('a[href*="mp.weixin.qq.com/s"]')
    const dataEls = el.querySelectorAll('.weui-desktop-mass-media__data__inner, .weui-desktop-mass-appmsg__data-item, td')
    const nums = [...dataEls].map(n => parseIntSafe(n.textContent)).filter(n => n >= 0)

    items.push({
      platformArticleId: linkEl?.href || `wx_dom_${idx}_${title.slice(0, 12)}`,
      title,
      url: linkEl?.href || '',
      views: nums[0] || 0,
      likes: nums[1] || 0,
      shares: nums[2] || 0,
      comments: nums[3] || 0,
    })
  })

  return items
}

captureToken()

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'GET_WECHAT_TOKEN') {
    captureToken()
    const params = new URLSearchParams(window.location.search)
    sendResponse({ token: params.get('token') || null })
    return true
  }

  if (msg?.type === 'SCRAPE_WECHAT_DOM') {
    const items = scrapeVisibleWechatArticles()
    sendResponse({ ok: true, items })
    return true
  }
})
