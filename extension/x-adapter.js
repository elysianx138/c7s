import { ingestLocalPayload } from './local-store.js'
import { postToMirror } from './mirror-client.js'

export const X_WEB_BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'

export const DEFAULT_X_SYNC_DAYS = 90
export const DEFAULT_X_MAX_PAGES = 5
export const DEFAULT_X_MAX_ITEMS = 200

export const DEFAULT_QUERY_IDS = {
  UserByScreenName: 'AMIBMjtxEEATh4z8V9GtRg',
  UserOriginalsTimeline: 'Rf7jALCjMzGchW8lPvEIEw',
  UserTweetsAndReplies: 'aQXjvQsOTuExO1EsFvyIaQ',
  contentPageQuery: '87CtdocWBkLewlTm3bvYaA',
  accountOverviewDailyQuery: 'sklI2pXJvdvnG7seZKtivg',
}

export const CONTENT_REQUESTED_METRICS = [
  'Impressions',
  'Likes',
  'Engagements',
  'Bookmark',
  'Share',
  'Follows',
  'Replies',
  'Retweets',
  'ProfileVisits',
  'DetailExpands',
  'UrlClicks',
  'HashtagClicks',
  'PermalinkClicks',
  'MediaViews',
  'VideoViews',
]

export function buildContentQueryVariables(now = new Date(), days = DEFAULT_X_SYNC_DAYS, maxResults = DEFAULT_X_MAX_ITEMS) {
  const end = new Date(now)
  const start = new Date(end.getTime() - Math.max(1, days - 1) * 86400_000)
  return {
    from_time: `${start.toISOString().slice(0, 10)}T00:00:00.000Z`,
    to_time: `${end.toISOString().slice(0, 10)}T23:59:59.999Z`,
    max_results: maxResults,
    query_page_size: 100,
    requested_metrics: CONTENT_REQUESTED_METRICS,
  }
}

export function buildOverviewQueryVariables(now = new Date(), days = 7) {
  const end = new Date(now)
  const spanDays = Math.max(1, days)
  const endDayMs = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) + 86400_000
  const curFromMs = endDayMs - spanDays * 86400_000
  const prevToMs = curFromMs
  const prevFromMs = prevToMs - spanDays * 86400_000
  const backfillFromMs = endDayMs - 2 * 86400_000
  const backfillToMs = endDayMs
  return {
    include_previous: true,
    current_from: curFromMs,
    current_from_iso: new Date(curFromMs).toISOString(),
    current_to: endDayMs,
    current_to_iso: new Date(endDayMs).toISOString(),
    prev_from: prevFromMs,
    prev_from_iso: new Date(prevFromMs).toISOString(),
    prev_to: prevToMs,
    prev_to_iso: new Date(prevToMs).toISOString(),
    backfill_from: backfillFromMs,
    backfill_to: backfillToMs,
    show_realtime_active_followers: true,
    show_verified_followers: true,
  }
}

function extractMetricCount(val, prefer24h = false) {
  if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) {
    return toNonNegInt(val)
  }
  if (Array.isArray(val)) {
    if (prefer24h) {
      for (const el of val) {
        if (!el || typeof el !== 'object') continue
        const labelHit = ['window', 'period', 'timeframe', 'range', 'label', 'key', 'bucket', 'name']
          .some(f => typeof el[f] === 'string' && /24h|24_h|last_24|1d|day/i.test(el[f]))
        if (labelHit) {
          const hit = extractMetricCount(el, true)
          if (hit > 0) return hit
        }
      }
    }
    for (const el of val) {
      const n = extractMetricCount(el, prefer24h)
      if (n > 0) return n
    }
    return 0
  }
  if (val && typeof val === 'object') {
    const entries = Object.entries(val)
    if (prefer24h) {
      for (const [k, v] of entries) {
        if (/24h|24_h|last_24|hours_24|1d|daily/i.test(k)) {
          const n = extractMetricCount(v, true)
          if (n > 0) return n
        }
      }
      for (const [k, v] of entries) {
        if (/count|value|total|current|active/i.test(k)) {
          const n = extractMetricCount(v, true)
          if (n > 0) return n
        }
      }
    }
    else {
      for (const [k, v] of entries) {
        if (/count|value|total|current/i.test(k)) {
          const n = extractMetricCount(v, false)
          if (n > 0) return n
        }
      }
    }
    for (const [, v] of entries) {
      const n = extractMetricCount(v, prefer24h)
      if (n > 0) return n
    }
  }
  return 0
}

