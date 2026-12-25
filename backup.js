/**
 * Self-contained local backups, verification, restore preview and rollback.
 *
 * A backup is a directory containing manifest.json and immutable copies of
 * selected workspace files. Restore never trusts the archive blindly: every
 * file is hash-verified and canonical JSON is schema-checked before any live
 * file is touched. All live writes go through the same journaled transaction
 * engine as normal edits.
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fsyncDirectory, writeFileAtomic, writeJsonAtomic } from './atomic-write.js'
import {
  LIBRARY_RELATIVE,
  LibraryError,
  SOURCES_RELATIVE,
  isRecord,
  libraryPath,
  sourcesPath,
} from './core.js'
import {
  SCHEMA_VERSION,
  assertValidDocuments,
  migrateLibraryDocument,
  migrateSourcesDocument,
} from './schema.js'
import {
  commitFileChangesLocked,
  loadStoreLocked,
  recoverTransactionsLocked,
} from './transaction-store.js'
import { controlDirectory, withWorkspaceLock } from './workspace-lock.js'
import { PROJECT_META_REL, REGISTRY_REL, safeDirName } from './project-store.js'

export const BACKUP_FORMAT_VERSION = 1
export const BACKUPS_RELATIVE = '.dsh/novel-materials/backups'
export const BACKUP_KINDS = new Set(['manual', 'auto', 'daily', 'pre-migration', 'pre-restore', 'pre-merge'])
const AUTO_KEEP = 12
const PLAN_TTL_MS = 30 * 60 * 1000
const MAX_RESTORE_FILES = 5000
const EXCLUDED_PREFIXES = [
  '.dsh/novel-materials/.control',
  '.dsh/novel-materials/backups',
  '.dsh-created-plugins',
  'node_modules',
  '.git',
]

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function serialized(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function backupRoot(workspace) {
  return join(workspace, ...BACKUPS_RELATIVE.split('/'))
}

function restoreRoot(workspace) {
  return join(controlDirectory(workspace), 'restore-plans')
}

function toPosix(value) {
  return value.replace(/\\/g, '/')
}

function isExcluded(rel) {
  return EXCLUDED_PREFIXES.some(prefix => rel === prefix || rel.startsWith(`${prefix}/`))
}

function validateRelativePath(rel) {
  if (typeof rel !== 'string' || rel === '' || isAbsolute(rel) || rel.includes('\0')) {
    throw new LibraryError('invalid-backup-path', `备份路径非法：${String(rel)}`)
  }
  const normalized = toPosix(rel)
  if (normalized.startsWith('/') || normalized.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new LibraryError('invalid-backup-path', `备份路径非法：${rel}`)
  }
  return normalized
}

function resolveInside(root, rel) {
  const normalized = validateRelativePath(rel)
  const absoluteRoot = resolve(root)
  const target = resolve(absoluteRoot, ...normalized.split('/'))
  const inside = relative(absoluteRoot, target)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    throw new LibraryError('invalid-backup-path', `路径超出允许目录：${rel}`)
  }
  return { target, rel: toPosix(inside) }
}

async function walkWorkspace(workspace) {
  const found = []
  async function visit(relDir) {
    const dirAbs = relDir === '' ? workspace : join(workspace, ...relDir.split('/'))
    let entries
    try {
      entries = await readdir(dirAbs, { withFileTypes: true })
    } catch (error) {
      if (relDir === '' || error?.code !== 'ENOENT') throw error
      return
    }
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`
      if (isExcluded(rel)) continue
      const abs = join(dirAbs, entry.name)
      const info = await lstat(abs)
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) await visit(rel)
      else if (info.isFile()) found.push({ rel, abs, size: info.size })
    }
  }
  await visit('')
  return found.sort((a, b) => a.rel.localeCompare(b.rel))
}

async function readJsonIfExists(file) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function pruneAutoBackups(workspace, kind) {
  if (kind !== 'auto' && kind !== 'daily') return
  const dir = join(backupRoot(workspace), 'auto')
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  const dirs = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const info = await stat(join(dir, entry.name))
      dirs.push({ name: entry.name, mtimeMs: info.mtimeMs })
    } catch {
      // Ignore an entry removed concurrently (operations are locked).
    }
  }
  dirs.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
  for (const stale of dirs.slice(AUTO_KEEP)) {
    await rm(join(dir, stale.name), { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Create a full local backup. When lockHeld is true, the caller already holds
 * the workspace lock. `backupDirectory` may point outside the workspace.
 */
