import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LibraryError } from '../core.js'
import { apply as applyHost } from '../index.js'
import {
  createProject, getProject, saveCharacter, saveWorldSection, updateProjectMeta, withProjectRead, withProjectTransaction,
} from '../project-store.js'
import {
  acceptChapterDraft, assertChapterAcceptedForUsage, getChapterDraft, getOutline, saveChapterDraft, saveChapterPlan, saveVolume,
} from '../project-outline.js'
import {
  getMemory, saveMemorySummary, upsertForeshadowing, upsertItem, upsertTimelineEvent,
} from '../project-memory.js'
import { assembleWritingContext, recommendCards } from '../recommend-core.js'
import {
  computeQualityGate, parseReviewerOutput, runHardRuleChecks, renderReviewMarkdown,
} from '../review-core.js'
import {
  acceptWorkbench, getWorkbenchState, runPlanner, runWorkbenchRole, startWorkbench,
} from '../workbench-core.js'
import {
  getAuditStatus, listReviewReports, runChapterReview, runContinuityAudit, runEndingForeshadowCheck, runVolumeReconciliation,
} from '../audit-core.js'
import { readStoreSnapshot, withStoreTransaction } from '../transaction-store.js'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-workbench-test-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function rpcHarness(dir) {
  let handler
  const ctx = {
    get(key) { return key === 'workspaceRegistry' ? { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试' }] } : undefined },
    agents: { get: () => undefined }, workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

function reviewerJson(overrides = {}) {
  const score = overrides.score ?? 4
  const issue = overrides.issue || { severity: 'medium', dimension: '文风', quote: '雨下了一夜。', problem: '开头略平，可以更有冲突。', suggestion: '在首段加入来信带来的具体威胁。' }
  return JSON.stringify({
    rubric: {
      motivation: { score: overrides.motivation ?? score, evidence: '林晚拆开信的句子体现她想确认真相。', comment: '动机清楚' },
      informationGain: { score: overrides.informationGain ?? score, evidence: '信上的朱砂印记是新信息。', comment: '有信息增量' },
      sceneGoal: { score: overrides.sceneGoal ?? score, evidence: '林晚想要读信，阻碍是门外脚步。', comment: '目标明确' },
      foreshadowing: { score: overrides.foreshadowing ?? score, evidence: 'fs_letter 被提及。', comment: '有呼应' },
      endingHook: { score: overrides.endingHook ?? score, evidence: '门外脚步逼近作为结尾。', comment: '有钩子' },
      aiTone: { score: overrides.aiTone ?? score, evidence: '“雨下了一夜。”为朴素短句。', comment: '较自然' },
    },
    preferencesScore: overrides.preferencesScore ?? score,
    preferenceIssues: overrides.preferenceIssues || [],
    issues: overrides.issues || [issue],
    strengths: ['短句适合手机阅读。'],
    summary: overrides.summary || '结构完整，仍需按必改项打磨。',
  })
}

function fakeInvoke(handler) {
  const calls = []
  const invoke = async request => {
    calls.push(request)
    const result = await handler(request, calls.length)
    if (typeof result === 'string') return { text: result, meta: { provider: 'fake', model: 'fake-model', reasoningEffort: request.reasoning } }
    return result
  }
  invoke.calls = calls
  return invoke
}

async function setupProject(dir, opts = {}) {
  const project = await createProject(dir, { name: opts.name || '第三轮原创测试', title: opts.title || '雨夜来信', genre: opts.genre || '古言' })
  const pid = project.id
  const char = await saveCharacter(dir, pid, { name: '林晚', fields: { identity: '书院学生', speechHabits: '句尾偶尔带“罢了”', neverDoes: '不背叛同伴', personality: '谨慎但好奇' } })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。所有来信都必须有署名或可追踪的印记。' })
  if (opts.longRules) await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力必须通过等价交换获得，不能凭空产生。'.repeat(220), locked: true, confirmLocked: true })
  await withProjectTransaction(dir, pid, async session => {
    const guide = '# 文风锚点\n\n## 文风锚点\n'
    await session.write('04_state/style_guide.md', `# 文风锚点\n\n## 叙述视角\n\n第三人称。\n\n## 范例\n\n短句。\n\n## 禁用词表\n\n简直不敢相信,命运的齿轮\n`)
  }, { autoBackup: false })
  const vol = await saveVolume(dir, pid, { title: '第一卷 风起', start_chapter: 1, end_chapter: 20, goal: '从书院日常进入来信谜团', conflictEscalation: '好奇→被试探→被威胁', turningPoints: '发现信上的朱砂印记', volumeEnd: '寄信人就在书院中' })
  const ch = await saveChapterPlan(dir, pid, {
    title: '雨夜来信', volume: vol.id, planned_words: 120, goal: '林晚在雨夜发现无署名来信', pov: '林晚', conflict: '是否拆开信', plot: '发现信并读到威胁', emotionalBeat: '紧张又好奇', hook: '门外传来脚步', foreshadowing: 'fs_letter', relatedCards: '',
  })
  await upsertForeshadowing(dir, pid, { id: 'fs_letter', title: '朱砂印记', content: '来信上的朱砂印记代表旧皇室', 埋设章: 'ch_001', 计划回收章: 'ch_005', 状态: '待埋设', 重要程度: '高' })
  return { project, pid, char, vol, chapter: ch.chapter }
}

async function addCard(dir, id, fields = {}) {
  const now = new Date().toISOString()
  await withStoreTransaction(dir, ({ library }) => {
    library.cards.push({
      id, title: '当众翻盘的来信桥段', type: '场景', tags: ['来信', '反转', '悬念'], level: 'scene', status: 'ready', scope: '古言', rating: 4, useCount: 0, usageLog: [],
      source: { title: '', author: '', location: '', note: '' }, breakdown: { goal: '收到神秘来信', obstacle: '', cost: '', informationGap: '', emotionalBeat: '紧张', technique: '先藏信息再揭示' }, variation: '把信换成课堂传讯',
      excerpt: '', originKey: '', aiFieldHashes: {}, revision: 1, createdAt: now, updatedAt: now, ...fields,
    })
  }, { autoBackup: false })
}

const goodDraft = '雨下了一夜。\n林晚在书院门前捡到一封没有署名的信。信封上有一枚朱砂印记。her curiosity grew.\n她拆开信，纸上只写着：今夜子时，藏书阁见。\n门外忽然传来脚步声。'

test('review rubric validation, hard-rule script checks and quality gate refuse invalid or low-score reviews', () => {
  const valid = parseReviewerOutput(reviewerJson())
  assert.equal(valid.valid, true, JSON.stringify(valid.errors))
  assert.equal(valid.rubric.motivation.score, 4)
  const invalid = parseReviewerOutput('{"rubric":{},"issues":[{"severity":"high","dimension":"逻辑","quote":"","problem":"x","suggestion":"y"}]}')
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.length > 0)
  const nonJson = parseReviewerOutput('我觉得写得很好，给四星')
  assert.equal(nonJson.valid, false)
  const plan = { title: '测试', planned_words: 100, pov: '林晚', foreshadowing: 'fs_letter', hook: '脚步' }
  const memory = { foreshadowing: [{ id: 'fs_letter' }] }
  const text = goodDraft.replace('her curiosity grew.', '简直不敢相信，她的好奇心增长了。').replace('没有署名的信', '无署名的信,信封')
  const hard = runHardRuleChecks({ text: `${goodDraft} 林晚在书院门前捡到一封没有署名的信。林晚在书院门前捡到一封没有署名的信。简直不敢相信,命运的齿轮。`, chapterPlan: { ...plan, planned_words: 120 }, memory, styleGuide: '# 文风锚点\n\n## 禁用词表\n\n简直不敢相信,命运的齿轮\n' })
  const byKey = Object.fromEntries(hard.checks.map(check => [check.key, check]))
  assert.equal(byKey.forbiddenWords.pass, false)
  assert.equal(byKey.halfWidthPunctuation.pass, false)
  assert.equal(byKey.povPresent.pass, true)
  assert.equal(byKey.foreshadowIds.pass, true)
  assert.equal(byKey.repeatedSentences.pass, false)
  const missingPov = runHardRuleChecks({ text: '风很大。', chapterPlan: plan, memory, styleGuide: '' })
  assert.equal(missingPov.blockers.length > 0, true)
  const missingForeshadow = runHardRuleChecks({ text: '林晚笑了。', chapterPlan: { ...plan, foreshadowing: 'fs_missing' }, memory, styleGuide: '' })
  assert.ok(missingForeshadow.checks.find(check => check.key === 'foreshadowIds' && check.pass === false))
  const passReview = parseReviewerOutput(reviewerJson({ score: 5, issue: { severity: 'low', dimension: '文风', quote: '雨下了一夜。', problem: '无硬伤', suggestion: '保持。' } }))
  const passGate = computeQualityGate({ text: goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。'), review: passReview, chapterPlan: { ...plan, planned_words: 80 }, memory, styleGuide: '# 文风锚点\n\n## 禁用词表\n\n简直不敢相信\n' })
  assert.equal(passGate.verdict, 'pass', JSON.stringify(passGate))
  assert.ok(passGate.score >= 0.75)
  const lowReview = parseReviewerOutput(reviewerJson({ score: 2, preferencesScore: 2 }))
  const lowGate = computeQualityGate({ text: goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。'), review: lowReview, chapterPlan: { ...plan, planned_words: 80 }, memory, styleGuide: '' })
  assert.equal(lowGate.verdict, 'revise')
  const invalidGate = computeQualityGate({ text: goodDraft, review: nonJson, chapterPlan: plan, memory, styleGuide: '' })
  assert.equal(invalidGate.verdict, 'needs_author')
  assert.equal(invalidGate.score, null)
  const blockingReview = parseReviewerOutput(reviewerJson({ score: 5, issues: [{ severity: 'blocker', dimension: '人物', quote: '门外忽然传来脚步声。', problem: '重复前文硬伤', suggestion: '删除' }] }))
  const blockingGate = computeQualityGate({ text: goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。'), review: blockingReview, chapterPlan: { ...plan, planned_words: 80 }, memory, styleGuide: '' })
  assert.equal(blockingGate.verdict, 'revise')
  assert.ok(blockingGate.mustFix.length > 0)
  assert.match(renderReviewMarkdown(valid, null), /审稿报告/)
})

test('single-model workbench runs write→review→revise→review→proofread→author acceptance and records usage only after acceptance', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir)
    for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']) await addCard(dir, id)
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    let reviewCount = 0
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return request.user.includes('修改稿') ? `${draftText}\n她把信折好，藏进袖中。` : draftText
      if (request.role === 'reviewer') {
        reviewCount += 1
        return reviewCount === 1 ? reviewerJson({ score: 2, preferencesScore: 2, issue: { severity: 'high', dimension: '文风', quote: '雨下了一夜。', problem: '开头信息密度低，缺少即时威胁。', suggestion: '在第一段加入门外脚步逼近的威胁。' } }) : reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '门外忽然传来脚步声。', problem: '收尾已达标。', suggestion: '保持。' } })
      }
      if (request.role === 'proofreader') return `${draftText}\n她把信折好，藏进袖中。` // only tiny diff for fake
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    assert.equal(started.run.stage, 'context_ready')
    assert.equal(started.run.recommendedCardIds.length, 2, 'default recommendations must be 1–2 cards')
    assert.equal(started.run.usedCardIds.length, 2)
    assert.ok(started.context.text.includes('灵力不可凭空产生'))
    assert.equal(invoke.calls.length, 0)
    let snapshot = await readStoreSnapshot(dir)
    assert.ok(snapshot.library.cards.every(card => card.useCount === 0), 'no material usage before acceptance')
    const runId = started.run.id
    let result = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    assert.equal(result.run.stage, 'draft_ready')
    assert.equal(result.run.currentDraftFile, 'draft-v1.md')
    assert.equal(result.text, draftText)
    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke }), error => error instanceof LibraryError && /quality-gate-required/.test(error.code))
    result = await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    assert.equal(result.run.stage, 'reviewed')
    assert.equal(result.review.valid, true)
    assert.equal(result.gate.verdict, 'revise')
    assert.ok(result.gate.mustFix.length > 0)
    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke }), error => error instanceof LibraryError && /quality-gate-required/.test(error.code))
    result = await runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke })
    assert.equal(result.run.stage, 'revised')
    assert.equal(result.run.revisionRound, 1)
    assert.equal(result.run.currentDraftFile, 'draft-v2.md')
    assert.ok(result.text.includes('藏进袖中'))
    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke }), error => error instanceof LibraryError && /quality-gate-required/.test(error.code))
    result = await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    assert.equal(result.gate.verdict, 'pass', JSON.stringify(result.gate))
    assert.equal(result.run.stage, 'reviewed')
    result = await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke })
    assert.equal(result.run.stage, 'proofread_ready')
    assert.equal(result.run.proofreadFile, 'proofread.md')
    const state = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(state.runs.length, 1)
    assert.equal(state.run.id, runId)
    assert.ok(state.proofread.includes('藏进袖中'))
    assert.ok(state.review.review.valid)
    await assert.rejects(acceptWorkbench(dir, pid, { runId, finalText: state.proofread, confirmed: false }), error => error instanceof LibraryError && /confirmation-required/.test(error.code))
    const acceptedText = `${state.proofread}\n林晚吹熄了灯。`
    await assert.rejects(getChapterDraft(dir, pid, chapter.id), error => error instanceof LibraryError && /draft-not-found/.test(error.code))
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: acceptedText, confirmed: true })
    assert.equal(accepted.accepted.status, '已定稿')
    assert.equal(accepted.accepted.created, true)
    assert.equal(accepted.accepted.version, 'v1')
    assert.equal(accepted.usage.recorded.length, 2)
    assert.equal(accepted.usage.duplicates.length, 0)
    assert.equal(accepted.usage.failed.length, 0)
    const outline = await getOutline(dir, pid)
    assert.equal(outline.chapters[0].status, '已定稿')
    assert.equal(outline.chapters[0].accepted_version, 'v1')
    assert.equal(outline.chapters[0].finalized_version, 'v1')
    const acceptedFile = await getChapterDraft(dir, pid, chapter.id, 'v1')
    assert.equal(acceptedFile.content, acceptedText)
    snapshot = await readStoreSnapshot(dir)
    for (const cardId of started.run.usedCardIds) {
      const card = snapshot.library.cards.find(item => item.id === cardId)
      assert.equal(card.useCount, 1)
      assert.equal(card.status, 'used')
      assert.equal(card.usageLog[0].projectId, pid)
      assert.equal(card.usageLog[0].chapterId, chapter.id)
      assert.equal(card.usageLog[0].volumeId, vol.id)
    }
    await assert.rejects(acceptWorkbench(dir, pid, { runId, finalText: '再次验收', confirmed: true }), error => error instanceof LibraryError && /run-accepted/.test(error.code))
    assert.equal((await readStoreSnapshot(dir)).library.cards.filter(card => card.useCount === 1).length, 2)
    const stateAfter = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(stateAfter.run.stage, 'accepted')
    assert.equal(stateAfter.run.acceptedVersion, 'v1')
    // Model call audit trail records role metadata, not credentials.
    assert.equal(stateAfter.run.modelCalls.length, 5)
    assert.deepEqual(stateAfter.run.modelCalls.map(call => call.role), ['writer', 'reviewer', 'writer', 'reviewer', 'proofreader'])
  })
})

