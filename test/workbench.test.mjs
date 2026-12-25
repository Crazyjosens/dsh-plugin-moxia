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
  applyMemoryProposal, getMemory, proposeChapterMemory, saveMemorySummary, upsertForeshadowing, upsertItem, upsertTimelineEvent,
} from '../project-memory.js'
import { assembleWritingContext, recommendCards } from '../recommend-core.js'
import {
  computeQualityGate, parseReviewerOutput, recommendedSpecialistChecks, runHardRuleChecks, renderReviewMarkdown,
} from '../review-core.js'
import {
  acceptWorkbench, acceptanceReadiness, applyTextPatches, buildMemoryUserPrompt, generateWorkbenchMemory, getWorkbenchState, normalizeMemoryPayload, ROLE_CONFIGS, runPlanner, runWorkbenchRole, startWorkbench, waitForMemoryJobs, WRITING_MODES,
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

function memoryPayloadJson(charId) {
  return JSON.stringify({
    summary: '林晚在雨夜的书院门前捡到一封带朱砂印记的匿名信，信上约她子时去藏书阁。她刚读完，门外就传来逼近的脚步声。',
    characters: [charId],
    events: ['林晚捡到带朱砂印记的匿名信', '信中约她子时到藏书阁见面', '门外脚步声逼近'],
    openConflicts: ['寄信人身份不明', '子时之约是真是假', '门外来人是谁'],
    characterStates: [{
      character: charId, location: '书院门前', condition: '紧张但清醒，手中拿着信', known: '匿名信上有朱砂印记，约她今夜子时去藏书阁',
      unknown: '寄信人身份与真实目的', relationships: '与寄信人尚未正面接触', possessions: '一封带朱砂印记的匿名信', reason: '捡到并拆读了匿名信，发现门外有人靠近',
    }],
    timeline: [{
      storyTime: '发现来信的雨夜', narrativeOrder: '1', line: '主线', title: '雨夜匿名信', description: '林晚在书院门前捡到带朱砂印记的匿名信，读信后听见门外脚步逼近。', characters: '林晚', status: '已发生',
    }],
    foreshadowing: [{
      id: 'fs_letter', title: '朱砂印记', content: '来信上的朱砂印记代表旧皇室', 埋设章: 'ch_001', 计划回收章: 'ch_005', 重要程度: '高', 状态: '已埋设', 推进记录: '匿名信首次出现，约林晚子时藏书阁见面。', 更新说明: '朱砂印记已在正文中实际埋设',
    }],
    items: [{ item: '带朱砂印记的匿名信', owner: '林晚', location: '林晚手中', status: '已拆阅持有', chapter: 'ch_001', notes: '信中约她今夜子时到藏书阁' }],
  })
}

function fakeInvoke(handler) {
  const calls = []
  const invoke = async request => {
    calls.push(request)
    const result = await handler(request, calls.length)
    if (typeof result === 'string') return { text: result, meta: { provider: 'fake', model: 'fake-model', reasoningEffort: request.reasoning, usage: { inputTokens: 10, outputTokens: 20 }, finish: { kind: 'stop' } } }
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
  const deepParsed = parseReviewerOutput(JSON.stringify({
    ...JSON.parse(reviewerJson()),
    deepDiagnostics: {
      motivationReality: { status: 'watch', evidence: '林晚拆信是为了确认真相。', comment: '动机成立但略单薄。' },
      authorMouthpiece: { status: 'ok', evidence: '没有替作者喊口号。', comment: '台词贴合处境。' },
    },
    verifiedIssues: [{ quote: '雨下了一夜。', resolved: true, evidence: '只改了首段的一处具体动作。' }],
  }))
  assert.equal(deepParsed.valid, true, JSON.stringify(deepParsed.errors))
  assert.equal(deepParsed.deepDiagnostics.motivationReality.status, 'watch')
  assert.equal(deepParsed.deepDiagnostics.voiceDistinctiveness.status, 'unknown')
  assert.equal(deepParsed.verifiedIssues[0].resolved, true)
  assert.deepEqual(recommendedSpecialistChecks({ issues: [{ severity: 'high', dimension: '人物声线', problem: '对白趋同' }, { severity: 'medium', dimension: '叙事结构', problem: '节奏机械' }] }, 'fast'), ['voice'])
  assert.deepEqual(recommendedSpecialistChecks({ issues: [{ severity: 'high', dimension: '人物声线', problem: '对白趋同' }, { severity: 'high', dimension: '叙事结构', problem: '节奏机械' }] }, 'standard'), ['voice', 'structure'])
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
  const highReview = parseReviewerOutput(reviewerJson({ score: 5, issue: { severity: 'high', dimension: '连续性/时间', quote: '他看表：21:47。', problem: '倒计时算错', suggestion: '改为十三分钟。' } }))
  const highGate = computeQualityGate({ text: goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。'), review: highReview, chapterPlan: { ...plan, planned_words: 80 }, memory, styleGuide: '' })
  assert.ok(highGate.score >= highGate.threshold, 'numeric score alone would pass')
  assert.equal(highGate.verdict, 'revise', 'unresolved high-severity issue must still force revision')
  assert.match(renderReviewMarkdown(valid, null), /审稿报告/)
})

test('single-model workbench runs write→review→revise→review→proofread→author acceptance and records usage only after acceptance', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir)
    for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']) await addCard(dir, id)
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const revisedText = draftText.replace('雨下了一夜。', '雨下了一夜。她把信折好，藏进袖中。')
    let reviewCount = 0
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return request.user.includes('修改稿')
        ? JSON.stringify({ patches: [{ find: '雨下了一夜。', replace: '雨下了一夜。她把信折好，藏进袖中。', reason: '把被动等待改成具体动作，保留其余正文。', issue: 1 }], notes: '' })
        : `本次使用小说 skill：novel-creation-preferences（默认）。\n\n---\n\n${draftText}`
      if (request.role === 'reviewer') {
        reviewCount += 1
        return reviewCount === 1 ? reviewerJson({ score: 2, preferencesScore: 2, issue: { severity: 'high', dimension: '文风', quote: '雨下了一夜。', problem: '开头信息密度低，缺少即时威胁。', suggestion: '在第一段加入门外脚步逼近的威胁。' } }) : reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '门外忽然传来脚步声。', problem: '收尾已达标。', suggestion: '保持。' } })
      }
      if (request.role === 'proofreader') return revisedText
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
    assert.equal(result.run.hardCheck.passed, true, JSON.stringify(result.run.hardCheck))
    assert.equal(result.run.hardCheck.draftFile, 'draft-v1.md')
    assert.equal(acceptanceReadiness(result.run).ready, true, 'write + local hard check is enough for author acceptance')
    result = await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    assert.equal(result.run.stage, 'reviewed')
    assert.equal(result.review.valid, true)
    assert.equal(result.gate.verdict, 'revise')
    assert.ok(result.gate.mustFix.length > 0)
    result = await runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke })
    assert.equal(result.run.stage, 'revised')
    assert.equal(result.run.revisionRound, 1)
    assert.equal(result.run.currentDraftFile, 'draft-v2.md')
    assert.ok(result.text.includes('藏进袖中'))
    assert.equal(result.diff.baseFile, 'draft-v1.md')
    assert.equal(result.diff.targetFile, 'draft-v2.md')
    assert.ok(result.diff.stats.preservedRatio > 0.8)
    assert.equal(result.run.hardCheck.passed, true)
    assert.equal(result.run.hardCheck.draftFile, 'draft-v2.md')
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
    assert.equal(accepted.run.acceptance.mode, 'normal')
    assert.equal(accepted.run.acceptance.gates.qualityGatePassed, true)
    assert.equal(accepted.run.acceptance.gates.hardCheckPassed, true)
    assert.equal(accepted.run.acceptance.gates.proofreadCompleted, true)
    assert.equal(accepted.run.acceptance.skipReason, '')
    assert.match(accepted.run.acceptance.createdAt, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal(accepted.run.acceptance.versionCreated, true)
    const normalOutline = await getOutline(dir, pid)
    assert.equal(normalOutline.chapters[0].acceptance_mode, 'normal')
    assert.equal(normalOutline.chapters[0].skipped_gates, '')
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
    assert.deepEqual(stateAfter.run.modelCalls[0].usage, { inputTokens: 10, outputTokens: 20 })
    assert.deepEqual(stateAfter.run.modelCalls[0].finish, { kind: 'stop' })
  })
})

