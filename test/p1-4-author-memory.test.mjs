import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { assembleWritingContext } from '../recommend-core.js'
import {
  GLOBAL_STYLE_PREFERENCES_REL, STYLE_PREFERENCES_REL,
  forgetAuthorPreference, listAuthorPreferences, replaceAuthorPreference,
  setAuthorPreferenceStatus, undoAuthorPreference,
} from '../style-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-p1-4-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function setup(dir) {
  const project = await createProject(dir, { title: '作者记忆测试书', genre: '古言' })
  const pid = project.id
  await saveCharacter(dir, pid, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不能凭空产生。' })
  const volume = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 5, goal: '测试' })
  const chapter = await saveChapterPlan(dir, pid, {
    title: '记忆章', volume: volume.id, planned_words: 100, goal: '找到信', pov: '林晚',
    conflict: '是否拆信', plot: '读信', hook: '脚步逼近',
  })
  const prefsPath = join(dir, project.directory, ...STYLE_PREFERENCES_REL.split('/'))
  await mkdir(join(prefsPath, '..'), { recursive: true })
  const now = new Date().toISOString()
  const preference = (id, text) => ({
    id, text, category: 'dialogue', scope: 'project', status: 'active', source: 'author-confirmed',
    confidence: 'high', evidence: [{ before: '旧句', after: '新句', note: '作者手改证据' }],
    createdAt: now, updatedAt: now, confirmedAt: now, revision: 2,
    history: [{ action: 'confirm', at: now, revision: 1, status: 'pending', text, scope: 'project', confidence: 'low' }],
  })
  await writeFile(prefsPath, JSON.stringify({
    formatVersion: 1, revision: 3, updatedAt: now,
    preferences: [
      preference('pref_old', '通篇少用感叹号。'),
      preference('pref_two', '对白一律不写提示语。'),
    ],
  }, null, 2) + '\n', 'utf8')
  return { pid, project, chapterId: chapter.chapter.id, prefsPath }
}

test('P1-4 forget: author-confirmed, excluded from retrieval, history/evidence retained for audit', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId, prefsPath } = await setup(dir)
    const before = await assembleWritingContext(dir, pid, { chapter: chapterId, maxTokens: 6000, writeLog: false })
    assert.ok(before.text.includes('通篇少用感叹号。'))
    assert.ok(before.text.includes('对白一律不写提示语。'))

    await assert.rejects(
      forgetAuthorPreference(dir, pid, { id: 'pref_old', reason: '不再适用' }),
      error => error.code === 'confirmation-required',
    )
    await assert.rejects(
      forgetAuthorPreference(dir, pid, { id: 'pref_old', confirmed: true }),
      error => error.code === 'invalid-field',
    )

    const result = await forgetAuthorPreference(dir, pid, {
      id: 'pref_old', confirmed: true, reason: '本书叙述者口吻不需要这条限制',
    })
    assert.equal(result.preference.status, 'forgotten')
    assert.equal(result.preference.forgottenAt, result.receipt.at)
    assert.equal(result.receipt.action, 'forget')
    assert.equal(result.receipt.id, 'pref_old')
    assert.equal(result.receipt.scope, 'project')
    assert.equal(result.receipt.reason, '本书叙述者口吻不需要这条限制')
    assert.equal(result.receipt.previousStatus, 'active')
    assert.ok(result.receipt.at)
    assert.deepEqual(result.active.map(item => item.id), ['pref_two'])
    assert.equal(result.preference.evidence.length, 1, 'source evidence is retained')
    assert.equal(result.preference.evidence[0].note, '作者手改证据')
    assert.ok(result.preference.history.length >= 2)
    assert.ok(result.preference.history.some(item => item.action === 'forget' && item.status === 'active'))
    assert.equal(result.preference.invalidations.at(-1).action, 'forget')
    assert.equal(result.preference.invalidations.at(-1).reason, '本书叙述者口吻不需要这条限制')
    assert.equal(result.preference.invalidations.at(-1).scope, 'project')

    const listed = await listAuthorPreferences(dir, pid)
    assert.deepEqual(listed.active.map(item => item.id), ['pref_two'])
    assert.ok(listed.project.some(item => item.id === 'pref_old' && item.status === 'forgotten'))
    const raw = JSON.parse(await readFile(prefsPath, 'utf8'))
    const stored = raw.preferences.find(item => item.id === 'pref_old')
    assert.ok(stored, 'forgotten preference stays on disk for audit')
    assert.equal(stored.status, 'forgotten')
    assert.equal(stored.evidence[0].note, '作者手改证据')
    assert.equal(stored.invalidations.at(-1).reason, '本书叙述者口吻不需要这条限制')

    const after = await assembleWritingContext(dir, pid, { chapter: chapterId, maxTokens: 6000, writeLog: false })
    assert.equal(after.text.includes('通篇少用感叹号。'), false, 'forgotten memory is no longer retrieved')
    assert.ok(after.text.includes('对白一律不写提示语。'))

    // Invalidated entries cannot be silently reactivated, edited or undone.
    await assert.rejects(
      setAuthorPreferenceStatus(dir, pid, { id: 'pref_old', status: 'active' }),
      error => error.code === 'preference-invalidated',
    )
    await assert.rejects(
      undoAuthorPreference(dir, pid, { id: 'pref_old' }),
      error => error.code === 'preference-invalidated',
    )
    await assert.rejects(
      replaceAuthorPreference(dir, pid, {
        id: 'pref_old', text: '新的口吻结论。', reason: '尝试复活', confirmed: true,
      }),
      error => error.code === 'preference-invalidated',
    )
  })
})

