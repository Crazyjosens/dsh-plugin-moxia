import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { LibraryError, bumpUsage, libraryPath, sourcesPath } from '../core.js'
import { apply as applyHost } from '../index.js'
import { writeFileAtomic, writeJsonAtomic } from '../atomic-write.js'
import { acquireWorkspaceLock, controlDirectory, lockDirectory, withWorkspaceLock } from '../workspace-lock.js'
import {
  TRANSACTIONS_RELATIVE,
  commitFileChangesLocked,
  readStoreSnapshot,
  recoverTransactions,
  withStoreTransaction,
} from '../transaction-store.js'
import { SCHEMA_VERSION, migrateLibraryDocument, validateContentPatch } from '../schema.js'
import { addCardsSafe, applyMerge, previewMerge } from '../card-merge.js'
import {
  applyRestore,
  createFullBackup,
  listBackups,
  previewRestore,
  verifyBackup,
} from '../backup.js'
import { updateTask } from '../task-store.js'
import { searchCards, tokenizeChinese } from '../search-core.js'
import { applyManualChapters, computeStats, segmentChapters } from '../analyzer-core.js'

const execFileAsync = promisify(execFile)
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-materials-safety-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function runCli(script, args) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [join(repoRoot, script), ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  return { stdout, stderr, json: JSON.parse(stdout) }
}

