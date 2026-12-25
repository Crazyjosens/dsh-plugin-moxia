/**
 * Locked, journaled multi-file store for the novel material library.
 *
 * Transaction states are explicit:
 *   staging -> prepared -> committing -> committed
 *                              \-> rolling-back -> rolled-back
 *
 * "committing" is recovered by idempotently rolling forward. "rolling-back"
 * is recovered by idempotently continuing rollback, so a crash while undoing a
 * failed commit can never be mistaken for a commit or abandoned half-way.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, unlink } from 'node:fs/promises'
import { hostname as osHostname } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fsyncDirectory, writeFileAtomic, writeFileDurable, writeJsonAtomic } from './atomic-write.js'
import { LIBRARY_RELATIVE, LibraryError, SOURCES_RELATIVE, libraryPath, sourcesPath } from './core.js'
import { assertValidDocuments, migrateLibraryDocument, migrateSourcesDocument } from './schema.js'
import { controlDirectory, isProcessAlive, withWorkspaceLock } from './workspace-lock.js'

export const TRANSACTIONS_RELATIVE = '.dsh/novel-materials/.control/transactions'
const TX_STATES = new Set(['staging', 'prepared', 'committing', 'committed', 'rolling-back', 'rolled-back'])

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function txRoot(workspace) {
  return join(workspace, ...TRANSACTIONS_RELATIVE.split('/'))
}

function txDir(workspace, txId) {
  return join(txRoot(workspace), txId)
}

function manifestFile(directory) {
  return join(directory, 'manifest.json')
}

function crashError(stage) {
  const error = new Error(`Simulated crash at ${stage}`)
  error.simulatedCrash = true
  error.stage = stage
  return error
}

async function readIfExists(file) {
  try {
    return await readFile(file)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function safeTarget(workspace, rel) {
  if (typeof rel !== 'string' || rel === '' || isAbsolute(rel)) throw new LibraryError('invalid-path', `非法事务路径：${String(rel)}`)
  const root = resolve(workspace)
  const target = resolve(root, rel)
  const inside = relative(root, target)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) throw new LibraryError('invalid-path', `事务路径超出工作区：${rel}`)
  const normalized = inside.replace(/\\/g, '/')
  if (normalized === '.dsh/novel-materials/.control' || normalized.startsWith('.dsh/novel-materials/.control/')) {
    throw new LibraryError('invalid-path', `事务不能直接改写控制目录：${rel}`)
  }
  return { target, rel: normalized }
}

function serialize(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function writeManifest(directory, manifest) {
  manifest.updatedAt = new Date().toISOString()
  manifest.phase = manifest.state
  await writeJsonAtomic(manifestFile(directory), manifest)
  await fsyncDirectory(directory)
}

async function readManifest(directory) {
  const raw = await readFile(manifestFile(directory), 'utf8')
  const manifest = JSON.parse(raw)
  if (!manifest || manifest.formatVersion !== 1 || !TX_STATES.has(manifest.state) || !Array.isArray(manifest.changes)) {
    throw new LibraryError('recovery-required', `事务 ${directory} 的日志无法识别，已停止写入以保护数据。`)
  }
  return manifest
}

async function applyManifestTargets(workspace, directory, manifest, side) {
  for (const [index, change] of manifest.changes.entries()) {
    const { target } = safeTarget(workspace, change.path)
    if (side === 'new' && change.delete === true) {
      await unlink(target).catch(error => { if (error?.code !== 'ENOENT') throw error })
      await fsyncDirectory(dirname(target))
      continue
    }
    const staged = join(directory, side === 'new' ? `new-${index}` : `old-${index}`)
    if (side === 'old' && !change.oldExists) {
      await unlink(target).catch(error => { if (error?.code !== 'ENOENT') throw error })
      await fsyncDirectory(dirname(target))
      continue
    }
    const data = await readFile(staged)
    const expected = side === 'new' ? change.newHash : change.oldHash
    if (sha256(data) !== expected) throw new LibraryError('recovery-required', `事务 ${manifest.txId} 的${side === 'new' ? '新' : '旧'}副本校验失败。`)
    await writeFileAtomic(target, data)
  }
}

async function rollbackManifest(workspace, directory, manifest, options = {}) {
  if (manifest.state !== 'rolling-back') {
    manifest.state = 'rolling-back'
    await writeManifest(directory, manifest)
  }
  for (const [index, change] of manifest.changes.entries()) {
    const { target } = safeTarget(workspace, change.path)
    if (!change.oldExists) {
      await unlink(target).catch(error => { if (error?.code !== 'ENOENT') throw error })
      await fsyncDirectory(dirname(target))
    } else {
      const data = await readFile(join(directory, `old-${index}`))
      if (sha256(data) !== change.oldHash) throw new LibraryError('recovery-required', `事务 ${manifest.txId} 的旧副本校验失败，无法自动回滚。`)
      await writeFileAtomic(target, data)
    }
    if (options.crashAt === `rollbackAfter:${index}`) throw crashError(options.crashAt)
  }
  manifest.state = 'rolled-back'
  await writeManifest(directory, manifest)
}

async function cleanupTransaction(directory) {
  await rm(directory, { recursive: true, force: true })
}

const ACTIVE_TX_STATES = new Set(['staging', 'prepared', 'committing', 'rolling-back'])

/**
 * Owner liveness for a journal. Legacy manifests without a pid are treated as
 * orphaned (recoverable). The same-process case covers explicit recovery of a
 * simulated crash inside one process; another live pid on this host means the
 * journal must be left alone.
 */
