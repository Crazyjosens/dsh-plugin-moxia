import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { upsertForeshadowing } from '../project-memory.js'
import {
  analyzeTextBlocks, applyAnchoredBlockPatches, createRevisionSnapshot, parseReviewerOutput,
  restoreAnchoredRevision,
} from '../review-core.js'
import { getWorkbenchState, runWorkbenchRole, startWorkbench, undoWorkbenchRevision } from '../workbench-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-1-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function reviewJson(quote, extra = {}) {
  const score = extra.score ?? 2
  return JSON.stringify({
    rubric: Object.fromEntries(['motivation', 'informationGain', 'sceneGoal', 'foreshadowing', 'endingHook', 'aiTone'].map(key => [key, { score, evidence: quote, comment: '测试证据' }])),
    preferencesScore: score,
    preferenceIssues: [],
    issues: [{
      severity: extra.severity || 'high', dimension: '连续性', quote,
      problem: '测试问题', suggestion: '修改该块',
      ...(extra.anchor ? { block_id: extra.anchor.block_id, excerpt: extra.anchor.excerpt, content_rev: extra.anchor.content_rev } : {}),
    }],
    strengths: ['测试'], summary: '需要修改',
  })
}

async function setup(dir) {
  const project = await createProject(dir, { title: '锚定测试', genre: '古言' })
  await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
  await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不能凭空产生。' })
  const volume = await saveVolume(dir, project.id, { title: '第一卷', start_chapter: 1, end_chapter: 5, goal: '测试' })
  const chapter = await saveChapterPlan(dir, project.id, {
    title: '测试章', volume: volume.id, planned_words: 100, goal: '找到信', pov: '林晚',
    conflict: '是否拆信', plot: '读信', hook: '脚步逼近',
  })
  await upsertForeshadowing(dir, project.id, { id: 'fs_letter', title: '来信', content: '旧皇室印记', 埋设章: chapter.chapter.id, 状态: '待埋设', 重要程度: '高' })
  return { pid: project.id, chapterId: chapter.chapter.id, projectDir: project.directory }
}

test('P2-1 pure: blocks, anchored patches and hash/structure-checked undo', () => {
  const draft = '第一段。\n\n第二段原文。\n\n第三段。'
  const analysis = analyzeTextBlocks(draft)
  assert.equal(analysis.blocks.length, 3)
  assert.equal(analysis.blocks[1].block_id, 'b2')
  const parsed = parseReviewerOutput(reviewJson('第二段原文。', { anchor: analysis.blocks[1] }), { draft, chapterId: 'ch_001' })
  assert.equal(parsed.valid, true)
  assert.equal(parsed.issues[0].anchor.block_id, 'b2')
  assert.equal(parsed.issues[0].anchor.content_rev, analysis.content_rev)
  const wrongBlock = parseReviewerOutput(reviewJson('第二段原文。', { anchor: { ...analysis.blocks[1], block_id: 'b9' } }), { draft, chapterId: 'ch_001' })
  assert.equal(wrongBlock.valid, false)
  assert.match(wrongBlock.errors.join('；'), /block_id/)

  const revised = applyAnchoredBlockPatches(draft, [{
    block_id: 'b2', excerpt: '第二段原文。', content_rev: analysis.content_rev, replace: '第二段改稿。', reason: '测试',
  }], { chapterId: 'ch_001' })
  assert.equal(revised.text, '第一段。\n\n第二段改稿。\n\n第三段。')
  assert.equal(revised.patches.length, 1)
  assert.equal(revised.after_rev, analyzeTextBlocks(revised.text).content_rev)
  assert.throws(() => applyAnchoredBlockPatches(draft, [{
    block_id: 'b2', excerpt: '过期文本。', content_rev: analysis.content_rev, replace: 'X。',
  }]), error => error.code === 'stale-anchor')
  assert.throws(() => applyAnchoredBlockPatches(draft, [{
    block_id: 'b2', excerpt: '第二段原文。', content_rev: 'old-rev', replace: 'X。',
  }]), error => error.code === 'stale-anchor')

  const snapshot = {
    ...createRevisionSnapshot({ chapterId: 'ch_001', draftFile: 'draft-v1.md', text: draft }),
    after_rev: revised.after_rev, after_blocks: revised.after_blocks, after_text: revised.text,
  }
  const restored = restoreAnchoredRevision(revised.text, snapshot)
  assert.equal(restored.ok, true)
  assert.equal(restored.text, draft)
  assert.equal(restored.mode, 'blocks')
  const changed = restoreAnchoredRevision('第一段。\n\n第二段被再次修改。\n\n第三段。', snapshot)
  assert.equal(changed.ok, false)
  assert.equal(changed.code, 'revision-content-changed')
  const restructured = restoreAnchoredRevision('第一段。\n\n第二段改稿。\n\n第三段。\n\n新段。', snapshot)
  assert.equal(restructured.ok, false)
  assert.equal(restructured.code, 'revision-content-changed')
})