test('author acceptance only requires the local hard check; proofreading is optional and an override needs a reason', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, vol } = await setupProject(dir, { title: '验收门禁测试' })
    for (const id of ['aaaaaaaa-1111-4111-8111-111111111111', 'bbbbbbbb-2222-4222-8222-222222222222']) await addCard(dir, id)
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return draftText
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    let state = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(state.run.hardCheck.passed, true, JSON.stringify(state.run.hardCheck))
    assert.equal(state.run.acceptanceReadiness.ready, true)
    assert.equal(state.run.acceptanceReadiness.hardCheckPassed, true)
    assert.equal(state.run.acceptanceReadiness.qualityGatePassed, false)
    assert.equal(state.run.acceptanceReadiness.proofreadCompleted, false)
    assert.equal(state.run.modelCallCount, 1, 'draft creation must not auto-queue review or proofread model calls')

    // A hard-check-passing draft is accepted without review, scoring or proofreading.
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: draftText, confirmed: true })
    assert.equal(accepted.accepted.status, '已定稿')
    assert.equal(accepted.run.acceptance.mode, 'normal')
    assert.equal(accepted.run.acceptance.gates.hardCheckPassed, true)
    assert.equal(accepted.run.acceptance.gates.proofreadCompleted, false)
    assert.equal(accepted.run.acceptance.skipReason, '')
    let outline = await getOutline(dir, pid)
    assert.equal(outline.chapters[0].acceptance_mode, 'normal')
    assert.equal(outline.chapters[0].skipped_gates, '')
    assert.equal(accepted.usage.recorded.length, 2)

    // Deterministic hard failures (truncation here) still block; only an
    // explicit author override with a written reason can pass.
    const ch2 = await saveChapterPlan(dir, pid, { title: '被截断的一章', volume: vol.id, planned_words: 80, goal: '测试硬检', pov: '林晚' }).then(r => r.chapter)
    const truncated = `${draftText}\n\n她推开门，门外站着一个`
    const badInvoke = fakeInvoke(async request => {
      if (request.role === 'writer') return truncated
      throw new Error('unexpected role ' + request.role)
    })
    const started2 = await startWorkbench(dir, pid, { chapter: ch2.id })
    const runId2 = started2.run.id
    await runWorkbenchRole(dir, pid, { runId: runId2, action: 'write', invoke: badInvoke })
    state = await getWorkbenchState(dir, pid, { chapterId: ch2.id })
    assert.equal(state.run.hardCheck.passed, false, JSON.stringify(state.run.hardCheck))
    assert.ok(state.run.hardCheck.findings.some(item => item.ruleId === 'truncated-ending'))
    assert.equal(state.run.acceptanceReadiness.ready, false)
    assert.ok(state.run.acceptanceReadiness.blockers.some(item => item.code === 'hard_check'))
    await assert.rejects(acceptWorkbench(dir, pid, { runId: runId2, finalText: truncated, confirmed: true }), error => error instanceof LibraryError && /author-gate-required/.test(error.code) && /硬检/.test(error.message))
    await assert.rejects(acceptWorkbench(dir, pid, { runId: runId2, finalText: truncated, confirmed: true, skipGate: true, skipReason: '   ' }), error => error instanceof LibraryError && /skip-reason-required/.test(error.code))
    outline = await getOutline(dir, pid)
    assert.notEqual(outline.chapters.find(item => item.id === ch2.id).status, '已定稿')
    const accepted2 = await acceptWorkbench(dir, pid, {
      runId: runId2, finalText: truncated, confirmed: true, skipGate: true, skipReason: '作者急着内部试读，自愿特批跳过硬检',
    })
    assert.equal(accepted2.accepted.status, '已定稿')
    assert.equal(accepted2.run.acceptance.mode, 'author-override')
    assert.deepEqual(accepted2.run.acceptance.skippedGates, ['hard_check'])
    assert.equal(accepted2.run.acceptance.gates.hardCheckPassed, false)
    assert.equal(accepted2.run.acceptance.skipReason, '作者急着内部试读，自愿特批跳过硬检')
    outline = await getOutline(dir, pid)
    const row2 = outline.chapters.find(item => item.id === ch2.id)
    assert.equal(row2.acceptance_mode, 'author-override')
    assert.equal(row2.skipped_gates, 'hard_check')
    assert.equal(row2.acceptance_reason, '作者急着内部试读，自愿特批跳过硬检')
    const progressRaw = await readFile(join(dir, project.directory, '04_state', 'chapter_progress.csv'), 'utf8')
    assert.match(progressRaw, /author-override/)
    assert.match(progressRaw, /作者急着内部试读，自愿特批跳过硬检/)
  })
})