function transactionOwnerState(manifest) {
  const pid = Number.isInteger(manifest.pid) ? manifest.pid : 0
  const hostname = typeof manifest.hostname === 'string' ? manifest.hostname : ''
  if (pid <= 0) return { known: false, alive: false, pid: 0 }
  if (hostname && hostname !== osHostname()) return { known: true, alive: null, pid }
  if (pid === process.pid) return { known: true, alive: false, pid, self: true }
  return { known: true, alive: isProcessAlive(pid), pid }
}

async function recoverOne(workspace, directory) {
  let manifest
  try {
    manifest = await readManifest(directory)
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) {
      // No prepared journal exists, so no target could have been touched.
      await cleanupTransaction(directory)
      return { recovered: true, action: 'cleaned' }
    }
    throw error
  }
  const owner = transactionOwnerState(manifest)
  if (ACTIVE_TX_STATES.has(manifest.state) && owner.alive === true) {
    return { recovered: false, skipped: true, reason: 'owner-alive', ownerPid: owner.pid, txId: manifest.txId }
  }
  if (ACTIVE_TX_STATES.has(manifest.state) && owner.alive === null) {
    return { recovered: false, skipped: true, reason: 'owner-unknown-host', ownerPid: owner.pid, txId: manifest.txId }
  }
  if (manifest.state === 'staging' || manifest.state === 'prepared') {
    // The dead owner never started touching targets, but restore the old
    // copies idempotently anyway (prepared -> rolled back).
    if (Array.isArray(manifest.changes) && manifest.changes.length > 0) {
      await rollbackManifest(workspace, directory, manifest)
    }
    await cleanupTransaction(directory)
    return { recovered: true, action: 'rolled-back', ownerPid: owner.pid, ownerAlive: owner.alive }
  }
  if (manifest.state === 'committed' || manifest.state === 'rolled-back') {
    await cleanupTransaction(directory)
    return { recovered: true, action: 'cleaned', ownerPid: owner.pid, ownerAlive: owner.alive }
  }
  if (manifest.state === 'rolling-back') {
    await rollbackManifest(workspace, directory, manifest)
    await cleanupTransaction(directory)
    return { recovered: true, action: 'rolled-back', ownerPid: owner.pid, ownerAlive: owner.alive }
  }
  if (manifest.state === 'committing') {
    try {
      await applyManifestTargets(workspace, directory, manifest, 'new')
      manifest.state = 'committed'
      await writeManifest(directory, manifest)
      await cleanupTransaction(directory)
      return { recovered: true, action: 'rolled-forward', ownerPid: owner.pid, ownerAlive: owner.alive }
    } catch (error) {
      // A forward recovery that cannot finish is converted to an explicit
      // rollback state before any old file is touched.
      manifest.state = 'rolling-back'
      manifest.lastError = String(error?.message || error)
      await writeManifest(directory, manifest)
      try {
        await rollbackManifest(workspace, directory, manifest)
        await cleanupTransaction(directory)
      } catch (rollbackError) {
        const blocked = new LibraryError('recovery-required', `事务 ${manifest.txId} 回滚尚未完成：${rollbackError.message || rollbackError}。请修复文件占用或磁盘问题后重试。`)
        blocked.details = { txId: manifest.txId, directory }
        throw blocked
      }
      return { recovered: true, action: 'rolled-back', ownerPid: owner.pid, ownerAlive: owner.alive }
    }
  }
  return { recovered: true, action: 'cleaned' }
}