async function listDir(pathValue) {
  try {
    return await readdir(pathValue)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function rpcHarness(dir) {
  let handler
  const ctx = {
    get(key) {
      if (key === 'workspaceRegistry') return { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试工作区' }] }
      return undefined
    },
    agents: { get: () => undefined },
    workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  assert.equal(typeof handler, 'function')
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

const COPYRIGHTED_SAMPLE = [
  '第一章 开端', '主角在雨夜推开旧书店的门，发现桌上放着一封没有署名的信。',
  '第二章 转折', '信里写着：“别回头。”门外却传来缓慢的脚步声。',
  '第三章 结局', '晨光穿透百叶窗，他回头看见空荡荡的街道和一只湿透的纸飞机。',
].join('\n')

async function createSource(dir, rpc, title = '原创合成测试书') {
  const response = await rpc('import', {
    fileName: `${title}.txt`,
    title,
    author: '测试作者',
    note: '原创合成测试内容',
    contentBase64: Buffer.from(COPYRIGHTED_SAMPLE, 'utf8').toString('base64'),
    options: { cards: true, skill: false },
    rightsConfirmed: true,
    rights: { confirmed: true, basis: '原创合成内容，仅用于临时测试' },
  })
  assert.equal(response.ok, true, JSON.stringify(response.error))
  return response.value.source
}

test('16 concurrent CLI processes record 16 distinct card uses without losing updates', async () => {
  await withTempDir(async dir => {
    const added = await addCardsSafe(dir, Array.from({ length: 16 }, (_, i) => ({ title: `并发卡${i}`, level: 'scene' })))
    const ids = added.result.addedIds
    assert.equal(ids.length, 16)
    const results = await Promise.allSettled(ids.map((id, i) => runCli('library-tool.mjs', ['use', dir, '--cards', id, '--chapter', `第${i + 1}章`])))
    const rejected = results.filter(result => result.status === 'rejected').map(result => String(result.reason?.stderr || result.reason?.message))
    assert.deepEqual(rejected, [])
    const snapshot = await readStoreSnapshot(dir)
    assert.equal(snapshot.library.cards.filter(card => card.useCount === 1 && card.usageLog.length === 1).length, 16)
    assert.deepEqual(await listDir(join(dir, ...TRANSACTIONS_RELATIVE.split('/'))), [])
    await assert.rejects(lstat(lockDirectory(dir)), error => error.code === 'ENOENT')
  })
})

test('concurrent increments on the same card preserve every cumulative count', async () => {
  await withTempDir(async dir => {
    const added = await addCardsSafe(dir, [{ title: '共享卡', level: 'scene' }])
    const id = added.result.addedIds[0]
    const count = 8
    const results = await Promise.allSettled(Array.from({ length: count }, (_, i) => runCli('library-tool.mjs', ['use', dir, '--cards', id, '--chapter', `第${i + 1}章`])))
    assert.deepEqual(results.filter(result => result.status === 'rejected').map(result => String(result.reason?.stderr || result.reason?.message)), [])
    const card = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(card.useCount, count)
    assert.equal(card.usageLog.length, count)
    assert.equal(new Set(card.usageLog.map(entry => entry.label)).size, count)
  })
})

test('workspace lock reports busy for a live owner and reclaims a dead process lock', async () => {
  await withTempDir(async dir => {
    const held = await acquireWorkspaceLock(dir, { timeoutMs: 500, purpose: 'test hold' })
    await assert.rejects(acquireWorkspaceLock(dir, { timeoutMs: 140, pollMs: 10 }), error => error instanceof LibraryError && error.code === 'workspace-busy')
    await held.release()
    const lockModule = pathToFileURL(join(repoRoot, 'workspace-lock.js')).href
    const child = `import { acquireWorkspaceLock } from ${JSON.stringify(lockModule)}; await acquireWorkspaceLock(${JSON.stringify(dir)}, { timeoutMs: 3000 }); process.exit(0);`
    await execFileAsync(process.execPath, ['--input-type=module', '-e', child])
    const started = Date.now()
    const recovered = await acquireWorkspaceLock(dir, { timeoutMs: 1500, pollMs: 15 })
    assert.equal(recovered.owner.pid, process.pid)
    assert.equal(Date.now() - started < 1500, true)
    await recovered.release()
  })
})

test('atomic write never overwrites the target via a truncating fallback', async () => {
  await withTempDir(async dir => {
    const target = join(dir, 'occupied')
    await mkdir(target)
    await writeFile(join(target, 'original.bin'), 'ORIGINAL')
    await assert.rejects(writeFileAtomic(target, 'REPLACEMENT', { retries: 0, retryDelayMs: 1 }))
    assert.equal(await readFile(join(target, 'original.bin'), 'utf8'), 'ORIGINAL')
    assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tmp')), [])
    const good = join(dir, 'good.json')
    await writeJsonAtomic(good, { version: 2, ok: true })
    assert.deepEqual(JSON.parse(await readFile(good, 'utf8')), { version: 2, ok: true })
  })
})

test('multi-file transaction rolls back on commit failure and recovers after crash during rollback', async () => {
  await withTempDir(async dir => {
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'oldA')
    await writeFile(b, 'oldB')
    const changes = [
      { path: 'a.txt', data: 'newA' },
      { path: 'b.txt', data: 'newB' },
    ]
    await assert.rejects(
      withWorkspaceLock(dir, { purpose: 'fail test' }, lock => commitFileChangesLocked(dir, changes, { failAtApply: 1, lock })),
      /Injected write failure/,
    )
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')
    assert.deepEqual(await listDir(join(dir, ...TRANSACTIONS_RELATIVE.split('/'))), [])

    // Crash after the first file was restored while rolling back. The journal
    // must remain in explicit rolling-back state and finish idempotently.
    await assert.rejects(
      withWorkspaceLock(dir, { purpose: 'rollback crash test' }, lock => commitFileChangesLocked(dir, changes, {
        failAtApply: 1,
        crashAtRollback: 'rollbackAfter:0',
        lock,
      })),
      error => error.simulatedCrash === true && /rollbackAfter/.test(error.stage),
    )
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'newB')
    const root = join(dir, ...TRANSACTIONS_RELATIVE.split('/'))
    const pending = await readdir(root)
    assert.equal(pending.length, 1)
    const manifest = JSON.parse(await readFile(join(root, pending[0], 'manifest.json'), 'utf8'))
    assert.equal(manifest.state, 'rolling-back')
    await recoverTransactions(dir)
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')
    assert.deepEqual(await listDir(root), [])
  })
})

test('crash in prepared state aborts; crash in committing state rolls forward', async () => {
  await withTempDir(async dir => {
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'oldA')
    await writeFile(b, 'oldB')
    const changes = [{ path: 'a.txt', data: 'newA' }, { path: 'b.txt', data: 'newB' }]
    await assert.rejects(
      withWorkspaceLock(dir, { purpose: 'prepared crash' }, lock => commitFileChangesLocked(dir, changes, { crashAt: 'afterPrepared', lock })),
      error => error.simulatedCrash === true,
    )
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')
    await recoverTransactions(dir)
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    await assert.rejects(
      withWorkspaceLock(dir, { purpose: 'commit crash' }, lock => commitFileChangesLocked(dir, changes, { crashAt: 'afterApply:0', lock })),
      error => error.simulatedCrash === true,
    )
    assert.equal(await readFile(a, 'utf8'), 'newA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')
    const root = join(dir, ...TRANSACTIONS_RELATIVE.split('/'))
    const pending = await readdir(root)
    const manifest = JSON.parse(await readFile(join(root, pending[0], 'manifest.json'), 'utf8'))
    assert.equal(manifest.state, 'committing')
    await recoverTransactions(dir)
    assert.equal(await readFile(a, 'utf8'), 'newA')
    assert.equal(await readFile(b, 'utf8'), 'newB')
    assert.deepEqual(await listDir(root), [])
  })
})

test('invalid canonical data is rejected without clearing or overwriting it', async () => {
  await withTempDir(async dir => {
    const libFile = libraryPath(dir)
    const srcFile = sourcesPath(dir)
    await mkdir(dirname(libFile), { recursive: true })
    const libText = await readFile(libFile, 'utf8').catch(() => null)
    const originalLib = JSON.stringify({ version: 2, revision: 3, cards: [] }, null, 2)
    await writeFile(libFile, originalLib)
    for (const bad of [
      '{"version":2,"cards":{}}',
      '{"version":2,"cards":[{"id":"not-a-uuid","title":"重复或坏 ID"}]}',
      '{"version":99,"cards":[]}',
      '{ not json',
    ]) {
      await writeFile(libFile, bad)
      await assert.rejects(readStoreSnapshot(dir), error => error instanceof LibraryError)
      assert.equal(await readFile(libFile, 'utf8'), bad)
    }
    await writeFile(libFile, originalLib)
    const badSources = '{"version":2,"revision":3,"sources":{"old":"must survive"}}'
    await writeFile(srcFile, badSources)
    await assert.rejects(readStoreSnapshot(dir), error => error instanceof LibraryError && /invalid-sources/.test(error.code))
    assert.equal(await readFile(srcFile, 'utf8'), badSources)
    assert.equal(await readFile(libFile, 'utf8'), originalLib)
    assert.ok(libText === null || typeof libText === 'string')
  })
})

test('v1 data migrates after a mandatory backup and preserves unknown fields and usage history', async () => {
  await withTempDir(async dir => {
    const libFile = libraryPath(dir)
    const srcFile = sourcesPath(dir)
    await mkdir(dirname(libFile), { recursive: true })
    const id = '11111111-1111-4111-8111-111111111111'
    const logs = Array.from({ length: 50 }, (_, i) => ({ label: `第${i + 1}章`, at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), note: '旧记录' }))
    const v1 = { version: 1, updatedAt: '2026-01-01T00:00:00.000Z', cards: [{
      id, title: '旧卡', level: 'scene', status: 'used', rating: 5, useCount: 63, usageLog: logs,
      variation: '人工变体', customField: { keep: true }, createdAt: '2025-12-01T00:00:00.000Z',
      sourceId: 'src-old', source: { title: '旧书' }, breakdown: { goal: '旧目标' }, tags: ['旧标签'],
    }] }
    await writeFile(libFile, JSON.stringify(v1, null, 2))
    await writeFile(srcFile, JSON.stringify({ version: 1, sources: [{ id: 'src-old', title: '旧书', status: 'pending', cardCount: 1, generateCards: true, generateSkill: false }] }, null, 2))
    const snapshot = await readStoreSnapshot(dir)
    assert.equal(snapshot.migrated, true)
    const card = snapshot.library.cards[0]
    assert.equal(snapshot.library.version, SCHEMA_VERSION)
    assert.equal(card.id, id)
    assert.equal(card.customField.keep, true)
    assert.equal(card.rating, 5)
    assert.equal(card.useCount, 63)
    assert.equal(card.usageLog.length, 50)
    assert.equal(card.usageLog[0].at, logs[0].at)
    assert.deepEqual(card.tags, ['旧标签'])
    const backups = await listBackups(dir)
    assert.equal(backups.some(backup => backup.kind === 'pre-migration'), true)
    const again = await readStoreSnapshot(dir)
    assert.equal(again.migrated, false)
    assert.equal(again.library.cards[0].useCount, 63)
  })
})

test('bumpUsage keeps history when cumulative useCount exceeds the log window', () => {
  const logs = Array.from({ length: 50 }, (_, i) => ({ label: `第${i + 1}章`, at: '2026-01-01T00:00:00.000Z', note: '' }))
  const card = { useCount: 63, usageLog: logs, status: 'used' }
  const added = bumpUsage(card, { label: '第64章' })
  assert.equal(added.card.useCount, 64)
  assert.equal(added.card.usageLog.length, 50)
  assert.equal(added.card.usageLog[49].label, '第64章')
  const down = bumpUsage(added.card, { delta: -1 })
  assert.equal(down.card.useCount, 63)
  assert.equal(down.card.usageLog.length, 50)
  assert.equal(down.card.usageLog[49].label, '第64章')
  const legacy = bumpUsage({ useCount: 2, usageLog: [{ label: '旧', at: '', legacyTimestamp: true }] }, { delta: -1 })
  assert.equal(legacy.card.useCount, 1)
  assert.equal(legacy.card.usageLog.length, 1)
})

test('RPC content edits preserve ratings, cumulative count and timestamps; stale writes conflict', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const created = await rpc('create', { card: { title: '原卡', level: 'scene', tags: ['反差'], status: 'ready', type: '桥段', breakdown: { goal: '目标' }, variation: '初始' } })
    assert.equal(created.ok, true, JSON.stringify(created.error))
    const id = created.value.card.id
    await withStoreTransaction(dir, ({ library }) => {
      const now = new Date().toISOString()
      const logs = Array.from({ length: 50 }, (_, i) => ({ label: `第${i + 1}章`, at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), note: '旧备注' }))
      const card = library.cards.find(item => item.id === id)
      card.rating = 5
      card.useCount = 63
      card.usageLog = logs
      card.status = 'used'
      card.revision = 10
    }, { autoBackup: false })
    const currentSnapshot = await readStoreSnapshot(dir)
    const current = currentSnapshot.library.cards.find(item => item.id === id)
    const payload = {
      title: '只改标题', type: current.type, tags: ['反差'], level: 'scene', status: 'used', scope: '通用',
      source: current.source, breakdown: { ...current.breakdown, goal: '新目标' }, variation: current.variation, excerpt: '',
    }
    const updated = await rpc('update', { id, card: payload, baseRevision: current.revision })
    assert.equal(updated.ok, true, JSON.stringify(updated.error))
    assert.equal(updated.value.card.title, '只改标题')
    assert.equal(updated.value.card.rating, 5)
    assert.equal(updated.value.card.useCount, 63)
    assert.equal(updated.value.card.usageLog.length, 50)
    assert.equal(updated.value.card.usageLog[0].at, '2026-01-01T00:00:00.000Z')
    assert.equal(updated.value.card.usageLog[49].at, '2026-02-19T00:00:00.000Z')

    const rating = await rpc('patchCard', { id, patch: { rating: 4 } })
    assert.equal(rating.ok, true)
    const stale = await rpc('update', { id, card: { title: '过期覆盖' }, baseRevision: current.revision })
    assert.equal(stale.ok, false)
    assert.match(stale.error.code, /version-conflict/)
    assert.equal(stale.error.details.currentCard.title, '只改标题')
    assert.equal(stale.error.details.currentCard.rating, 4)
    const forbidden = await rpc('update', { id, card: { rating: 1 } })
    assert.equal(forbidden.ok, false)
    assert.match(forbidden.error.code, /field-not-editable/)
    const final = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(final.title, '只改标题')
    assert.equal(final.rating, 4)
    assert.equal(final.useCount, 63)
    assert.equal(final.usageLog[0].at, '2026-01-01T00:00:00.000Z')

    // Soft delete → recycle bin → restore preserves everything.
    assert.equal((await rpc('delete', { id })).ok, true)
    assert.ok((await readStoreSnapshot(dir)).library.cards.find(item => item.id === id).deletedAt)
    assert.equal((await rpc('restoreTrash', { id })).ok, true)
    assert.equal((await readStoreSnapshot(dir)).library.cards.find(item => item.id === id).deletedAt, undefined)
    assert.equal((await rpc('archive', { id, archived: true })).ok, true)
    assert.ok((await readStoreSnapshot(dir)).library.cards.find(item => item.id === id).archivedAt)
    assert.equal((await rpc('archive', { id, archived: false })).ok, true)
  })
})