test('author feedback drives local revision without a review, and proofread text becomes the acceptance target after its own hard check', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setupProject(dir, { title: '作者反馈修改测试' })
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const proofreadText = draftText.replace('雨下了一夜。', '雨下了一夜。她把信折好，藏进袖中。').replace('门外忽然传来脚步声。', '门外忽然传来脚步声，门缝里透进一线灯光。')
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer' && !request.user.includes('修改稿')) return draftText
      if (request.role === 'writer') {
        assert.ok(request.user.includes('把藏信的动作写具体'), 'author feedback must reach the writer prompt')
        assert.ok(request.user.includes('不要改动其他情节'))
        return JSON.stringify({ patches: [{ find: '雨下了一夜。', replace: '雨下了一夜。她把信折好，藏进袖中。', reason: '按作者要求补出藏信动作，其余不动', issue: 1 }] })
      }
      if (request.role === 'proofreader') return proofreadText
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    // Without review guidance or author instructions, revision is refused.
    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke }), error => error instanceof LibraryError && /review-required/.test(error.code))
    const revised = await runWorkbenchRole(dir, pid, { runId, action: 'revise', instruction: '把藏信的动作写具体，不要改动其他情节', invoke })
    assert.equal(revised.run.stage, 'revised')
    assert.equal(revised.run.revisionRound, 1)
    assert.equal(revised.run.currentDraftFile, 'draft-v2.md')
    assert.equal(revised.run.gate, null)
    assert.equal(revised.run.hardCheck.passed, true)
    assert.equal(revised.run.hardCheck.draftFile, 'draft-v2.md')
    assert.ok(revised.text.includes('藏进袖中'))
    assert.ok(revised.diff.stats.preservedRatio > 0.8)
    assert.ok(invoke.calls.filter(call => call.role === 'reviewer').length === 0, 'author-feedback revision needs no review model call')

    const proofread = await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke })
    assert.equal(proofread.run.stage, 'proofread_ready')
    assert.equal(proofread.run.proofreadFile, 'proofread.md')
    assert.equal(proofread.run.hardCheck.textFile, 'proofread.md')
    assert.equal(proofread.run.hardCheck.draftFile, 'draft-v2.md')
    assert.equal(proofread.run.hardCheck.passed, true)
    const state = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(state.run.acceptanceReadiness.ready, true)
    assert.equal(state.run.acceptanceReadiness.proofreadCompleted, true)
    assert.ok(state.proofread.includes('门缝里透进一线灯光'))
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: state.proofread, confirmed: true })
    assert.equal(accepted.run.acceptance.mode, 'normal')
    assert.equal(accepted.run.acceptance.gates.hardCheckPassed, true)
    assert.equal(accepted.run.acceptance.gates.proofreadCompleted, true)
    assert.equal(accepted.run.acceptance.proofreadFile, 'proofread.md')
  })
})