/** Must be called while holding the workspace lock. */
export async function recoverTransactionsLocked(workspace, options = {}) {
  const root = txRoot(workspace)
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { recovered: 0, pending: [] }
    throw error
  }
  let recovered = 0
  const pending = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const result = await recoverOne(workspace, join(root, entry.name))
    if (result?.skipped) pending.push(result)
    else recovered += 1
  }
  if (pending.length > 0 && options.requireClean !== false) {
    const first = pending[0]
    throw new LibraryError('recovery-pending', `仍有未完成事务（pid ${first.ownerPid || '未知'}，${first.reason}），为保护数据已停止操作；请等待持有者结束或稍后重试。`)
  }
  return { recovered, pending }
}

async function pendingManifestsLocked(workspace) {
  const root = txRoot(workspace)
  let entries
  try { entries = await readdir(root, { withFileTypes: true }) } catch (error) { if (error?.code === 'ENOENT') return []; throw error }
  const manifests = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const manifest = await readManifest(join(root, entry.name))
      if (ACTIVE_TX_STATES.has(manifest.state)) manifests.push(manifest)
    } catch { /* malformed journals are reported by recovery */ }
  }
  return manifests
}

/**
 * A file must never belong to two unresolved transactions at once. Must be
 * called while holding the workspace lock, after dead-owner recovery.
 */
export async function assertNoPendingPathOverlapLocked(workspace, relPaths) {
  const wanted = new Set((relPaths || []).map(rel => String(rel).replace(/\\/g, '/')))
  for (const manifest of await pendingManifestsLocked(workspace)) {
    for (const change of manifest.changes || []) {
      const rel = safeTarget(workspace, change.path).rel
      if (wanted.has(rel)) {
        throw new LibraryError('transaction-overlap', `文件 ${rel} 仍被未决事务 ${manifest.txId}（pid ${manifest.pid || '未知'}）占用，不能开始新的写入。`)
      }
    }
  }
}

export async function recoverTransactions(workspace) {
  return withWorkspaceLock(workspace, { purpose: 'recover transactions' }, async () => recoverTransactionsLocked(workspace))
}

/**
 * Commit one or more workspace files as a recoverable unit. The caller must
 * already hold the workspace lock. No target is opened for truncating writes.
 */
