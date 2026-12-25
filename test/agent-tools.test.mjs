import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply as applyHost } from '../index.js'
import { LibraryError } from '../core.js'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { getChapterDraft, getOutline, saveChapterPlan, saveVolume } from '../project-outline.js'
import { upsertForeshadowing } from '../project-memory.js'
import { registerMoxiaTools } from '../moxia-tools.js'
import { getWorkbenchState } from '../workbench-core.js'
import { getUsageLedger } from '../usage-ledger.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-agent-tools-test-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

const projectFolderName = 'Agent工具测试'
const draft1 = '雨下了一夜。\n林晚在书院门前捡到一封没有署名的信。信封上有一枚朱砂印记。\n她拆开信，纸上只写着：今夜子时，藏书阁见。\n门外忽然传来脚步声。'
const draft2 = draft1.replace('门外忽然传来脚步声。', '门外忽然传来两声脚步，林晚把信塞进袖中。')
const draft3 = draft2.replace('门外忽然传来两声脚步，林晚把信塞进袖中。', '门外忽然传来两声脚步，林晚把信塞进袖中，吹灭了灯。')

function reviewerPass() {
  const item = textValue => ({ score: 5, evidence: textValue, comment: '达标' })
  return JSON.stringify({
    rubric: {
      motivation: item('林晚要确认无署名来信的内容与来历。'),
      informationGain: item('朱砂印记与子时藏书阁之约都是新信息。'),
      sceneGoal: item('林晚拆信并发现门外动静。'),
      foreshadowing: item('fs_letter 朱砂印记在信上出现。'),
      endingHook: item('门外忽然传来脚步声。'),
      aiTone: item('句子朴素，没有夸张堆砌。'),
    },
    preferencesScore: 5,
    preferenceIssues: [],
    issues: [],
    strengths: ['短句适合手机阅读。'],
    summary: '结构完整，可进入校对。',
    deepDiagnostics: {},
  })
}

function fakeInvoke(handler) {
  const calls = []
  const invoke = async request => {
    calls.push(request)
    const text = await handler(request, calls.length)
    return {
      text,
      meta: {
        provider: 'fake', model: 'fake-model', reasoningEffort: request.reasoning,
        usage: { inputTokens: 10, outputTokens: 20 }, finish: { kind: 'stop' },
      },
    }
  }
  invoke.calls = calls
  return invoke
}

async function setup(dir) {
  const project = await createProject(dir, { name: projectFolderName, title: '雨夜来信', genre: '古言' })
  const pid = project.id
  await saveCharacter(dir, pid, {
    name: '林晚',
    fields: { identity: '书院学生', speechHabits: '句尾偶尔带“罢了”', neverDoes: '不背叛同伴', personality: '谨慎但好奇' },
  })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。所有来信都必须有署名或可追踪的印记。' })
  const vol = await saveVolume(dir, pid, {
    title: '第一卷 风起', start_chapter: 1, end_chapter: 20,
    goal: '从书院日常进入来信谜团', conflictEscalation: '好奇→被试探→被威胁',
    turningPoints: '发现信上的朱砂印记', volumeEnd: '寄信人就在书院中',
  })
  const ch = await saveChapterPlan(dir, pid, {
    title: '雨夜来信', volume: vol.id, planned_words: 72,
    goal: '林晚在雨夜发现无署名来信', pov: '林晚', conflict: '是否拆开信',
    plot: '发现信并读到威胁', emotionalBeat: '紧张又好奇',
    hook: '门外传来脚步', foreshadowing: 'fs_letter', relatedCards: '',
  })
  await upsertForeshadowing(dir, pid, {
    id: 'fs_letter', title: '朱砂印记', content: '来信上的朱砂印记代表旧皇室',
    埋设章: 'ch_001', 计划回收章: 'ch_005', 状态: '待埋设', 重要程度: '高',
  })
  return { project, pid, chapter: ch.chapter, projectDir: join(dir, projectFolderName) }
}