test('normal author acceptance auto-generates a pending memory proposal from final text, and only author apply updates canon', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter, char, vol } = await setupProject(dir, { title: '验收后记忆测试' })
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    let memoryCalls = 0
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return draftText
      if (request.role === 'reviewer') return reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '门外忽然传来脚步声。', problem: '收尾已达标。', suggestion: '保持。' } })
      if (request.role === 'proofreader') return draftText
      if (request.role === 'memory') {
        memoryCalls += 1
        assert.ok(request.user.includes('最终验收正文'))
        assert.ok(request.user.includes('林晚在书院门前捡到一封没有署名的信'))
        assert.ok(request.user.includes(char.id))
        return memoryPayloadJson(char.id)
      }
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke })
    let state = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(state.run.acceptanceReadiness.ready, true)
    const before = await getMemory(dir, pid)
    assert.equal(before.pendingProposals.length, 0)

    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: state.proofread, confirmed: true, invoke })
    assert.equal(accepted.accepted.status, '已定稿')
    assert.equal(accepted.run.acceptance.mode, 'normal')
    assert.equal(accepted.memory.status, 'queued', 'acceptance returns before the memory model finishes')
    assert.match(accepted.memory.jobId, /^job_/)
    assert.equal(accepted.run.memoryGeneration.status, 'queued')
    await waitForMemoryJobs()
    assert.equal(memoryCalls, 1)
    let acceptedState = await getWorkbenchState(dir, pid, { chapterId: chapter.id, runId })
    assert.match(acceptedState.run.memoryGeneration.proposalId, /^mem_/)
    assert.deepEqual(acceptedState.run.memoryGeneration.warnings, [])
    assert.equal(acceptedState.run.memoryGeneration.status, 'generated')
    assert.equal(acceptedState.run.memoryGeneration.sourceVersion, 'v1')
    assert.equal(acceptedState.run.modelCalls.at(-1).role, 'memory')
    assert.equal(acceptedState.run.modelCalls.at(-1).model, 'fake-model')

    // Acceptance itself must not silently update canonical memory.
    let memory = await getMemory(dir, pid)
    assert.equal(memory.pendingProposals.length, 1)
    assert.equal(memory.chapterSummaries.length, 0)
    assert.equal(memory.characterStates.length, 0)
    assert.equal(memory.timeline.length, 0)
    assert.equal(memory.items.length, 0)
    assert.equal(memory.foreshadowing.find(row => row.id === 'fs_letter')['状态'], '待埋设')
    const proposal = memory.pendingProposals[0]
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.createdBy, 'workbench')
    assert.equal(proposal.sourceRunId, runId)
    assert.equal(proposal.sourceVersion, 'v1')
    assert.deepEqual(proposal.model, { provider: 'fake', model: 'fake-model' })
    assert.equal(proposal.payload.characterStates[0].character, char.id)
    // Re-reading/retrying generation returns the existing pending candidate, never a duplicate.
    const duplicate = await generateWorkbenchMemory(dir, pid, { runId, invoke })
    assert.equal(duplicate.existing, true)
    assert.equal(duplicate.proposal.id, proposal.id)
    assert.equal(memoryCalls, 1)

    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: false }), error => error instanceof LibraryError && /confirmation-required/.test(error.code))
    const applied = await applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true })
    assert.equal(applied.applied, true)
    assert.deepEqual(applied.counts, { characterStates: 1, timeline: 1, foreshadowing: 1, items: 1, summary: 1 })
    memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries.length, 1)
    assert.equal(memory.chapterSummaries[0].chapter, 'ch_001')
    assert.equal(memory.chapterSummaries[0].version, 'v1')
    assert.match(memory.chapterSummaries[0].summary, /朱砂印记/)
    assert.equal(memory.chapterSummaries[0].characters, char.id)
    assert.equal(memory.characterStates[0].character, char.id)
    assert.equal(memory.characterStates[0]['位置'], '书院门前')
    assert.match(memory.characterStates[0]['状态'], /紧张但清醒/)
    assert.equal(memory.characterStates[0]['持有物'], '一封带朱砂印记的匿名信')
    assert.equal(memory.characterStates[0]['更新章节'], 'ch_001')
    assert.equal(memory.stateHistory.length, 1)
    assert.match(memory.stateHistory[0].recorded_at, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal(memory.timeline.length, 1)
    assert.equal(memory.timeline[0]['标题'], '雨夜匿名信')
    assert.equal(memory.timeline[0]['章节'], 'ch_001')
    assert.equal(memory.foreshadowing.find(row => row.id === 'fs_letter')['状态'], '已埋设')
    assert.match(memory.foreshadowing.find(row => row.id === 'fs_letter')['推进记录'], /匿名信首次出现/)
    assert.equal(memory.items.length, 1)
    assert.equal(memory.items[0].item, '带朱砂印记的匿名信')
    assert.equal(memory.items[0].owner, '林晚')
    const charText = await readFile(join(dir, project.directory, '02_characters', `${char.id}.md`), 'utf8')
    assert.match(charText, /书院门前/)
    assert.match(charText, /最近出现章节[\s\S]*ch_001/)
    state = await getWorkbenchState(dir, pid, { chapterId: chapter.id })
    assert.equal(state.run.memoryGeneration.proposalStatus, 'applied')
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true }), error => error instanceof LibraryError && /proposal-applied/.test(error.code))

    // The formal chapter summary and final accepted text feed next-chapter context.
    const ch2 = (await saveChapterPlan(dir, pid, { title: '次日查信', volume: vol.id, planned_words: 150, goal: '顺着朱砂印记追查', pov: '林晚' })).chapter
    const context = await assembleWritingContext(dir, pid, { chapter: ch2.id, maxChars: 15000, writeLog: false })
    assert.match(context.text, /林晚.*捡到一封.*匿名信/)
    assert.ok(context.text.includes('她的好奇心增长了一些'))
  })
})

