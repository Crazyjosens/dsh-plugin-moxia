import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { detectAiTone } from '../analytics-core.js'
import { computeQualityGate } from '../review-core.js'
import { getDetectorSettings, saveDetectorSettings } from '../style-core.js'
import { getWorkbenchState, runWorkbenchRole, startWorkbench } from '../workbench-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-p1-3-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function setupProject(dir, title = '白名单测试书') {
  const project = await createProject(dir, { title, genre: '古言' })
  await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
  await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不能凭空产生。' })
  const volume = await saveVolume(dir, project.id, { title: '第一卷', start_chapter: 1, end_chapter: 5, goal: '测试' })
  const chapter = await saveChapterPlan(dir, project.id, {
    title: '白名单章', volume: volume.id, planned_words: 100, goal: '找到信', pov: '林晚',
    conflict: '是否拆信', plot: '读信', hook: '脚步逼近',
  })
  return { pid: project.id, project, chapterId: chapter.chapter.id }
}

const findingFor = (result, ruleId) => (result.findings || []).find(item => item.ruleId === ruleId)

test('P1-3 literal whitelist suppresses only matching style hits; rule binding and hard errors stay intact', () => {
  const text = '他嘴角勾起一抹笑。\n她嘴角勾起一抹泪。\n他眼中闪过一丝光。\n她眼中闪过一丝痛。'
  assert.equal(findingFor(detectAiTone(text), 'cliche-lexicon').count, 4)

  const whitelisted = detectAiTone(text, {
    whitelist: [{ text: '嘴角勾起一抹' }], thresholds: { 'cliche-lexicon': 2 },
  })
  const finding = findingFor(whitelisted, 'cliche-lexicon')
  assert.ok(finding)
  assert.equal(finding.count, 2)
  assert.deepEqual(finding.locations.map(item => item.quote), ['眼中闪过一丝', '眼中闪过一丝'])
  assert.equal(whitelisted.whitelist.entries, 1)
  assert.equal(whitelisted.whitelist.matchedEntries, 1)
  assert.equal(whitelisted.whitelist.spans, 2)

  // Binding the literal to a different rule must not suppress this rule.
  const otherRule = detectAiTone(text, {
    whitelist: [{ text: '嘴角勾起一抹', ruleId: 'some-other-rule' }], thresholds: { 'cliche-lexicon': 2 },
  })
  assert.equal(findingFor(otherRule, 'cliche-lexicon').count, 4)
  const wildcardRule = detectAiTone(text, {
    whitelist: [{ text: '嘴角勾起一抹', ruleId: '*' }], thresholds: { 'cliche-lexicon': 2 },
  })
  assert.equal(findingFor(wildcardRule, 'cliche-lexicon').count, 2)

  // Whole-sentence literals work too, and plain strings are accepted as literals.
  const wholeSentence = detectAiTone(text, {
    whitelist: ['他嘴角勾起一抹笑。'], thresholds: { 'cliche-lexicon': 2 },
  })
  assert.equal(findingFor(wholeSentence, 'cliche-lexicon').count, 3)

  // Hard errors (placeholder leak) are never exempted by the style whitelist.
  const withHardError = detectAiTone(`此处待补。\n${text}`, { whitelist: [{ text: '此处待补' }] })
  assert.ok(findingFor(withHardError, 'placeholder-leak'))
  assert.equal(findingFor(withHardError, 'cliche-lexicon').count, 4)
})

