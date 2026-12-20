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