test('memory generation failure never rolls back author acceptance; retry creates the pending candidate', async () => {
  await withTempDir(async dir => {
    const { pid, chapter, char } = await setupProject(dir, { title: '记忆失败重试测试' })
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const baseInvoke = fakeInvoke(async request => {
      if (request.role === 'writer' || request.role === 'proofreader') return draftText
      if (request.role === 'reviewer') return reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '门外忽然传来脚步声。', problem: '收尾已达标。', suggestion: '保持。' } })
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke: baseInvoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke: baseInvoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke: baseInvoke })
    const badMemoryInvoke = fakeInvoke(async request => {
      if (request.role === 'memory') return '抱歉，我只能给一段自由文本，这不是 JSON。'
      throw new Error('unexpected role ' + request.role)
    })
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: draftText, confirmed: true, invoke: badMemoryInvoke })
    assert.equal(accepted.accepted.status, '已定稿')
    assert.equal(accepted.memory.status, 'queued')
    assert.equal(accepted.run.stage, 'accepted')
    await waitForMemoryJobs()
    const failedState = await getWorkbenchState(dir, pid, { chapterId: chapter.id, runId })
    assert.equal(failedState.run.memoryGeneration.status, 'failed')
    assert.match(failedState.run.memoryGeneration.error, /记忆整理模型没有返回合法的 JSON/)
    assert.equal((await getOutline(dir, pid)).chapters[0].status, '已定稿')
    assert.equal((await getMemory(dir, pid)).pendingProposals.length, 0)
    const retryInvoke = fakeInvoke(async request => {
      if (request.role === 'memory') return `\`\`\`json\n${memoryPayloadJson(char.id)}\n\`\`\``
      throw new Error('unexpected role ' + request.role)
    })
    const retry = await generateWorkbenchMemory(dir, pid, { runId, invoke: retryInvoke })
    assert.equal(retry.status, 'generated')
    assert.equal(retry.existing, undefined)
    assert.equal((await getMemory(dir, pid)).pendingProposals.length, 1)
    assert.equal(retry.run.memoryGeneration.status, 'generated')
    assert.equal(retry.run.modelCalls.at(-1).role, 'memory')
  })
})