test('P2-1 workbench: anchored review, stale-patch rollback log, snapshot undo and rejection after later edits', async () => {
  await withTempDir(async dir => {
    const { pid, chapterId, projectDir } = await setup(dir)
    const runRoot = join(dir, projectDir, '.novel', 'workbench')
    const draft = '雨下了一夜。\n\n林晚拆开信。\n\n门外传来脚步声。'
    let writerCalls = 0
    const wrap = text => ({ text, meta: { provider: 'fake', model: 'fake-model', usage: { inputTokens: 10, outputTokens: 20 }, finish: { kind: 'stop' } } })
    const invoke = async request => {
      if (request.role === 'writer') {
        writerCalls += 1
        if (writerCalls === 1) return wrap(draft)
        if (writerCalls <= 3) return wrap(JSON.stringify({ patches: [{ block_id: 'b9', excerpt: '不存在', content_rev: 'stale', replace: 'X' }] }))
        const analysis = analyzeTextBlocks(draft)
        return wrap(JSON.stringify({ patches: [{ block_id: 'b2', excerpt: analysis.blocks[1].text, content_rev: analysis.content_rev, replace: '林晚把信折好藏进袖中。', reason: '补足动作' }], notes: '' }))
      }
      if (request.role === 'reviewer') {
        const analysis = analyzeTextBlocks(draft)
        return wrap(reviewJson(analysis.blocks[0].text, { anchor: { block_id: 'b1', excerpt: analysis.blocks[0].text, content_rev: analysis.content_rev } }))
      }
      return wrap('unused')
    }
    const started = await startWorkbench(dir, pid, { chapter: chapterId, mode: 'fast' })
    const runId = started.run.id
    await runWorkbenchRole(dir, pid, { runId, action: 'write', invoke })
    const reviewed = await runWorkbenchRole(dir, pid, { runId, action: 'review', invoke })
    assert.equal(reviewed.review.issues[0].anchor.block_id, 'b1')
    assert.equal(reviewed.review.issues[0].anchor.content_rev, analyzeTextBlocks(draft).content_rev)
    assert.equal(reviewed.gate.verdict, 'revise')

    await assert.rejects(runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke }), error => error.code === 'stale-anchor')
    const afterFailure = await getWorkbenchState(dir, pid, { runId })
    assert.equal(afterFailure.draft, draft)
    const applyErrors = JSON.parse(await readFile(join(runRoot, runId, 'apply-errors.json'), 'utf8'))
    assert.equal(applyErrors.at(-1).code, 'stale-anchor')

    const revised = await runWorkbenchRole(dir, pid, { runId, action: 'revise', invoke })
    assert.equal(revised.run.stage, 'revised')
    assert.equal(revised.text, '雨下了一夜。\n\n林晚把信折好藏进袖中。\n\n门外传来脚步声。')
    const snapshotFile = revised.run.revisions.at(-1).snapshotFile
    const snapshot = JSON.parse(await readFile(join(runRoot, runId, snapshotFile), 'utf8'))
    assert.equal(snapshot.after_rev, analyzeTextBlocks(revised.text).content_rev)
    assert.equal(snapshot.before_rev, analyzeTextBlocks(draft).content_rev)

    const undone = await undoWorkbenchRevision(dir, pid, { runId, round: 1, confirmed: true })
    assert.equal(undone.text, draft)
    assert.equal(undone.run.currentDraftFile, 'draft-v3.md')
    assert.equal(undone.run.revisionUndo.at(-1).mode, 'blocks')
    assert.equal(await readFile(join(runRoot, runId, 'draft-v2.md'), 'utf8'), '雨下了一夜。\n\n林晚把信折好藏进袖中。\n\n门外传来脚步声。\n')

    await writeFile(join(runRoot, runId, 'draft-v3.md'), '被作者后来改过的正文。\n', 'utf8')
    await assert.rejects(undoWorkbenchRevision(dir, pid, { runId, round: 1, confirmed: true }), error => error.code === 'revision-content-changed')
    const errorsAfterUndo = JSON.parse(await readFile(join(runRoot, runId, 'apply-errors.json'), 'utf8'))
    assert.equal(errorsAfterUndo.at(-1).action, 'undo-revision')
  })
})