test('workbench enforces two revision rounds, blocks invalid reviews and keeps planner as proposal only', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter } = await setupProject(dir)
    let reviews = 0
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
      if (request.role === 'reviewer') { reviews += 1; return reviewerJson({ score: 2, preferencesScore: 2 }) }
      return '# 策划建议\n\n只作为提案。'
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    const second = await runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke })
    assert.equal(second.run.revisionRound, 2)
    assert.equal(second.run.currentDraftFile, 'draft-v3.md')
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke }), error => error instanceof LibraryError && /revision-limit/.test(error.code))
    // Invalid reviewer output cannot pass or proceed to proofreading.
    const start2 = await startWorkbench(dir, pid, { chapter: chapter.id })
    const badInvoke = fakeInvoke(request => request.role === 'writer' ? goodDraft : '这不是 JSON，只有评价。')
    await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'write', invoke: badInvoke })
    const invalid = await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'review', invoke: badInvoke })
    assert.equal(invalid.review.valid, false)
    assert.equal(invalid.run.stage, 'review_invalid')
    assert.equal(invalid.gate.verdict, 'needs_author')
    await assert.rejects(runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'proofread', invoke: badInvoke }), error => error instanceof LibraryError && /quality-gate-required/.test(error.code))
    await assert.rejects(runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'revise', invoke: badInvoke }), error => error instanceof LibraryError && /revision-not-needed/.test(error.code))
    // Planner writes a proposal only; canonical outline is untouched.
    const before = await readFile(join(dir, project.directory, '03_outline', 'book.md'), 'utf8')
    const planned = await runPlanner(dir, pid, { type: 'book', instructions: '给出第二卷规划建议', invoke: fakeInvoke(() => '# 全书规划建议\n\n## 分卷\n- 第二卷：临江谜案\n') })
    assert.match(planned.path, /^\.novel\/proposals\/plan_.*\.md$/)
    assert.match(await readFile(join(dir, project.directory, planned.path), 'utf8'), /未确认提案/)
    assert.equal(await readFile(join(dir, project.directory, '03_outline', 'book.md'), 'utf8'), before)
    const all = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(all.runs.length >= 2, true)
  })
})

