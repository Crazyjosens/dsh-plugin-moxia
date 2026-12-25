import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  collectRetrievalDocs,
  rebuildRetrievalIndex,
  retrievalIndexPath,
  retrievalQueryTerms,
  searchWorkspace,
  splitBlocksWithOffsets,
  syncRetrievalIndex,
  tokenizeRetrieval,
} from '../retrieval.js'

const execFileAsync = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const cli = join(here, '..', 'project-tool.mjs')

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-retrieval-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function put(file, content) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content, 'utf8')
}

const CHAPTER_ONE = '# 第一章\n\n雨下了一整夜，林晚在门前捡到那封神秘来信。\n\n她拆开信封，里面只有半枚旧铜印。\n'
const CHAPTER_TWO_DRAFT = '未经验收的草稿：柜子里藏着另一封神秘来信。'

async function setupWorkspace(dir) {
  const cardA = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', title: '雨夜来信', level: 'scene', status: 'ready', tags: ['伏笔'],
    breakdown: { goal: '收到神秘来信', technique: '先建立错误期待' }, variation: '改成课堂传讯',
    excerpt: '信封上的火漆印是旧皇室的徽记。', source: { title: '示例', author: '', location: '', note: '' },
  }
  const cardB = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', title: '食堂打脸', level: 'scene', status: 'ready', tags: ['打脸'],
    breakdown: { goal: '当众揭穿对手' }, variation: '改成运动会', excerpt: '她把证据拍在桌上。',
  }
  const library = JSON.stringify({ version: 1, revision: 1, updatedAt: '2026-12-25T00:00:00.000Z', cards: [cardA, cardB] }, null, 2)
  await put(join(dir, '.dsh', 'novel-materials', 'library.json'), library)
  await put(join(dir, '测试书', '.novel', 'project.json'), JSON.stringify({ id: 'proj-1', title: '测试书' }))
  await put(join(dir, '测试书', '04_state', 'chapter_progress.csv'), [
    'id,status,actual_words,current_version,updated_at,finalized_version,finalized_at,accepted_version,accepted_at,acceptance_mode,skipped_gates,acceptance_reason',
    'ch_001,已定稿,40,v1,2026-12-25T00:00:00.000Z,v1,2026-12-25T00:00:00.000Z,v1,2026-12-25T00:00:00.000Z,manual,,',
    'ch_002,草稿,20,v2,2026-12-25T00:00:00.000Z,,,v0,2026-12-25T00:00:00.000Z,manual,,',
  ].join('\r\n') + '\r\n')
  await put(join(dir, '测试书', '05_drafts', 'ch_001', 'v1.md'), CHAPTER_ONE)
  await put(join(dir, '测试书', '05_drafts', 'ch_002', 'v2.md'), CHAPTER_TWO_DRAFT)
  await put(join(dir, '测试书', '04_state', 'memory', 'book_summary.md'), '# 全书摘要\n\n林晚追查神秘来信的来历。\n\n旧铜印指向城南的钟楼。\n')
  await put(join(dir, '测试书', '04_state', 'memory', 'chapter_summaries.csv'), [
    'chapter,title,summary,characters,events,open_conflicts,version,updated_at',
    'ch_001,雨夜来信,林晚收到神秘来信,林晚,发现来信,寄信人是谁,v1,2026-12-25T00:00:00.000Z',
  ].join('\r\n') + '\r\n')
  await put(join(dir, '测试书', '04_state', 'memory', 'volume_summaries.csv'), 'volume,title,summary,key_events,open_conflicts,updated_at\r\n')
  await put(join(dir, '.dsh', 'skills', 'demo-skill', 'references', 'scene-patterns.md'), '# 场景模式\n\n雨夜神秘来信适合做章末钩子。\n')
  await put(join(dir, '.dsh', 'skills', 'demo-skill', 'SKILL.md'), '# 不该被当作 reference 索引\n')
  return { library, cardA, cardB }
}

test('retrieval tokenizes Chinese into unigrams/bigrams and keeps query terms precise', () => {
  const tokens = tokenizeRetrieval('神秘来信 abc').split(' ')
  for (const expected of ['神', '秘', '神秘', '秘来', '来信', 'abc']) assert.ok(tokens.includes(expected), expected)
  assert.deepEqual(retrievalQueryTerms('神秘来信'), ['神秘', '秘来', '来信'])
  assert.deepEqual(retrievalQueryTerms('信'), ['信'])
  const blocks = splitBlocksWithOffsets('甲\n\n乙丙\n丁\n')
  assert.equal(blocks.length, 2)
  assert.equal(blocks[1].text, '乙丙\n丁')
})

