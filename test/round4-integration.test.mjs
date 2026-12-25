import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply as applyHost } from '../index.js'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { upsertForeshadowing } from '../project-memory.js'
import { getWorkbenchState, runPlanner, runWorkbenchRole, startWorkbench, waitForMemoryJobs, acceptWorkbench } from '../workbench-core.js'
import { assembleWritingContext } from '../recommend-core.js'
import { detectAiTone } from '../analytics-core.js'
import { getStyleProfile } from '../style-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-round4-test-'))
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
  const call = async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
  return async (endpoint, payload = {}) => {
    const result = await call(endpoint, payload)
    assert.equal(result.ok, true, `${endpoint} failed: ${result.error?.code || ''} ${result.error?.message || ''}`)
    return result.value
  }
}

function reviewerPass() {
  const item = textValue => ({ score: 5, evidence: textValue, comment: '达标' })
  return JSON.stringify({
    rubric: {
      motivation: item('林晚想读懂来信。'), informationGain: item('朱砂印记首次出现。'), sceneGoal: item('读信并发现门外动静。'),
      foreshadowing: item('fs_letter 被提及。'), endingHook: item('门外脚步声逼近。'), aiTone: item('短句朴素。'),
    },
    preferencesScore: 5, preferenceIssues: [], issues: [], strengths: ['短句适合手机阅读。'], summary: '结构完整，可进入校对。',
    deepDiagnostics: {},
  })
}

const sourceText = '雨下了一夜。林晚捡起那封带朱砂印记的信。她拆开信，纸上只写着今夜子时藏书阁见。门外忽然传来脚步声。'
const voiceField = '句尾偶尔带“罢了”，紧张时会改口称对方“先生”，不会用网络流行语。'

async function setup(dir) {
  const project = await createProject(dir, { name: '第四轮原创测试', title: '雨夜来信', genre: '古言' })
  const pid = project.id
  await saveCharacter(dir, pid, {
    name: '林晚',
    fields: {
      identity: '书院学生', personality: '谨慎但好奇', speechHabits: voiceField,
      speechVocabulary: '偏好书面短句，少用语气词', speechUnderPressure: '紧张时句子变短，会先确认门闩',
      speechByRelationship: '对先生敬称，对同窗直呼名字', speechFormality: '公开场合克制，私下会自嘲',
      speechForbidden: '不会说现代网络流行语', subtext: '嘴上说“不必麻烦”，其实在等人坚持', neverDoes: '不背叛同伴',
    },
  })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。所有来信必须有可追踪的印记。' })
  const vol = await saveVolume(dir, pid, { title: '第一卷 风起', start_chapter: 1, end_chapter: 20, goal: '从日常进入谜团', conflictEscalation: '好奇到被试探', volumeEnd: '寄信人就在书院中' })
  const ch = await saveChapterPlan(dir, pid, { title: '雨夜来信', volume: vol.id, planned_words: 120, goal: '林晚发现匿名来信', pov: '林晚', conflict: '是否拆信', hook: '门外脚步声', foreshadowing: 'fs_letter' })
  await upsertForeshadowing(dir, pid, { id: 'fs_letter', title: '朱砂印记', content: '来信上的朱砂印记代表旧皇室', 埋设章: 'ch_001', 计划回收章: 'ch_005', 状态: '待埋设', 重要程度: '高' })
  return { project, pid, chapter: ch.chapter }
}