test('memory payload normalization converts name aliases and rejects unusable model data', () => {
  const characters = [{ id: 'char_ab12cd34', name: '林晚', fields: { aliases: '晚晚、阿晚' } }]
  const memory = {
    timeline: [{ '叙述顺序': '3' }],
    foreshadowing: [{ id: 'fs_old', '标题': '旧线索', '状态': '已埋设', '埋设章': 'ch_001' }],
    items: [{ id: 'item_old', item: '旧钥匙', owner: '林晚', location: '抽屉', status: '在存', chapter: 'ch_001', notes: '' }],
  }
  const normalized = normalizeMemoryPayload({
    summary: '林晚收到信。', characters: ['林晚'], events: ['收信'], openConflicts: ['谁寄的'],
    characterStates: [{ character: '晚晚', location: '门口', reason: '拆信', unknown: '尚未确认寄信人' }, { character: '不存在', location: '别处' }],
    timeline: [{ storyTime: '夜', narrativeOrder: '4', title: '夜信', description: '收到匿名信', characters: ['林晚'] }, { storyTime: '夜', title: '第二件事', description: '拆开信' }],
    foreshadowing: [{ title: '新线索', content: '信纸无字', status: 'bad' }, { id: 'fs_old', '推进记录': '被林晚拆开' }, { id: 'fs_typo', status: '已回收' }],
    items: [{ name: '匿名信', owner: '林晚', location: '门口' }, { id: 'item_old', status: '已遗失' }],
  }, { characters, memory, chapter: 'ch_002' })
  assert.equal(normalized.payload.characters[0], 'char_ab12cd34')
  assert.equal(normalized.payload.characterStates[0].character, 'char_ab12cd34')
  assert.equal(normalized.payload.characterStates[0].unknown, '尚未确认寄信人')
  assert.equal(normalized.payload.characterStates.length, 1)
  assert.equal(normalized.payload.timeline[0].narrativeOrder, '4')
  assert.equal(normalized.payload.timeline[1].narrativeOrder, '5', 'auto order must skip an explicitly used order')
  assert.equal(normalized.payload.timeline[0].characters, '林晚')
  assert.equal(normalized.payload.foreshadowing.length, 1)
  assert.equal(normalized.payload.foreshadowing[0].id, 'fs_old')
  assert.equal(normalized.payload.foreshadowing[0]['推进记录'], '被林晚拆开')
  assert.equal(normalized.payload.items[0].chapter, 'ch_002')
  assert.equal(normalized.payload.items[1].id, 'item_old')
  assert.equal(normalized.payload.items[1].item, '旧钥匙', 'existing item can be partially updated by id')
  assert.equal(normalized.payload.items[1].status, '已遗失')
  assert.ok(normalized.warnings.some(item => item.includes('不存在的角色')))
  assert.ok(normalized.warnings.some(item => item.includes('状态「bad」无效')))
  assert.ok(normalized.warnings.some(item => item.includes('未知伏笔「fs_typo」')))
  assert.throws(() => normalizeMemoryPayload({ events: ['没有摘要'] }, { characters, memory, chapter: 'ch_002' }), error => error instanceof LibraryError && /invalid-memory-output/.test(error.code))
  const prompt = buildMemoryUserPrompt({
    project: { title: '测试' }, chapter: { id: 'ch_002', title: '第二章' }, characters, finalText: '正文', finalVersion: 'v1',
    memory: { chapterSummaries: [{ chapter: 'ch_001', summary: '上一章正式摘要' }, { chapter: 'ch_002', summary: '当前章旧摘要不应进入前情' }, { chapter: 'ch_003', summary: '未来章摘要不应进入前情' }], timeline: [], foreshadowing: [], items: [], characterStates: [] },
  })
  assert.ok(prompt.includes('上一章正式摘要'))
  assert.equal(prompt.includes('当前章旧摘要不应进入前情'), false)
  assert.equal(prompt.includes('未来章摘要不应进入前情'), false)
})

test('memory proposals are rejected when based on a stale accepted version or a second candidate from the same run', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setupProject(dir, { title: '候选记忆版本门禁测试' })
    const payload = { summary: '候选摘要', characters: ['char_missing'], events: ['事件'], openConflicts: [] }
    // v1 accepted, then candidate generated from v1.
    await acceptChapterDraft(dir, pid, { chapter: chapter.id, content: '第一版验收正文。', confirmed: true })
    const stale = await proposeChapterMemory(dir, pid, { chapter: chapter.id, payload, createdBy: 'workbench', sourceRunId: 'wb_test_stale', sourceVersion: 'v1' })
    // v2 accepted -> the v1 candidate must not overwrite the newer ledger.
    const v2 = await acceptChapterDraft(dir, pid, { chapter: chapter.id, content: '第二版验收正文。', confirmed: true })
    assert.equal(v2.version, 'v2')
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: stale.id, confirmed: true }), error => error instanceof LibraryError && /proposal-stale/.test(error.code))
    assert.equal((await getMemory(dir, pid)).chapterSummaries.length, 0)

    // Duplicate generation for the same run/version is idempotent: retries return
    // the existing candidate instead of creating a second pending record.
    const first = await proposeChapterMemory(dir, pid, { chapter: chapter.id, payload: { ...payload, summary: '同run候选一' }, createdBy: 'workbench', sourceRunId: 'wb_test_dup', sourceVersion: 'v2' })
    const second = await proposeChapterMemory(dir, pid, { chapter: chapter.id, payload: { ...payload, summary: '同run候选二' }, createdBy: 'workbench', sourceRunId: 'wb_test_dup', sourceVersion: 'v2' })
    assert.equal(second.id, first.id)
    assert.equal(second.existing, true)
    assert.equal((await getMemory(dir, pid)).pendingProposals.filter(item => item.sourceRunId === 'wb_test_dup').length, 1)
    const applied = await applyMemoryProposal(dir, pid, { proposalId: first.id, confirmed: true })
    assert.equal(applied.applied, true)
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: second.id, confirmed: true }), error => error instanceof LibraryError && /proposal-applied/.test(error.code))
    const memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries.length, 1)
    assert.equal(memory.chapterSummaries[0].summary, '同run候选一')
  })
})