export function parseAccountOverviewMetrics(json) {
  let verifiedFollowers = 0
  let activeFollowers24h = 0
  if (!json || typeof json !== 'object') return { verifiedFollowers, activeFollowers24h }

  const stack = [json]
  const visited = new Set()
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object' || visited.has(node)) continue
    visited.add(node)
    if (Array.isArray(node)) {
      for (const el of node) stack.push(el)
      continue
    }
    for (const [k, v] of Object.entries(node)) {
      if (/verified_follower/i.test(k)) {
        const n = extractMetricCount(v, false)
        if (n > verifiedFollowers) verifiedFollowers = n
      }
      if (/active_follower/i.test(k)) {
        const n = extractMetricCount(v, true)
        if (n > activeFollowers24h) activeFollowers24h = n
      }
      if (v && typeof v === 'object') {
        stack.push(v)
      }
    }
  }
  return { verifiedFollowers, activeFollowers24h }
}

const DEFAULT_FEATURES = {
  rweb_tipjar_consumption_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  creator_subscriptions_quote_tweet_preview_api_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_video_timestamps_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false,
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Extract GraphQL queryId -> operationName mappings from X web client JS bundle text.
 */
export function extractQueryIdsFromBundle(jsText = '') {
  const out = {}
  const re = /queryId:"([A-Za-z0-9_-]+)",operationName:"([A-Za-z0-9_]+)"/g
  let m
  while ((m = re.exec(jsText)) !== null) {
    out[m[2]] = m[1]
  }
  return out
}

/**
 * Extract numeric user restId from X's `twid` cookie (`u%3D12345` or `u=12345`).
 */
export function parseTwidUserId(cookieValue = '') {
  const decoded = decodeURIComponent(String(cookieValue || ''))
  const m = decoded.match(/(?:^|&)u=(\d+)/) || decoded.match(/^u=(\d+)$/)
  return m ? m[1] : ''
}

function toNonNegInt(v) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
}

function summarizeTitle(fullText = '') {
  const line = String(fullText || '')
    .split(/\r?\n/)
    .map(s => s.trim())
    .find(Boolean) || '(无正文推文)'
  return line.length > 110 ? `${line.slice(0, 109)}…` : line
}

