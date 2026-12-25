import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { upsertForeshadowing } from '../project-memory.js'
import {
  addChapterBudget, getUsageLedger, normalizeProviderUsage, observeUsage, releaseBudget,
  reserveBudget, setChapterBudget,
} from '../usage-ledger.js'
import { getWorkbenchState, resumeWorkbenchBudget, runWorkbenchRole, startWorkbench } from '../workbench-core.js'
import { createModelInvoker } from '../model-bridge.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-2-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function setup(dir) {
  const project = await createProject(dir, { title: '预算测试', genre: '古言' })
  await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
  await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不能凭空产生。' })
  const volume = await saveVolume(dir, project.id, { title: '第一卷', start_chapter: 1, end_chapter: 5, goal: '测试' })
  const chapter = await saveChapterPlan(dir, project.id, {
    title: '预算章', volume: volume.id, planned_words: 100, goal: '找到信', pov: '林晚',
    conflict: '是否拆信', plot: '读信', hook: '脚步逼近',
  })
  await upsertForeshadowing(dir, project.id, { id: 'fs_letter', title: '来信', content: '旧皇室印记', 埋设章: chapter.chapter.id, 状态: '待埋设', 重要程度: '高' })
  return { pid: project.id, chapterId: chapter.chapter.id, projectDir: project.directory }
}

test('P2-2 provider usage normalization only trusts actual fields and rejects inconsistent cache arithmetic', () => {
  const openai = normalizeProviderUsage({
    prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 40 },
  })
  assert.equal(openai.valid, true)
  assert.equal(openai.totalTokens, 120)
  assert.equal(openai.cacheHitTokens, 40)
  assert.equal(openai.cacheMissTokens, 60)
  const anthropic = normalizeProviderUsage({
    input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 10,
  })
  assert.equal(anthropic.valid, true)
  assert.equal(anthropic.inputTokens, 100)
  assert.equal(anthropic.cacheHitTokens, 30)
  assert.equal(anthropic.cacheMissTokens, 70)
  assert.equal(anthropic.totalTokens, 120)
  const invalid = normalizeProviderUsage({
    prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 130,
  })
  assert.equal(invalid.valid, false)
  assert.equal(invalid.status, 'invalid')
  assert.equal(invalid.invalidReason, 'cache_hit_mismatch')
  assert.equal(invalid.cacheHitTokens, 130)
  const missing = normalizeProviderUsage(null)
  assert.equal(missing.status, 'unavailable')
  assert.equal(missing.totalTokens, null)
})