function toolHarness(dir, invokeFactory) {
  const tools = new Map()
  const ctx = {
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    effect(fn) { fn() },
  }
  registerMoxiaTools(ctx, {
    resolveWorkspace: (_ctx, sessionId) => sessionId === 's1' ? { path: dir, title: '临时测试' } : undefined,
    invokeFactory,
  })
  const call = (name, args = {}) => {
    const tool = tools.get(name)
    assert.ok(tool, `工具 ${name} 应已注册`)
    return tool.execute(args, { agent: { id: 's1' }, signal: new AbortController().signal })
  }
  return { tools, call }
}

function runFile(ctx, runId, name = 'run.json') {
  return join(ctx.projectDir, '.novel', 'workbench', runId, name)
}

async function readRun(ctx, runId) {
  return JSON.parse(await readFile(runFile(ctx, runId), 'utf8'))
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

test('Phase 1 tools register without author-gate operations and run start→write→review→status on the shared workbench', async () => {
  await withTempDir(async dir => {
    const ctx = await setup(dir)
    const invoke = fakeInvoke(request => {
      if (request.role === 'writer') return draft1
      if (request.role === 'reviewer') return reviewerPass()
      if (request.role === 'proofreader') return draft1
      throw new Error('unexpected role ' + request.role)
    })
    const { tools, call } = toolHarness(dir, () => invoke)
    const names = [...tools.keys()].sort()
    assert.deepEqual(names, [
      'moxia_list_projects',
      'moxia_workbench_start',
      'moxia_workbench_status',
      'moxia_workbench_step',
      'moxia_workbench_submit_draft',
    ])
    assert.equal(names.some(name => /accept|memory|outline|canon|apply/i.test(name)), false)
    for (const tool of tools.values()) {
      assert.equal(typeof tool.description, 'string')
      assert.equal(tool.parameters.type, 'object')
      assert.equal(typeof tool.output.render, 'function')
      assert.equal(typeof tool.output.schema.type, 'string')
    }

    const projects = await call('moxia_list_projects')
    assert.equal(projects.length, 1)
    assert.equal(projects[0].id, ctx.pid)
    assert.equal(projects[0].title, '雨夜来信')
    assert.equal(projects[0].chapterCount, 1)
    assert.equal(projects[0].nextChapter, ctx.chapter.id)

    await assert.rejects(
      call('moxia_workbench_start', { projectId: ctx.pid, chapterId: ctx.chapter.id, draftSource: 'writer' }),
      error => error instanceof Error && error.code === 'invalid-draft-source',
    )
    await assert.rejects(
      call('moxia_workbench_start', { projectId: ctx.pid, chapterId: ctx.chapter.id, budgetTokens: 1000 }),
      error => error instanceof Error && error.code === 'invalid-budget',
    )

    const started = await call('moxia_workbench_start', { projectId: ctx.pid, chapterId: ctx.chapter.id })
    assert.equal(started.stage, 'context_ready')
    assert.equal(started.draftSource, 'workbench')
    assert.equal(started.contextBudget, 36000)
    assert.equal(invoke.calls.length, 0)
    let run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'context_ready')
    assert.equal(run.draftSource, 'workbench')
    assert.equal(run.modelCallCount, 0)
    assert.ok((await stat(runFile(ctx, started.runId, 'context.json'))).isFile())
    assert.ok((await stat(runFile(ctx, started.runId, 'context.md'))).isFile())
    const startLedger = await getUsageLedger(dir, ctx.pid)
    assert.equal(
      startLedger.chapterStatus?.[ctx.chapter.id]?.limitTokens ?? null,
      null,
      'context budget must not set a chapter spending cap that blocks the first model call',
    )

    const beforeInvalid = await readFile(runFile(ctx, started.runId), 'utf8')
    await assert.rejects(
      call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'accept' }),
      error => error instanceof Error && error.code === 'invalid-action',
    )
    await assert.rejects(
      call('moxia_workbench_step', { projectId: ctx.pid, runId: 'wb_missing_run', action: 'write' }),
      error => error instanceof Error && error.code === 'run-not-found',
    )
    await assert.rejects(
      call('moxia_workbench_status', { projectId: ctx.pid, runId: 'wb_missing_run' }),
      error => error instanceof Error && error.code === 'run-not-found',
    )
    assert.equal(await readFile(runFile(ctx, started.runId), 'utf8'), beforeInvalid)

    const written = await call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'write' })
    assert.equal(written.stage, 'draft_ready')
    assert.equal(written.modelCallCount, 1)
    assert.equal(written.gate, null)
    assert.equal(written.revisionRound, 0)
    assert.ok(written.draftPath.endsWith('/draft-v1.md'))
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v1.md'), 'utf8'), `${draft1}\n`)
    assert.equal(JSON.stringify(written).includes('雨下了一夜。'), false, 'step result must stay a compact summary')
    assert.ok(invoke.calls.find(item => item.role === 'writer').maxTokens >= 12000, 'writer needs hidden-reasoning headroom')

    const reviewed = await call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'review' })
    assert.equal(reviewed.stage, 'reviewed')
    assert.equal(reviewed.gate.verdict, 'pass', JSON.stringify(reviewed.gate))
    assert.ok(Array.isArray(reviewed.gate.reasons))
    assert.ok(reviewed.gate.reasons.length <= 5)
    assert.equal(reviewed.modelCallCount, 2)
    assert.equal(JSON.stringify(reviewed).includes('雨下了一夜。'), false, 'review result must not echo the chapter')
    run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'reviewed')
    assert.equal(run.gate.verdict, 'pass')
    assert.equal(run.modelCallCount, 2)

    const status = await call('moxia_workbench_status', { projectId: ctx.pid, runId: started.runId })
    assert.equal(status.stage, 'reviewed')
    assert.equal(status.mode, 'fast')
    assert.equal(status.draftSource, 'workbench')
    assert.equal(status.gate.verdict, 'pass')
    assert.equal(status.modelCallCount, 2)
    assert.equal(status.currentDraftFile, 'draft-v1.md')
    assert.ok(status.draftPath.endsWith('/draft-v1.md'))
    assert.ok(Array.isArray(status.recommendedCards))
    assert.deepEqual(status.mustFix, [])
    assert.equal(JSON.stringify(status).includes('雨下了一夜。'), false, 'status must not echo the chapter')

    // A live run already holding activeCall must not be overwritten by another step.
    const rawBeforeBusy = JSON.parse(await readFile(runFile(ctx, started.runId), 'utf8'))
    rawBeforeBusy.activeCall = {
      callId: 'call_existing_busy', ownerToken: 'other-owner', action: 'review', role: 'reviewer',
      label: '综合审稿', startedAt: new Date().toISOString(),
    }
    await writeFile(runFile(ctx, started.runId), JSON.stringify(rawBeforeBusy, null, 2) + '\n')
    const busyBefore = await readFile(runFile(ctx, started.runId), 'utf8')
    const callsBeforeBusy = invoke.calls.length
    await assert.rejects(
      call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'review' }),
      error => error instanceof Error && error.code === 'workbench-model-busy',
    )
    assert.equal(await readFile(runFile(ctx, started.runId), 'utf8'), busyBefore)
    assert.equal(invoke.calls.length, callsBeforeBusy)
  })
})

