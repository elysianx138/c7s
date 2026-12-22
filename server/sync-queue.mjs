import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SYNC_COOLDOWN_MS = 60_000
export const SYNC_REQUEST_TTL_MS = 10 * 60_000
export const SYNC_PLATFORMS = ['wechat', 'x', 'wechat_channels']

export function syncQueueFile(dataFile) {
  return join(dirname(dataFile), 'sync-request.json')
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
  const existing = readSyncRequest(dataFile)
  if (existing && existing.status === 'pending') {
    const ageMs = now - new Date(existing.requestedAt || 0).getTime()
    if (Number.isFinite(ageMs) && ageMs < SYNC_REQUEST_TTL_MS && existing.platform === target) {
      return { queued: false, deduplicated: true, request: existing }
    }
  }
  if (existing && existing.platform === target && existing.requestedAt) {
    const lastMs = new Date(existing.completedAt || existing.requestedAt).getTime()
    if (Number.isFinite(lastMs) && (now - lastMs) < cooldownMs) {
      const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - lastMs)) / 1000))
      return { queued: false, cooldown: true, retryAfterSec, request: existing }
    }
  }
  const request = {
    id: `sr_${now}_${Math.random().toString(36).slice(2, 8)}`,
    platform: target,
    status: 'pending',
    requestedAt: new Date(now).toISOString(),
  }
  writeSyncRequest(dataFile, request)
  return { queued: true, request }
}

export function getPendingSyncRequest(dataFile, { now = Date.now() } = {}) {
  const req = readSyncRequest(dataFile)
  if (!req || req.status !== 'pending') return null
  const ageMs = now - new Date(req.requestedAt || 0).getTime()
  if (!Number.isFinite(ageMs) || ageMs > SYNC_REQUEST_TTL_MS) return null
  return req
}

export function completeSyncRequest(dataFile, { id, ok = true, message = '', now = Date.now() } = {}) {
  const current = readSyncRequest(dataFile)
  if (!current || (id && current.id !== id)) {
    return { ok: false, error: 'Sync request not found or superseded' }
  }
  const updated = {
    ...current,
    status: ok ? 'done' : 'failed',
    ok: Boolean(ok),
    message: String(message || ''),
    completedAt: new Date(now).toISOString(),
  }
  writeSyncRequest(dataFile, updated)
  return { ok: true, request: updated }
}

export function getFreshness(updatedAt, staleAfterMinutes = 30, now = Date.now()) {
  if (!updatedAt) return { updatedAt: null, ageMinutes: null, isStale: true }
  const ts = new Date(updatedAt).getTime()
  if (!Number.isFinite(ts)) return { updatedAt, ageMinutes: null, isStale: true }
  const ageMinutes = Math.max(0, Math.round((now - ts) / 60_000))
  return { updatedAt, ageMinutes, isStale: ageMinutes >= staleAfterMinutes }
}
