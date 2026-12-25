import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LibraryError } from '../core.js'
import { invokeStructuredModel } from '../model-bridge.js'
import {
  createChapterRevisionRef,
  normalizeStrictChapterCheckInput,
  parseStrictChapterCheckOutput,
} from '../review-core.js'
import {
  getStrictChapterCheckTarget,
  listReviewReports,
  runStrictChapterCheck,
} from '../audit-core.js'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { getChapterDraft, saveChapterDraft, saveChapterPlan } from '../project-outline.js'
import { updateCharacterState, upsertItem } from '../project-memory.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-5-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function codePointIndex(text, quote) {
  const at = String(text).indexOf(quote)
  assert.ok(at >= 0, 'quote must exist in fixture text')
  return Array.from(String(text).slice(0, at)).length
}

async function seedProject(dir) {
  const project = await createProject(dir, { title: '严格检查测试', genre: '古言' })
  const pid = project.id
  const chen = await saveCharacter(dir, pid, { name: '陈默', fields: { identity: '账房先生' } })
  const su = await saveCharacter(dir, pid, { name: '苏晴', fields: { identity: '掌柜' } })
  await updateCharacterState(dir, pid, {
    character: chen.id, location: '码头', condition: '轻伤', relationships: '与苏晴互相试探',
    possessions: '旧钥匙', chapter: 'ch_001', reason: '测试初始状态',
  })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。' })
  await saveWorldSection(dir, pid, { title: '地理与地点', content: '码头位于城南。' })
  const item = await upsertItem(dir, pid, {
    item: '旧钥匙', owner: '陈默', location: '码头', status: '持有', chapter: 'ch_001',
  })
  await saveChapterPlan(dir, pid, { id: 'ch_001', title: '码头交接', goal: '陈默交还钥匙' })
  const text = '陈默攥着旧钥匙。😀“这不是你的东西。”苏晴说。'
  await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: text })
  const draft = await getChapterDraft(dir, pid, 'ch_001', 'v1')
  return { pid, chen, su, item, text: draft.content }
}

