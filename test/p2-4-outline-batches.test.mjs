import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import {
  applyOutlineBatch, applyOutlineBatchItem, createOutlineBatchProposal, decideOutlineBatchItem,
  getOutline, listOutlineBatches, previewOutlineBatch, saveBookOutline, saveChapterDraft, saveChapterPlan,
} from '../project-outline.js'
import { createProject } from '../project-store.js'
import { apply as applyHost } from '../index.js'

const execFileAsync = promisify(execFile)
const CLI = fileURLToPath(new URL('../project-tool.mjs', import.meta.url))
const BOOK_EVIDENCE = '林晚在书院求学时发现旧案线索。'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-4-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function rpcHarness(dir) {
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

function chapterPlanText(id, title, goal) {
  const number = Number(String(id).match(/(\d+)$/)[1])
  return `# 第${number}章 ${title}\n\n- id: ${id}\n- title: ${title}\n- planned_words: 0\n\n## 章节目标\n\n${goal}\n\n## 章末钩子\n\n新的线索出现。\n`
}

async function seedProject(dir) {
  const project = await createProject(dir, { title: '批量章纲测试', genre: '古言' })
  const pid = project.id
  await saveBookOutline(dir, pid, {
    sections: { '全书主线': BOOK_EVIDENCE, '分卷规划': '第一卷：书院篇（第1-10章）' },
  })
  await saveChapterPlan(dir, pid, { id: 'ch_001', title: '初入书院', goal: '林晚入学', hook: '旧案线索' })
  return { pid, directory: project.directory }
}

async function readCanon(dir, directory, chapter) {
  try { return await readFile(join(dir, directory, '03_outline', `${chapter}.md`), 'utf8') } catch { return null }
}

test('P2-4 creation: evidence must be an exact substring, invalid items are dropped and canon stays untouched', async () => {
  await withTempDir(async dir => {
    const { pid, directory } = await seedProject(dir)
    const after11 = chapterPlanText('ch_011', '书库夜谈', '林晚夜入书库寻找旧案卷宗。')
    const after12 = chapterPlanText('ch_012', '旧案重提', '旧案线索指向书院山长。')
    const after13 = chapterPlanText('ch_013', '山长试探', '山长试探林晚来意。')
    const created = await createOutlineBatchProposal(dir, pid, {
      mode: 'append', startChapter: 11, endChapter: 13, batchKey: 'vol1-batch-a',
      synopsis: '第11-13章推进旧案线索',
      items: [
        { chapter: 'ch_011', evidence: '初入书院', source: { chapter: 'ch_001' }, after: after11 },
        { chapter: 'ch_012', evidence: '这句话不在任何现有大纲里', source: { path: '03_outline/book.md' }, after: after12 },
        { chapter: 'ch_013', evidence: '初入书院', source: { chapter: 'ch_001', revision: 'deadbeef' }, after: after13 },
        { chapter: 'ch_011', evidence: '初入书院', source: { chapter: 'ch_001' }, after: chapterPlanText('ch_011', '重复', '重复章节') },
        { chapter: 'ch_014', evidence: '初入书院', source: { chapter: 'ch_001' }, after: chapterPlanText('ch_014', '越界', '越界') },
        { chapter: 'ch_012', evidence: '初入书院', source: { chapter: 'ch_001' }, before: '不是当前章纲', after: after12 },
        { chapter: 'ch_013', evidence: '', source: { chapter: 'ch_001' }, after: after13 },
      ],
    })
    const proposal = created.proposal
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.items.length, 1)
    assert.equal(proposal.items[0].chapter, 'ch_011')
    assert.equal(proposal.items[0].evidence, '初入书院')
    assert.equal(proposal.items[0].source.path, '03_outline/ch_001.md')
    assert.equal(proposal.items[0].source.revision.length, 64)
    assert.equal(proposal.items[0].before.exists, false, 'append target is a new chapter file')
    assert.equal(proposal.items[0].before.text, '')
    assert.equal(proposal.items[0].before.hash.length, 64)
    assert.equal(proposal.items[0].before.revision, null)
    assert.deepEqual(proposal.dropped.map(item => item.reason), [
      'evidence_not_found', 'source_revision_mismatch', 'duplicate_chapter', 'out_of_range', 'before_mismatch', 'evidence_required',
    ])
    assert.equal(await readCanon(dir, directory, 'ch_011'), null, 'proposal creation must not write canon')
    assert.equal((await getOutline(dir, pid)).chapters.some(chapter => chapter.id === 'ch_011'), false)

    // Accept alone never writes canon; apply needs explicit confirmation.
    const accepted = await decideOutlineBatchItem(dir, pid, { proposalId: proposal.id, itemId: 'it_01', decision: 'accept' })
    assert.equal(accepted.item.status, 'accepted')
    assert.equal(await readCanon(dir, directory, 'ch_011'), null, 'accept alone must not write canon')
    const preview = await previewOutlineBatch(dir, pid, { proposalId: proposal.id })
    assert.equal(preview.items[0].action, 'apply')
    await assert.rejects(applyOutlineBatchItem(dir, pid, { proposalId: proposal.id, itemId: 'it_01' }), error => error.code === 'confirmation-required')
    assert.equal(await readCanon(dir, directory, 'ch_011'), null)

    const applied = await applyOutlineBatchItem(dir, pid, { proposalId: proposal.id, itemId: 'it_01', confirmed: true })
    assert.equal(applied.applied, true)
    assert.equal(applied.action, 'apply')
    assert.equal(applied.proposalStatus, 'applied')
    assert.equal(await readCanon(dir, directory, 'ch_011'), after11)
    const outline = await getOutline(dir, pid)
    assert.ok(outline.chapters.some(chapter => chapter.id === 'ch_011' && chapter.title.includes('书库夜谈')))
    const again = await applyOutlineBatchItem(dir, pid, { proposalId: proposal.id, itemId: 'it_01', confirmed: true })
    assert.equal(again.applied, false)
    assert.equal(again.action, 'done')
    const listed = await listOutlineBatches(dir, pid)
    assert.ok(listed.batches.some(batch => batch.id === proposal.id && batch.status === 'applied'))
  })
})