function formatDateYmd(dateInput) {
  if (!dateInput) return ''
  const d = typeof dateInput === 'number' ? new Date(dateInput) : new Date(String(dateInput))
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

/**
 * Normalize User GraphQL payload (supports both modern relationship_counts and legacy fields).
 */
export function parseUserByScreenName(json) {
  const raw = json?.data?.user?.result || json
  const user = raw?.__typename === 'UserWithVisibilityResults' ? raw.user : raw
  if (!user || typeof user !== 'object') return null

  const legacy = user.legacy || {}
  const core = user.core || {}
  const rel = user.relationship_counts || {}
  const tweetCounts = user.tweet_counts || {}

  const restId = String(user.rest_id || '')
  const screenName = String(core.screen_name || legacy.screen_name || '')
  if (!restId && !screenName) return null

  return {
    restId,
    screenName,
    name: String(core.name || legacy.name || ''),
    isBlueVerified: Boolean(user.is_blue_verified),
    followersCount: toNonNegInt(rel.followers ?? legacy.followers_count),
    followingCount: toNonNegInt(rel.following ?? legacy.friends_count),
    statusesCount: toNonNegInt(tweetCounts.statuses ?? legacy.statuses_count),
  }
}

function unwrapTweetResult(raw) {
  let cur = raw
  if (!cur || typeof cur !== 'object') return null
  if (cur.__typename === 'TweetWithVisibilityResults' && cur.tweet) {
    cur = cur.tweet
  }
  if (!cur.legacy || !cur.rest_id) return null
  return cur
}

function classifyPostType(legacy, tweet, ownerScreenName = '') {
  const ownerLower = String(ownerScreenName || '').toLowerCase()
  if (legacy.is_quote_status || tweet.quoted_status_result) return 'quote'
  if (legacy.in_reply_to_status_id_str) {
    const replyTo = String(legacy.in_reply_to_screen_name || '').toLowerCase()
    if (ownerLower && replyTo === ownerLower) return 'thread'
    return 'reply'
  }
  return 'original'
}

function parseSingleTweet(rawTweet, ownerScreenName = '') {
  const tweet = unwrapTweetResult(rawTweet)
  if (!tweet) return null
  const legacy = tweet.legacy
  // Exclude retweets of other accounts so personal metrics aren't inflated
  if (legacy.retweeted_status_result || tweet.retweeted_status_result) return null

  const authorProfile = parseUserByScreenName(tweet.core?.user_results?.result)
  const screenName = authorProfile?.screenName || ownerScreenName || ''
  if (ownerScreenName && screenName && screenName.toLowerCase() !== ownerScreenName.toLowerCase()) {
    return null
  }

  const fullText = String(tweet.note_tweet?.note_tweet_results?.result?.text || legacy.full_text || '').trim()
  const id = String(tweet.rest_id)
  const likes = toNonNegInt(legacy.favorite_count)
  const replies = toNonNegInt(legacy.reply_count)
  const reposts = toNonNegInt(legacy.retweet_count)
  const quotes = toNonNegInt(legacy.quote_count)
  const hasBookmarks = legacy.bookmark_count !== undefined && legacy.bookmark_count !== null
  const bookmarks = hasBookmarks ? toNonNegInt(legacy.bookmark_count) : undefined
  const views = toNonNegInt(tweet.views?.count)
  const mediaList = legacy.extended_entities?.media || legacy.entities?.media || []
  const urls = legacy.entities?.urls || []

  return {
    item: {
      platformArticleId: id,
      title: summarizeTitle(fullText),
      fullText,
      publishedAt: formatDateYmd(legacy.created_at),
      url: screenName ? `https://x.com/${screenName}/status/${id}` : `https://x.com/i/web/status/${id}`,
      postType: classifyPostType(legacy, tweet, ownerScreenName || screenName),
      authorHandle: screenName ? `@${screenName}` : '',
      hasMedia: Boolean(mediaList.length > 0 || tweet.article),
      hasLink: Boolean(urls.some(u => u?.expanded_url && !String(u.expanded_url).includes('x.com/'))),
      views,
      impressions: views,
      likes,
      comments: replies,
      reposts,
      quotes,
      shares: reposts + quotes,
      ...(hasBookmarks ? { bookmarks } : {}),
    },
    authorProfile,
  }
}

/**
 * Parse X GraphQL timeline responses (`UserOriginalsTimeline` / `UserTweetsAndReplies`).
 */
export function parseTimelineTweets(json, ownerScreenName = '') {
  const timeline = json?.data?.user?.result?.timeline_v2?.timeline
    || json?.data?.user?.result?.timeline?.timeline
    || json?.data?.user?.result?.timeline
  const instructions = Array.isArray(timeline?.instructions) ? timeline.instructions : []

  const items = []
  const seen = new Set()
  let authorProfile = null
  let nextCursor = ''

  const collectTweet = (raw) => {
    const parsed = parseSingleTweet(raw, ownerScreenName)
    if (!parsed) return
    if (!authorProfile && parsed.authorProfile) authorProfile = parsed.authorProfile
    if (seen.has(parsed.item.platformArticleId)) return
    seen.add(parsed.item.platformArticleId)
    items.push(parsed.item)
  }

  for (const inst of instructions) {
    if (inst.type === 'TimelinePinEntry' && inst.entry?.content?.itemContent?.tweet_results?.result) {
      collectTweet(inst.entry.content.itemContent.tweet_results.result)
    }
    const entries = Array.isArray(inst.entries) ? inst.entries : []
    for (const entry of entries) {
      const c = entry.content || {}
      if (c.entryType === 'TimelineTimelineCursor' && c.cursorType === 'Bottom' && c.value) {
        nextCursor = String(c.value)
        continue
      }
      if (c.itemContent?.tweet_results?.result) {
        collectTweet(c.itemContent.tweet_results.result)
      }
      if (Array.isArray(c.items)) {
        for (const sub of c.items) {
          if (sub?.item?.itemContent?.tweet_results?.result) {
            collectTweet(sub.item.itemContent.tweet_results.result)
          }
        }
      }
    }
  }

  return { items, nextCursor, authorProfile }
}

function readOrganicMetricsMap(rawMetrics) {
  const out = {}
  if (Array.isArray(rawMetrics)) {
    for (const m of rawMetrics) {
      if (m?.metric_type) out[m.metric_type] = toNonNegInt(m.metric_value)
    }
    return out
  }
  if (rawMetrics && typeof rawMetrics === 'object') {
    for (const [k, v] of Object.entries(rawMetrics)) {
      if (v && typeof v === 'object' && 'metric_value' in v) out[k] = toNonNegInt(v.metric_value)
      else out[k] = toNonNegInt(v)
    }
  }
  return out
}

function classifyAnalyticsPostType(node, details, fullText) {
  if (
    details?.in_reply_to_status_id_str
    || details?.in_reply_to_user_id_str
    || details?.in_reply_to_screen_name
    || node?.in_reply_to_status_id_str
    || node?.in_reply_to_screen_name
    || /^@[A-Za-z0-9_]{1,15}(?:\s|$)/.test(String(fullText || '').trim())
  ) {
    return 'reply'
  }
  if (details?.is_quote_status || details?.quoted_status_id_str) {
    return 'quote'
  }
  return 'original'
}

/**
 * Parse `contentPageQuery` responses into a Map<tweetId, normalizedAnalyticsRecord>.
 */
export function parseContentAnalyticsPage(json) {
  const map = new Map()
  const stack = [json]
  const visited = new Set()

  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object' || visited.has(node)) continue
    visited.add(node)

    if (Array.isArray(node)) {
      for (const el of node) stack.push(el)
      continue
    }

    if (node.organic_metrics_total) {
      const m = readOrganicMetricsMap(node.organic_metrics_total)
      const id = String(node.rest_id || node.post_id || node.id_str || node.tweet_id || node.id || '')
      if (/^\d+$/.test(id)) {
        const details = node.details || {}
        const counts = node.counts || {}
        const fullText = String(details.full_text || '').trim()
        map.set(id, {
          platformArticleId: id,
          fullText,
          title: fullText ? summarizeTitle(fullText) : '',
          postType: classifyAnalyticsPostType(node, details, fullText),
          publishedAt: formatDateYmd(details.created_at_ms || details.created_at),
          hasMedia: Array.isArray(details.media_entities2) && details.media_entities2.length > 0,
          hasLink: Array.isArray(details.url_entities) && details.url_entities.length > 0,
          views: toNonNegInt(m.Impressions ?? node.views?.count),
          likes: toNonNegInt(m.Likes ?? counts.favorite_count),
          comments: toNonNegInt(m.Replies ?? counts.reply_count),
          reposts: toNonNegInt(m.Retweets ?? counts.retweet_count),
          bookmarks: toNonNegInt(m.Bookmark ?? counts.bookmark_count),
          engagements: toNonNegInt(m.Engagements),
          detailExpands: toNonNegInt(m.DetailExpands),
          profileVisits: toNonNegInt(m.ProfileVisits),
          urlClicks: toNonNegInt(m.UrlClicks ?? m.LinkClicks),
          followers: toNonNegInt(m.Follows),
          mediaViews: toNonNegInt(m.MediaViews ?? m.VideoViews),
        })
      }
    }

    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') stack.push(val)
    }
  }

  return map
}