test('P2-2 model bridge emits per-attempt usage metadata for the ledger hook', async () => {
  const events = []
  const agent = { model: { current: () => ({ provider: 'p', model: 'm', reasoningEffort: 'low' }) } }
  const llm = {
    async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low' }] } } },
    async resolveCallConfig(config) { return { provider: config.provider, model: config.model, maxTokens: config.maxTokens } },
    async *stream() {
      yield { type: 'text-delta', text: '正文' }
      yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { get: key => key === 'agents' ? { get: id => id === 's1' ? agent : undefined } : key === 'llm' ? llm : undefined }
  const result = await createModelInvoker(ctx, 's1')({
    role: 'writer', system: 'S', user: 'U', maxTokens: 100, usageContext: { runId: 'r1', requestKey: 'k1' },
    onUsage: async event => { events.push(event) },
  })
  assert.equal(result.text, '正文')
  assert.equal(events.length, 1)
  assert.equal(events[0].attemptNumber, 1)
  assert.equal(Number.isFinite(events[0].firstTokenMs), true)
  assert.equal(events[0].usageContext.requestKey, 'k1')
  assert.equal(events[0].modelRoute.provider, 'p')
  assert.equal(events[0].modelRoute.model, 'm')
})

test('P2-2 ledger: reserve/observe/release is idempotent, converges estimates and pauses on overspend or invalid usage', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId } = await setup(dir)
    await setChapterBudget(dir, pid, { chapterId, limitTokens: 150 })
    let reserved = await reserveBudget(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, estimateTokens: 100 })
    assert.equal(reserved.ok, true)
    assert.equal(reserved.chapter.reservedTokens, 100)
    reserved = await reserveBudget(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, estimateTokens: 140 })
    assert.equal(reserved.duplicate, true)
    assert.equal(reserved.chapter.reservedTokens, 140, 'duplicate reserve converges to max estimate')
    reserved = await reserveBudget(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId, estimateTokens: 80 })
    assert.equal(reserved.chapter.reservedTokens, 140)
    const observed = await observeUsage(dir, pid, {
      runId: 'run1', requestKey: 'call1', chapterId, attemptNumber: 1, firstTokenMs: 12,
      attribution: 'step', modelRoute: { provider: 'p', model: 'm' },
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 40 } },
    })
    assert.equal(observed.ok, true)
    assert.equal(observed.request.actualTokens, 120)
    assert.equal(observed.chapter.usedTokens, 120)
    assert.equal(observed.chapter.reservedTokens, 0)
    const duplicate = await observeUsage(dir, pid, {
      runId: 'run1', requestKey: 'call1', chapterId,
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    })
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.chapter.usedTokens, 120)
    const released = await releaseBudget(dir, pid, { runId: 'run1', requestKey: 'call1', chapterId })
    assert.equal(released.released, true)
    assert.equal(released.chapter.usedTokens, 120)

    const invalid = await observeUsage(dir, pid, {
      runId: 'run1', requestKey: 'call-bad', chapterId,
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 130 },
    })
    assert.equal(invalid.ok, false)
    assert.equal(invalid.reason, 'data_integrity')
    assert.equal(invalid.chapter.usedTokens, 120)

    const over = await reserveBudget(dir, pid, { runId: 'run2', requestKey: 'call-over', chapterId, estimateTokens: 20 })
    assert.equal(over.ok, true)
    const overspent = await observeUsage(dir, pid, {
      runId: 'run2', requestKey: 'call-over', chapterId,
      usage: { inputTokens: 140, outputTokens: 20 },
    })
    assert.equal(overspent.ok, false)
    assert.equal(overspent.reason, 'budget_exhausted')
    assert.equal(overspent.chapter.usedTokens, 280)
    const afterAdd = await addChapterBudget(dir, pid, { chapterId, addTokens: 50 })
    assert.equal(afterAdd.limitTokens, 200)
    const ledger = await getUsageLedger(dir, pid)
    assert.equal(ledger.chapterStatus[chapterId].usedTokens, 280)
    assert.ok(ledger.pauses.some(item => item.reason === 'budget_exhausted'))
    assert.ok(ledger.pauses.some(item => item.reason === 'data_integrity'))
  })
})

test('P2-2 workbench: overspend pauses with checkpoint; author adds budget, resume continues from checkpoint', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId, projectDir } = await setup(dir)
    const started = await startWorkbench(dir, pid, { chapter: chapterId, mode: 'fast', budgetTokens: 10000 })
    const runId = started.run.id
    let calls = 0
    const invoke = async request => {
      calls += 1
      const usage = calls === 1 ? { inputTokens: 20000, outputTokens: 5000 } : { inputTokens: 10, outputTokens: 20 }
      await request.onUsage?.({
        attemptNumber: 1, usage, firstTokenMs: 3, ok: true, finish: { kind: 'stop' },
        modelRoute: { provider: 'fake', model: 'fake-model', reasoningEffort: '' },
      })
      return { text: '雨下了一夜。\n\n林晚拆开信。', meta: { provider: 'fake', model: 'fake-model', usage, finish: { kind: 'stop' } } }
    }
    const paused = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    assert.equal(paused.paused, true)
    assert.equal(paused.pause.reason, 'budget_exhausted')
    assert.equal(paused.checkpoint.action, 'write')
    assert.equal(paused.run.paused.reason, 'budget_exhausted')
    assert.equal(paused.run.currentDraftFile, '')
    assert.equal(calls, 1)
    const ledgerRaw = JSON.parse(await readFile(join(dir, projectDir, '.novel', 'usage', `${pid}.json`), 'utf8'))
    assert.equal(ledgerRaw.chapters[chapterId].limitTokens, 10000)
    assert.equal(ledgerRaw.chapters[chapterId].usedTokens, 25000)

    const resumed = await resumeWorkbenchBudget(dir, pid, { runId, addTokens: 50000, confirmed: true })
    assert.equal(resumed.resumed, true)
    assert.equal(resumed.checkpoint.action, 'write')
    assert.equal(resumed.budget.limitTokens, 60000)
    assert.equal(resumed.run.paused, null)
    const written = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    assert.equal(written.run.stage, 'draft_ready')
    assert.equal(written.text, '雨下了一夜。\n\n林晚拆开信。')
    assert.equal(calls, 2)
    const state = await getWorkbenchState(dir, pid, { runId })
    assert.equal(state.run.paused, null)
    assert.equal(state.draft, '雨下了一夜。\n\n林晚拆开信。')
  })
})