export async function commitFileChangesLocked(workspace, changes, options = {}) {
  if (!Array.isArray(changes)) throw new LibraryError('invalid-transaction', '事务 changes 必须是数组。')
  const prepared = []
  const seen = new Set()
  for (const item of changes) {
    const { target, rel } = safeTarget(workspace, item.path)
    if (seen.has(rel)) throw new LibraryError('invalid-transaction', `同一事务重复写入路径：${rel}`)
    seen.add(rel)
    const deleting = item.delete === true
    const data = deleting ? Buffer.alloc(0) : (Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data ?? ''), 'utf8'))
    prepared.push({ target, path: rel, data, kind: item.kind || 'file', delete: deleting })
  }
  if (prepared.length === 0) return { txId: '', state: 'committed', changes: [] }
  if (options.lock) await options.lock.assertHeld()
  await recoverTransactionsLocked(workspace, { requireClean: false })
  await assertNoPendingPathOverlapLocked(workspace, prepared.map(item => item.path))
  const txId = randomUUID()
  const directory = txDir(workspace, txId)
  await mkdir(directory, { recursive: true })
  const manifest = {
    formatVersion: 1,
    txId,
    state: 'staging',
    phase: 'staging',
    pid: process.pid,
    hostname: osHostname(),
    lockToken: options.lock?.token || '',
    kind: options.kind || 'workspace-files',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    changes: [],
    meta: options.meta || {},
  }
  let targetsMayHaveChanged = false
  try {
    for (const [index, change] of prepared.entries()) {
      const old = await readIfExists(change.target)
      if (old !== null) await writeFileDurable(join(directory, `old-${index}`), old)
      await writeFileDurable(join(directory, `new-${index}`), change.data)
      manifest.changes.push({
        path: change.path,
        kind: change.kind,
        delete: change.delete === true,
        oldExists: old !== null,
        oldHash: old === null ? '' : sha256(old),
        newHash: change.delete === true ? '' : sha256(change.data),
        size: change.delete === true ? 0 : change.data.length,
      })
    }
    await writeManifest(directory, manifest)
    manifest.state = 'prepared'
    await writeManifest(directory, manifest)
    if (options.crashAt === 'afterPrepared') throw crashError('afterPrepared')

    manifest.state = 'committing'
    await writeManifest(directory, manifest)
    targetsMayHaveChanged = true
    if (options.crashAt === 'afterCommitting') throw crashError('afterCommitting')
    if (options.lock) await options.lock.assertHeld()

    for (const [index, change] of manifest.changes.entries()) {
      if (options.lock) await options.lock.assertHeld()
      const { target } = safeTarget(workspace, change.path)
      if (change.delete === true) {
        await unlink(target).catch(error => { if (error?.code !== 'ENOENT') throw error })
        await fsyncDirectory(dirname(target))
        if (options.crashAt === `afterApply:${index}`) throw crashError(`afterApply:${index}`)
        continue
      }
      const data = await readFile(join(directory, `new-${index}`))
      if (sha256(data) !== change.newHash) throw new LibraryError('recovery-required', `事务 ${txId} 的新副本校验失败。`)
      await writeFileAtomic(target, data, { retries: options.renameRetries, retryDelayMs: options.retryDelayMs })
      if (options.failAtApply === index) throw new Error(`Injected write failure after applying ${change.path}`)
      if (options.crashAt === `afterApply:${index}`) throw crashError(`afterApply:${index}`)
    }
    manifest.state = 'committed'
    await writeManifest(directory, manifest)
    if (options.crashAt === 'afterCommitted') throw crashError('afterCommitted')
    await cleanupTransaction(directory)
    return manifest
  } catch (error) {
    if (error?.simulatedCrash) throw error
    if (!targetsMayHaveChanged) {
      await cleanupTransaction(directory).catch(() => undefined)
      throw error
    }
    try {
      await rollbackManifest(workspace, directory, manifest, { crashAt: options.crashAtRollback })
      await cleanupTransaction(directory)
    } catch (rollbackError) {
      if (rollbackError?.simulatedCrash) throw rollbackError
      const blocked = new LibraryError('recovery-required', `提交失败且回滚尚未完成：${rollbackError.message || rollbackError}。事务日志已保留，下一次操作将继续回滚。`)
      blocked.details = { txId, directory, cause: String(error?.message || error) }
      throw blocked
    }
    throw error
  }
}

export async function runFileTransaction(workspace, changes, options = {}) {
  return withWorkspaceLock(workspace, { purpose: options.purpose || options.kind || 'file transaction', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    return commitFileChangesLocked(workspace, changes, { ...options, lock })
  })
}

function parseDoc(raw, label, code, migrate) {
  let parsed
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw new LibraryError(code, `${label} 不是合法的 JSON，未修改原文件。`)
  }
  return migrate(parsed)
}

