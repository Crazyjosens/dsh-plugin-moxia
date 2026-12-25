import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import {
  getUsageLedger, markRequestDispatched, markRequestDispatchedUnknown, releaseBudget,
  reserveBudget, resolveBudgetRequest,
} from '../usage-ledger.js'
import { createModelInvoker } from '../model-bridge.js'
import {
  getWorkbenchState, resumeWorkbenchBudget, runWorkbenchRole, startWorkbench,
} from '../workbench-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p1-1-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function setup(dir) {
  const project = await createProject(dir, { title: '未知回执测试', genre: '古言' })
  await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
  await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不能凭空产生。' })
  const volume = await saveVolume(dir, project.id, { title: '第一卷', start_chapter: 1, end_chapter: 5, goal: '测试' })
  const chapter = await saveChapterPlan(dir, project.id, {
    title: '回执章', volume: volume.id, planned_words: 100, goal: '找到信', pov: '林晚',
    conflict: '是否拆信', plot: '读信', hook: '脚步逼近',
  })
  return { pid: project.id, chapterId: chapter.chapter.id, projectDir: project.directory }
}

function fakeCtx(streamFactory) {
  const agent = { model: { current: () => ({ provider: 'fake', model: 'fake-model', reasoningEffort: 'low' }) } }
  const llm = {
    async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low' }] } } },
    async resolveCallConfig(config) { return { provider: config.provider, model: config.model, maxTokens: config.maxTokens } },
    stream: (...args) => streamFactory(...args),
  }
  return { get: key => key === 'agents' ? { get: id => id === 's1' ? agent : undefined } : key === 'llm' ? llm : undefined }
}

test('P1-1 ledger: in-flight requests become dispatched_unknown and need explicit reconciliation', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId } = await setup(dir)

    const reserved = await reserveBudget(dir, pid, {
      runId: 'run1', requestKey: 'call1', chapterId, estimateTokens: 100, action: 'write',
    })
    assert.equal(reserved.ok, true)
    const dispatched = await markRequestDispatched(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, attemptNumber: 1 })
    assert.equal(dispatched.request.status, 'dispatched')
    assert.equal(dispatched.chapter.reservedTokens, 100, 'the hold is kept while in flight')

    const premature = await releaseBudget(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId })
    assert.equal(premature.released, false)
    assert.equal(premature.reason, 'dispatched_unknown')
    assert.equal(premature.chapter.reservedTokens, 100)

    // Simulate process restart: a repeated reservation for the same request is
    // refused, converted to dispatched_unknown, and never releases or charges.
    const repeated = await reserveBudget(dir, pid, {
      runId: 'run1', requestKey: 'call1', chapterId, estimateTokens: 100,
    })
    assert.equal(repeated.ok, false)
    assert.equal(repeated.reason, 'dispatched_unknown')
    assert.equal(repeated.request.status, 'dispatched_unknown')
    assert.equal(repeated.pause.reason, 'manual_recovery')
    assert.equal(repeated.chapter.reservedTokens, 100)
    assert.equal(repeated.chapter.usedTokens, 0)

    // A different request in the same run is also blocked while the old
    // outcome is unknown: no automatic continuation/retry.
    const blocked = await reserveBudget(dir, pid, {
      runId: 'run1', requestKey: 'call2', chapterId, estimateTokens: 10,
    })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.reason, 'dispatched_unknown')
    assert.equal(blocked.chapter.reservedTokens, 100)

    await assert.rejects(
      resolveBudgetRequest(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, outcome: 'failed' }),
      error => error.code === 'confirmation-required',
    )
    const resolved = await resolveBudgetRequest(dir, pid, {
      runId: 'run1', requestKey: 'call1', chapterId, outcome: 'failed',
      note: '服务商后台无扣费记录', confirmed: true,
    })
    assert.equal(resolved.resolved, true)
    assert.equal(resolved.request.status, 'released')
    assert.equal(resolved.request.resolution.outcome, 'failed')
    assert.equal(resolved.request.resolution.note, '服务商后台无扣费记录')
    assert.equal(resolved.chapter.reservedTokens, 0)
    assert.equal(resolved.chapter.usedTokens, 0)

    await assert.rejects(
      resolveBudgetRequest(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, outcome: 'failed', confirmed: true }),
      error => error.code === 'request-not-unresolved',
    )
    const ledger1 = await getUsageLedger(dir, pid)
    assert.equal(ledger1.unresolvedRequests.length, 0)
    assert.equal(ledger1.requests.length, 1, 'the audited request row is never deleted')

    // Timeout with an author-verified billed amount charges exactly that once.
    await reserveBudget(dir, pid, { runId: 'run2', requestKey: 'call-billed', chapterId, estimateTokens: 40 })
    await markRequestDispatched(dir, pid, { runId: 'run2', requestKey: 'call-billed', chapterId })
    const unknown = await markRequestDispatchedUnknown(dir, pid, {
      runId: 'run2', requestKey: 'call-billed', chapterId, reason: 'socket timeout after dispatch',
    })
    assert.equal(unknown.request.status, 'dispatched_unknown')
    assert.equal(unknown.pause.reason, 'manual_recovery')
    assert.equal(unknown.chapter.reservedTokens, 40)
    await assert.rejects(
      resolveBudgetRequest(dir, pid, { runId: 'run2', requestKey: 'call-billed', chapterId, outcome: 'billed', confirmed: true }),
      error => error.code === 'invalid-usage',
    )
    const billed = await resolveBudgetRequest(dir, pid, {
      runId: 'run2', requestKey: 'call-billed', chapterId, outcome: 'billed',
      billedTokens: 120, note: '账单截图核对', confirmed: true,
    })
    assert.equal(billed.ok, true)
    assert.equal(billed.request.status, 'observed')
    assert.equal(billed.request.actualTokens, 120)
    assert.equal(billed.request.resolution.outcome, 'billed')
    assert.equal(billed.chapter.reservedTokens, 0)
    assert.equal(billed.chapter.usedTokens, 120)
    await assert.rejects(
      resolveBudgetRequest(dir, pid, {
        runId: 'run2', requestKey: 'call-billed', chapterId, outcome: 'billed', billedTokens: 120, confirmed: true,
      }),
      error => error.code === 'request-not-unresolved',
    )
  })
})