test('re-deconstruction preview keeps ID, score, automatic updates and manual edits', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const source = await createSource(dir, rpc)
    const added = await addCardsSafe(dir, [{
      title: 'AI初稿标题', originKey: 'scene-1', level: 'scene', tags: ['身份反转'],
      source: { title: source.title, location: '第1章' }, variation: 'AI初稿变体', breakdown: { technique: 'AI初稿技法' },
    }], { sourceId: source.id })
    const id = added.result.addedIds[0]
    await withStoreTransaction(dir, ({ library }) => {
      const card = library.cards.find(item => item.id === id)
      card.rating = 5
      card.status = 'ready'
      card.useCount = 7
      card.usageLog = [{ label: '第12章', at: '2026-01-01T00:00:00.000Z', note: '作者已使用' }]
      card.variation = '作者人工精修变体'
      card.revision = 3
    }, { autoBackup: false })
    const initial = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    const incoming = [{
      title: 'AI重拆新标题', originKey: 'scene-1', level: 'scene', tags: ['身份反转'],
      source: { title: source.title, location: '第1章' }, variation: 'AI重拆变体', breakdown: { technique: 'AI重拆新技法' },
    }]
    const preview = await previewMerge(dir, incoming, { sourceId: source.id })
    assert.equal(preview.summary.update, 1)
    assert.equal(preview.summary.conflict, 1)
    assert.equal(preview.summary.add, 0)
    const conflictPaths = preview.items[0].conflicts.map(item => item.path)
    assert.ok(conflictPaths.includes('variation'))
    assert.equal(preview.items[0].fields.find(item => item.path === 'breakdown.technique').status, 'update')
    // Preview itself must not change live data.
    assert.equal((await readStoreSnapshot(dir)).library.cards.find(item => item.id === id).title, initial.title)
    const applied = await applyMerge(dir, preview.planId)
    assert.equal(applied.applied, true)
    let card = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(card.id, id)
    assert.equal(card.title, 'AI重拆新标题')
    assert.equal(card.breakdown.technique, 'AI重拆新技法')
    assert.equal(card.variation, '作者人工精修变体')
    assert.equal(card.rating, 5)
    assert.equal(card.useCount, 7)
    assert.equal(card.usageLog[0].at, '2026-01-01T00:00:00.000Z')
    assert.equal(card.status, 'ready')
    // Re-applying the same plan is rejected (idempotence guard).
    await assert.rejects(applyMerge(dir, preview.planId), error => error instanceof LibraryError && /plan-used/.test(error.code))
    // Explicit conflict acceptance applies only the selected field, still preserving protected metadata.
    const preview2 = await previewMerge(dir, incoming.map(item => ({ ...item, variation: 'AI第三版变体' })), { sourceId: source.id })
    assert.equal(preview2.summary.retained, 0)
    const accept = preview2.items.flatMap(item => item.conflicts.map(field => ({ index: item.index, path: field.path })))
    assert.deepEqual(accept.map(item => item.path), ['variation'])
    const applied2 = await applyMerge(dir, preview2.planId, { acceptConflicts: accept })
    assert.equal(applied2.applied, true)
    card = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(card.variation, 'AI第三版变体')
    assert.equal(card.rating, 5)
    assert.equal(card.useCount, 7)
    assert.equal(card.status, 'ready')
  })
})