test('Phase 2 AI-supplied draft: no writer call, immutable versions, local validation, review, proofread and author gate', async () => {
  await withTempDir(async dir => {
    const ctx = await setup(dir)
    let latestDraft = draft1
    const invoke = fakeInvoke(request => {
      if (request.role === 'reviewer') return reviewerPass()
      if (request.role === 'proofreader') return latestDraft
      throw new Error('unexpected role ' + request.role)
    })
    const { call } = toolHarness(dir, () => invoke)

    const started = await call('moxia_workbench_start', {
      projectId: ctx.pid, chapterId: ctx.chapter.id, draftSource: 'agent',
    })
    assert.equal(started.stage, 'context_ready')
    assert.equal(started.draftSource, 'agent')
    let run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'context_ready')
    assert.equal(run.draftSource, 'agent')
    assert.equal(run.modelCallCount, 0)

    const beforeWrite = await readFile(runFile(ctx, started.runId), 'utf8')
    await assert.rejects(
      call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'write' }),
      error => error instanceof Error && error.code === 'agent-draft-source',
    )
    assert.equal(invoke.calls.length, 0, 'agent-source write must not call any model')
    assert.equal(await readFile(runFile(ctx, started.runId), 'utf8'), beforeWrite)

    const reject = (text, code) => assert.rejects(
      call('moxia_workbench_submit_draft', { projectId: ctx.pid, runId: started.runId, text }),
      error => error instanceof Error && error.code === code,
    )
    await reject('   \n\t  ', 'draft-required')
    await reject('雨'.repeat(30001), 'field-too-long')
    await reject('# 第1章 雨夜来信\n\n雨下了一夜。林晚在书院门前捡到一封没有署名的信。', 'agent-draft-meta')
    await reject('【写作说明】\n雨下了一夜。林晚推开门。', 'agent-draft-meta')
    await reject('[写作说明]\n雨下了一夜。林晚推开门。', 'agent-draft-meta')
    await reject('本次使用小说 skill：novel-creation-preferences\n\n雨下了一夜。', 'agent-draft-meta')
    await assert.rejects(() => stat(runFile(ctx, started.runId, 'draft-v1.md')), error => error.code === 'ENOENT')
    run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'context_ready')
    assert.equal(run.currentDraftFile, '')
    assert.equal(run.modelCallCount, 0)
    assert.equal(invoke.calls.length, 0)

    const submitted = await call('moxia_workbench_submit_draft', {
      projectId: ctx.pid, runId: started.runId, text: draft1,
    })
    assert.equal(submitted.stage, 'draft_ready')
    assert.equal(submitted.file, 'draft-v1.md')
    assert.equal(submitted.hash, sha256(draft1))
    assert.equal(submitted.words, draft1.replace(/\s+/g, '').length)
    assert.deepEqual(submitted.warnings, [])
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v1.md'), 'utf8'), draft1)
    run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'draft_ready')
    assert.equal(run.currentDraftFile, 'draft-v1.md')
    assert.equal(run.draftSource, 'agent')
    assert.equal(run.agentDraftHash, submitted.hash)
    assert.equal(run.modelCallCount, 0)
    assert.equal(invoke.calls.length, 0, 'submission before review must make zero model calls')
    assert.ok(run.draftSubmittedAt)
    assert.ok(run.artifacts.some(item => item.type === 'draft' && item.file === 'draft-v1.md' && item.source === 'agent' && item.hash === submitted.hash))

    // Submitting again before review creates a new immutable version instead of overwriting v1.
    latestDraft = draft2
    const resubmitted = await call('moxia_workbench_submit_draft', {
      projectId: ctx.pid, runId: started.runId, text: draft2,
    })
    assert.equal(resubmitted.stage, 'draft_ready')
    assert.equal(resubmitted.file, 'draft-v2.md')
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v1.md'), 'utf8'), draft1)
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v2.md'), 'utf8'), draft2)
    run = await readRun(ctx, started.runId)
    assert.equal(run.currentDraftFile, 'draft-v2.md')
    assert.equal(run.revisionRound, 0)
    assert.equal(run.agentDraftHash, sha256(draft2))
    assert.equal(run.modelCallCount, 0)

    const reviewed = await call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'review' })
    assert.equal(reviewed.stage, 'reviewed')
    assert.equal(reviewed.gate.verdict, 'pass', JSON.stringify(reviewed.gate))
    assert.equal(reviewed.modelCallCount, 1)
    assert.deepEqual(invoke.calls.map(item => item.role), ['reviewer'])
    assert.ok(invoke.calls.find(item => item.role === 'reviewer').maxTokens >= 12000, 'reviewer needs room for reasoning plus JSON')
    run = await readRun(ctx, started.runId)
    assert.equal(run.draftSource, 'agent')
    assert.equal(run.modelCallCount, 1)
    assert.equal(run.reviewDraftFile, 'draft-v2.md')

    const proofread = await call('moxia_workbench_step', { projectId: ctx.pid, runId: started.runId, action: 'proofread' })
    assert.equal(proofread.stage, 'proofread_ready')
    assert.equal(proofread.modelCallCount, 2)
    assert.deepEqual(invoke.calls.map(item => item.role), ['reviewer', 'proofreader'])
    assert.ok(invoke.calls.find(item => item.role === 'proofreader').maxTokens >= 12000, 'proofreader needs hidden-reasoning headroom')
    run = await readRun(ctx, started.runId)
    assert.equal(run.proofreadFile, 'proofread.md')
    assert.equal(run.proofreadDraftFile, 'draft-v2.md')
    const state = await getWorkbenchState(dir, ctx.pid, { runId: started.runId })
    assert.equal(state.proofread, draft2)
    assert.equal(state.run.stage, 'proofread_ready')

    // Even a fully gated candidate is not accepted by any tool: canonical drafts/outline stay untouched.
    const outline = await getOutline(dir, ctx.pid)
    assert.notEqual(outline.chapters.find(item => item.id === ctx.chapter.id).status, '已定稿')
    await assert.rejects(getChapterDraft(dir, ctx.pid, ctx.chapter.id), error => error instanceof LibraryError && /draft-not-found/.test(error.code))

    // A post-review AI submission is a bounded revision round and invalidates the previous gate/proofread.
    const revised = await call('moxia_workbench_submit_draft', {
      projectId: ctx.pid, runId: started.runId, text: draft3,
    })
    assert.equal(revised.stage, 'revised')
    assert.equal(revised.file, 'draft-v3.md')
    run = await readRun(ctx, started.runId)
    assert.equal(run.stage, 'revised')
    assert.equal(run.revisionRound, 1)
    assert.equal(run.maxRevisionRounds, 1)
    assert.equal(run.modelCallCount, 2)
    assert.equal(run.gate, null)
    assert.equal(run.reviewDraftFile, '')
    assert.equal(run.proofreadFile, '')
    assert.equal(invoke.calls.length, 2)
    await assert.rejects(
      call('moxia_workbench_submit_draft', { projectId: ctx.pid, runId: started.runId, text: draft3 }),
      error => error instanceof Error && error.code === 'revision-limit',
    )
    await assert.rejects(() => stat(runFile(ctx, started.runId, 'draft-v4.md')), error => error.code === 'ENOENT')
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v1.md'), 'utf8'), draft1)
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v2.md'), 'utf8'), draft2)
    assert.equal(await readFile(runFile(ctx, started.runId, 'draft-v3.md'), 'utf8'), draft3)
  })
})

