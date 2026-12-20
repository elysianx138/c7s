import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ALLOWED_PERMISSIONS = ['storage', 'unlimitedStorage', 'alarms', 'tabs']
export const ALLOWED_OPTIONAL_PERMISSIONS = ['cookies']
export const ALLOWED_HOST_PERMISSIONS = ['https://mp.weixin.qq.com/*', 'http://127.0.0.1:8810/*']
export const ALLOWED_OPTIONAL_HOST_PERMISSIONS = ['https://x.com/*', 'https://channels.weixin.qq.com/*']
export const ALLOWED_EXTENSION_HOSTS = new Set(['mp.weixin.qq.com', '127.0.0.1', 'x.com', 'channels.weixin.qq.com'])

/**
 * Validate Chrome MV3 manifest permissions, host permissions, and declared icon assets.
 */
export function checkManifestPermissions(manifest, extensionDir = null) {
  assert.equal(manifest.manifest_version, 3, 'manifest_version must be 3')
  assert.match(String(manifest.version || ''), /^\d+\.\d+\.\d+$/, 'manifest.version must be semver')

  for (const perm of manifest.permissions || []) {
    assert.ok(
      ALLOWED_PERMISSIONS.includes(perm),
      `Unauthorized manifest permission "${perm}". Allowed: ${ALLOWED_PERMISSIONS.join(', ')}`,
    )
  }

  for (const host of manifest.host_permissions || []) {
    assert.ok(
      ALLOWED_HOST_PERMISSIONS.includes(host),
      `Unauthorized manifest host_permission "${host}". Allowed: ${ALLOWED_HOST_PERMISSIONS.join(', ')}`,
    )
  }

  for (const perm of manifest.optional_permissions || []) {
    assert.ok(
      ALLOWED_OPTIONAL_PERMISSIONS.includes(perm),
      `Unauthorized manifest optional_permission "${perm}". Allowed: ${ALLOWED_OPTIONAL_PERMISSIONS.join(', ')}`,
    )
  }

  for (const host of manifest.optional_host_permissions || []) {
    assert.ok(
      ALLOWED_OPTIONAL_HOST_PERMISSIONS.includes(host),
      `Unauthorized manifest optional_host_permission "${host}". Allowed: ${ALLOWED_OPTIONAL_HOST_PERMISSIONS.join(', ')}`,
    )
  }

  if (extensionDir) {
    const iconPaths = [
      ...Object.values(manifest.icons || {}),
      ...Object.values(manifest.action?.default_icon || {}),
    ]
    for (const rel of iconPaths) {
      const full = join(extensionDir, rel)
      assert.ok(existsSync(full), `Missing manifest icon file: ${rel}`)
    }
  }
}

/**
 * Ensure all literal HTTP(S) URLs in extension source files stay within the local/WeChat host allowlist.
 */
export function checkExtensionUrls(sourceText, filename = '<unknown>') {
  const urlMatches = sourceText.match(/https?:\/\/[^'"`\s<>()]+/g) || []
  for (const raw of urlMatches) {
    const cleaned = raw.replace(/\*+$/, '')
    let parsed
    try {
      parsed = new URL(cleaned)
    }
    catch {
      throw new Error(`Unparseable URL literal in ${filename}: ${raw}`)
    }
    assert.ok(
      ALLOWED_EXTENSION_HOSTS.has(parsed.hostname),
      `Unauthorized external host "${parsed.hostname}" in ${filename} (${raw})`,
    )
  }
}

/**
 * Prevent calling WeChat single-article detailpage endpoints in sync code (triggers 200013 rate limits).
 */
export function checkNoDetailpageLoop(backgroundSource) {
  assert.equal(
    /action=detailpage/i.test(backgroundSource),
    false,
    'Forbidden WeChat detailpage endpoint found in extension/background.js (triggers 200013 freq control)',
  )
}

/**
 * Ensure the stdio MCP server never writes non-JSON-RPC console output to stdout.
 */
export function checkMcpStdoutPurity(mcpSource) {
  assert.equal(
    /\bconsole\.(log|info|debug|dir|table)\s*\(/.test(mcpSource),
    false,
    'Forbidden console output call in server/mcp.mjs (would corrupt JSON-RPC stdio stream)',
  )
}

/**
 * Guard against accidentally tracking personal metrics, logs, or secret env files in git.
 */
export function checkTrackedPrivacyHygiene(trackedFiles) {
  for (const file of trackedFiles) {
    const norm = String(file).replace(/\\/g, '/')
    assert.equal(norm.startsWith('data/'), false, `Personal data file must never be tracked: ${norm}`)
    assert.equal(norm.startsWith('local-logs/'), false, `Local log file must never be tracked: ${norm}`)
    assert.equal(/\.env($|\.)/i.test(norm), false, `Environment secret file must never be tracked: ${norm}`)
    assert.equal(
      /(?:metrics|last-wechat-.*)\.json$/i.test(norm),
      false,
      `Captured account JSON must never be tracked: ${norm}`,
    )
  }
}

/**
 * Verify every relative ./ reference inside documentation files resolves on disk.
 */
export function checkDocRelativeLinks(markdownText, repoRoot) {
  const refs = [...markdownText.matchAll(/(?:href|src|srcset)="(\.\/[^"]+)"|\]\((\.\/[^)#]+)/g)]
    .map(m => m[1] || m[2])
  for (const rel of refs) {
    const abs = resolve(repoRoot, rel)
    assert.ok(existsSync(abs), `Broken relative link "${rel}"`)
  }
  return refs.length
}