test('stale merge plan is rejected and unmatched legacy cards are retained without overwrite', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const source = await createSource(dir, rpc)
    const added = await addCardsSafe(dir, [{ title: '旧卡', level: 'scene', originKey: 'old', variation: '人工变体' }], { sourceId: source.id })
    const id = added.result.addedIds[0]
    const preview = await previewMerge(dir, [{ title: '完全不同', level: 'scene', originKey: 'brand-new' }], { sourceId: source.id })
    assert.equal(preview.summary.retained, 1)
    await rpc('useCard', { id, delta: 1 })
    await assert.rejects(applyMerge(dir, preview.planId), error => error instanceof LibraryError && /version-conflict/.test(error.code))
    const card = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(card.title, '旧卡')
    assert.equal(card.variation, '人工变体')
    // Legacy card without hashes: changed fields are conflicts, never overwritten.
    await withStoreTransaction(dir, ({ library }) => {
      const target = library.cards.find(item => item.id === id)
      target.originKey = 'legacy-key'
      target.aiFieldHashes = {}
      target.variation = '作者写的变体'
    }, { autoBackup: false })
    const p2 = await previewMerge(dir, [{ title: '旧卡', level: 'scene', originKey: 'legacy-key', variation: 'AI想改', breakdown: { goal: '新增目标' } }], { sourceId: source.id })
    assert.ok(p2.items[0].conflicts.some(item => item.path === 'variation'))
    await applyMerge(dir, p2.planId)
    const after = (await readStoreSnapshot(dir)).library.cards.find(item => item.id === id)
    assert.equal(after.variation, '作者写的变体')
    assert.equal(after.rating, 0)
  })
})

