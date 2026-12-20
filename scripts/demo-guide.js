// Pages only. Consent and sync run in the extension.
const demoLogin = document.getElementById('demoLogin')
const syncGuide = document.getElementById('syncGuide')
function activeDemoPlatform() {
  const top = document.querySelector('#platformTabs .active')?.dataset.platform || 'wechat'
  if (top === 'wechat') {
    return document.querySelector('#wechatSubTabs .sub-tab.active')?.dataset.subplatform || 'wechat'
  }
  return top
}
function updateGuide() {
  const active = activeDemoPlatform()
  const x = active === 'x'
  const ch = active === 'wechat_channels'
  const note = active === 'wechat_note'
  const en = document.documentElement.lang === 'en'
  demoLogin.href = x ? 'https://x.com/' : (ch ? 'https://channels.weixin.qq.com/platform' : 'https://mp.weixin.qq.com/')
  demoLogin.textContent = x ? (en ? '② Sign in to X ↗' : '② 登录 X ↗')
    : (ch ? (en ? '② Sign in to Channels ↗' : '② 登录视频号助手 ↗') : (en ? '② Sign in to WeChat MP ↗' : '② 登录公众号 ↗'))
  const platform = x ? 'X' : (ch ? (en ? 'Channels' : '视频号') : (note ? (en ? 'Notes' : '贴图号') : (en ? 'WeChat' : '公众号')))
  document.getElementById('guidePlatform').textContent = en
    ? 'Select ' + platform + ' → Sync Now' : '选「' + platform + '」→「立即同步」'
}
updateGuide()
document.getElementById('platformTabs').addEventListener('click', () => queueMicrotask(updateGuide))
document.getElementById('wechatSubTabs')?.addEventListener('click', () => queueMicrotask(updateGuide))
document.getElementById('btnLang').addEventListener('click', updateGuide)
const demoTrigger = document.getElementById('demoSync')
demoTrigger.addEventListener('click', () => requestConnection(activeDemoPlatform()))
function requestConnection(platform) {
  demoTrigger.disabled = connectOnly.disabled = true
  const original = location.pathname + location.search
  // Same-document navigation wakes the unpacked extension regardless of its ID.
  location.replace(original + '#c7s-sync-' + platform + '-' + Date.now())
  setTimeout(() => {
    demoTrigger.disabled = connectOnly.disabled = false
    if (!location.hash.startsWith('#c7s-sync-')) return
    history.replaceState(null, '', original)
    syncGuide.showModal()
  }, 2200)
}
window.addEventListener('pageshow', () => {
  demoTrigger.disabled = connectOnly.disabled = false
  if (location.hash.startsWith('#c7s-sync-')) history.replaceState(null, '', location.pathname + location.search)
})

const enUi = () => document.documentElement.lang === 'en'
const guide = document.querySelector('section.demo-guide')
const tag = document.querySelector('.brand-tag')
const connectOnly = document.getElementById('connectOnly')
if (source.connected) {
  tag.textContent = '本地数据 · Local'
  demoTrigger.id = 'btnSyncNow'
  demoTrigger.textContent = enUi() ? 'Sync Now' : '立即同步'
  document.getElementById('btnPlatformLink').before(demoTrigger)
  guide.remove()
  document.getElementById('btnExportJson').hidden = true
  document.body.classList.add('web-connected')
}
else {
  guide.classList.remove('hidden')
  if (localStorage.getItem('c7s-web-extension')) {
    guide.querySelector('strong').textContent = '连接已断开 · Demo'
  }
  connectOnly.onclick = () => requestConnection('view')
}
const mcpStatus = document.getElementById('mcpStatus')
const mcpFallback = document.getElementById('mcpFallback')
document.getElementById('btnMcp').onclick = () => {
  mcpStatus.textContent = ''
  mcpFallback.hidden = true
  document.getElementById('mcpGuide').showModal()
}

function setupPrompt() {
  return enUi() ? `Set up c7s MCP in my current AI client on this computer. Follow the MCP section of llms.txt in https://github.com/elysianx138/c7s. Reuse an existing checkout or clone the official project. Locate Node.js 22+ and the client configuration. Preserve existing settings and data.
Register c7s via stdio with absolute paths to node and server/mcp.mjs. Set C7S_DATA_FILE to the existing c7s metrics file or the project's data/metrics.json. If data is only in the extension, reuse or start the local mirror with node server/index.mjs and remind me to sync once. Keep data local and do not add demo records.
Verify initialize and tools/list including get_account_overview. Report client connectivity and real data availability separately, including any required restart or sync.`
    : `请直接在我的电脑上为当前 AI 客户端配置 c7s MCP，并验证连接。
参考官方仓库 https://github.com/elysianx138/c7s 的 llms.txt 中的 MCP 说明。优先复用本机已有项目，缺少时再克隆。自动定位 Node.js 22+ 和客户端配置文件，保留原有设置和数据。
按客户端格式注册 c7s，通过 stdio 使用 node 和 server/mcp.mjs 的绝对路径启动。C7S_DATA_FILE 指向已有的 c7s 数据文件或项目内 data/metrics.json。
如果数据只在扩展里，复用或启动本地镜像（node server/index.mjs），提醒我在服务运行时点一次插件同步。数据仅保留在本地，不填充示例记录。
验证 initialize 和 tools/list，确认包含 get_account_overview。分别报告客户端连接状态、真实数据是否可用，以及是否还需重启客户端或同步。`
}

document.getElementById('mcpCopy').onclick = async () => {
  const text = setupPrompt()
  mcpFallback.hidden = true
  try {
    await navigator.clipboard.writeText(text)
    mcpStatus.textContent = enUi() ? 'Copied. Paste into your AI assistant.' : '已复制，粘贴给 AI 助手即可。'
  }
  catch {
    mcpStatus.textContent = enUi() ? 'Copy the selected prompt manually.' : '请手动复制下方已选中的指令。'
    mcpFallback.value = text
    mcpFallback.hidden = false
    mcpFallback.focus()
    mcpFallback.select()
  }
}