/**
 * Merge Layer A timeline tweets with Layer B author-only content analytics metrics.
 */
export function mergeTimelineAndAnalytics(
  timelineItems = [],
  analyticsMap = new Map(),
  ownerHandle = '',
  { maxItems = DEFAULT_X_MAX_ITEMS } = {},
) {
  const merged = new Map()
  const handleClean = String(ownerHandle || '').replace(/^@/, '')

  for (const item of timelineItems) {
    merged.set(item.platformArticleId, { ...item })
  }

  for (const [id, extra] of analyticsMap.entries()) {
    const existing = merged.get(id)
    if (existing) {
      merged.set(id, {
        ...existing,
        views: Math.max(existing.views || 0, extra.views || 0),
        impressions: Math.max(existing.impressions || 0, extra.views || 0),
        likes: Math.max(existing.likes || 0, extra.likes || 0),
        comments: Math.max(existing.comments || 0, extra.comments || 0),
        reposts: Math.max(existing.reposts || 0, extra.reposts || 0),
        shares: Math.max(existing.shares || 0, (extra.reposts || 0) + (existing.quotes || 0)),
        bookmarks: Math.max(existing.bookmarks || 0, extra.bookmarks || 0),
        followers: extra.followers || existing.followers || 0,
        detailExpands: extra.detailExpands || 0,
        profileVisits: extra.profileVisits || 0,
        urlClicks: extra.urlClicks || 0,
        engagements: extra.engagements || 0,
        mediaViews: extra.mediaViews || 0,
      })
    }
    else if (extra.fullText) {
      merged.set(id, {
        platformArticleId: id,
        title: extra.title || summarizeTitle(extra.fullText),
        fullText: extra.fullText,
        publishedAt: extra.publishedAt || '',
        url: handleClean ? `https://x.com/${handleClean}/status/${id}` : `https://x.com/i/web/status/${id}`,
        postType: extra.postType || 'original',
        authorHandle: handleClean ? `@${handleClean}` : '',
        hasMedia: extra.hasMedia,
        hasLink: extra.hasLink,
        views: extra.views,
        impressions: extra.views,
        likes: extra.likes,
        comments: extra.comments,
        reposts: extra.reposts,
        quotes: 0,
        shares: extra.reposts,
        bookmarks: extra.bookmarks,
        followers: extra.followers,
        detailExpands: extra.detailExpands,
        profileVisits: extra.profileVisits,
        urlClicks: extra.urlClicks,
        engagements: extra.engagements,
        mediaViews: extra.mediaViews,
      })
    }
  }

  const all = [...merged.values()]
  if (maxItems > 0 && all.length > maxItems) {
    const byDateDesc = (a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''))
    const nonReplies = all.filter(i => i.postType !== 'reply').sort(byDateDesc)
    const replies = all.filter(i => i.postType === 'reply').sort(byDateDesc)
    return [...nonReplies, ...replies].slice(0, maxItems)
  }
  return all
}