export async function createFullBackupLocked(workspace, options = {}) {
  const kind = BACKUP_KINDS.has(options.kind) ? options.kind : 'manual'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const id = `${stamp}-${randomUUID().slice(0, 8)}`
  const root = backupRoot(workspace)
  const parent = kind === 'auto' || kind === 'daily' ? join(root, 'auto') : join(root, kind)
  const destination = options.backupDirectory
    ? resolve(options.backupDirectory)
    : join(parent, id)
  const rootInside = resolveInside(workspace, BACKUPS_RELATIVE).target
  const destinationInsideWorkspace = relative(resolve(workspace), destination)
  if (destinationInsideWorkspace === '' || (!destinationInsideWorkspace.startsWith('..') && !isAbsolute(destinationInsideWorkspace) && !resolve(destination).startsWith(`${rootInside}${sep}`))) {
    throw new LibraryError('invalid-backup-destination', '工作区内的备份必须位于 .dsh/novel-materials/backups/ 下；其他位置请选择工作区外目录。')
  }
  const staging = `${destination}.partial-${randomUUID().slice(0, 8)}`
  const filesRoot = join(staging, 'files')
  const entries = []
  try {
    // Resolve to a stable list under the caller's lock. Backup directories are
    // excluded from walking so a backup inside .dsh never includes itself.
    const all = await walkWorkspace(workspace)
    await mkdir(filesRoot, { recursive: true })
    for (const item of all) {
      const bytes = await readFile(item.abs)
      const hash = sha256(bytes)
      const target = resolveInside(filesRoot, item.rel)
      await mkdir(dirname(target.target), { recursive: true })
      // Every backup is brand new; avoid pointless attribute races but still
      // verify what was written by hashing the destination.
      await writeFileAtomic(target.target, bytes)
      const check = await readFile(target.target)
      if (sha256(check) !== hash || check.length !== bytes.length) {
        throw new LibraryError('backup-verify-failed', `备份写入校验失败：${item.rel}`)
      }
      entries.push({ path: item.rel, size: bytes.length, sha256: hash })
    }
    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      id,
      kind,
      label: String(options.label || '').slice(0, 200),
      createdAt: new Date().toISOString(),
      source: { workspace: toPosix(workspace) },
      fileCount: entries.length,
      totalBytes: entries.reduce((sum, item) => sum + item.size, 0),
      selection: options.selection && typeof options.selection === 'object' ? options.selection : { scope: 'full' },
      excluded: EXCLUDED_PREFIXES,
      files: entries,
    }
    await writeJsonAtomic(join(staging, 'manifest.json'), manifest)
    await fsyncDirectory(staging)
    if (options.backupDirectory) await mkdir(dirname(destination), { recursive: true })
    await rename(staging, destination)
    await fsyncDirectory(dirname(destination))
    if (!options.backupDirectory) await pruneAutoBackups(workspace, kind)
    return manifest
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

export async function createFullBackup(workspace, options = {}) {
  return withWorkspaceLock(workspace, { purpose: `backup: ${options.kind || 'manual'}`, timeoutMs: options.timeoutMs }, async () => {
    await recoverTransactionsLocked(workspace)
    return createFullBackupLocked(workspace, { ...options, lockHeld: true })
  })
}

/**
 * One automatic backup per calendar day (local time), called before the first
 * successful mutation of the day. Backups are full workspace snapshots.
 */
export async function ensureDailyAutoBackupLocked(workspace) {
  const now = new Date()
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const marker = join(controlDirectory(workspace), 'last-auto-backup.json')
  try {
    const previous = await readJsonIfExists(marker)
    if (previous && previous.day === day) return null
  } catch {
    // A corrupt marker only causes a new backup, never suppresses one.
  }
  const manifest = await createFullBackupLocked(workspace, { kind: 'auto', label: `daily ${day}`, lockHeld: true })
  await writeJsonAtomic(marker, { day, backupId: manifest.id, createdAt: new Date().toISOString() })
  return manifest
}

/** Locate a backup by default id or explicit path. */
export async function locateBackup(workspace, idOrPath) {
  if (typeof idOrPath !== 'string' || idOrPath.trim() === '') throw new LibraryError('backup-not-found', '请选择一个备份。')
  if (isAbsolute(idOrPath) || idOrPath.includes('/') || idOrPath.includes('\\')) {
    const directory = resolve(idOrPath)
    if (!isAbsolute(idOrPath)) throw new LibraryError('invalid-backup-path', '备份 ID 非法。')
    return directory
  }
  if (!/^[A-Za-z0-9._-]+$/.test(idOrPath)) throw new LibraryError('invalid-backup-path', '备份 ID 非法。')
  const root = backupRoot(workspace)
  let kinds = []
  try {
    kinds = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new LibraryError('backup-not-found', '还没有可用备份。')
    throw error
  }
  for (const kind of kinds) {
    const candidate = join(root, kind, idOrPath)
    try {
      const info = await stat(candidate)
      if (info.isDirectory()) return candidate
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  throw new LibraryError('backup-not-found', `找不到备份：${idOrPath}`)
}

export async function verifyBackup(directory) {
  const manifestPath = join(directory, 'manifest.json')
  let manifest
  try {
    manifest = await readJsonIfExists(manifestPath)
  } catch {
    throw new LibraryError('invalid-backup', '备份清单不是合法的 JSON。')
  }
  if (!isRecord(manifest)) throw new LibraryError('invalid-backup', '备份缺少 manifest.json。')
  if (manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new LibraryError('unsupported-backup-version', `备份格式版本 ${String(manifest.formatVersion)} 不受支持。`)
  }
  if (!Array.isArray(manifest.files) || manifest.files.length > MAX_RESTORE_FILES) {
    throw new LibraryError('invalid-backup', '备份文件清单无效或过大。')
  }
  if (manifest.fileCount !== manifest.files.length) throw new LibraryError('invalid-backup', '备份文件数量与清单不一致。')
  const root = join(directory, 'files')
  const dataByPath = new Map()
  const seen = new Set()
  for (const entry of manifest.files) {
    if (!isRecord(entry) || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isInteger(entry.size) || entry.size < 0) {
      throw new LibraryError('invalid-backup', '备份清单包含无效的文件记录。')
    }
    const rel = validateRelativePath(entry.path)
    if (seen.has(rel)) throw new LibraryError('invalid-backup', `备份清单重复记录：${rel}`)
    seen.add(rel)
    if (isExcluded(rel)) throw new LibraryError('invalid-backup', `备份清单包含受保护路径：${rel}`)
    const { target } = resolveInside(root, rel)
    let info
    try {
      info = await lstat(target)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new LibraryError('backup-corrupt', `备份缺少文件：${rel}`)
      throw error
    }
    if (!info.isFile() || info.isSymbolicLink()) throw new LibraryError('invalid-backup', `备份包含非普通文件：${rel}`)
    const bytes = await readFile(target)
    if (bytes.length !== entry.size || sha256(bytes) !== entry.sha256) {
      throw new LibraryError('backup-corrupt', `备份文件校验失败：${rel}`)
    }
    dataByPath.set(rel, bytes)
  }
  return { manifest, directory, dataByPath }
}

function canonicalFromBackup(verified) {
  const libRaw = verified.dataByPath.get(LIBRARY_RELATIVE)
  const srcRaw = verified.dataByPath.get(SOURCES_RELATIVE)
  let library = { version: 2, revision: 0, updatedAt: '', cards: [] }
  let sources = { version: 2, revision: 0, updatedAt: '', sources: [] }
  try {
    if (libRaw) library = migrateLibraryDocument(JSON.parse(libRaw.toString('utf8').replace(/^\uFEFF/, '')))
    if (srcRaw) sources = migrateSourcesDocument(JSON.parse(srcRaw.toString('utf8').replace(/^\uFEFF/, '')))
  } catch (error) {
    if (error instanceof LibraryError) throw new LibraryError('invalid-backup', `备份中的数据结构无效：${error.message}`)
    throw new LibraryError('invalid-backup', '备份中的素材库或来源记录不是合法 JSON。')
  }
  try {
    const checked = assertValidDocuments(library, sources)
    return { library: checked.library, sources: checked.sources }
  } catch (error) {
    throw new LibraryError('invalid-backup', `备份中的关联数据无效：${error.message || error}`)
  }
}

export async function listBackups(workspace) {
  const root = backupRoot(workspace)
  const found = []
  let kinds = []
  try {
    kinds = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  for (const kind of kinds) {
    if (!BACKUP_KINDS.has(kind) && !['pre-restore', 'pre-merge', 'pre-migration'].includes(kind)) continue
    let dirs = []
    try {
      dirs = (await readdir(join(root, kind), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const id of dirs) {
      try {
        const manifest = await readJsonIfExists(join(root, kind, id, 'manifest.json'))
        if (manifest && manifest.formatVersion === BACKUP_FORMAT_VERSION) {
          found.push({
            id: manifest.id || id,
            kind: manifest.kind || kind,
            label: manifest.label || '',
            createdAt: manifest.createdAt || '',
            fileCount: manifest.fileCount || 0,
            totalBytes: manifest.totalBytes || 0,
          })
        }
      } catch {
        // Incomplete or corrupt historical backups are omitted from the list
        // but remain untouched; explicit restore still reports validation errors.
      }
    }
  }
  return found.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

async function validateLivePathType(workspace, rel) {
  const { target } = resolveInside(workspace, rel)
  let current = target
  const rootAbs = resolve(workspace)
  // Verify no existing ancestor or target is a symlink.
  while (true) {
    try {
      const info = await lstat(current)
      if (info.isSymbolicLink()) throw new LibraryError('invalid-restore-target', `恢复目标包含符号链接，已拒绝：${rel}`)
      if (current === target && info.isDirectory()) throw new LibraryError('invalid-restore-target', `恢复目标是目录，已拒绝：${rel}`)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (current === rootAbs) break
    const next = dirname(current)
    if (next === current) break
    current = next
  }
  return target
}

async function compareFileToBackup(workspace, rel, bytes, backup) {
  const target = await validateLivePathType(workspace, rel)
  let existing = null
  try {
    existing = await readFile(target)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (existing === null) return 'create'
  if (sha256(existing) === sha256(bytes)) return 'same'
  return 'conflict'
}

function mergeCanonical(current, backup) {
  const result = structuredClone(current)
  const actions = { cards: [], sources: [] }
  const existingCards = new Map(result.library.cards.map(card => [card.id, card]))
  for (const card of backup.library.cards) {
    const existing = existingCards.get(card.id)
    if (!existing) {
      result.library.cards.push(structuredClone(card))
      actions.cards.push({ id: card.id, action: 'restore', title: card.title })
    } else if (JSON.stringify(existing) === JSON.stringify(card)) {
      actions.cards.push({ id: card.id, action: 'same', title: card.title })
    } else {
      actions.cards.push({ id: card.id, action: 'keep-current', title: existing.title, backupTitle: card.title })
    }
  }
  const existingSources = new Map(result.sources.sources.map(src => [src.id, src]))
  for (const source of backup.sources.sources) {
    const existing = existingSources.get(source.id)
    if (!existing) {
      // Restoring a source whose cards were intentionally merged differently
      // is allowed; its cardCount is recomputed in the merged document below.
      result.sources.sources.push(structuredClone(source))
      actions.sources.push({ id: source.id, action: 'restore', title: source.title })
    } else if (JSON.stringify(existing) === JSON.stringify(source)) {
      actions.sources.push({ id: source.id, action: 'same', title: source.title })
    } else {
      actions.sources.push({ id: source.id, action: 'keep-current', title: existing.title })
    }
  }
  for (const source of result.sources.sources) {
    source.cardCount = result.library.cards.filter(card => card.sourceId === source.id).length
  }
  return { library: result.library, sources: result.sources, actions }
}

function summarizeActions(actions) {
  const summary = {}
  for (const action of actions.files) summary[action.action] = (summary[action.action] || 0) + 1
  return summary
}

/**
 * Preview restore without modifying canonical data. A plan is saved under the
 * control directory so apply can compare its base revision and re-verify files.
 */
export async function previewRestore(workspace, idOrPath, options = {}) {
  const mode = options.mode === 'replace' ? 'replace' : 'merge'
  return withWorkspaceLock(workspace, { purpose: 'restore preview', timeoutMs: options.timeoutMs }, async () => {
    await recoverTransactionsLocked(workspace)
    const directory = await locateBackup(workspace, idOrPath)
    const verified = await verifyBackup(directory)
    const backupCanonical = canonicalFromBackup(verified)
    const current = await loadStoreLocked(workspace)
    const baseRevision = Math.max(current.library.revision || 0, current.sources.revision || 0)
    const fileActions = []
    for (const entry of verified.manifest.files) {
      if (entry.path === LIBRARY_RELATIVE || entry.path === SOURCES_RELATIVE) continue
      const bytes = verified.dataByPath.get(entry.path)
      const comparison = await compareFileToBackup(workspace, entry.path, bytes, verified)
      let action = comparison
      if (comparison === 'conflict' && mode === 'replace') action = 'overwrite'
      fileActions.push({ path: entry.path, action, bytes: entry.size })
    }
    let merged
    if (mode === 'replace') {
      merged = { ...backupCanonical, actions: { cards: [{ action: 'replace-all' }], sources: [{ action: 'replace-all' }] } }
    } else {
      merged = mergeCanonical(current, backupCanonical)
    }
    let checked
    try {
      checked = assertValidDocuments(merged.library, merged.sources)
    } catch (error) {
      // A merge can expose an inconsistency (e.g. an existing card points to a
      // source deleted locally that is missing from the archive). Report it in
      // preview instead of failing only at apply time.
      throw new LibraryError('backup-association-conflict', `合并后的素材来源关联不一致：${error.message || error}`)
    }
    const plan = {
      formatVersion: 1,
      id: randomUUID(),
      backupId: verified.manifest.id,
      backupDirectory: directory,
      backupCreatedAt: verified.manifest.createdAt || '',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + PLAN_TTL_MS).toISOString(),
      mode,
      baseRevision,
      summary: {
        files: summarizeActions({ files: fileActions }),
        cardsRestore: merged.actions.cards.filter(item => item.action === 'restore').length,
        cardsSame: merged.actions.cards.filter(item => item.action === 'same').length,
        cardsKeepCurrent: merged.actions.cards.filter(item => item.action === 'keep-current').length,
        sourcesRestore: merged.actions.sources.filter(item => item.action === 'restore').length,
        sourcesSame: merged.actions.sources.filter(item => item.action === 'same').length,
        sourcesKeepCurrent: merged.actions.sources.filter(item => item.action === 'keep-current').length,
        mode,
      },
      actions: { files: fileActions, cards: merged.actions.cards, sources: merged.actions.sources },
      totalBackupFiles: verified.manifest.fileCount,
    }
    await mkdir(restoreRoot(workspace), { recursive: true })
    await writeJsonAtomic(join(restoreRoot(workspace), `${plan.id}.json`), plan)
    return plan
  })
}

/** Apply a previously previewed restore, re-validating everything under lock. */
export async function applyRestore(workspace, planId, options = {}) {
  return withWorkspaceLock(workspace, { purpose: 'restore apply', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    if (!/^[0-9a-f-]{36}$/i.test(String(planId || ''))) throw new LibraryError('invalid-plan', '恢复计划 ID 非法。')
    const planPath = join(restoreRoot(workspace), `${planId}.json`)
    const plan = await readJsonIfExists(planPath)
    if (!plan) throw new LibraryError('plan-not-found', '恢复预览计划不存在或已被应用。')
    if (plan.usedAt) throw new LibraryError('plan-used', '这个恢复计划已经应用过，请重新预览。')
    if (Date.now() > Date.parse(plan.expiresAt)) throw new LibraryError('plan-expired', '恢复预览已过期，请重新预览。')
    const verified = await verifyBackup(plan.backupDirectory)
    if (verified.manifest.id !== plan.backupId) throw new LibraryError('backup-changed', '备份在预览后发生了变化，请重新预览。')
    const current = await loadStoreLocked(workspace)
    const baseRevision = Math.max(current.library.revision || 0, current.sources.revision || 0)
    if (baseRevision !== plan.baseRevision) throw new LibraryError('version-conflict', '预览后当前数据已变化，请重新预览恢复。')
    const backupCanonical = canonicalFromBackup(verified)
    // Mandatory safety copy before any overwrite. If it fails, nothing is touched.
    await createFullBackupLocked(workspace, { kind: 'pre-restore', label: `pre-restore ${plan.id}`, lockHeld: true })
    const now = new Date().toISOString()
    const revision = baseRevision + 1
    let nextLibrary
    let nextSources
    if (plan.mode === 'replace') {
      nextLibrary = { ...backupCanonical.library, version: SCHEMA_VERSION, revision, updatedAt: now }
      nextSources = { ...backupCanonical.sources, version: SCHEMA_VERSION, revision, updatedAt: now }
    } else {
      const merged = mergeCanonical(current, backupCanonical)
      nextLibrary = { ...merged.library, version: SCHEMA_VERSION, revision, updatedAt: now }
      nextSources = { ...merged.sources, version: SCHEMA_VERSION, revision, updatedAt: now }
    }
    for (const source of nextSources.sources) {
      source.cardCount = nextLibrary.cards.filter(card => card.sourceId === source.id).length
    }
    const checked = assertValidDocuments(nextLibrary, nextSources)
    const changes = [
      { path: LIBRARY_RELATIVE, data: serialized(checked.library), kind: 'library' },
      { path: SOURCES_RELATIVE, data: serialized(checked.sources), kind: 'sources' },
    ]
    for (const action of plan.actions.files) {
      if (action.action !== 'create' && action.action !== 'overwrite') continue
      if (action.path === LIBRARY_RELATIVE || action.path === SOURCES_RELATIVE) continue
      const { target, rel } = resolveInside(workspace, action.path)
      await validateLivePathType(workspace, rel)
      const bytes = verified.dataByPath.get(rel)
      if (!bytes) throw new LibraryError('backup-corrupt', `备份中缺少文件：${rel}`)
      changes.push({ path: rel, data: bytes, kind: 'workspace-file' })
    }
    await commitFileChangesLocked(workspace, changes, {
      kind: 'restore',
      meta: { planId: plan.id, mode: plan.mode, backupId: plan.backupId },
      lock,
      failAtApply: options.failAtApply,
      crashAt: options.crashAt,
      crashAtRollback: options.crashAtRollback,
    })
    await writeJsonAtomic(planPath, { ...plan, usedAt: new Date().toISOString(), resultRevision: revision })
    return {
      mode: plan.mode,
      revision,
      backupId: plan.backupId,
      restoredFiles: changes.length - 2,
      summary: {
        cards: checked.library.cards.length,
        sources: checked.sources.sources.length,
        cardsRestored: plan.mode === 'merge' ? plan.summary.cardsRestore : plan.summary.cardsRestore,
      },
    }
  })
}

export async function restoreFullBackup(workspace, idOrPath, options = {}) {
  const preview = await previewRestore(workspace, idOrPath, options)
  return applyRestore(workspace, preview.id, options)
}

// ---------------------------------------------------------------------------
// P4-4 Restore a project from a verified backup as a NEW project directory.
// Flow: verify backup → extract into a hidden staging directory on the same
// volume → validate the staged project loads → atomic rename to new name.
// Existing target directories and the original project/backup are never touched.
// ---------------------------------------------------------------------------

function findBackupProjectRoots(verified) {
  const keys = new Set(verified.dataByPath.keys())
  const dirs = new Set()
  for (const rel of keys) {
    const slash = rel.indexOf('/')
    if (slash > 0) {
      const top = rel.slice(0, slash)
      if (top !== '.dsh' && (keys.has(`${top}/${PROJECT_META_REL}`) || keys.has(`${top}/00_premise.md`))) dirs.add(top)
    }
  }
  if (keys.has(PROJECT_META_REL) || keys.has('00_premise.md')) dirs.add('')
  return [...dirs].sort().map(sourceDir => {
    let projectId = ''
    let title = sourceDir
    const rawMeta = verified.dataByPath.get(sourceDir ? `${sourceDir}/${PROJECT_META_REL}` : PROJECT_META_REL)
    if (rawMeta) {
      try {
        const meta = JSON.parse(rawMeta.toString('utf8').replace(/^\uFEFF/, ''))
        if (isRecord(meta)) {
          if (typeof meta.title === 'string') title = meta.title
          if (typeof meta.id === 'string') projectId = meta.id
        }
      } catch {}
    }
    return { sourceDir, projectId, title: title || sourceDir || '根目录作品' }
  })
}

function selectBackupProject(verified, sourceProject) {
  const roots = findBackupProjectRoots(verified)
  if (roots.length === 0) throw new LibraryError('project-not-in-backup', '备份中未找到可识别的小说项目目录（缺少 .novel/project.json 或 00_premise.md）。')
  const wanted = String(sourceProject || '').trim()
  if (wanted) {
    const matches = roots.filter(root => root.sourceDir === wanted || root.projectId === wanted || root.title === wanted)
    if (matches.length === 1) return matches[0]
    const error = new LibraryError(matches.length === 0 ? 'project-not-in-backup' : 'project-ambiguous',
      matches.length === 0 ? `备份中找不到指定作品：${wanted}` : `备份中匹配到多个同名作品，请用目录名指定 sourceProject：${wanted}`)
    error.details = { candidates: roots }
    throw error
  }
  if (roots.length === 1) return roots[0]
  const error = new LibraryError('project-ambiguous', '备份中包含多个小说项目，请用 sourceProject 指定要恢复为新项目的那一本。')
  error.details = { candidates: roots }
  throw error
}

function backupProjectFiles(verified, sourceDir) {
  const prefix = sourceDir ? `${sourceDir}/` : ''
  const out = []
  for (const [rel, bytes] of verified.dataByPath.entries()) {
    if (prefix && !rel.startsWith(prefix)) continue
    const relPath = prefix ? rel.slice(prefix.length) : rel
    if (relPath === '' || relPath.startsWith('.dsh/')) continue
    validateRelativePath(relPath)
    if (relPath.endsWith('.json') && bytes.includes(0)) throw new LibraryError('invalid-backup', `备份项目文件包含非法空字节：${relPath}`)
    out.push({ relPath, bytes })
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath))
  if (out.length === 0) throw new LibraryError('project-not-in-backup', '备份中该作品没有可恢复的文件。')
  const relSet = new Set(out.map(item => item.relPath))
  if (!relSet.has(PROJECT_META_REL) && !relSet.has('00_premise.md')) {
    throw new LibraryError('invalid-project-meta', '备份中的作品缺少 .novel/project.json 与 00_premise.md，无法加载。')
  }
  if (relSet.has(PROJECT_META_REL)) {
    const raw = out.find(item => item.relPath === PROJECT_META_REL).bytes.toString('utf8')
    try {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
      if (!isRecord(parsed)) throw new Error('not object')
    } catch { throw new LibraryError('invalid-project-meta', '备份中的 .novel/project.json 不是合法 JSON 对象，已拒绝恢复。') }
  }
  return out
}

async function pathExists(abs) {
  try { await lstat(abs); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

/** Read-only validation + persisted restore-as-new-project plan. */
export async function previewRestoreProjectAsNew(workspace, idOrPath, options = {}) {
  return withWorkspaceLock(workspace, { purpose: 'restore project as new preview', timeoutMs: options.timeoutMs }, async () => {
    await recoverTransactionsLocked(workspace)
    const directory = await locateBackup(workspace, idOrPath)
    const verified = await verifyBackup(directory)
    const source = selectBackupProject(verified, options.sourceProject)
    const files = backupProjectFiles(verified, source.sourceDir)
    const targetDir = safeDirName(options.directory || options.newName || options.name || source.title)
    const title = String(options.title || '').trim().slice(0, 200) || source.title || targetDir
    if (await pathExists(join(workspace, targetDir))) {
      throw new LibraryError('project-exists', `目标作品目录“${targetDir}”已存在，恢复为新项目不会覆盖已有目录。`)
    }
    const now = new Date()
    const plan = {
      formatVersion: 1,
      kind: 'restore-project-as-new',
      id: randomUUID(),
      backupId: verified.manifest.id,
      backupDirectory: directory,
      backupCreatedAt: verified.manifest.createdAt || '',
      sourceDir: source.sourceDir,
      sourceTitle: source.title,
      sourceProjectId: source.projectId,
      targetDir,
      title,
      fileCount: files.length,
      totalBytes: files.reduce((sum, item) => sum + item.bytes.length, 0),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + PLAN_TTL_MS).toISOString(),
    }
    await mkdir(restoreRoot(workspace), { recursive: true })
    await writeJsonAtomic(join(restoreRoot(workspace), `${plan.id}.json`), plan)
    return plan
  })
}

async function validateStagedProject(stagingDir, expectedId, expectedTitle) {
  let meta
  try {
    meta = JSON.parse((await readFile(join(stagingDir, PROJECT_META_REL), 'utf8')).replace(/^\uFEFF/, ''))
  } catch { throw new LibraryError('restore-project-invalid', '暂存项目元数据无法解析，已中止恢复。') }
  if (!isRecord(meta) || meta.id !== expectedId || typeof meta.title !== 'string' || meta.title !== expectedTitle || meta.title === '') {
    throw new LibraryError('restore-project-invalid', '暂存项目元数据校验未通过，已中止恢复。')
  }
  let hasLayout = false
  for (const marker of ['00_premise.md', '03_outline', '04_state']) {
    if (await pathExists(join(stagingDir, marker))) { hasLayout = true; break }
  }
  if (!hasLayout) throw new LibraryError('restore-project-invalid', '暂存目录缺少项目布局标记（00_premise.md / 03_outline / 04_state），已中止恢复。')
  return true
}

/** Apply a previewed restore-project-as-new plan. Never overwrites any existing path. */
export async function applyRestoreProjectAsNew(workspace, planId, options = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(String(planId || ''))) throw new LibraryError('invalid-plan', '恢复计划 ID 非法。')
  const result = await withWorkspaceLock(workspace, { purpose: 'restore project as new apply', timeoutMs: options.timeoutMs }, async () => {
    await recoverTransactionsLocked(workspace)
    const planPath = join(restoreRoot(workspace), `${planId}.json`)
    const plan = await readJsonIfExists(planPath)
    if (!plan || plan.kind !== 'restore-project-as-new') throw new LibraryError('plan-not-found', '恢复为新项目计划不存在或类型不匹配。')
    if (plan.usedAt) throw new LibraryError('plan-used', '这个恢复计划已经应用过，请重新预览。')
    if (Date.now() > Date.parse(plan.expiresAt)) throw new LibraryError('plan-expired', '恢复预览已过期，请重新预览。')
    const verified = await verifyBackup(plan.backupDirectory)
    if (verified.manifest.id !== plan.backupId) throw new LibraryError('backup-changed', '备份在预览后发生了变化，请重新预览。')
    const files = backupProjectFiles(verified, plan.sourceDir)
    const targetAbs = resolveInside(workspace, plan.targetDir).target
    if (await pathExists(targetAbs)) throw new LibraryError('project-exists', `目标作品目录“${plan.targetDir}”已存在，拒绝覆盖。`)

    // Hidden dot-directory staging on the same filesystem; projectCandidateDirs skips dot dirs.
    const staging = join(workspace, `.restore-project-${randomUUID().slice(0, 8)}.staging`)
    const now = new Date().toISOString()
    const projectId = randomUUID()
    let renamed = false
    try {
      await mkdir(staging, { recursive: false })
      for (const item of files) {
        const { target } = resolveInside(staging, item.relPath)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, item.bytes)
      }
      let originalMeta = {}
      try {
        const raw = JSON.parse((await readFile(join(staging, PROJECT_META_REL), 'utf8')).replace(/^\uFEFF/, ''))
        if (isRecord(raw)) originalMeta = raw
      } catch {}
      const meta = {
        ...originalMeta,
        formatVersion: 1,
        id: projectId,
        title: plan.title || originalMeta.title || plan.targetDir,
        updatedAt: now,
      }
      await writeJsonAtomic(join(staging, PROJECT_META_REL), meta)
      await writeJsonAtomic(join(staging, '.novel', 'restore-origin.json'), {
        formatVersion: 1, backupId: plan.backupId, sourceDir: plan.sourceDir,
        originalProjectId: plan.sourceProjectId || originalMeta.id || '', restoredAt: now, planId: plan.id,
      })
      await validateStagedProject(staging, projectId, meta.title)
      await fsyncDirectory(staging)
      if (await pathExists(targetAbs)) throw new LibraryError('project-exists', `目标作品目录“${plan.targetDir}”已存在，拒绝覆盖。`)
      await rename(staging, targetAbs)
      renamed = true
      await fsyncDirectory(workspace)

      // Non-authoritative registry index (same entry shape as createProject).
      let registry = { version: 1, projects: [] }
      try {
        const parsed = JSON.parse(await readFile(join(workspace, ...REGISTRY_REL.split('/')), 'utf8'))
        if (isRecord(parsed) && Array.isArray(parsed.projects)) registry = parsed
      } catch {}
      registry.projects = registry.projects.filter(item => item && item.id !== projectId)
      registry.projects.push({ id: projectId, path: plan.targetDir, title: meta.title, createdAt: meta.createdAt || now, updatedAt: now })
      await mkdir(dirname(join(workspace, ...REGISTRY_REL.split('/'))), { recursive: true })
      await writeJsonAtomic(join(workspace, ...REGISTRY_REL.split('/')), registry)
      await writeJsonAtomic(planPath, { ...plan, usedAt: now, restoredProjectId: projectId })
      return {
        projectId,
        directory: plan.targetDir,
        title: meta.title,
        restoredFiles: files.length,
        backupId: plan.backupId,
        sourceDir: plan.sourceDir,
      }
    } finally {
      if (!renamed) await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  })
  return result
}