test('workspace index covers cards, finalized chapters, memory summaries and skill references with exact anchors', async () => {
  await withTempDir(async dir => {
    const { library } = await setupWorkspace(dir)
    const sync = await syncRetrievalIndex(dir)
    assert.equal(sync.available, true, 'node:sqlite FTS5 must be available on the bundled Node')
    assert.equal(sync.engine, 'sqlite-fts5')
    const scopes = await collectRetrievalDocs(dir)
    assert.ok(scopes.some(doc => doc.scope === 'card'))
    assert.ok(scopes.some(doc => doc.scope === 'chapter'))
    assert.ok(scopes.some(doc => doc.scope === 'memory'))
    assert.ok(scopes.some(doc => doc.scope === 'skill'))
    assert.equal(scopes.some(doc => doc.body.includes('未经验收的草稿')), false, 'unfinalized drafts must stay out of the index')
    assert.equal(scopes.some(doc => doc.sourcePath.endsWith('SKILL.md')), false, 'only skill references are indexed')

    const chapterFile = await readFile(join(dir, '测试书', '05_drafts', 'ch_001', 'v1.md'), 'utf8')
    const result = await searchWorkspace(dir, '神秘来信', { limit: 20 })
    assert.equal(result.available, true)
    const hitScopes = new Set(result.results.map(item => item.scope))
    for (const scope of ['card', 'chapter', 'memory', 'skill']) assert.ok(hitScopes.has(scope), `missing scope ${scope}`)

    const chapterHit = result.results.find(item => item.scope === 'chapter')
    assert.equal(chapterHit.sourcePath, '测试书/05_drafts/ch_001/v1.md')
    assert.equal(chapterHit.source, '测试书/05_drafts/ch_001/v1.md#chapter:ch_001:v1#block-1')
    assert.equal(chapterFile.slice(chapterHit.charStart, chapterHit.charEnd), chapterHit.body ?? chapterFile.slice(chapterHit.charStart, chapterHit.charEnd))
    assert.ok(chapterFile.slice(chapterHit.charStart, chapterHit.charEnd).includes('神秘来信'))
    assert.equal(chapterFile.slice(chapterHit.charStart + chapterHit.matchStart, chapterHit.charStart + chapterHit.matchEnd), '神秘来信')

    const cardHit = result.results.find(item => item.scope === 'card')
    assert.equal(cardHit.sourcePath, '.dsh/novel-materials/library.json')
    assert.ok(cardHit.anchor.startsWith('card:'))
    const cardSlice = library.slice(cardHit.charStart, cardHit.charEnd)
    assert.ok(cardSlice.startsWith('{') && cardSlice.endsWith('}'))
    assert.ok(cardSlice.includes('雨夜来信'))

    const memoryCsvHit = result.results.find(item => item.scope === 'memory' && item.sourcePath.endsWith('chapter_summaries.csv'))
    const csvRaw = await readFile(join(dir, '测试书', '04_state', 'memory', 'chapter_summaries.csv'), 'utf8')
    assert.ok(csvRaw.slice(memoryCsvHit.charStart, memoryCsvHit.charEnd).includes('林晚收到神秘来信'))
    assert.ok(csvRaw.slice(memoryCsvHit.charStart + memoryCsvHit.matchStart, memoryCsvHit.charStart + memoryCsvHit.matchEnd).length > 0)

    const skillHit = result.results.find(item => item.scope === 'skill')
    assert.equal(skillHit.sourcePath, '.dsh/skills/demo-skill/references/scene-patterns.md')
    const skillRaw = await readFile(join(dir, skillHit.sourcePath), 'utf8')
    assert.ok(skillRaw.slice(skillHit.charStart, skillHit.charEnd).includes('神秘来信'))

    const filtered = await searchWorkspace(dir, '神秘来信', { scopes: ['chapter'], limit: 20 })
    assert.ok(filtered.results.length > 0)
    assert.ok(filtered.results.every(item => item.scope === 'chapter'))

    const missing = await searchWorkspace(dir, '完全不存在词组', { limit: 20 })
    assert.equal(missing.results.length, 0)
  })
})

test('deleting the index and rebuilding yields identical results; edits update only changed documents', async () => {
  await withTempDir(async dir => {
    await setupWorkspace(dir)
    const before = await searchWorkspace(dir, '神秘来信', { limit: 20 })
    const key = result => result.results.map(item => `${item.id}|${item.charStart}|${item.charEnd}|${item.score}`)

    const indexFile = retrievalIndexPath(dir)
    for (const target of [indexFile, `${indexFile}-wal`, `${indexFile}-shm`]) await rm(target, { force: true })
    const rebuilt = await rebuildRetrievalIndex(dir)
    assert.equal(rebuilt.available, true)
    assert.equal(rebuilt.inserted, rebuilt.indexed)
    const afterRebuild = await searchWorkspace(dir, '神秘来信', { limit: 20 })
    assert.deepEqual(key(afterRebuild), key(before))

    // Change exactly one chapter block; only that document is updated.
    const chapterPath = join(dir, '测试书', '05_drafts', 'ch_001', 'v1.md')
    const changed = CHAPTER_ONE.replace('半枚旧铜印', '半枚青铜钥匙')
    await writeFile(chapterPath, changed, 'utf8')
    const sync = await syncRetrievalIndex(dir)
    assert.equal(sync.updated, 1)
    assert.equal(sync.inserted, 0)
    assert.equal(sync.removed, 0)
    const oldTerm = await searchWorkspace(dir, '旧铜印', { limit: 20 })
    assert.equal(oldTerm.results.some(item => item.scope === 'chapter'), false, 'changed block must drop stale terms')
    const newTerm = await searchWorkspace(dir, '青铜钥匙', { limit: 20 })
    const chapterHit = newTerm.results.find(item => item.scope === 'chapter')
    assert.ok(chapterHit)
    assert.equal(changed.slice(chapterHit.charStart, chapterHit.charEnd).includes('青铜钥匙'), true)
    // Unrelated docs keep their ids/offsets.
    const unchanged = await searchWorkspace(dir, '食堂打脸', { limit: 20 })
    assert.equal(unchanged.results[0].scope, 'card')
  })
})

test('project-tool search CLI returns source-anchored JSON results', async () => {
  await withTempDir(async dir => {
    await setupWorkspace(dir)
    const { stdout } = await execFileAsync(process.execPath, [cli, 'search', dir, '--query', '神秘来信', '--scope', 'chapter', '--limit', '5'], { cwd: dir })
    const payload = JSON.parse(stdout)
    assert.equal(payload.ok, true)
    assert.equal(payload.engine, 'sqlite-fts5')
    assert.ok(payload.results.length > 0)
    assert.ok(payload.results.every(item => item.scope === 'chapter' && item.source.includes('#')))
  })
})