// --- Chrome Runtime Sync ---

export async function hasXPermission() {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false
  return chrome.permissions.contains({
    permissions: ['cookies'],
    origins: ['https://x.com/*'],
  })
}

async function getXSessionCookies() {
  const [ct0Cookie, twidCookie] = await Promise.all([
    chrome.cookies.get({ url: 'https://x.com', name: 'ct0' }),
    chrome.cookies.get({ url: 'https://x.com', name: 'twid' }),
  ])
  return {
    ct0: ct0Cookie?.value || '',
    userId: parseTwidUserId(twidCookie?.value || ''),
  }
}

async function loadQueryIds() {
  const res = await chrome.storage.local.get({ xQueryIds: {} })
  return { ...DEFAULT_QUERY_IDS, ...(res.xQueryIds || {}) }
}

async function refreshQueryIdsFromX() {
  try {
    const htmlRes = await fetch('https://x.com/home', { credentials: 'include' })
    if (!htmlRes.ok) return null
    const html = await htmlRes.text()
    const scriptMatches = [...html.matchAll(/src="(https:[^"]+\/main\.[^"]+\.js)"/g)].map(m => m[1])
    for (const scriptUrl of scriptMatches.slice(0, 3)) {
      let parsed
      try { parsed = new URL(scriptUrl) }
      catch { continue }
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'abs.twimg.com') continue
      const jsRes = await fetch(scriptUrl).catch(() => null)
      if (!jsRes?.ok) continue
      const extracted = extractQueryIdsFromBundle(await jsRes.text())
      if (Object.keys(extracted).length > 0) {
        const merged = { ...DEFAULT_QUERY_IDS, ...extracted }
        await chrome.storage.local.set({ xQueryIds: merged })
        return merged
      }
    }
  }
  catch {}
  return null
}

async function callXGraphql({ queryId, operationName, variables, features, ct0 }) {
  const params = new URLSearchParams({
    variables: JSON.stringify(variables || {}),
  })
  if (features) {
    params.set('features', JSON.stringify(features))
  }
  const url = `https://x.com/i/api/graphql/${queryId}/${operationName}?${params.toString()}`
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      authorization: `Bearer ${X_WEB_BEARER}`,
      'x-csrf-token': ct0,
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': 'OAuth2Session',
      'content-type': 'application/json',
    },
  })
  return res
}