test('round 4 integration: style profile persists, enters relevant context, reuses cache and invalidates on canon edit', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setup(dir)
    const rpc = await rpcHarness(dir)
    const sample = `${sourceText}\n她用指腹压了压信封上的朱砂，没有立刻出声。`
    const generated = await rpc('styleProfileGenerate', {
      projectId: pid, force: true,
      samples: [{ title: '作者原创样稿', origin: 'author', rightsConfirmed: true, text: sample }],
    })
    assert.equal(generated.reused, false)
    assert.ok(generated.profile.revision >= 1)
    assert.ok(generated.profile.objective.sentenceLength.median > 0)
    assert.ok(generated.profile.objective.renweiFingerprint?.metrics, 'Renwei fingerprint is integrated into objective archive')
    assert.equal(generated.profile.objective.sourceText, undefined, 'profile must not copy raw sample text')
    const profileRaw = await readFile(join(dir, '第四轮原创测试', '.novel', 'style', 'profile.json'), 'utf8')
    assert.match(profileRaw, /"sentenceLength"/)
    assert.equal(profileRaw.includes('她用指腹压了压信封'), false)

    const reused = await rpc('styleProfileGenerate', {
      projectId: pid,
      samples: [{ title: '作者原创样稿', origin: 'author', rightsConfirmed: true, text: sample }],
    })
    assert.equal(reused.reused, true)
    assert.equal(reused.profile.revision, generated.profile.revision)

    await assert.rejects(
      () => rpc('styleProfileGenerate', { projectId: pid, force: true, samples: [{ title: '无授权参考', origin: 'reference', rightsConfirmed: false, text: '一段参考文字，只用于测试。' }] }),
      error => /rights-not-confirmed|使用权|授权/.test(String(error?.message || error)),
    )

    const savedSubjective = await rpc('styleSubjectiveSave', { projectId: pid, likes: ['动作具体，少解释'], dislikes: ['堆砌四字词'], perspective: '第三人称限知，主要贴林晚', notes: '幽默靠人物错位' })
    assert.ok(savedSubjective.profile.subjective.likes.includes('动作具体，少解释'))
    const center = await rpc('styleCenterGet', { projectId: pid })
    assert.equal(center.profile.subjective.perspective, '第三人称限知，主要贴林晚')
    const voice = center.voices.find(item => item.name === '林晚')
    assert.ok(voice.fields['语言习惯'].includes('罢了'))
    assert.ok(voice.fields['激动/紧张/愤怒时变化'].includes('门闩'))

    const first = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.match(first.text, /文风档案/)
    assert.match(first.text, /动作具体，少解释/)
    assert.ok(first.text.includes(voiceField), 'involved character voice fields enter the chapter context')
    assert.equal(first.cache.sharedHit, false)
    const second = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.equal(second.cache.sharedHit, true, 'project-wide context is reused for the next chapter run')
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。所有来信必须有可追踪的印记。新增：不可跨夜伪造。', locked: true, confirmLocked: true })
    const third = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.equal(third.cache.sharedHit, false, 'canon change invalidates the shared context cache')
    assert.match(third.text, /不可跨夜伪造/)
  })
})

test('round 4 integration: author edit candidates stay pending until confirmed; profile/context follow active/disabled state', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setup(dir)
    const rpc = await rpcHarness(dir)
    const aiText = `${sourceText}\n她不由得心头一紧，嘴角勾起一抹苦笑。她非常清楚，这一切仿佛都在命运的齿轮之中。`
    const authorText = `${sourceText}\n她捏紧信封，转身去栓门。`
    let mode = 'ai'
    const invoke = async request => {
      let text
      if (request.role === 'writer') text = mode === 'ai' ? aiText : authorText
      else if (request.role === 'reviewer') text = reviewerPass()
      else if (request.role === 'proofreader') text = mode === 'ai' ? aiText : authorText
      else throw new Error('unexpected role ' + request.role)
      return { text, meta: { provider: 'fake', model: 'fake-model', usage: { inputTokens: 10, outputTokens: 20 }, finish: { kind: 'stop' } } }
    }
    const started = await startWorkbench(dir, pid, { chapter: chapter.id })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    await runWorkbenchRole(dir, pid, { runId, action: 'proofread', invoke })
    const accepted = await acceptWorkbench(dir, pid, { runId, finalText: authorText, confirmed: true })
    assert.equal(accepted.run.acceptance.authorEdit.changed, true)
    assert.equal(accepted.run.acceptance.authorEdit.baselineKind, 'ai-proofread')

    const centerBefore = await rpc('styleCenterGet', { projectId: pid })
    assert.equal(centerBefore.editCandidates.length, 1)
    assert.equal(centerBefore.editCandidates[0].runId, runId)
    const learned = await rpc('styleEditLearn', { projectId: pid, runId })
    assert.ok(learned.added >= 1, `expected at least one candidate from clear deletions/rewrites, got ${JSON.stringify(learned)}`)
    const pending = learned.candidates[0]
    assert.equal(pending.status, 'pending')
    assert.equal(pending.source, 'author-edit')
    const afterLearn = await rpc('styleCenterGet', { projectId: pid })
    const pendingRule = afterLearn.rules.find(rule => rule.id === pending.id)
    assert.equal(pendingRule.status, 'pending')
    const ctxBefore = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.equal(ctxBefore.text.includes(pending.text), false, 'pending candidate must never enter writing context')

    await assert.rejects(() => rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'enable' }), /确认|confirmation|待确认/)
    const confirmed = await rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'confirm' })
    assert.equal(confirmed.preference.status, 'active')
    const profileAfter = await rpc('styleProfileGet', { projectId: pid })
    assert.ok(profileAfter.profile.subjective.confirmedPreferenceIds.includes(pending.id), 'confirm writes the preference into the formal style profile')
    const ctxActive = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.ok(ctxActive.text.includes(pending.text), 'active confirmed preference enters context')

    await assert.rejects(() => rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'edit', confidence: 'extreme' }), /confidence|置信度/)
    const promoted = await rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'edit', text: '删去解释性套话，改用具体动作承载情绪。', category: '叙事', confidence: 'high' })
    assert.equal(promoted.preference.confidence, 'high', 'styleRuleAction edit passes confidence through for lifecycle promotion')
    const ctxEdited = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.ok(ctxEdited.text.includes('删去解释性套话，改用具体动作承载情绪。'))
    assert.equal(ctxEdited.text.includes(pending.text), false)

    await rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'disable' })
    const ctxDisabled = await rpc('writingContext', { projectId: pid, chapter: chapter.id, maxChars: 12000, writeLog: false })
    assert.equal(ctxDisabled.text.includes('删去解释性套话，改用具体动作承载情绪。'), false, 'disabled preference leaves context')
    const undo = await rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'undo' })
    assert.equal(undo.preference.status, 'active')
    assert.equal(undo.preference.text, '删去解释性套话，改用具体动作承载情绪。', 'undo restores the snapshot before the last status change')
    await rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'revoke' })
    await assert.rejects(() => rpc('styleRuleAction', { projectId: pid, id: pending.id, scope: 'project', action: 'confirm' }), /撤销|revoked/)
  })
})

