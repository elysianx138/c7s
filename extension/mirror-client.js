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
  const token = tokenOverride !== undefined ? String(tokenOverride || '').trim() : await getMirrorToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const res = await fetch(`${hubUrl.replace(/\/$/, '')}/api/ingest`, {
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
    // Mirror server is optional; offline connection errors should not interrupt extension-only users.
    return { ok: false, offline: true, warning: '' }
  }
}