test('full backup verifies, previews, restores replace/merge, and rolls back failed restore', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const source = await createSource(dir, rpc)
    const added = await addCardsSafe(dir, [{ title: '备份卡', level: 'scene', originKey: 'backup-card', variation: '原变体' }], { sourceId: source.id })
    const id = added.result.addedIds[0]
    await withStoreTransaction(dir, ({ library }) => {
      const card = library.cards.find(item => item.id === id)
      card.rating = 5
      card.useCount = 9
      card.usageLog = [{ label: '第2章', at: '2026-01-02T00:00:00.000Z', note: '保留' }]
    }, { autoBackup: false })
    await writeFile(join(dir, '原创笔记.md'), '原创私有笔记', 'utf8')
    await mkdir(join(dir, '.dsh', 'skills', 'demo-skill'), { recursive: true })
    await writeFile(join(dir, '.dsh', 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n原创 skill', 'utf8')
    await mkdir(join(dir, '.dsh-created-plugins', 'old'), { recursive: true })
    await writeFile(join(dir, '.dsh-created-plugins', 'old', 'x.js'), 'not backed up', 'utf8')
    const manifest = await createFullBackup(dir, { kind: 'manual', label: '测试完整备份' })
    const backupDir = join(dir, '.dsh', 'novel-materials', 'backups', 'manual', manifest.id)
    const verified = await verifyBackup(backupDir)
    assert.equal(verified.manifest.fileCount, manifest.fileCount)
    const backedPaths = new Set(verified.manifest.files.map(item => item.path))
    assert.ok(backedPaths.has('原创笔记.md'))
    assert.ok(backedPaths.has('.dsh/novel-materials/library.json'))
    assert.ok(backedPaths.has('.dsh/novel-materials/sources.json'))
    assert.ok(backedPaths.has('.dsh/skills/demo-skill/SKILL.md'))
    assert.equal(verified.manifest.files.some(item => item.path.includes('.dsh-created-plugins') || item.path.includes('/backups/') || item.path.includes('/.control')), false)
    const listed = await listBackups(dir)
    assert.equal(listed.some(backup => backup.id === manifest.id), true)

    // Mutate live state, delete one backed-up file, add an unbacked local file.
    await withStoreTransaction(dir, ({ library }) => {
      const card = library.cards.find(item => item.id === id)
      card.title = '已改标题'
      card.rating = 1
    }, { autoBackup: false })
    await rm(join(dir, '原创笔记.md'))
    await writeFile(join(dir, '本地新增.md'), '不应被替换恢复删除', 'utf8')
    const plan = await previewRestore(dir, manifest.id, { mode: 'replace' })
    assert.equal(plan.mode, 'replace')
    assert.equal(plan.actions.files.find(item => item.path === '原创笔记.md').action, 'create')
    assert.equal(plan.actions.files.some(item => item.path === '本地新增.md'), false)
    const restored = await applyRestore(dir, plan.id)
    assert.equal(restored.mode, 'replace')
    let snapshot = await readStoreSnapshot(dir)
    let card = snapshot.library.cards.find(item => item.id === id)
    assert.equal(card.title, '备份卡')
    assert.equal(card.rating, 5)
    assert.equal(card.useCount, 9)
    assert.equal(card.usageLog[0].at, '2026-01-02T00:00:00.000Z')
    assert.equal(card.sourceId, source.id)
    assert.equal(snapshot.sources.sources.find(item => item.id === source.id).cardCount, 1)
    assert.equal(await readFile(join(dir, '原创笔记.md'), 'utf8'), '原创私有笔记')
    assert.equal(await readFile(join(dir, '本地新增.md'), 'utf8'), '不应被替换恢复删除')
    assert.ok((await listBackups(dir)).some(backup => backup.kind === 'pre-restore'))
    await assert.rejects(applyRestore(dir, plan.id), error => error instanceof LibraryError && /plan-used/.test(error.code))

    // Restore the same backup into a clean workspace by absolute backup path.
    await withTempDir(async second => {
      const plan2 = await previewRestore(second, backupDir, { mode: 'merge' })
      await applyRestore(second, plan2.id)
      const copy = await readStoreSnapshot(second)
      assert.equal(copy.library.cards.length, 1)
      assert.equal(copy.library.cards[0].id, id)
      assert.equal(copy.library.cards[0].sourceId, source.id)
      assert.equal(copy.sources.sources.some(item => item.id === source.id), true)
      assert.equal(await readFile(join(second, '原创笔记.md'), 'utf8'), '原创私有笔记')
      assert.equal(await readFile(join(second, '.dsh', 'skills', 'demo-skill', 'SKILL.md'), 'utf8').then(value => value.includes('demo-skill')), true)
    })

    // Failed restore after library/sources were already replaced must roll back all targets.
    await withStoreTransaction(dir, ({ library }) => {
      const target = library.cards.find(item => item.id === id)
      target.title = '恢复失败前状态'
    }, { autoBackup: false })
    await rm(join(dir, '原创笔记.md'))
    const plan3 = await previewRestore(dir, manifest.id, { mode: 'replace' })
    await assert.rejects(applyRestore(dir, plan3.id, { failAtApply: 2 }), /Injected write failure/)
    snapshot = await readStoreSnapshot(dir)
    assert.equal(snapshot.library.cards.find(item => item.id === id).title, '恢复失败前状态')
    await assert.rejects(lstat(join(dir, '原创笔记.md')), error => error.code === 'ENOENT')
    assert.deepEqual(await listDir(join(dir, ...TRANSACTIONS_RELATIVE.split('/'))), [])
    const retried = await applyRestore(dir, plan3.id)
    assert.equal(retried.mode, 'replace')
    assert.equal((await readStoreSnapshot(dir)).library.cards.find(item => item.id === id).title, '备份卡')
    assert.equal(await readFile(join(dir, '原创笔记.md'), 'utf8'), '原创私有笔记')
  })
})