test('P1-4 replace: atomic supersede + activate across scopes, never both active, old history retained', async () => {
  await withTempDir(async dir => {
    const { pid, prefsPath } = await setup(dir)
    await assert.rejects(
      replaceAuthorPreference(dir, pid, { id: 'pref_two', text: '对白用动作和停顿标明说话人。', reason: '结论更新' }),
      error => error.code === 'confirmation-required',
    )
    await assert.rejects(
      replaceAuthorPreference(dir, pid, {
        id: 'pref_two', text: '对白一律不写提示语。', reason: '重复', confirmed: true,
      }),
      error => error.code === 'invalid-preference-text',
    )

    const newText = '对白用动作和停顿标明说话人。'
    const result = await replaceAuthorPreference(dir, pid, {
      id: 'pref_two', text: newText, reason: '作者新结论：区分说话人更重要', confirmed: true, scope: 'global',
    })
    assert.equal(result.receipt.action, 'replace')
    assert.equal(result.receipt.id, 'pref_two')
    assert.equal(result.receipt.replacedId, 'pref_two')
    assert.equal(result.receipt.newId, result.preference.id)
    assert.equal(result.receipt.scope, 'global')
    assert.equal(result.receipt.oldScope, 'project')
    assert.equal(result.receipt.reason, '作者新结论：区分说话人更重要')
    assert.ok(result.receipt.at)
    assert.equal(result.preference.status, 'active')
    assert.equal(result.preference.text, newText)
    assert.equal(result.preference.replaces, 'pref_two')
    assert.equal(result.preference.scope, 'global')
    assert.equal(result.replaced.status, 'superseded')
    assert.equal(result.replaced.supersededBy, result.preference.id)
    assert.equal(result.replaced.invalidatedReason, '作者新结论：区分说话人更重要')
    assert.equal(result.replaced.invalidations.at(-1).action, 'replace')
    assert.equal(result.replaced.invalidations.at(-1).replacedBy, result.preference.id)
    assert.equal(result.replaced.evidence.length, 1, 'old evidence is retained')
    assert.ok(result.replaced.history.length >= 2)
    assert.deepEqual(
      result.active.map(item => item.id).sort(),
      ['pref_old', result.preference.id].sort(),
      'unrelated active preference stays active; only the replaced one is superseded',
    )
    assert.equal(result.active.some(item => item.id === 'pref_two'), false, 'old and new are never active together')

    const listed = await listAuthorPreferences(dir, pid)
    assert.deepEqual(listed.active.map(item => item.id).sort(), ['pref_old', result.preference.id].sort())
    assert.ok(listed.project.some(item => item.id === 'pref_two' && item.status === 'superseded'))
    assert.ok(listed.global.some(item => item.id === result.preference.id && item.status === 'active'))
    const projectRaw = JSON.parse(await readFile(prefsPath, 'utf8'))
    const oldStored = projectRaw.preferences.find(item => item.id === 'pref_two')
    assert.equal(oldStored.status, 'superseded')
    assert.equal(oldStored.evidence[0].note, '作者手改证据')
    assert.ok(oldStored.history.some(item => item.action === 'replace'))
    const globalPath = join(dir, ...GLOBAL_STYLE_PREFERENCES_REL.split('/'))
    const globalRaw = JSON.parse(await readFile(globalPath, 'utf8'))
    assert.ok(globalRaw.preferences.some(item => item.id === result.preference.id && item.replaces === 'pref_two'))

    const context = await assembleWritingContext(dir, pid, { chapter: 'ch_001', maxTokens: 6000, writeLog: false })
    assert.ok(context.text.includes(newText))
    assert.equal(context.text.includes('对白一律不写提示语。'), false, 'superseded conclusion is no longer retrieved')
    assert.ok(context.text.includes('通篇少用感叹号。'), 'unrelated active preference is still retrieved')

    await assert.rejects(
      replaceAuthorPreference(dir, pid, {
        id: 'pref_two', text: '再次替换。', reason: '已失效的旧结论不能再次被替换', confirmed: true,
      }),
      error => error.code === 'preference-invalidated',
    )
    // A second replacement chains from the new active record and still leaves
    // exactly one active conclusion.
    const second = await replaceAuthorPreference(dir, pid, {
      id: result.preference.id, text: '对白以动作和停顿为主，必要时才加提示语。', reason: '进一步收紧',
      confirmed: true, scope: 'project',
    })
    assert.equal(second.replaced.status, 'superseded')
    assert.equal(second.preference.status, 'active')
    assert.deepEqual(second.active.map(item => item.id).sort(), ['pref_old', second.preference.id].sort())
  })
})