async function readRawOptional(file) {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/**
 * Read both canonical documents and, if necessary, migrate them in one
 * journaled transaction after a mandatory backup. Lock must be held.
 */
export async function loadStoreLocked(workspace, options = {}) {
  const libFile = libraryPath(workspace)
  const srcFile = sourcesPath(workspace)
  const [libRaw, srcRaw] = await Promise.all([readRawOptional(libFile), readRawOptional(srcFile)])
  let library = libRaw === null ? { version: 2, revision: 0, updatedAt: '', cards: [] } : parseDoc(libRaw, LIBRARY_RELATIVE, 'invalid-library', migrateLibraryDocument)
  let sources = srcRaw === null ? { version: 2, revision: 0, updatedAt: '', sources: [] } : parseDoc(srcRaw, SOURCES_RELATIVE, 'invalid-sources', migrateSourcesDocument)
  const migrated = Boolean(library.migrated || sources.migrated)
  if (migrated) {
    if (options.backupBeforeMigrate !== false) {
      const backup = typeof options.beforeMigrate === 'function'
        ? options.beforeMigrate
        : (await import('./backup.js')).createFullBackupLocked
      await backup(workspace, { kind: 'pre-migration', lockHeld: true })
    }
    const now = new Date().toISOString()
    const revision = Math.max(library.revision || 0, sources.revision || 0) + 1
    library = { ...library, version: 2, revision, updatedAt: now, migrated: false }
    sources = { ...sources, version: 2, revision, updatedAt: now, migrated: false }
    const checked = assertValidDocuments(library, sources)
    await commitFileChangesLocked(workspace, [
      { path: LIBRARY_RELATIVE, data: serialize(checked.library), kind: 'library' },
      { path: SOURCES_RELATIVE, data: serialize(checked.sources), kind: 'sources' },
    ], { kind: 'schema-migration', meta: { from: 1, to: 2 }, lock: options.lock })
    return { ...checked, migrated: true }
  }
  const checked = assertValidDocuments(library, sources)
  return { ...checked, migrated: false }
}

export async function readStoreSnapshot(workspace, options = {}) {
  return withWorkspaceLock(workspace, { purpose: 'read store snapshot', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    return loadStoreLocked(workspace, { ...options, lock })
  })
}

/**
 * The single mutation entry point for UI, CLI and Agent scripts.
 * Mutator receives isolated working copies; it must mutate them and may return
 * a value. Both canonical files are committed together with a new revision.
 */
export async function withStoreTransaction(workspace, mutator, options = {}) {
  return withWorkspaceLock(workspace, { purpose: options.purpose || options.kind || 'store mutation', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    if (options.autoBackup !== false) {
      await (await import('./backup.js')).ensureDailyAutoBackupLocked(workspace)
    }
    const current = await loadStoreLocked(workspace, { ...options, lock })
    const working = {
      library: structuredClone(current.library),
      sources: structuredClone(current.sources),
    }
    const baseRevision = Math.max(current.library.revision || 0, current.sources.revision || 0)
    const result = await mutator({
      library: working.library,
      sources: working.sources,
      baseRevision,
      workspace,
    })
    const now = new Date().toISOString()
    const revision = baseRevision + 1
    working.library.version = 2
    working.library.revision = revision
    working.library.updatedAt = now
    working.sources.version = 2
    working.sources.revision = revision
    working.sources.updatedAt = now
    const checked = assertValidDocuments(working.library, working.sources)
    await commitFileChangesLocked(workspace, [
      { path: LIBRARY_RELATIVE, data: serialize(checked.library), kind: 'library' },
      { path: SOURCES_RELATIVE, data: serialize(checked.sources), kind: 'sources' },
    ], { kind: options.kind || 'store-mutation', meta: options.meta || {}, lock, renameRetries: options.renameRetries, retryDelayMs: options.retryDelayMs })
    return { result, library: checked.library, sources: checked.sources, revision }
  })
}