test('P2-5 pure: strict output only allows issues+suggestion, exact Unicode code-point quote and no model identity', async () => {
  const text = '陈默攥着旧钥匙。😀“这不是你的东西。”苏晴说。'
  const quote = '“这不是你的东西。”'
  const start = codePointIndex(text, quote)
  const validText = JSON.stringify({ issues: ['陈默不该持有钥匙'], suggestion: { value: '重伤', start, quote } })
  const valid = parseStrictChapterCheckOutput(validText, { content: text })
  assert.equal(valid.valid, true)
  assert.deepEqual(valid.suggestion, { value: '重伤', start, quote })

  const utf16Start = String(text).indexOf(quote)
  assert.notEqual(utf16Start, start, 'fixture must have an emoji so UTF-16 index differs from code-point index')
  const wrongStart = parseStrictChapterCheckOutput(JSON.stringify({ issues: [], suggestion: { value: '重伤', start: utf16Start, quote } }), { content: text })
  assert.equal(wrongStart.valid, false)
  assert.equal(wrongStart.suggestion, null)
  assert.ok(wrongStart.errors.some(error => /Unicode 码点/.test(error)))

  const extraTop = parseStrictChapterCheckOutput(JSON.stringify({ issues: [], suggestion: null, chapter_id: 'ch_001' }), { content: text })
  assert.equal(extraTop.valid, false)
  assert.ok(extraTop.errors.some(error => /不允许字段：chapter_id/.test(error)))

  const extraSuggestion = parseStrictChapterCheckOutput(JSON.stringify({ issues: [], suggestion: { value: 'x', start: 0, quote: '陈默', field: '状态' } }), { content: text })
  assert.equal(extraSuggestion.valid, false)
  assert.ok(extraSuggestion.errors.some(error => /suggestion 不允许字段：field/.test(error)))

  const missingSuggestion = parseStrictChapterCheckOutput(JSON.stringify({ issues: [] }), { content: text })
  assert.equal(missingSuggestion.valid, false)
  assert.equal(missingSuggestion.suggestion, null)

  const noSuggestion = parseStrictChapterCheckOutput(JSON.stringify({ issues: ['无可靠变化'], suggestion: null }), { content: text })
  assert.equal(noSuggestion.valid, true)
  assert.equal(noSuggestion.suggestion, null)

  const badQuote = parseStrictChapterCheckOutput(JSON.stringify({ issues: [], suggestion: { value: 'x', start: 0, quote: '正文没有这句' } }), { content: text })
  assert.equal(badQuote.valid, false)
  assert.equal(badQuote.suggestion, null)

  const baseInput = {
    source: { chapter_id: 'ch_001', revision_id: 'rev_12345678', version: 'v1', content_hash: 'a'.repeat(64) },
    target: { kind: 'world_rules', rules: [{ section: '硬性规则', expected_version: 'v1' }, { section: '地理与地点', expected_version: 'v2' }] },
  }
  assert.equal(normalizeStrictChapterCheckInput(baseInput).target.rules.length, 2)
  assert.throws(() => normalizeStrictChapterCheckInput({ ...baseInput, target: { kind: 'world_rules', rules: [{ section: '硬性规则', expected_version: 'v1' }, { section: '硬性规则', expected_version: 'v1' }] } }), error => error instanceof LibraryError && error.code === 'invalid-strict-check')
  assert.throws(() => normalizeStrictChapterCheckInput({ ...baseInput, target: { kind: 'world_rules', rules: Array.from({ length: 6 }, (_, index) => ({ section: `规则${index}`, expected_version: 'v1' })) } }), error => error instanceof LibraryError && error.code === 'invalid-strict-check')
  assert.throws(() => normalizeStrictChapterCheckInput({ ...baseInput, source: { ...baseInput.source, content_hash: 'not-a-hash' } }), error => error instanceof LibraryError && error.code === 'invalid-strict-check')
  assert.throws(() => normalizeStrictChapterCheckInput({ ...baseInput, target: { kind: 'item_owner', item_id: 'item_1', from_character_id: 'char_a', to_character_id: 'char_a' }, expected_version: 'v1' }), error => error instanceof LibraryError && error.code === 'invalid-strict-check')

  const calls = []
  const result = await invokeStructuredModel(async request => {
    calls.push(request)
    return { text: calls.length === 1 ? '{"issues":[],"suggestion":null,"chapter_id":"ch_001"}' : '{"issues":[],"suggestion":null}', meta: {} }
  }, { user: '固定输入', system: '固定契约' }, { parse: textValue => parseStrictChapterCheckOutput(textValue, { content: text }) })
  assert.equal(result.valid, true)
  assert.equal(calls.length, 2)
  assert.match(calls[1].user, /系统校验反馈/)
  assert.match(calls[1].user, /chapter_id/)
})

test('P2-5 target snapshots: character state, relationship, item A→B and 1–5 world rules are read with server versions', async () => {
  await withTempDir(async dir => {
    const { pid, chen, su, item } = await seedProject(dir)
    const state = await getStrictChapterCheckTarget(dir, pid, { kind: 'character_state', character_id: chen.id, field: 'condition' })
    assert.equal(state.snapshot.value, '轻伤')
    assert.match(state.version, /^[0-9a-f]{64}$/)
    const relation = await getStrictChapterCheckTarget(dir, pid, { kind: 'relationship', character_id: chen.id, other_character_id: su.id })
    assert.equal(relation.snapshot.value, '与苏晴互相试探')
    assert.equal(relation.snapshot.other_character_name, '苏晴')
    const owner = await getStrictChapterCheckTarget(dir, pid, { kind: 'item_owner', item_id: item.id, from_character_id: chen.id, to_character_id: su.id })
    assert.equal(owner.snapshot.current_owner, '陈默')
    const rules = await getStrictChapterCheckTarget(dir, pid, { kind: 'world_rules', rules: [{ section: '硬性规则' }, { section: '地理与地点' }] })
    assert.equal(Object.keys(rules.versions).length, 2)
    assert.match(rules.versions['硬性规则'], /^[0-9a-f]{64}$/)
    await assert.rejects(getStrictChapterCheckTarget(dir, pid, { kind: 'world_rules', rules: [] }), error => error instanceof LibraryError && error.code === 'invalid-strict-check')
  })
})