test('workbench enforces two revision rounds, keeps invalid reviews advisory and keeps planner as proposal only', async () => {
  await withTempDir(async dir => {
    const { project, pid, chapter } = await setupProject(dir)
    let reviews = 0
    let revisions = 0
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') {
        if (request.user.includes('修改稿')) {
          revisions += 1
          return JSON.stringify({ patches: [{ find: '雨下了一夜。', replace: revisions === 1 ? '雨下了一夜。门外有脚步声。' : '雨下了一夜。门外脚步声更近了。', reason: '缩短静态开头，保留其余正文。', issue: 1 }] })
        }
        return goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
      }
      if (request.role === 'reviewer') { reviews += 1; return reviewerJson({ score: 2, preferencesScore: 2 }) }
      return '# 策划建议\n\n只作为提案。'
    })
    // The two-round automatic revision cap still applies, but daily fast mode
    // is intentionally limited to one local revision. Use standard mode here.
    const started = await startWorkbench(dir, pid, { chapter: chapter.id, mode: 'standard' })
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
    // Invalid reviewer output is evidence only: it never blocks hard-check
    // acceptance and proofreading may still be requested on demand.
    const start2 = await startWorkbench(dir, pid, { chapter: chapter.id })
    const badInvoke = fakeInvoke(request => request.role === 'writer' ? goodDraft : '这不是 JSON，只有评价。')
    await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'write', invoke: badInvoke })
    const invalid = await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'review', invoke: badInvoke })
    assert.equal(invalid.review.valid, false)
    assert.equal(invalid.run.stage, 'review_invalid')
    assert.equal(invalid.gate.verdict, 'needs_author')
    assert.equal(acceptanceReadiness(invalid.run).ready, true, 'an invalid review JSON is not a deterministic text-damage failure')
    const proofreadOnDemand = await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'proofread', invoke: badInvoke })
    assert.equal(proofreadOnDemand.run.stage, 'proofread_ready')
    // Without author instructions, revision still needs usable review guidance.
    await assert.rejects(runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'revise', invoke: badInvoke }), error => error instanceof LibraryError && /review-required/.test(error.code))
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

test('round 4: minimal patches are exact/local, model budgets are role-specific, and modes never auto-upgrade by length', async () => {
  const source = '第一段保持不动。\n第二句需要修改，其余句子保留。\n最后一段也不动。'
  const patched = applyTextPatches(source, [{ find: '第二句需要修改', replace: '第二句已经改好', reason: '简化表达', issue: 1 }])
  assert.equal(patched.text, '第一段保持不动。\n第二句已经改好，其余句子保留。\n最后一段也不动。')
  assert.equal(patched.stats.patchCount, 1)
  assert.equal(patched.stats.preservedChars, source.length - '第二句需要修改'.length)
  assert.ok(patched.stats.preservedRatio > 0.7)
  assert.ok(patched.diff.changes.some(item => item.type === 'remove') && patched.diff.changes.some(item => item.type === 'add'))
  assert.throws(() => applyTextPatches('重复。重复。', [{ find: '重复', replace: '唯一' }]), error => error instanceof LibraryError && /不唯一/.test(error.message))
  assert.throws(() => applyTextPatches(source, [{ find: '不存在的句子', replace: 'x' }]), error => error instanceof LibraryError && /未在当前正文/.test(error.message))
  assert.throws(() => applyTextPatches(source, [{ find: '第一段保持不动。', replace: 'A' }, { find: '第一段保持不动。\n', replace: 'B' }]), error => error instanceof LibraryError && /重叠|不唯一/.test(error.message))
  assert.throws(() => applyTextPatches(source, []), error => error instanceof LibraryError && /至少一条/.test(error.message))
  assert.equal(WRITING_MODES.fast.default, true)
  assert.equal(WRITING_MODES.fast.maxRevisionRounds, 1)
  assert.equal(WRITING_MODES.standard.maxRevisionRounds, 2)
  assert.equal(WRITING_MODES.refined.maxRevisionRounds, 2)
  assert.ok(ROLE_CONFIGS.reviewer.maxTokens < ROLE_CONFIGS.writer.maxTokens)
  assert.ok(ROLE_CONFIGS.reviewer.maxTokens >= 12000, '审稿需为隐藏推理与完整 JSON 报告留足输出预算')
  assert.ok(ROLE_CONFIGS.memory.maxTokens < ROLE_CONFIGS.memory.system.length + 12000)
  assert.notEqual(ROLE_CONFIGS.memory.reasoningEffort, 'high')
  assert.notEqual(ROLE_CONFIGS.reviewer.reasoningEffort, 'high')

  await withTempDir(async dir => {
    const { pid, chapter } = await setupProject(dir, { title: '模式不按字数升级' })
    await withProjectTransaction(dir, pid, async session => {
      const plan = await session.read(`03_outline/${chapter.id}.md`)
      await session.write(`03_outline/${chapter.id}.md`, String(plan).replace('计划字数：120', '计划字数：12000'))
    }, { autoBackup: false })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    assert.equal(started.run.mode, 'fast', 'long chapter must still default to fast mode')
    assert.equal(started.run.maxRevisionRounds, 1)
    const refined = await startWorkbench(dir, pid, { chapter: chapter.id, mode: 'refined' })
    assert.equal(refined.run.mode, 'refined')
    await assert.rejects(startWorkbench(dir, pid, { chapter: chapter.id, mode: 'turbo' }), error => error instanceof LibraryError && /invalid-writing-mode/.test(error.code))
  })
})