test('workbench requires a real chapter plan and respects context budget for core settings', async () => {
  await withTempDir(async dir => {
    const { project, pid } = await setupProject(dir, { longRules: true })
    const ch2 = await saveChapterPlan(dir, pid, { title: '空章纲', planned_words: 100 })
    await assert.rejects(startWorkbench(dir, pid, { chapter: ch2.chapter.id }), error => error instanceof LibraryError && /chapter-plan-required/.test(error.code))
    await assert.rejects(assembleWritingContext(dir, pid, { chapter: ch2.chapter.id, maxChars: 2000, writeLog: false }), error => error instanceof LibraryError && error.code === 'context-budget-insufficient')
    // Mandatory sections must be intact when budget is sufficient.
    const okay = await assembleWritingContext(dir, pid, { chapter: ch2.chapter.id, maxChars: 30000, writeLog: false })
    assert.ok(okay.text.includes('灵力必须通过等价交换获得'))
    assert.ok(okay.included.filter(item => item.mandatory).every(item => item.truncated === false))
  })
})

test('next-chapter context uses the accepted previous version and never an unaccepted newer draft', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir)
    const ch2 = await saveChapterPlan(dir, pid, { title: '第二天', volume: vol.id, planned_words: 150, goal: '追查印记', pov: '林晚', hook: '找到线索' }).then(r => r.chapter)
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: '已验收版本：门外脚步是邮差。' })
    await acceptChapterDraft(dir, pid, { chapter: chapter.id, content: '已验收版本：门外脚步是邮差。', confirmed: true })
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: '未验收新草稿：门外脚步其实是刺客，这是秘密。' })
    let outline = await getOutline(dir, pid)
    const prev = outline.chapters.find(ch => ch.id === chapter.id)
    assert.equal(prev.status, '修改中')
    assert.equal(prev.current_version, 'v2')
    assert.equal(prev.finalized_version, 'v1')
    assert.equal(prev.accepted_version, 'v1')
    const ctx = await assembleWritingContext(dir, pid, { chapter: ch2.id, maxChars: 15000, writeLog: false })
    assert.ok(ctx.text.includes('已验收版本：门外脚步是邮差。'))
    assert.equal(ctx.text.includes('未验收新草稿'), false)
    assert.ok(ctx.text.includes('正式写作上下文只读取已验收版本 v1'))
    assert.ok(ctx.included.some(item => item.source.includes('05_drafts/ch_001/v1.md')))
    // Without any accepted previous chapter, the unaccepted draft is not loaded either.
    await acceptChapterDraft(dir, pid, { chapter: ch2.id, content: '第二章初稿。', confirmed: true })
    await saveChapterDraft(dir, pid, { chapter: ch2.id, content: '第二章未验收新草稿。' })
    const ch3 = await saveChapterPlan(dir, pid, { title: '第三天', volume: vol.id, planned_words: 150, goal: '继续追查', pov: '林晚' }).then(r => r.chapter)
    outline = await getOutline(dir, pid)
    const ctx3 = await assembleWritingContext(dir, pid, { chapter: ch3.id, maxChars: 15000, writeLog: false })
    assert.equal(ctx3.text.includes('第二章未验收新草稿'), false)
    assert.ok(ctx3.text.includes('第二章初稿'))
    assert.ok(ctx3.text.includes('上一章版本说明'))
  })
})