test('P2-5 integration: strict check verifies revision/entity versions, retries invalid contract once and fills identity server-side', async () => {
  await withTempDir(async dir => {
    const { pid, chen, su, item, text } = await seedProject(dir)
    const source = createChapterRevisionRef({ chapterId: 'ch_001', version: 'v1', content: text })
    const target = { kind: 'character_state', character_id: chen.id, field: 'condition' }
    const targetInfo = await getStrictChapterCheckTarget(dir, pid, target)
    const quote = '“这不是你的东西。”'
    const start = codePointIndex(text, quote)
    const calls = []
    const invoke = async request => {
      calls.push(request)
      if (calls.length === 1) return { text: JSON.stringify({ issues: [], suggestion: null, chapter_id: 'ch_001' }), meta: { provider: 'fake', model: 'fake' } }
      return { text: JSON.stringify({ issues: ['伤势描述与当前状态不符'], suggestion: { value: '重伤', start, quote } }), meta: { provider: 'fake', model: 'fake' } }
    }
    const stateBefore = await readFile(join(dir, '严格检查测试', '04_state', 'characters_state.md'), 'utf8')
    const result = await runStrictChapterCheck(dir, pid, { source, target, expected_version: targetInfo.version, invoke })
    assert.equal(result.valid, true)
    assert.deepEqual(result.issues, ['伤势描述与当前状态不符'])
    assert.equal(result.suggestion.value, '重伤')
    assert.equal(result.suggestion.start, start)
    assert.equal(result.suggestion.quote, quote)
    assert.equal(result.suggestion.chapter_id, 'ch_001')
    assert.equal(result.suggestion.revision_id, source.revision_id)
    assert.equal(result.suggestion.version, 'v1')
    assert.equal(result.suggestion.content_hash, source.content_hash)
    assert.equal(result.suggestion.target_kind, 'character_state')
    assert.equal(result.suggestion.target_id, chen.id)
    assert.equal(result.suggestion.field, 'condition')
    assert.equal(calls.length, 2)
    assert.match(calls[1].user, /系统校验反馈/)
    assert.equal(await readFile(join(dir, '严格检查测试', '04_state', 'characters_state.md'), 'utf8'), stateBefore, 'strict check must not modify canon')
    const reports = await listReviewReports(dir, pid)
    assert.ok(reports.some(report => report.id === result.id && report.type === 'strict-chapter-check' && report.valid === true))

    const badInvoke = async () => ({ text: JSON.stringify({ issues: [], suggestion: { value: '重伤', start: 0, quote: '不存在的引文' } }), meta: {} })
    const invalid = await runStrictChapterCheck(dir, pid, { source, target, expected_version: targetInfo.version, invoke: badInvoke })
    assert.equal(invalid.valid, false)
    assert.equal(invalid.suggestion, null)
    assert.equal(invalid.issues.length, 0)

    let called = false
    await assert.rejects(runStrictChapterCheck(dir, pid, { source, target, expected_version: 'stale-version', invoke: async () => { called = true; return { text: '{}' } } }), error => error instanceof LibraryError && error.code === 'expected-version-mismatch')
    assert.equal(called, false, 'stale entity version must fail before any model call')
    await assert.rejects(runStrictChapterCheck(dir, pid, { source: { ...source, content_hash: 'b'.repeat(64) }, target, expected_version: targetInfo.version, invoke: badInvoke }), error => error instanceof LibraryError && error.code === 'stale-revision')

    // The same strict entry also handles relationship, item transfer and world rules.
    const ruleTargets = [
      { kind: 'relationship', character_id: chen.id, other_character_id: su.id },
      { kind: 'item_owner', item_id: item.id, from_character_id: chen.id, to_character_id: su.id },
    ]
    for (const nextTarget of ruleTargets) {
      const info = await getStrictChapterCheckTarget(dir, pid, nextTarget)
      const checked = await runStrictChapterCheck(dir, pid, {
        source, target: nextTarget, expected_version: info.version,
        invoke: async () => ({ text: '{"issues":["需要作者核对"],"suggestion":null}', meta: {} }),
      })
      assert.equal(checked.valid, true)
      assert.equal(checked.suggestion, null)
    }
    const world = await getStrictChapterCheckTarget(dir, pid, { kind: 'world_rules', rules: [{ section: '硬性规则' }, { section: '地理与地点' }] })
    const worldTarget = {
      kind: 'world_rules',
      rules: Object.entries(world.versions).map(([section, expected_version]) => ({ section, expected_version })),
    }
    const worldChecked = await runStrictChapterCheck(dir, pid, {
      source, target: worldTarget,
      invoke: async () => ({ text: '{"issues":["可能触犯硬性规则"],"suggestion":null}', meta: {} }),
    })
    assert.equal(worldChecked.valid, true)
    assert.equal(worldChecked.issues[0], '可能触犯硬性规则')
  })
})