test('P1-1 workbench: timeout after dispatch pauses honestly, blocks retry, then resumes exactly once after reconciliation', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId, projectDir } = await setup(dir)
    const started = await startWorkbench(dir, pid, { chapter: chapterId, mode: 'fast' })
    const runId = started.run.id
    let mode = 'fail'
    let streamCalls = 0
    const ctx = fakeCtx(() => {
      streamCalls += 1
      if (mode === 'fail') {
        return (async function* () { throw new Error('network timeout after dispatch') })()
      }
      return (async function* () {
        yield { type: 'text-delta', text: '雨下了一夜。\n\n林晚拆开信。' }
        yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })

    const failed = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke: createModelInvoker(ctx, 's1') })
    assert.equal(failed.paused, true)
    assert.equal(failed.pause.reason, 'manual_recovery')
    assert.match(failed.pause.message, /结果未知/)
    assert.equal(streamCalls, 1)
    assert.equal(failed.run.currentDraftFile, '')

    const ledgerPath = join(dir, projectDir, '.novel', 'usage', `${pid}.json`)
    const ledgerRaw = JSON.parse(await readFile(ledgerPath, 'utf8'))
    assert.equal(ledgerRaw.requests.length, 1)
    assert.equal(ledgerRaw.requests[0].status, 'dispatched_unknown')
    assert.ok(ledgerRaw.requests[0].reservedTokens > 0)
    assert.equal(ledgerRaw.chapters[chapterId].usedTokens, 0)
    assert.equal(ledgerRaw.chapters[chapterId].reservedTokens, ledgerRaw.requests[0].reservedTokens)
    const requestKey = ledgerRaw.requests[0].requestKey

    const state = await getWorkbenchState(dir, pid, { runId })
    assert.equal(state.usage.unresolvedRequests.length, 1)
    assert.equal(state.usage.unresolvedRequests[0].requestKey, requestKey)
    assert.equal(state.usage.unresolvedRequests[0].displayStatus, 'dispatched_unknown')
    assert.equal(state.run.paused.reason, 'manual_recovery')

    // Clicking write again must not send a second request while unresolved.
    mode = 'ok'
    const stillBlocked = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke: createModelInvoker(ctx, 's1') })
    assert.equal(stillBlocked.paused, true)
    assert.equal(stillBlocked.pause.reason, 'manual_recovery')
    assert.equal(streamCalls, 1, 'no automatic retry or duplicate dispatch')

    await assert.rejects(
      resumeWorkbenchBudget(dir, pid, { runId, resume: true, confirmed: true }),
      error => error.code === 'dispatched-unknown',
    )
    const afterBlocked = JSON.parse(await readFile(ledgerPath, 'utf8'))
    assert.equal(afterBlocked.chapters[chapterId].usedTokens, 0)
    assert.equal(afterBlocked.chapters[chapterId].reservedTokens, ledgerRaw.requests[0].reservedTokens)

    const resolved = await resolveBudgetRequest(dir, pid, {
      runId, requestKey, chapterId, outcome: 'failed', note: '服务商确认超时请求未计费', confirmed: true,
    })
    assert.equal(resolved.ok, true)
    const resumed = await resumeWorkbenchBudget(dir, pid, { runId, resume: true, confirmed: true })
    assert.equal(resumed.resumed, true)
    assert.equal(resumed.run.paused, null)

    const written = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke: createModelInvoker(ctx, 's1') })
    assert.equal(written.run.stage, 'draft_ready')
    assert.equal(streamCalls, 2, 'only the author-restarted attempt is sent after reconciliation')
    const afterSuccess = JSON.parse(await readFile(ledgerPath, 'utf8'))
    assert.equal(afterSuccess.chapters[chapterId].usedTokens, 25, 'actual usage is charged once')
    assert.equal(afterSuccess.chapters[chapterId].reservedTokens, 0)
    const resolvedRow = afterSuccess.requests.find(item => item.requestKey === requestKey)
    const successRow = afterSuccess.requests.find(item => item.requestKey !== requestKey)
    assert.equal(resolvedRow.status, 'released')
    assert.equal(resolvedRow.actualTokens, 0)
    assert.equal(successRow.status, 'observed')
    assert.equal(successRow.actualTokens, 25)
    const finalState = await getWorkbenchState(dir, pid, { runId })
    assert.equal(finalState.usage.unresolvedRequests.length, 0)
    assert.equal(finalState.run.paused, null)
  })
})