test('RPC wiring exposes draftSource and workbenchSubmitDraft on the same host core', async () => {
  await withTempDir(async dir => {
    const ctx = await setup(dir)
    let handler
    applyHost({
      get(key) {
        return key === 'workspaceRegistry'
          ? { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试' }] }
          : undefined
      },
      agents: { get: () => undefined },
      workingDirectory: { get: () => undefined },
      effect(fn) { return fn() },
      connection: { rpc: { handle(_channel, value) { handler = value; return () => undefined } } },
      systemPrompt: { section: () => () => undefined },
    })
    const rpc = async (endpoint, payload = {}) => {
      const result = await handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
      assert.equal(result.ok, true, `${endpoint} failed: ${result.error?.code || ''} ${result.error?.message || ''}`)
      return result.value
    }
    const started = await rpc('workbenchStart', {
      projectId: ctx.pid, chapter: ctx.chapter.id, draftSource: 'agent',
    })
    assert.equal(started.run.draftSource, 'agent')
    assert.equal(started.run.stage, 'context_ready')
    const submitted = await rpc('workbenchSubmitDraft', {
      projectId: ctx.pid, runId: started.run.id, text: draft1,
    })
    assert.equal(submitted.stage, 'draft_ready')
    assert.equal(submitted.file, 'draft-v1.md')
    assert.equal(submitted.hash, sha256(draft1))
    const run = await readRun(ctx, started.run.id)
    assert.equal(run.currentDraftFile, 'draft-v1.md')
    assert.equal(run.modelCallCount, 0)
  })
})
