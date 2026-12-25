import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { LibraryError } from '../core.js'
import { withWorkspaceLock } from '../workspace-lock.js'
import { commitFileChangesLocked, recoverTransactions, recoverTransactionsLocked, TRANSACTIONS_RELATIVE } from '../transaction-store.js'

const here = dirname(fileURLToPath(import.meta.url))
const wsUrl = pathToFileURL(join(here, '..', 'workspace-lock.js')).href
const txUrl = pathToFileURL(join(here, '..', 'transaction-store.js')).href

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-atomic-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function txRoot(dir) {
  return join(dir, ...TRANSACTIONS_RELATIVE.split('/'))
}

async function listTransactions(dir) {
  try { return await readdir(await txRoot(dir)) } catch (error) { if (error?.code === 'ENOENT') return []; throw error }
}

/** Run a real child process that commits two files and "dies" at crashAt. */
function runCrashChild(dir, crashAt) {
  const code = [
    `import { withWorkspaceLock } from ${JSON.stringify(wsUrl)}`,
    `import { commitFileChangesLocked } from ${JSON.stringify(txUrl)}`,
    'const dir = process.env.MOXIA_TEST_DIR',
    'const crashAt = process.env.MOXIA_CRASH_AT',
    'try {',
    "  await withWorkspaceLock(dir, { purpose: 'child crash test' }, lock => commitFileChangesLocked(dir, [{ path: 'a.txt', data: 'newA' }, { path: 'b.txt', data: 'newB' }], { crashAt, lock }))",
    '} catch (error) {',
    '  if (!error?.simulatedCrash) { console.error(error); process.exit(2) }',
    '}',
  ].join('\n')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, MOXIA_TEST_DIR: dir, MOXIA_CRASH_AT: crashAt },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('exit', (codeValue, signal) => resolve({ pid: child.pid, code: codeValue, signal, stderr }))
  })
}

test('a real process killed after prepared leaves old data; dead-owner recovery rolls back', async () => {
  await withTempDir(async dir => {
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'oldA', 'utf8')
    await writeFile(b, 'oldB', 'utf8')
    const child = await runCrashChild(dir, 'afterPrepared')
    assert.equal(child.code, 0, child.stderr)
    const pending = await listTransactions(dir)
    assert.equal(pending.length, 1)
    const manifest = JSON.parse(await readFile(join(await txRoot(dir), pending[0], 'manifest.json'), 'utf8'))
    assert.equal(manifest.state, 'prepared')
    assert.equal(manifest.phase, 'prepared', 'journal records the phase')
    assert.equal(manifest.pid, child.pid, 'journal records the owner pid')
    assert.ok(Array.isArray(manifest.changes) && manifest.changes.length === 2, 'journal records entries')
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')

    const result = await recoverTransactions(dir)
    assert.equal(result.recovered, 1)
    assert.deepEqual(result.pending, [])
    assert.equal(await readFile(a, 'utf8'), 'oldA')
    assert.equal(await readFile(b, 'utf8'), 'oldB')
    assert.deepEqual(await listTransactions(dir), [])
  })
})

test('a real process killed mid-commit leaves no half state after dead-owner recovery rolls forward', async () => {
  await withTempDir(async dir => {
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'oldA', 'utf8')
    await writeFile(b, 'oldB', 'utf8')
    const child = await runCrashChild(dir, 'afterApply:0')
    assert.equal(child.code, 0, child.stderr)
    assert.equal(await readFile(a, 'utf8'), 'newA', 'first target was written before the crash')
    assert.equal(await readFile(b, 'utf8'), 'oldB', 'second target is still old (half state on disk)')
    const pending = await listTransactions(dir)
    assert.equal(pending.length, 1)
    const manifest = JSON.parse(await readFile(join(await txRoot(dir), pending[0], 'manifest.json'), 'utf8'))
    assert.equal(manifest.state, 'committing')
    assert.equal(manifest.phase, 'committing')
    assert.equal(manifest.pid, child.pid)

    const result = await recoverTransactions(dir)
    assert.equal(result.recovered, 1)
    assert.equal(await readFile(a, 'utf8'), 'newA')
    assert.equal(await readFile(b, 'utf8'), 'newB', 'journaled commit is completed, never left half-applied')
    assert.deepEqual(await listTransactions(dir), [])
  })
})

test('a live journal owner is not preempted; overlapping paths are refused and non-overlapping writes proceed', async () => {
  await withTempDir(async dir => {
    const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    try {
      await new Promise((resolve, reject) => { live.once('spawn', resolve); live.once('error', reject) })
      const a = join(dir, 'a.txt')
      const c = join(dir, 'c.txt')
      await writeFile(a, 'oldA', 'utf8')
      await writeFile(c, 'oldC', 'utf8')
      const txDir = join(await txRoot(dir), 'live-tx')
      await mkdir(txDir, { recursive: true })
      const manifest = {
        formatVersion: 1, txId: 'live-tx', state: 'prepared', phase: 'prepared', pid: live.pid, hostname: hostname(),
        kind: 'test', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), meta: {},
        changes: [{ path: 'a.txt', kind: 'file', delete: false, oldExists: true, oldHash: sha256('oldA'), newHash: sha256('liveNew'), size: 7 }],
      }
      await writeFile(join(txDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
      await writeFile(join(txDir, 'old-0'), 'oldA', 'utf8')
      await writeFile(join(txDir, 'new-0'), 'liveNew', 'utf8')

      await assert.rejects(
        withWorkspaceLock(dir, { purpose: 'overlap test' }, lock => commitFileChangesLocked(dir, [{ path: 'a.txt', data: 'mine' }], { lock })),
        error => error instanceof LibraryError && error.code === 'transaction-overlap',
      )
      assert.equal(await readFile(a, 'utf8'), 'oldA')
      assert.deepEqual((await listTransactions(dir)).sort(), ['live-tx'])

      const inspected = await withWorkspaceLock(dir, { purpose: 'inspect live tx' }, lock => recoverTransactionsLocked(dir, { requireClean: false }))
      assert.equal(inspected.recovered, 0)
      assert.equal(inspected.pending.length, 1)
      assert.equal(inspected.pending[0].reason, 'owner-alive')
      assert.equal(inspected.pending[0].ownerPid, live.pid)
      await assert.rejects(recoverTransactions(dir), error => error instanceof LibraryError && error.code === 'recovery-pending')

      await withWorkspaceLock(dir, { purpose: 'non-overlap test' }, lock => commitFileChangesLocked(dir, [{ path: 'c.txt', data: 'newC' }], { lock }))
      assert.equal(await readFile(c, 'utf8'), 'newC')
      assert.deepEqual(await listTransactions(dir), ['live-tx'], 'the live owner journal is left untouched')

      const exited = new Promise(resolve => live.once('exit', resolve))
      live.kill()
      await exited
      const recovered = await recoverTransactions(dir)
      assert.equal(recovered.recovered, 1)
      assert.equal(await readFile(a, 'utf8'), 'oldA')
      assert.deepEqual(await listTransactions(dir), [])
    } finally {
      if (live.exitCode === null) live.kill()
    }
  })
})
