/**
 * Small read-through cache for the file-first writing context.
 *
 * Canonical files stay in 00_premise.md / 01_world.md / 02_characters/ etc. We
 * only avoid re-reading and re-parsing unchanged inputs across chapter runs in
 * this host process. Every entry is validated by its file signature (mtime,
 * size, inode) and carries a content hash; derived context bundles key on those
 * hashes, so editing a file invalidates both layers. Nothing here is written to
 * disk or treated as a second source of truth.
 */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const sourceCache = new Map()
const counters = { diskReads: 0, cacheHits: 0, invalidations: 0 }

function sha1(text) {
  return createHash('sha1').update(text).digest('hex')
}

export async function readCachedText(absPath) {
  let info
  try { info = await stat(absPath) } catch (error) {
    if (error?.code === 'ENOENT') {
      if (sourceCache.delete(absPath)) counters.invalidations += 1
      return { exists: false, text: '', hash: '', cached: false }
    }
    throw error
  }
  const signature = `${info.mtimeMs}:${info.size}:${info.ino ?? ''}`
  const cached = sourceCache.get(absPath)
  if (cached && cached.signature === signature) {
    counters.cacheHits += 1
    return { ...cached, cached: true }
  }
  if (cached) counters.invalidations += 1
  const text = await readFile(absPath, 'utf8')
  counters.diskReads += 1
  const entry = { exists: true, text, hash: sha1(text), signature, cached: false, readAt: new Date().toISOString() }
  // Bounded cache: simple reset is safer than evicting a hot shared dependency.
  if (sourceCache.size >= 800) sourceCache.clear()
  sourceCache.set(absPath, entry)
  return entry
}

export async function readCachedProjectText(workspace, projectDirectory, rel) {
  return readCachedText(join(workspace, projectDirectory, ...String(rel).split('/')))
}

export function contextCacheDiagnostics() {
  return { ...counters, entries: sourceCache.size }
}

export function resetContextCacheDiagnostics() {
  for (const key of Object.keys(counters)) counters[key] = 0
}