test('P2-4 replace: only all-pending ranges; later author edits or drafts turn accepted items into conflicts', async () => {
  await withTempDir(async dir => {
    const { pid, directory } = await seedProject(dir)
    await saveChapterPlan(dir, pid, { id: 'ch_002', title: '旧案卷宗', goal: '发现卷宗' })
    await saveChapterPlan(dir, pid, { id: 'ch_003', title: '夜探书库', goal: '夜探书库' })
    const after2 = chapterPlanText('ch_002', '旧案卷宗（改）', '林晚在藏书阁发现旧案卷宗。')
    const after3 = chapterPlanText('ch_003', '夜探书库（改）', '林晚夜探书库被山长撞见。')
    const created = await createOutlineBatchProposal(dir, pid, {
      mode: 'replace', startChapter: 2, endChapter: 3, batchKey: 'replace-2-3',
      items: [
        { chapter: 'ch_002', evidence: '初入书院', source: { chapter: 'ch_001' }, after: after2 },
        { chapter: 'ch_003', evidence: '夜探书库', source: { chapter: 'ch_003' }, after: after3 },
      ],
    })
    assert.equal(created.proposal.items.length, 2)
    assert.equal(created.proposal.items[0].source.chapter, 'ch_001')
    assert.equal(created.proposal.items[1].source.path, '03_outline/ch_003.md')
    assert.equal(created.proposal.items[0].before.exists, true)
    assert.ok(created.proposal.items[0].before.text.includes('旧案卷宗'))
    assert.equal(created.proposal.items[0].before.hash, created.proposal.items[0].before.revision)
    assert.ok(!(await readCanon(dir, directory, 'ch_002')).includes('旧案卷宗（改）'))

    await decideOutlineBatchItem(dir, pid, { proposalId: created.proposal.id, itemId: 'it_01', decision: 'accept' })
    await decideOutlineBatchItem(dir, pid, { proposalId: created.proposal.id, itemId: 'it_02', decision: 'accept' })
    const preview = await previewOutlineBatch(dir, pid, { proposalId: created.proposal.id })
    assert.deepEqual(preview.items.map(item => item.action), ['apply', 'apply'])
    const applied = await applyOutlineBatch(dir, pid, { proposalId: created.proposal.id, confirmed: true })
    assert.equal(applied.appliedCount, 2)
    assert.equal(applied.proposalStatus, 'applied')
    assert.equal(await readCanon(dir, directory, 'ch_002'), after2)
    assert.equal(await readCanon(dir, directory, 'ch_003'), after3)

    // Replace ranges containing a drafted chapter are refused at creation.
    await saveChapterPlan(dir, pid, { id: 'ch_004', title: '草稿章', goal: '草稿章目标' })
    await saveChapterDraft(dir, pid, { chapter: 'ch_004', content: '已经动笔的正文。' })
    await assert.rejects(createOutlineBatchProposal(dir, pid, {
      mode: 'replace', startChapter: 3, endChapter: 4,
      items: [
        { chapter: 'ch_003', evidence: '初入书院', source: { chapter: 'ch_001' }, after: after3 },
        { chapter: 'ch_004', evidence: '初入书院', source: { chapter: 'ch_001' }, after: chapterPlanText('ch_004', '新4', '新4') },
      ],
    }), error => error.code === 'outline-replace-not-pending')

    // Author edits the chapter after acceptance -> conflict, current canon kept.
    const conflictBatch = await createOutlineBatchProposal(dir, pid, {
      mode: 'replace', startChapter: 2, endChapter: 2,
      items: [{ chapter: 'ch_002', evidence: '初入书院', source: { chapter: 'ch_001' }, after: chapterPlanText('ch_002', 'AI改', 'AI 想改') }],
    })
    await decideOutlineBatchItem(dir, pid, { proposalId: conflictBatch.proposal.id, itemId: 'it_01', decision: 'accept' })
    await saveChapterPlan(dir, pid, { id: 'ch_002', title: '作者手改', goal: '作者手改目标' })
    const conflictPreview = await previewOutlineBatch(dir, pid, { proposalId: conflictBatch.proposal.id })
    assert.equal(conflictPreview.items[0].action, 'conflict')
    assert.ok(conflictPreview.items[0].reasons.includes('field_modified_concurrently'))
    const conflictApply = await applyOutlineBatchItem(dir, pid, { proposalId: conflictBatch.proposal.id, itemId: 'it_01', confirmed: true })
    assert.equal(conflictApply.applied, false)
    assert.equal(conflictApply.action, 'conflict')
    assert.equal(conflictApply.proposalStatus, 'conflict')
    assert.ok((await readCanon(dir, directory, 'ch_002')).includes('作者手改目标'))

    // Chapter leaves pending after acceptance -> conflict chapter_not_pending, draft untouched.
    const pendingBatch = await createOutlineBatchProposal(dir, pid, {
      mode: 'replace', startChapter: 3, endChapter: 3,
      items: [{ chapter: 'ch_003', evidence: '初入书院', source: { chapter: 'ch_001' }, after: chapterPlanText('ch_003', '新3', '新3目标') }],
    })
    await decideOutlineBatchItem(dir, pid, { proposalId: pendingBatch.proposal.id, itemId: 'it_01', decision: 'accept' })
    await saveChapterDraft(dir, pid, { chapter: 'ch_003', content: '作者已开始写第三章。' })
    const notPending = await applyOutlineBatchItem(dir, pid, { proposalId: pendingBatch.proposal.id, itemId: 'it_01', confirmed: true })
    assert.equal(notPending.applied, false)
    assert.ok(notPending.reasons.includes('chapter_not_pending'))
    assert.ok((await readCanon(dir, directory, 'ch_003')).includes('夜探书库（改）'))
    const draftFiles = await listOutlineBatches(dir, pid)
    assert.ok(draftFiles.batches.some(batch => batch.id === pendingBatch.proposal.id && batch.status === 'conflict'))
  })
})

