import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SYNC_COOLDOWN_MS = 60_000
export const SYNC_REQUEST_TTL_MS = 10 * 60_000
export const SYNC_PLATFORMS = ['wechat', 'x', 'wechat_channels']

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms)
}

export function syncQueueFile(dataFile) {
  return join(dirname(dataFile), 'sync-request.json')
}

function withQueueLock(dataFile, fn) {
  const file = syncQueueFile(dataFile)
  mkdirSync(dirname(file), { recursive: true })
  const lockFile = `${file}.lock`
  const deadline = Date.now() + 5_000
  let fd = null
  while (fd === null) {
    try {
      fd = openSync(lockFile, 'wx')
      writeFileSync(fd, `${process.pid}:${Date.now()}`, 'utf8')
    }
    catch (err) {
      if (err?.code !== 'EEXIST' && err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err
      try {
        const st = statSync(lockFile)
        if (Date.now() - st.mtimeMs > 15_000) {
          unlinkSync(lockFile)
          continue
        }
      }
      catch {}
      if (Date.now() > deadline) {
        throw new Error(`Timed out acquiring sync queue lock: ${lockFile}`)
      }
      sleepSync(15)
    }
  }
  try {
    return fn()
  }
  finally {
    try { closeSync(fd) } catch {}
    try { unlinkSync(lockFile) } catch {}
  }
}

export function readSyncRequest(dataFile) {
  const file = syncQueueFile(dataFile)
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  }
  catch {
    return null
  }
}

function writeSyncRequest(dataFile, record) {
  const file = syncQueueFile(dataFile)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8')
  try {
    renameSync(tmp, file)
  }
  catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
  return record
}

export function enqueueSyncRequest(dataFile, { platform = 'wechat', cooldownMs = SYNC_COOLDOWN_MS, now = Date.now() } = {}) {
  const target = SYNC_PLATFORMS.includes(platform) ? platform : null
  if (!target) {
    throw new Error(`Invalid platform "${platform}". Expected one of: ${SYNC_PLATFORMS.join(', ')}`)
  }
  return withQueueLock(dataFile, () => {
    const existing = readSyncRequest(dataFile)
    const lastByPlatform = existing?.lastByPlatform && typeof existing.lastByPlatform === 'object'
      ? { ...existing.lastByPlatform }
      : {}
    if (existing?.platform && (existing.completedAt || existing.requestedAt) && !lastByPlatform[existing.platform]) {
      lastByPlatform[existing.platform] = existing.completedAt || existing.requestedAt
    }

    if (existing && existing.status === 'pending') {
      const ageMs = now - new Date(existing.requestedAt || 0).getTime()
      if (Number.isFinite(ageMs) && ageMs < SYNC_REQUEST_TTL_MS && existing.platform === target) {
        return { queued: false, deduplicated: true, request: existing }
      }
    }

    const lastIso = lastByPlatform[target]
    if (lastIso) {
      const lastMs = new Date(lastIso).getTime()
      if (Number.isFinite(lastMs) && (now - lastMs) < cooldownMs) {
        const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - lastMs)) / 1000))
        return { queued: false, cooldown: true, retryAfterSec, request: existing }
      }
    }

    const requestedAt = new Date(now).toISOString()
    lastByPlatform[target] = requestedAt
    const request = {
      id: `sr_${now}_${Math.random().toString(36).slice(2, 8)}`,
      platform: target,
      status: 'pending',
      requestedAt,
      lastByPlatform,
    }
    writeSyncRequest(dataFile, request)
    return { queued: true, request }
  })
}

export function getPendingSyncRequest(dataFile, { now = Date.now() } = {}) {
  const req = readSyncRequest(dataFile)
  if (!req || req.status !== 'pending') return null
  const ageMs = now - new Date(req.requestedAt || 0).getTime()
  if (!Number.isFinite(ageMs) || ageMs > SYNC_REQUEST_TTL_MS) return null
  return req
}

export function completeSyncRequest(dataFile, { id, ok = true, message = '', now = Date.now() } = {}) {
  if (!id || typeof id !== 'string') {
    return { ok: false, error: 'Missing sync request id' }
  }
  return withQueueLock(dataFile, () => {
    const current = readSyncRequest(dataFile)
    if (!current || current.id !== id) {
      return { ok: false, error: 'Sync request not found or superseded' }
    }
    const completedAt = new Date(now).toISOString()
    const lastByPlatform = current.lastByPlatform && typeof current.lastByPlatform === 'object'
      ? { ...current.lastByPlatform }
      : {}
    if (current.platform) lastByPlatform[current.platform] = completedAt
    const updated = {
      ...current,
      status: ok ? 'done' : 'failed',
      ok: Boolean(ok),
      message: String(message || ''),
      completedAt,
      lastByPlatform,
    }
    writeSyncRequest(dataFile, updated)
    return { ok: true, request: updated }
  })
}

export function getFreshness(updatedAt, staleAfterMinutes = 30, now = Date.now()) {
  if (!updatedAt) return { updatedAt: null, ageMinutes: null, isStale: true }
  const ts = new Date(updatedAt).getTime()
  if (!Number.isFinite(ts)) return { updatedAt, ageMinutes: null, isStale: true }
  const ageMinutes = Math.max(0, Math.round((now - ts) / 60_000))
  return { updatedAt, ageMinutes, isStale: ageMinutes >= staleAfterMinutes }
}