test('round 4 integration: drift and detector settings RPCs are advisory/local; planner batch is a proposal only', async () => {
  await withTempDir(async dir => {
    const { pid, chapter } = await setup(dir)
    const rpc = await rpcHarness(dir)
    const before = await rpc('styleDriftCheck', { projectId: pid, chapter: chapter.id })
    assert.equal(before.available, false)
    const generated = await rpc('styleProfileGenerate', {
      projectId: pid, force: true,
      samples: [{ title: '作者样稿', origin: 'author', rightsConfirmed: true, text: `${sourceText}\n${sourceText}\n她把手拢在袖中，等门外的脚步走远。` }],
    })
    assert.ok(generated.profile)
    const detector = await rpc('styleDetectorSave', { projectId: pid, settings: { genre: '古言', disabledRules: ['repeated-sentence'], customRules: [] } })
    assert.equal(detector.settings.genre, '古言')
    assert.deepEqual(detector.settings.disabledRules, ['repeated-sentence'])
    const center = await rpc('styleCenterGet', { projectId: pid })
    assert.equal(center.detectorSettings.genre, '古言')
    const longDraft = Array.from({ length: 12 }, (_, index) => `${sourceText}第${index + 1}次，她把手拢在袖中，等门外的脚步走远。`).join('\n')
    const draftSaved = await rpc('draftSave', { projectId: pid, chapter: chapter.id, content: longDraft })
    assert.equal(draftSaved.version, 'v1')
    const drift = await rpc('styleDriftCheck', { projectId: pid, chapter: chapter.id, version: 'v1' })
    assert.equal(drift.available, true)
    assert.equal(drift.advisory, undefined) // disclaimer/finding evidence fields are present instead
    assert.ok(Array.isArray(drift.findings))
    assert.ok(drift.renweiFingerprint?.metrics, 'Renwei fingerprint supplements drift evidence')
    assert.match(drift.disclaimer, /不自动|不阻断|审稿证据|不.*门禁/)

    const beforeBook = await readFile(join(dir, '第四轮原创测试', '03_outline', 'book.md'), 'utf8')
    const planned = await runPlanner(dir, pid, {
      type: 'batch', instructions: '一次给出连续三章规划',
      invoke: async () => ({ text: '# 多章共用策划提案\n\n- 第一章：发现来信\n- 第二章：查印记\n- 第三章：被试探', meta: { provider: 'fake', model: 'fake-model' } }),
    })
    assert.match(planned.path, /^\.novel\/proposals\/plan_/)
    assert.equal(await readFile(join(dir, '第四轮原创测试', '03_outline', 'book.md'), 'utf8'), beforeBook)
  })
})

test('round 4 integration: detectAiTone uses Renwei only as supplementary evidence, never as a gate verdict or AI index', () => {
  const detection = detectAiTone('雨下了一夜。空气仿佛凝固。命运的齿轮开始转动。', { genre: '古言' })
  assert.equal(detection.renwei.available, true)
  assert.ok(detection.renwei.findings.length >= 1)
  assert.ok(detection.renwei.findings.every(item => item.kind === 'advisory'))
  assert.equal(detection.findings.some(item => String(item.ruleId).startsWith('renwei:')), false)
  assert.equal('index' in detection.renwei, false)
  assert.equal('grade' in detection.renwei, false)
  assert.equal(Object.values(detection.renwei.rawCounts || {}).some(value => typeof value === 'string' && /AI 腔/.test(value)), false)
})