test('P2-4 correction: a setting-conflict correction is allowed once, then refused', async () => {
  await withTempDir(async dir => {
    const { pid } = await seedProject(dir)
    const payload = () => ({
      mode: 'append', startChapter: 20, endChapter: 20, batchKey: 'vol2-batch', synopsis: '新批次',
      items: [{ chapter: 'ch_020', evidence: BOOK_EVIDENCE, source: { path: '03_outline/book.md' }, after: chapterPlanText('ch_020', '新章', '新章目标') }],
    })
    const first = await createOutlineBatchProposal(dir, pid, payload())
    assert.equal(first.proposal.correctionRound, 0)
    const second = await createOutlineBatchProposal(dir, pid, {
      ...payload(), correctionOf: first.proposal.id, settingConflicts: ['与硬性规则冲突：灵力凭空产生'],
    })
    assert.equal(second.proposal.correctionRound, 1)
    assert.equal(second.proposal.correctionOf, first.proposal.id)
    assert.deepEqual(second.proposal.settingConflicts, ['与硬性规则冲突：灵力凭空产生'])
    await assert.rejects(createOutlineBatchProposal(dir, pid, { ...payload(), correctionOf: second.proposal.id }), error => error.code === 'outline-correction-limit')
    await assert.rejects(createOutlineBatchProposal(dir, pid, { ...payload(), correctionRound: 2 }), error => error.code === 'outline-correction-limit')
  })
})