test('tampered backups are rejected and stale restore previews do not overwrite newer data', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    await createSource(dir, rpc)
    await writeFile(join(dir, '原创.md'), '原始内容', 'utf8')
    const manifest = await createFullBackup(dir, { kind: 'manual' })
    const backupDir = join(dir, '.dsh', 'novel-materials', 'backups', 'manual', manifest.id)
    await writeFile(join(backupDir, 'files', '原创.md'), '被篡改', 'utf8')
    await assert.rejects(verifyBackup(backupDir), error => error instanceof LibraryError && /backup-corrupt/.test(error.code))
    await assert.rejects(previewRestore(dir, manifest.id), error => error instanceof LibraryError && /backup-corrupt/.test(error.code))

    const manifest2 = await createFullBackup(dir, { kind: 'manual' })
    const plan = await previewRestore(dir, manifest2.id, { mode: 'merge' })
    await withStoreTransaction(dir, ({ sources }) => {
      sources.sources[0].title = '更新后的书名'
    }, { autoBackup: false })
    await assert.rejects(applyRestore(dir, plan.id), error => error instanceof LibraryError && /version-conflict/.test(error.code))
    assert.equal((await readStoreSnapshot(dir)).sources.sources[0].title, '更新后的书名')
  })
})

test('TXT import persists authorization, rejects unconfirmed rights and survives reload', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const denied = await rpc('import', {
      fileName: '原创未确认.txt', title: '未确认', contentBase64: Buffer.from(COPYRIGHTED_SAMPLE).toString('base64'),
      options: { cards: true, skill: false },
    })
    assert.equal(denied.ok, false)
    assert.match(denied.error.code, /rights-required/)
    assert.deepEqual(await listDir(join(dir, '.dsh', 'novel-materials', 'texts')), [])
    const source = await createSource(dir, rpc)
    assert.equal(source.rights.confirmed, true)
    assert.equal(source.rights.basis.includes('原创合成内容'), true)
    assert.match(source.fileHash, /^[0-9a-f]{64}$/)
    assert.equal(source.status, 'pending')
    const reloaded = await rpc('load')
    assert.equal(reloaded.ok, true)
    const stored = reloaded.value.sources.find(item => item.id === source.id)
    assert.equal(stored.rights.confirmed, true)
    assert.equal(stored.task.phase, 'queued')
    assert.equal(stored.fileHash, source.fileHash)
  })
})

