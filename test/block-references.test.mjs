import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createProject, saveCharacter } from '../project-store.js'
import { finalizeChapter, saveChapterDraft, saveChapterPlan, saveVolume } from '../project-outline.js'
import {
  annotateReferencesStale,
  applyMemoryProposal,
  chapterBlockHash,
  getMemory,
  listReferenceReport,
  normalizeBlockText,
  normalizeReferences,
  proposeChapterMemory,
  splitChapterBlocks,
} from '../project-memory.js'
import { withStoreTransaction } from '../transaction-store.js'

const execFileAsync = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const cli = join(here, '..', 'project-tool.mjs')

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-refs-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

const V1 = '林晚在门前捡到一封神秘来信。\n\n信封上的火漆印是旧皇室的徽记。\n\n她把信折好收进袖中。'

async function setup(dir) {
  const project = await createProject(dir, { name: '引用测试书', title: '引用测试书', genre: '古言' })
  const pid = project.id
  await saveCharacter(dir, pid, { name: '林晚', fields: { identity: '书生', speechHabits: '说话简短', neverDoes: '绝不失信' } })
  const volume = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 20, goal: '进入主线' })
  await saveChapterPlan(dir, pid, { title: '雨夜来信', volume: volume.id, planned_words: 300, goal: '收到神秘来信', pov: '林晚' })
  await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: V1 })
  await finalizeChapter(dir, pid, { chapter: 'ch_001', confirmed: true, skipGate: true, skipReason: '测试作者确认定稿' })
  return { pid, project }
}

test('chapter block hashes and normalized text are stable across line endings and trailing spaces', () => {
  assert.equal(normalizeBlockText('甲  \r\n乙\r\n'), '甲\n乙')
  assert.equal(chapterBlockHash('甲  \r\n乙\r\n'), chapterBlockHash('甲\n乙'))
  const blocks = splitChapterBlocks(V1)
  assert.equal(blocks.length, 3)
  for (const block of blocks) assert.equal(V1.slice(block.char_start, block.char_end), block.quote)
  assert.throws(() => normalizeReferences([{ chapter_id: 'bad', block_hash: blocks[0].block_hash }]), /chapter_id/)
  assert.throws(() => normalizeReferences([{ chapter_id: 'ch_001', block_hash: 'zz' }]), /block_hash/)
  assert.deepEqual(normalizeReferences(undefined), [])
})

test('memory references are stored, applied to the formal summary, and flagged stale after the chapter changes', async () => {
  await withTempDir(async dir => {
    const { pid } = await setup(dir)
    const blocks = splitChapterBlocks(V1)
    const proposal = await proposeChapterMemory(dir, pid, {
      chapter: 'ch_001',
      payload: {
        summary: '林晚收到一封带着旧皇室火漆印的神秘来信。',
        references: [{ chapter_id: 'ch_001', block_hash: blocks[1].block_hash }],
      },
    })
    const ref = proposal.payload.references[0]
    assert.equal(ref.version, 'v1')
    assert.equal(ref.quote, blocks[1].quote, 'quote is filled from the referenced block when omitted')
    assert.equal(ref.char_start, blocks[1].char_start)
    assert.equal(ref.char_end, blocks[1].char_end)
    assert.equal(ref.stale, false)

    // Old candidates without references stay valid.
    const legacy = await proposeChapterMemory(dir, pid, { chapter: 'ch_001', payload: { summary: '无引用的旧候选' } })
    assert.equal(legacy.payload.references, undefined)

    await applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true })
    let memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries.length, 1)
    assert.equal(memory.chapterSummaries[0].references.length, 1)
    assert.equal(memory.chapterSummaries[0].references[0].block_hash, blocks[1].block_hash)
    assert.equal(memory.chapterSummaries[0].references[0].stale, false)
    const csv = await readFile(join(dir, '引用测试书', '04_state', 'memory', 'chapter_summaries.csv'), 'utf8')
    assert.ok(csv.includes('references'))

    // Material card excerpt anchored to an unchanged block.
    await withStoreTransaction(dir, ({ library }) => {
      library.cards.push({
        id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', title: '来信桥段', type: '桥段', tags: ['伏笔'], level: 'scene', status: 'ready', scope: '', rating: 0, useCount: 0, usageLog: [],
        source: { title: '', author: '', location: '', note: '' }, breakdown: { goal: '收到来信', technique: '先设疑' }, variation: '改成课堂传讯',
        excerpt: blocks[0].quote, excerptAnchor: { project_id: pid, chapter_id: 'ch_001', block_hash: blocks[0].block_hash },
        originKey: '', aiFieldHashes: {}, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      })
    }, { autoBackup: false })

    let report = await listReferenceReport(dir, pid)
    assert.equal(report.summaryReferences.length, 1)
    assert.equal(report.summaryReferences[0].references[0].stale, false)
    assert.equal(report.cardAnchors.length, 1)
    assert.equal(report.cardAnchors[0].stale, false)
    assert.equal(report.cardAnchors[0].excerptAnchor.block_hash, blocks[0].block_hash)

    // New chapter version rewrites the referenced paragraph (block 1) but keeps block 0.
    const v2 = V1.replace('旧皇室的徽记', '城南钟楼的暗记')
    const saved = await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: v2 })
    assert.equal(saved.version, 'v2')
    report = await listReferenceReport(dir, pid)
    assert.equal(report.summaryReferences[0].references[0].stale, true, 'changed block marks the summary reference stale')
    assert.equal(report.cardAnchors[0].stale, false, 'unchanged anchored block stays fresh')
    const annotated = await annotateReferencesStale(dir, pid, [{ chapter_id: 'ch_001', block_hash: blocks[1].block_hash }])
    assert.equal(annotated[0].stale, true)

    // A pending proposal pointing at the still-present block stays fresh; the old one is stale.
    await proposeChapterMemory(dir, pid, {
      chapter: 'ch_001',
      payload: { summary: '第二版候选', references: [{ chapter_id: 'ch_001', block_hash: blocks[0].block_hash }] },
    })
    report = await listReferenceReport(dir, pid)
    assert.ok(report.proposalReferences.some(item => item.references.some(ref => ref.block_hash === blocks[0].block_hash && ref.stale === false)))
    assert.ok(report.proposalReferences.some(item => item.references.some(ref => ref.block_hash === blocks[1].block_hash && ref.stale === true)))

    // Stored references are never rewritten or deleted when stale.
    memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries[0].references[0].block_hash, blocks[1].block_hash)
    assert.equal(memory.chapterSummaries[0].references[0].quote, blocks[1].quote)
    assert.equal(memory.chapterSummaries[0].references[0].stale, false, 'stored reference keeps its original snapshot; staleness is computed')

    // Removing the anchored block makes the card anchor stale as well.
    await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: v2.replace(`${blocks[0].quote}\n\n`, '') })
    report = await listReferenceReport(dir, pid)
    assert.equal(report.cardAnchors[0].stale, true)

    // CLI exposes the same data layer.
    const { stdout } = await execFileAsync(process.execPath, [cli, 'references', dir, pid], { cwd: dir })
    const payload = JSON.parse(stdout)
    assert.equal(payload.ok, true)
    assert.equal(payload.summaryReferences[0].references[0].stale, true)
    assert.equal(payload.cardAnchors[0].stale, true)
  })
})