async function fetchGraphqlWithRefresh(opName, variables, features, ct0, queryIds) {
  let qid = queryIds[opName] || DEFAULT_QUERY_IDS[opName]
  let res = await callXGraphql({ queryId: qid, operationName: opName, variables, features, ct0 })
  if (res.status === 400 || res.status === 404) {
    const refreshed = await refreshQueryIdsFromX()
    if (refreshed?.[opName] && refreshed[opName] !== qid) {
      queryIds[opName] = refreshed[opName]
      res = await callXGraphql({ queryId: refreshed[opName], operationName: opName, variables, features, ct0 })
    }
  }
  return res
}

export async function syncX(
  source = 'extension',
  {
    maxPages = DEFAULT_X_MAX_PAGES,
    maxDays = DEFAULT_X_SYNC_DAYS,
    maxItems = DEFAULT_X_MAX_ITEMS,
    hubUrl = 'http://127.0.0.1:8810',
  } = {},
) {
  if (!(await hasXPermission())) {
    return { ok: false, needsPermission: true, message: '请先授权 c7s 访问 x.com 本地登录态后再同步' }
  }

  const { ct0, userId } = await getXSessionCookies()
  if (!ct0 || !userId) {
    const status = { ok: false, at: new Date().toISOString(), source, expired: true, message: '未检测到 X 登录态，请先在浏览器登录 x.com' }
    await chrome.storage.local.set({ lastSyncX: status })
    return status
  }

  const queryIds = await loadQueryIds()
  const timelineMap = new Map()
  const cutoffYmd = maxDays > 0
    ? new Date(Date.now() - Math.max(1, maxDays - 1) * 86400_000).toISOString().slice(0, 10)
    : ''
  let authorProfile = null
  let cursor = ''
  let expired = false
  let paginationFailed = false

  for (let page = 0; page < maxPages; page++) {
    const variables = {
      userId,
      count: 20,
      includePromotedContent: false,
      withQuickPromoteEligibilityTweetFields: true,
      withVoice: true,
      withV2Timeline: true,
    }
    if (cursor) variables.cursor = cursor

    const res = await fetchGraphqlWithRefresh('UserOriginalsTimeline', variables, DEFAULT_FEATURES, ct0, queryIds)
    if (res.status === 401 || res.status === 403) {
      expired = true
      break
    }
    if (!res.ok) {
      paginationFailed = true
      break
    }

    const json = await res.json().catch(() => null)
    if (!json) {
      paginationFailed = true
      break
    }

    const parsed = parseTimelineTweets(json, authorProfile?.screenName || '')
    if (!authorProfile && parsed.authorProfile) authorProfile = parsed.authorProfile

    let added = 0
    for (const item of parsed.items) {
      if (cutoffYmd && item.publishedAt && item.publishedAt < cutoffYmd) continue
      if (!timelineMap.has(item.platformArticleId)) {
        timelineMap.set(item.platformArticleId, item)
        added++
      }
    }

    const allOlderThanCutoff = cutoffYmd
      && parsed.items.length > 0
      && parsed.items.every(item => item.publishedAt && item.publishedAt < cutoffYmd)
    if (!parsed.nextCursor || parsed.nextCursor === cursor || added === 0 || allOlderThanCutoff) break
    cursor = parsed.nextCursor
    await pause(350)
  }

  if (expired) {
    const status = { ok: false, at: new Date().toISOString(), source, expired: true, message: 'X 登录态已过期，请刷新 x.com 重新登录' }
    await chrome.storage.local.set({ lastSyncX: status })
    return status
  }

  // Fallback profile lookup if UserOriginalsTimeline had 0 items or missed full counts
  if (authorProfile?.screenName && !authorProfile.followersCount) {
    const userRes = await fetchGraphqlWithRefresh(
      'UserByScreenName',
      { screen_name: authorProfile.screenName, withSafetyModeUserFields: true },
      DEFAULT_FEATURES,
      ct0,
      queryIds,
    ).catch(() => null)
    if (userRes?.ok) {
      const userJson = await userRes.json().catch(() => null)
      const fullProfile = parseUserByScreenName(userJson)
      if (fullProfile) authorProfile = fullProfile
    }
  }

  // Layer B: best-effort author analytics batch endpoint (unlocked on verified/analytics-enabled accounts)
  let analyticsMap = new Map()
  let analyticsFailed = false
  let overviewFollowerQuality = null
  let overviewFailed = false
  if (authorProfile?.isBlueVerified !== false) {
    try {
      const analyticsRes = await fetchGraphqlWithRefresh(
        'contentPageQuery',
        buildContentQueryVariables(new Date(), maxDays, maxItems),
        null,
        ct0,
        queryIds,
      )
      if (analyticsRes?.ok) {
        const analyticsJson = await analyticsRes.json().catch(() => null)
        if (analyticsJson) {
          analyticsMap = parseContentAnalyticsPage(analyticsJson)
        }
        else {
          analyticsFailed = true
        }
      }
      else {
        analyticsFailed = true
      }
    }
    catch {
      analyticsFailed = true
    }

    if (authorProfile?.isBlueVerified) {
      try {
        const ovRes = await fetchGraphqlWithRefresh(
          'accountOverviewDailyQuery',
          buildOverviewQueryVariables(),
          null,
          ct0,
          queryIds,
        )
        if (ovRes?.ok) {
          const ovJson = await ovRes.json().catch(() => null)
          if (ovJson) {
            overviewFollowerQuality = parseAccountOverviewMetrics(ovJson)
          }
          else {
            overviewFailed = true
          }
        }
        else {
          overviewFailed = true
        }
      }
      catch {
        overviewFailed = true
      }
    }
  }

  const items = mergeTimelineAndAnalytics(
    [...timelineMap.values()],
    analyticsMap,
    authorProfile?.screenName || '',
    { maxItems },
  )
  if (items.length === 0) {
    const status = { ok: false, at: new Date().toISOString(), source, message: '未获取到 X 帖子数据，请确认账号已登录且有公开原创帖' }
    await chrome.storage.local.set({ lastSyncX: status })
    return status
  }

  const audience = authorProfile
    ? {
        handle: authorProfile.screenName ? `@${authorProfile.screenName}` : '',
        totalFollowers: authorProfile.followersCount,
        following: authorProfile.followingCount,
        isBlueVerified: authorProfile.isBlueVerified,
        totalPosts: authorProfile.statusesCount,
        ...(overviewFollowerQuality ? {
          verifiedFollowers: overviewFollowerQuality.verifiedFollowers,
          activeFollowers24h: overviewFollowerQuality.activeFollowers24h,
        } : {}),
        netGain30d: 0,
        genders: [],
        ages: [],
        provinces: [],
      }
    : undefined

  const partialWarnings = []
  if (paginationFailed) partialWarnings.push('时间线分页中断')
  if (analyticsFailed) partialWarnings.push('深度分析接口失败')
  if (overviewFailed) partialWarnings.push('粉丝质量接口失败')
  const isPartial = partialWarnings.length > 0

  const payload = {
    platform: 'x',
    source,
    capturedAt: new Date().toISOString(),
    items,
    audience,
    ...(analyticsFailed ? { preserveDeepMetrics: true } : {}),
  }

  const localResult = await ingestLocalPayload(payload)

  // Optional mirror to local Node HTTP server (same endpoint as WeChat); surface 401/403/5xx rejections
  const mirrorRes = await postToMirror(hubUrl, payload)
  const mirrorWarning = mirrorRes.warning || ''

  const hasDeepMetrics = analyticsMap.size > 0
  const partialStr = isPartial ? `（部分失败：${partialWarnings.join('、')}）` : ''
  const mirrorStr = mirrorWarning ? ` · ${mirrorWarning}` : ''
  const status = {
    ok: true,
    partial: isPartial,
    at: new Date().toISOString(),
    source,
    accepted: localResult.accepted,
    hasAnalyticsMetrics: hasDeepMetrics,
    ...(mirrorWarning ? { mirrorWarning } : {}),
    message: `𝕏 ${isPartial ? '部分同步' : '同步成功'}：${localResult.accepted} 条原创帖${hasDeepMetrics ? '（含展开/主页/涨粉深度指标）' : ''}${partialStr}${mirrorStr}`,
  }
  await chrome.storage.local.set({ lastSyncX: status })
  chrome.runtime.sendMessage({ type: 'C7S_DATA_UPDATED', at: status.at, platform: 'x' }).catch(() => {})
  return status
}