test('P1-3 saved whitelist is per-book, audited, reversible, and filters local findings before the quality gate', async () => {
  await withTempDir(async dir => {
    const { pid } = await setupProject(dir, '甲书')
    const other = await createProject(dir, { title: '乙书', genre: '古言' })
    const text = '他嘴角勾起一抹笑。\n她嘴角勾起一抹泪。\n他眼中闪过一丝光。\n她眼中闪过一丝痛。\n他冷哼一声。'

    const firstSave = await saveDetectorSettings(dir, pid, { whitelist: ['嘴角勾起一抹'] })
    assert.equal(firstSave.whitelist.length, 1)
    assert.ok(firstSave.whitelist[0].id.startsWith('wl_'))
    assert.equal(firstSave.whitelist[0].text, '嘴角勾起一抹')
    assert.equal(firstSave.whitelist[0].ruleId, '')
    assert.equal(firstSave.whitelist[0].createdBy, 'author')
    assert.ok(firstSave.whitelist[0].createdAt)
    assert.deepEqual(firstSave.whitelistHistory.map(item => item.action), ['add'])

    const enabled = await saveDetectorSettings(dir, pid, {
      whitelist: [
        ...firstSave.whitelist,
        { text: '眼中闪过一丝', ruleId: 'cliche-lexicon', reason: '角色固定口癖' },
      ],
    })
    assert.equal(enabled.whitelist.length, 2)
    assert.equal(enabled.whitelistHistory.length, 2)
    assert.deepEqual(enabled.whitelistHistory.map(item => item.action), ['add', 'add'])
    assert.equal(enabled.whitelistHistory[1].reason, '角色固定口癖')
    assert.equal(findingFor(detectAiTone(text, enabled), 'cliche-lexicon'), undefined)

    // Same saved settings entering the quality gate filter local findings.
    const gated = computeQualityGate({ text, review: { valid: false }, detectorOptions: enabled })
    assert.equal(findingFor(gated.localDetection, 'cliche-lexicon'), undefined)
    assert.ok(gated.localDetection.whitelist.matchedEntries >= 2)
    const ungated = computeQualityGate({ text, review: { valid: false }, detectorOptions: { genre: '古言' } })
    assert.ok(findingFor(ungated.localDetection, 'cliche-lexicon'))

    // Another book never inherits this whitelist.
    const otherSettings = await getDetectorSettings(dir, other.id)
    assert.equal(otherSettings.whitelist.length, 0)
    assert.equal(otherSettings.whitelistHistory.length, 0)
    assert.ok(findingFor(detectAiTone(text, otherSettings), 'cliche-lexicon'))

    const cleared = await saveDetectorSettings(dir, pid, { whitelist: [] })
    assert.equal(cleared.whitelist.length, 0)
    assert.ok(cleared.whitelistHistory.some(item => item.action === 'clear' && item.count === 2))
    assert.ok(cleared.whitelistHistory.some(item => item.action === 'remove'))
    assert.equal(findingFor(detectAiTone(text, cleared), 'cliche-lexicon').count, 5)
  })
})

test('P1-3 workbench review reads saved whitelist before prompt evidence and quality gate, and restores after clearing', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId } = await setupProject(dir, '工作台白名单书')
    const started = await startWorkbench(dir, pid, { chapter: chapterId, mode: 'fast' })
    const runId = started.run.id
    const draftText = '他嘴角勾起一抹笑。她眼中闪过一丝光。他心头一震。她呼吸一滞。他冷哼一声。'
    const invoke = async request => {
      captured.push(request)
      if (request.role === 'writer') return { text: draftText, meta: { provider: 'fake', model: 'fake', finish: { kind: 'stop' } } }
      return { text: '{}', meta: { provider: 'fake', model: 'fake', finish: { kind: 'stop' } } }
    }
    const captured = []
    const written = await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    assert.equal(written.run.stage, 'draft_ready')

    // Review without a whitelist: the cliché finding is shown in prompt and gate.
    const reviewCalls = captured.length
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    const beforePrompts = captured.slice(reviewCalls).map(item => item.user)
    assert.ok(beforePrompts.some(prompt => prompt.includes('高频套话与陈词表达')))
    const beforeState = await getWorkbenchState(dir, pid, { runId })
    assert.ok(findingFor(beforeState.run.gate.localDetection, 'cliche-lexicon'))

    await saveDetectorSettings(dir, pid, {
      whitelist: ['嘴角勾起一抹', '眼中闪过一丝', '心头一震', '呼吸一滞'],
    })
    const callsBeforeWhitelistedReview = captured.length
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    const whitelistedPrompts = captured.slice(callsBeforeWhitelistedReview).map(item => item.user)
    assert.ok(whitelistedPrompts.length >= 1)
    assert.ok(whitelistedPrompts.every(prompt => !prompt.includes('高频套话与陈词表达')))
    const whitelistedState = await getWorkbenchState(dir, pid, { runId })
    assert.equal(findingFor(whitelistedState.run.gate.localDetection, 'cliche-lexicon'), undefined)
    assert.equal(whitelistedState.run.gate.localDetection.whitelist.matchedEntries, 4)

    // Clearing restores the hint in the next review.
    await saveDetectorSettings(dir, pid, { whitelist: [] })
    const callsBeforeRestoredReview = captured.length
    await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    const restoredPrompts = captured.slice(callsBeforeRestoredReview).map(item => item.user)
    assert.ok(restoredPrompts.some(prompt => prompt.includes('高频套话与陈词表达')))
    const restoredState = await getWorkbenchState(dir, pid, { runId })
    assert.ok(findingFor(restoredState.run.gate.localDetection, 'cliche-lexicon'))
  })
})