test('round 4: fast mode triggers at most one targeted specialist only for severe voice/continuity/structure issues', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setupProject(dir, { title: '专项复核按需触发' })
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const invoke = fakeInvoke(async request => {
      if (request.role === 'writer') return draftText
      if (request.role === 'reviewer') {
        return reviewerJson({ score: 2, preferencesScore: 2, issue: { severity: 'high', dimension: '人物声线', quote: '雨下了一夜。', problem: '主要人物在对白中像同一个人。', suggestion: '保留事件，只重写受影响的对白，使措辞与回避方式符合人物卡。' } })
      }
      if (request.role === 'voiceReview') {
        return JSON.stringify({ issues: [{ severity: 'high', dimension: '人物声线', quote: '雨下了一夜。', problem: '人物语言趋同且没有人物卡的说话依据。', suggestion: '只修改受影响的对白。' }], summary: '确认声线问题。' })
      }
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const result = await runWorkbenchRole(dir, pid, { runId: started.run.id, action: 'write', invoke })
    assert.equal(result.run.stage, 'draft_ready')
    const reviewed = await runWorkbenchRole(dir, pid, { runId: started.run.id, action: 'review', invoke })
    assert.equal(reviewed.gate.verdict, 'revise')
    assert.equal(reviewed.specialists.length, 1)
    assert.equal(reviewed.specialists[0].type, 'voice')
    assert.equal(reviewed.specialists[0].valid, true)
    assert.deepEqual(reviewed.modelCalls.map(call => call.role), ['reviewer', 'voiceReview'])
    assert.equal(reviewed.run.runtime, undefined) // runtime is attached by getWorkbenchState
    const state = await getWorkbenchState(dir, pid, { chapterId: chapter.id, runId: started.run.id })
    assert.equal(state.run.runtime.callCount, 3)
    assert.equal(state.run.runtime.stage, 'reviewed')
    assert.equal(state.run.runtime.activeCall, null)
    // A subjective medium issue does not fan out into a specialist call.
    const start2 = await startWorkbench(dir, pid, { chapter: chapter.id })
    const mild = fakeInvoke(async request => {
      if (request.role === 'writer') return draftText
      if (request.role === 'reviewer') return reviewerJson({ score: 5, preferencesScore: 5, issue: { severity: 'medium', dimension: '人物声线', quote: '雨下了一夜。', problem: '对白还可以更有个性。', suggestion: '可选调整。' } })
      throw new Error('unexpected role ' + request.role)
    })
    await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'write', invoke: mild })
    const mildReview = await runWorkbenchRole(dir, pid, { runId: start2.run.id, action: 'review', invoke: mild })
    assert.equal(mildReview.specialists.length, 0)
  })
})

test('round 4: author acceptance returns before the memory model finishes and records author-edit provenance', async () => {
  await withTempDir(async dir => {
    const { pid, chapter, char } = await setupProject(dir, { title: '验收异步记忆' })
    const draftText = goodDraft.replace('her curiosity grew.', '她的好奇心增长了一些。')
    const baseInvoke = fakeInvoke(async request => {
      if (request.role === 'writer' || request.role === 'proofreader') return draftText
      if (request.role === 'reviewer') return reviewerJson({ score: 5, issue: { severity: 'low', dimension: '节奏', quote: '门外忽然传来脚步声。', problem: '收尾已达标。', suggestion: '保持。' } })
      throw new Error('unexpected role ' + request.role)
    })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke: baseInvoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke: baseInvoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke: baseInvoke })
    let releaseMemory
    const memoryGate = new Promise(resolve => { releaseMemory = resolve })
    const slowInvoke = fakeInvoke(async request => {
      if (request.role === 'memory') {
        await memoryGate
        return memoryPayloadJson(char.id)
      }
      throw new Error('unexpected role ' + request.role)
    })
    const authorText = `${draftText}\n林晚把信收进了贴身的暗袋。`
    const before = Date.now()
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: authorText, confirmed: true, invoke: slowInvoke })
    const elapsed = Date.now() - before
    assert.equal(accepted.memory.status, 'queued')
    assert.ok(elapsed < 2000, `acceptance must not wait for memory model; took ${elapsed}ms`)
    assert.equal(accepted.run.acceptance.authorEdit.changed, true)
    assert.equal(accepted.run.acceptance.authorEdit.baselineKind, 'ai-proofread')
    assert.equal(accepted.run.acceptance.authorEdit.baselineFile, 'proofread.md')
    assert.notEqual(accepted.run.acceptance.authorEdit.baselineHash, accepted.run.acceptance.authorEdit.finalHash)
    assert.equal(accepted.run.memoryGeneration.status, 'queued')
    releaseMemory()
    await waitForMemoryJobs()
    const state = await getWorkbenchState(dir, pid, { chapterId: chapter.id, runId })
    assert.equal(state.run.memoryGeneration.status, 'generated')
    assert.equal(state.run.modelCalls.at(-1).role, 'memory')
    assert.ok((await getMemory(dir, pid)).pendingProposals.length === 1)
  })
})

test('round 4: failed role calls persist lastError and clear the active-call marker', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setupProject(dir, { title: '错误可追溯' })
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const failing = fakeInvoke(async () => { throw new Error('deterministic upstream failure') })
    await assert.rejects(runWorkbenchRole(dir, pid, { runId: started.run.id, action: 'write', invoke: failing }), /deterministic upstream failure/)
    const state = await getWorkbenchState(dir, pid, { chapterId: chapter.id, runId: started.run.id })
    assert.equal(state.run.activeCall, null)
    assert.equal(state.run.runtime.lastError.role, 'writer')
    assert.match(state.run.runtime.lastError.message, /deterministic upstream failure/)
    assert.equal(state.run.stage, 'context_ready')
  })
})