test('P2-4 RPC/CLI: propose-outline never writes canon; owner RPC decides and applies only after confirmation', async () => {
  await withTempDir(async dir => {
    const { pid, directory } = await seedProject(dir)
    const payloadPath = join(dir, 'batch.json')
    const after = chapterPlanText('ch_030', 'RPC章', 'RPC 应用目标')
    await writeFile(payloadPath, JSON.stringify({
      mode: 'append', startChapter: 30, endChapter: 30,
      items: [{ chapter: 'ch_030', evidence: BOOK_EVIDENCE, source: { path: '03_outline/book.md' }, after }],
    }), 'utf8')
    const cli = await execFileAsync(process.execPath, [CLI, 'propose-outline', dir, pid, '--file', payloadPath], { encoding: 'utf8' })
    const output = JSON.parse(cli.stdout)
    assert.equal(output.ok, true)
    const proposalId = output.proposal.id
    assert.equal(output.proposal.items.length, 1)
    assert.equal(await readCanon(dir, directory, 'ch_030'), null, 'CLI proposal must not touch canon')
    const listedByCli = await execFileAsync(process.execPath, [CLI, 'outline-batches', dir, pid], { encoding: 'utf8' })
    assert.ok(JSON.parse(listedByCli.stdout).batches.some(batch => batch.id === proposalId))

    const rpc = rpcHarness(dir)
    const listed = await rpc('outlineBatchesList', { projectId: pid })
    assert.equal(listed.ok, true)
    assert.ok(listed.value.batches.some(batch => batch.id === proposalId))
    const preview = await rpc('outlineBatchPreview', { projectId: pid, proposalId })
    assert.equal(preview.value.items[0].action, 'pending_review')
    const decided = await rpc('outlineBatchDecide', { projectId: pid, proposalId, itemId: 'it_01', decision: 'accept' })
    assert.equal(decided.value.item.status, 'accepted')
    assert.equal(await readCanon(dir, directory, 'ch_030'), null, 'accepting via RPC must not write canon')
    const noConfirm = await rpc('outlineBatchApplyItem', { projectId: pid, proposalId, itemId: 'it_01' })
    assert.equal(noConfirm.ok, false)
    assert.equal(noConfirm.error.code, 'novel-materials/confirmation-required')
    assert.equal(await readCanon(dir, directory, 'ch_030'), null)
    const applied = await rpc('outlineBatchApplyItem', { projectId: pid, proposalId, itemId: 'it_01', confirmed: true })
    assert.equal(applied.ok, true)
    assert.equal(applied.value.applied, true)
    assert.equal(await readCanon(dir, directory, 'ch_030'), after)
  })
})