test('material usage RPC refuses unaccepted chapters even with project context, then succeeds after author acceptance', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir)
    const cardId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
    await addCard(dir, cardId)
    const rpc = await rpcHarness(dir)
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: '尚未验收的草稿。' })
    let result = await rpc('useCard', { id: cardId, label: '第1章', projectId: pid, chapterId: chapter.id, volumeId: vol.id, markUsed: true })
    assert.equal(result.ok, false)
    assert.match(result.error.code, /chapter-not-accepted/)
    assert.equal((await readStoreSnapshot(dir)).library.cards.find(c => c.id === cardId).useCount, 0)
    await acceptChapterDraft(dir, pid, { chapter: chapter.id, content: '作者验收正文。', confirmed: true })
    result = await rpc('useCard', { id: cardId, label: '第1章', projectId: pid, chapterId: chapter.id, volumeId: vol.id, markUsed: true, note: '验收后记录' })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    assert.equal(result.value.card.useCount, 1)
    assert.equal(result.value.card.usageLog[0].chapterId, chapter.id)
    // A new unaccepted draft invalidates the current acceptance for formal usage.
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: '作者又写了一版未验收草稿。' })
    await assert.rejects(assertChapterAcceptedForUsage(dir, pid, chapter.id), error => error instanceof LibraryError && /chapter-not-accepted/.test(error.code))
  })
})

