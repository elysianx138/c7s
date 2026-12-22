export async function getMirrorToken() {
  if (!globalThis.chrome?.storage?.local?.get) return ''
  try {
    const res = await chrome.storage.local.get({ mirrorToken: '' })
    return String(res?.mirrorToken || '').trim()
  }
  catch {
    return ''
  }
}

export async function postToMirror(hubUrl, payload, tokenOverride) {
  if (!hubUrl) return { ok: false, offline: true, warning: '' }
  const baseUrl = hubUrl.replace(/\/$/, '')
  const token = tokenOverride !== undefined ? String(tokenOverride || '').trim() : await getMirrorToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const res = await fetch(`${baseUrl}/api/ingest`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
    if (res.ok) return { ok: true, status: res.status, warning: '' }
    const hint = (res.status === 401 || res.status === 403)
      ? '（请检查 C7S_ALLOWED_ORIGINS 或在弹窗设置镜像令牌）'
      : ''
    return {
      ok: false,
      status: res.status,
      warning: `本地镜像写入失败（HTTP ${res.status}）${hint}`,
    }
  }
  catch {
    // Distinguish CORS rejection (mirror reachable via no-cors probe) from genuinely offline mirror.
    try {
      await fetch(`${baseUrl}/api/health`, { method: 'GET', mode: 'no-cors' })
      return {
        ok: false,
        corsBlocked: true,
        warning: '本地镜像已运行但拒绝了扩展来源（CORS）：请将该扩展来源加入 C7S_ALLOWED_ORIGINS',
      }
    }
    catch {
      return { ok: false, offline: true, warning: '' }
    }
  }
}

export async function fetchPendingSyncRequest(hubUrl, tokenOverride) {
  if (!hubUrl) return null
  const baseUrl = hubUrl.replace(/\/$/, '')
  const token = tokenOverride !== undefined ? String(tokenOverride || '').trim() : await getMirrorToken()
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const res = await fetch(`${baseUrl}/api/sync-request`, { method: 'GET', headers })
    if (!res.ok) return null
    const json = await res.json().catch(() => null)
    return json?.request?.status === 'pending' ? json.request : null
  }
  catch {
    return null
  }
}

export async function reportSyncResult(hubUrl, payload, tokenOverride) {
  if (!hubUrl || !payload?.id) return false
  const baseUrl = hubUrl.replace(/\/$/, '')
  const token = tokenOverride !== undefined ? String(tokenOverride || '').trim() : await getMirrorToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const res = await fetch(`${baseUrl}/api/sync-result`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
    return res.ok
  }
  catch {
    return false
  }
}