test('analysis task persists progress, checkpoint, failure, retry, cancel and honest coverage', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const source = await createSource(dir, rpc)
    const id = source.id
    let outcome = await updateTask(dir, id, 'start')
    assert.equal(outcome.source.status, 'processing')
    assert.equal(outcome.task.attempts, 1)
    outcome = await updateTask(dir, id, 'progress', { phase: 'reading', percent: 25, checkpoint: '已读第1章，下一步第2章', coverage: { closely: ['第1章'], summary: '精读第1章' } })
    assert.equal(outcome.task.percent, 25)
    assert.equal(outcome.task.checkpoint, '已读第1章，下一步第2章')
    outcome = await updateTask(dir, id, 'fail', { error: '模拟中断' })
    assert.equal(outcome.source.status, 'failed')
    assert.equal(outcome.task.checkpoint, '已读第1章，下一步第2章')
    outcome = await updateTask(dir, id, 'start')
    assert.equal(outcome.task.attempts, 2)
    assert.equal(outcome.task.checkpoint, '已读第1章，下一步第2章')
    assert.equal(outcome.task.cancelRequested, false)
    outcome = await updateTask(dir, id, 'cancel')
    assert.equal(outcome.source.status, 'pending')
    assert.equal(outcome.task.phase, 'cancelled')
    await assert.rejects(updateTask(dir, id, 'finish'), error => error instanceof LibraryError && /task-cancelled/.test(error.code))
    outcome = await updateTask(dir, id, 'start')
    assert.equal(outcome.task.cancelRequested, false)
    outcome = await updateTask(dir, id, 'finish', { coverage: { closely: ['第1章', '第2章'], skimmed: ['第3章'], summary: '精读前两章，扫读第三章' } })
    assert.equal(outcome.source.status, 'done')
    assert.equal(outcome.task.percent, 100)
    assert.deepEqual(outcome.source.readingCoverage.closely, ['第1章', '第2章'])
    assert.deepEqual(outcome.source.readingCoverage.skimmed, ['第3章'])
    assert.equal(outcome.source.readingCoverage.summary, '精读前两章，扫读第三章')
    const reloaded = await rpc('load')
    const stored = reloaded.value.sources.find(item => item.id === id)
    assert.equal(stored.task.attempts, 3)
    assert.equal(stored.readingCoverage.summary, '精读前两章，扫读第三章')
  })
})

test('improved analyzer filters TOC, supports volume headings and reports consistent statistics', async () => {
  const text = [
    '原创测试短篇', '目录', '第一章 开端', '第二章 转折', '第三章 结局',
    '第一章 开端', '雨夜里，旧书店的灯还亮着。', '第二章 转折', '「你终于来了。」她压低声音说。',
    '第三章 结局', '他推开门，街道空无一人。', '风从窗缝里钻进来。',
  ].join('\n')
  const segmented = segmentChapters(text)
  assert.equal(segmented.segmentation, 'headings')
  assert.equal(segmented.droppedToc, 3)
  assert.deepEqual(segmented.chapters.filter(ch => ch.index > 0).map(ch => ch.title), ['第一章 开端', '第二章 转折', '第三章 结局'])
  assert.equal(segmented.chapters[0].title, '书名/简介/前置内容')
  const stats = computeStats(text, segmented)
  assert.equal(stats.chapterCount, 3)
  assert.equal(stats.chapterChars.sum, segmented.chapters.filter(ch => ch.index > 0).reduce((sum, ch) => sum + ch.charCount, 0))
  assert.equal(stats.chapterChars.average, Math.round(stats.chapterChars.sum / 3))
  assert.ok(stats.dialogueCharRatio > 0)
  const volumeText = ['卷一 风起', '第一章 开端', '甲。', '第二章 承接', '乙。', '第三章 转折', '丙。'].join('\n')
  const vol = segmentChapters(volumeText)
  assert.equal(vol.volumes.length, 1)
  assert.equal(vol.volumes[0].title, '卷一 风起')
  assert.equal(vol.volumes[0].chapterCount, 3)
  assert.equal(vol.chapters.length, 3)
  // Manual chapter corrections override automatic segmentation.
  const manual = applyManualChapters(text, { chapters: [
    { title: '合并第一章', lineStart: 1, lineEnd: 7 }, { title: '合并第二章', lineStart: 8, lineEnd: 12 },
  ] })
  assert.equal(manual.segmentation, 'manual')
  assert.equal(manual.chapters.length, 2)
  assert.equal(manual.chapters[0].title, '合并第一章')
  assert.equal(computeStats(text, manual).segmentation, 'manual')
  assert.throws(() => applyManualChapters(text, { chapters: [{ title: '重叠', lineStart: 1, lineEnd: 7 }, { title: '重叠2', lineStart: 7, lineEnd: 9 }] }), /重叠/)
})