test('adopted existing works preserve custom-format human content across structured edits', async () => {
  await withTempDir(async dir => {
    const dirAbs = join(dir, '旧作自定义')
    await mkdir(join(dirAbs, '02_characters'), { recursive: true })
    await mkdir(join(dirAbs, '03_outline'), { recursive: true })
    await mkdir(join(dirAbs, '04_state'), { recursive: true })
    await mkdir(join(dirAbs, '05_drafts', 'ch_001'), { recursive: true })
    await writeFile(join(dirAbs, '00_premise.md'), '# 《旧作自定义》\n\n我的前言人工批注。\n\n## 一句话核心\n\n旧内核不能丢。\n')
    await writeFile(join(dirAbs, '01_world.md'), '# 旧版世界观\n\n人工写的开场白。\n\n## 硬性规则\n\n旧规则：这个世界的所有魔法都要付出记忆。\n\n## 我自己的势力表\n\n- 旧势力\n')
    await writeFile(join(dirAbs, '02_characters', 'lin.md'), '# 林晚\n\n人工写的人物前言，不能丢。\n\n## 身份\n\n旧身份：书店店主\n\n## 我自己的秘密笔记\n\n她怕黑。\n')
    await writeFile(join(dirAbs, '03_outline', 'ch_001.md'), '# 第一章 旧雨\n\n人工章纲前言。\n\n## 章节目标\n\n旧目标：找到失踪的信。\n')
    await writeFile(join(dirAbs, '05_drafts', 'ch_001', 'v1.md'), '旧正文，一字不能改。\n')
    await writeFile(join(dirAbs, '04_state', 'characters_state.md'), '# 我的旧状态笔记\n\n这是自由格式，不是表格。\n- 林晚：仍在旧书店。\n')
    await writeFile(join(dirAbs, '04_state', 'timeline.md'), '# 我的旧时间线\n\n自由时间线：十年前发生大火。\n')
    await writeFile(join(dirAbs, '04_state', 'foreshadowing.csv'), 'id,埋设章,内容,计划回收章,状态,自定义列\r\nold_fs,ch_001,旧伏笔内容,ch_009,已埋设,这是人工自定义值\r\n')
    const project = await createProject(dir, { name: '旧作自定义', title: '旧作自定义', genre: '古言', adopt: true })
    const pid = project.id
    const beforeWorld = await readFile(join(dirAbs, '01_world.md'), 'utf8')
    assert.ok(beforeWorld.includes('人工写的开场白'))
    await saveCharacter(dir, pid, { id: 'lin', name: '林晚', fields: { motivation: '找回失踪的信' } })
    await updateCharacterStateSafely(dir, pid, { character: 'lin', chapter: 'ch_001', location: '旧书店后院', condition: '清醒', reason: '新增状态' })
    await upsertTimelineEvent(dir, pid, { storyTime: '现在', narrativeOrder: '1', chapter: 'ch_001', line: '主线', title: '新事件', description: '插件记录的新事件' })
    await upsertForeshadowing(dir, pid, { id: 'new_fs', title: '新伏笔', content: '新内容', 埋设章: 'ch_001', 状态: '已埋设' })
    await saveWorldSection(dir, pid, { title: '我自己的势力表', content: '- 旧势力\n- 新势力' })
    const charAfter = await readFile(join(dirAbs, '02_characters', 'lin.md'), 'utf8')
    assert.ok(charAfter.includes('人工写的人物前言'))
    assert.ok(charAfter.includes('她怕黑'))
    assert.ok(charAfter.includes('找回失踪的信'))
    const stateAfter = await readFile(join(dirAbs, '04_state', 'characters_state.md'), 'utf8')
    assert.ok(stateAfter.includes('我的旧状态笔记'))
    assert.ok(stateAfter.includes('仍在旧书店'))
    assert.ok(stateAfter.includes('旧书店后院'))
    assert.ok(stateAfter.includes('novel:managed-table:start'))
    const timelineAfter = await readFile(join(dirAbs, '04_state', 'timeline.md'), 'utf8')
    assert.ok(timelineAfter.includes('十年前发生大火'))
    assert.ok(timelineAfter.includes('插件记录的新事件'))
    const foreshadowAfter = await readFile(join(dirAbs, '04_state', 'foreshadowing.csv'), 'utf8')
    assert.ok(foreshadowAfter.includes('自定义列'))
    assert.ok(foreshadowAfter.includes('这是人工自定义值'))
    assert.ok(foreshadowAfter.includes('旧伏笔内容'))
    assert.ok(foreshadowAfter.includes('新伏笔'))
    const worldAfter = await readFile(join(dirAbs, '01_world.md'), 'utf8')
    assert.ok(worldAfter.includes('人工写的开场白'))
    assert.ok(worldAfter.includes('这个世界的所有魔法都要付出记忆'))
    assert.ok(worldAfter.includes('旧势力'))
    assert.ok(worldAfter.includes('新势力'))
    const premiseAfter = await readFile(join(dirAbs, '00_premise.md'), 'utf8')
    assert.ok(premiseAfter.includes('我的前言人工批注'))
    assert.equal(await readFile(join(dirAbs, '05_drafts', 'ch_001', 'v1.md'), 'utf8'), '旧正文，一字不能改。\n')
    const outline = await getOutline(dir, pid)
    assert.equal(outline.chapters.some(ch => ch.id === 'ch_001'), true)
    assert.equal(outline.chapters.find(ch => ch.id === 'ch_001').status, '草稿')
  })
})

async function updateCharacterStateSafely(dir, pid, state) {
  const mod = await import('../project-memory.js')
  return mod.updateCharacterState(dir, pid, state)
}

test('intelligent review center, chapter reviews, continuity audits, volume reconciliation and ending checks persist reports only', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir)
    // Draft v1 and v2; review center reviews v1 without changing status.
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。') })
    const reviewInvoke = fakeInvoke(() => reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '雨下了一夜。', problem: '无明显问题', suggestion: '保持。' } }))
    const review = await runChapterReview(dir, pid, { chapter: chapter.id, version: 'v1', invoke: reviewInvoke })
    assert.equal(review.review.valid, true)
    assert.equal(review.gate.verdict, 'pass')
    assert.match(review.reportPath, /^06_review\/ch_001\/review_.*\.json$/)
    assert.ok((await readFile(join(dir, project.directory, review.markdownPath), 'utf8')).includes('质量门'))
    assert.equal((await getOutline(dir, pid)).chapters[0].status, '草稿')
    let reports = await listReviewReports(dir, pid)
    assert.ok(reports.some(report => report.type === 'chapter-review' && report.chapterId === 'ch_001'))
    // Accept 10 chapters (using the first as ch_001) for ten-chapter audit.
    await acceptChapterDraft(dir, pid, { chapter: chapter.id, content: '第一章已验收正文。林晚来到旧书店。', confirmed: true })
    for (let n = 2; n <= 10; n += 1) {
      const id = `ch_${String(n).padStart(3, '0')}`
      await saveChapterPlan(dir, pid, { title: `第${n}章`, volume: vol.id, planned_words: 50, goal: '推进查案', pov: '林晚' })
      await acceptChapterDraft(dir, pid, { chapter: id, content: `第${n}章已验收正文。林晚继续查案，发现第${n}条线索。`, confirmed: true })
    }
    let status = await getAuditStatus(dir, pid)
    assert.equal(status.latestAccepted, 10)
    assert.equal(status.nextDueAt, 10)
    assert.equal(status.due, true)
    const auditInvoke = fakeInvoke(() => JSON.stringify({ issues: [{ severity: 'high', type: '时间', chapter: 'ch_004', quote: '第4章已验收正文。', conflictWith: 'ch_002 时间线', why: '与之前的时间顺序矛盾', suggestion: '核对时间线' }], omissions: [], summary: '发现一处时间矛盾' }))
    const audit = await runContinuityAudit(dir, pid, { upToChapter: 'ch_010', invoke: auditInvoke })
    assert.equal(audit.valid, true)
    assert.equal(audit.range.from, 'ch_001')
    assert.equal(audit.range.to, 'ch_010')
    assert.equal(audit.range.chapterIds.length, 10)
    assert.equal(audit.issues.length, 1)
    assert.ok(auditInvoke.calls[0].user.includes('第一章已验收正文'))
    assert.ok(auditInvoke.calls[0].user.includes('世界观硬性规则'))
    assert.ok(auditInvoke.calls[0].user.includes('时间线'))
    assert.ok(await readFile(join(dir, project.directory, audit.markdownPath), 'utf8').then(text => text.includes('连续性审计报告')))
    status = await getAuditStatus(dir, pid)
    assert.equal(status.due, false)
    assert.equal(status.lastAuditedTo, 10)
    // Invalid audit output is flagged rather than treated as clean.
    const invalidAudit = await runContinuityAudit(dir, pid, { invoke: fakeInvoke(() => '无法解析的审计输出') })
    assert.equal(invalidAudit.valid, false)
    assert.match(invalidAudit.raw, /无法解析/)
    // Volume reconciliation saves report only, outline unchanged.
    const volBefore = await readFile(join(dir, project.directory, '03_outline', 'vol_01.md'), 'utf8')
    const recon = await runVolumeReconciliation(dir, pid, { volumeId: vol.id, invoke: fakeInvoke(() => '# 卷末对账表\n\n| 项目 | 计划 | 实际 |\n| --- | --- | --- |\n| 目标 | 进入谜团 | 已完成 |\n') })
    assert.match(recon.markdownPath, /^06_review\/reconciliations\/volume-vol_01-/)
    assert.ok(await readFile(join(dir, project.directory, recon.markdownPath), 'utf8').then(text => text.includes('卷末对账表')))
    assert.equal(await readFile(join(dir, project.directory, '03_outline', 'vol_01.md'), 'utf8'), volBefore)
    // Ending check: deterministic list + optional AI plan; formal foreshadowing unchanged.
    await upsertForeshadowing(dir, pid, { id: 'fs_ending', title: '未收的线索', content: '结局前仍未回收的线索', 埋设章: 'ch_001', 计划回收章: 'ch_003', 状态: '待回收', 重要程度: '高' })
    const beforeForeshadow = await readFile(join(dir, project.directory, '04_state', 'foreshadowing.csv'), 'utf8')
    const ending = await runEndingForeshadowCheck(dir, pid, {})
    assert.equal(ending.counts.active >= 2, true)
    assert.ok(ending.active.some(row => row.id === 'fs_ending' && row.overdue === true))
    assert.equal(ending.aiPlan, '')
    assert.ok(await readFile(join(dir, project.directory, ending.markdownPath), 'utf8').then(text => text.includes('结局前伏笔检查报告')))
    const endingAi = await runEndingForeshadowCheck(dir, pid, { withAi: true, invoke: fakeInvoke(() => '回收建议：在第 18 章由林晚交出印记。') })
    assert.match(endingAi.aiPlan, /回收建议/)
    assert.equal(await readFile(join(dir, project.directory, '04_state', 'foreshadowing.csv'), 'utf8'), beforeForeshadow)
    reports = await listReviewReports(dir, pid)
    assert.ok(reports.some(report => report.type === 'continuity-audit'))
    assert.ok(reports.some(report => report.type === 'volume-reconciliation'))
    assert.ok(reports.some(report => report.type === 'ending-foreshadow-check'))
  })
})