test('analyze-text CLI writes confidence and applies manual chapter corrections', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    const source = await createSource(dir, rpc)
    const auto = await runCli('analyze-text.mjs', [dir, source.id])
    assert.equal(auto.json.stats.chapterCount, 3)
    assert.equal(auto.json.confidence, 'high')
    const manualFile = join(dir, 'manual.json')
    await writeFile(manualFile, JSON.stringify({ chapters: [
      { title: '人工第一章', lineStart: 1, lineEnd: 4 }, { title: '人工第二章', lineStart: 5, lineEnd: 6 },
    ] }), 'utf8')
    const manual = await runCli('analyze-text.mjs', [dir, source.id, '--manual', manualFile])
    assert.equal(manual.json.manualApplied, true)
    assert.equal(manual.json.stats.segmentation, 'manual')
    assert.equal(manual.json.stats.chapterCount, 2)
    assert.equal(manual.json.confidence, 'manual')
    const again = await runCli('analyze-text.mjs', [dir, source.id])
    assert.equal(again.json.manualApplied, true)
    const chapters = JSON.parse(await readFile(join(dir, manual.json.chaptersPath), 'utf8'))
    assert.deepEqual(chapters.chapters.map(ch => ch.title), ['人工第一章', '人工第二章'])
  })
})

test('local Chinese search supports segmentation, fields, fuzzy terms and relevance ranking', () => {
  const cards = [
    { id: 'a', title: '当众翻盘的反转桥段', type: '场景', tags: ['打脸', '爽点'], scope: '现言', breakdown: { technique: '先抑后扬' }, variation: '毕业答辩上导师态度逆转', source: { title: '素材甲', location: '第2章' } },
    { id: 'b', title: '日常对话练习', type: '人物', tags: ['对话'], breakdown: { goal: '人物塑造', technique: '潜台词' }, variation: '图书馆偶遇' },
    { id: 'c', title: '人物成长弧线', type: '人物', tags: ['成长'], breakdown: { goal: '从自卑到自信', technique: '循环场景' }, variation: '答辩失利后重新站起' },
  ]
  const tokens = tokenizeChinese('当众翻盘 主角的成长')
  assert.ok(tokens.includes('翻盘'))
  assert.ok(tokens.includes('成长'))
  assert.equal(searchCards(cards, '翻盘')[0].id, 'a')
  assert.equal(searchCards(cards, '潜台词').some(hit => hit.id === 'b'), true)
  assert.equal(searchCards(cards, '答辩').some(hit => hit.id === 'a'), true)
  assert.equal(searchCards(cards, '成长').some(hit => hit.id === 'c'), true)
  assert.equal(searchCards(cards, '   ').length, 0)
  // ASCII fuzzy matching and field weighting should never use a model/network.
  const english = [{ id: 'x', title: 'Fantasy character arc', type: 'scene' }, { id: 'y', title: 'Daily scene', type: 'scene' }]
  assert.equal(searchCards(english, 'fantasy').some(hit => hit.id === 'x'), true)
  assert.equal(searchCards(english, 'charcter').some(hit => hit.id === 'x'), true)
  assert.equal(searchCards(cards, '成长')[0].id, 'c')
})

test('controlled tags reject people/places/events and stage accepts only known story stages', () => {
  for (const badTag of ['苏晴', '校园', '蔚蓝公司', '花样年华', '生日']) {
    assert.throws(
      () => validateContentPatch({ tags: [badTag] }),
      error => error instanceof LibraryError && error.code === 'invalid-tags',
      `tag ${badTag} should be rejected`,
    )
  }
  assert.deepEqual(validateContentPatch({ tags: ['反差', '信息差'] }).tags, ['反差', '信息差'])
  assert.deepEqual(validateContentPatch({ stage: ['开局', '上升'] }).stage, ['开局', '上升'])
  assert.deepEqual(validateContentPatch({ stage: ['通用', '开局'] }).stage, ['通用'])
  assert.throws(
    () => validateContentPatch({ stage: ['回忆'] }),
    error => error instanceof LibraryError && error.code === 'invalid-field',
  )
  // Legacy libraries remain readable until the author confirms a migration.
  const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
  const migrated = migrateLibraryDocument({
    version: SCHEMA_VERSION,
    cards: [{ id: uuid, title: '旧卡', tags: ['苏晴'], stage: ['开局'] }],
  })
  assert.deepEqual(migrated.cards[0].tags, ['苏晴'])
  assert.deepEqual(migrated.cards[0].stage, ['开局'])
})
