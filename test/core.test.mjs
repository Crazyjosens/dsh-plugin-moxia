import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  LibraryError,
  applyQuickPatch,
  backupDedupeKey,
  bumpUsage,
  coerceStoredCard,
  decodeText,
  libraryPath,
  looksLikeBinary,
  mergeTagsInCards,
  normalizeEditable,
  normalizeRating,
  normalizeScope,
  normalizeTags,
  readLibrary,
  readSources,
  safeFileName,
  slugifyTitle,
  sourcesPath,
  uniqueRootFile,
  writeJsonAtomic,
  writeLibrary,
  writeSources,
} from '../core.js'
import { MATERIAL_DOC_MARKER, renderMaterialDocument, writeMaterialDocument } from '../doc.js'

const execFileAsync = promisify(execFile)
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-materials-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function runCli(script, args) {
  const { stdout } = await execFileAsync(process.execPath, [join(repoRoot, script), ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

test('normalizeTags trims, strips leading #, dedupes and caps length', () => {
  assert.deepEqual(normalizeTags(['#冲突', '冲突', ' 悬疑 ', '', 42, 'a'.repeat(60)]), ['冲突', '悬疑', 'a'.repeat(40)])
  assert.deepEqual(normalizeTags('not-an-array'), [])
})

test('normalizeScope treats 通用 as empty and collapses whitespace', () => {
  assert.equal(normalizeScope('通用'), '')
  assert.equal(normalizeScope('  玄  幻 '), '玄 幻')
  assert.equal(normalizeScope(undefined, '古言'), '古言')
})

test('normalizeRating clamps to integers between 0 and 5', () => {
  assert.equal(normalizeRating(9), 5)
  assert.equal(normalizeRating(-3), 0)
  assert.equal(normalizeRating(4.6), 5)
  assert.equal(normalizeRating('abc', 2), 2)
  assert.equal(normalizeRating(undefined, 3), 3)
})

test('normalizeEditable keeps fallback metadata and validates user input', () => {
  const result = normalizeEditable({
    title: '  标题  ',
    type: ' 钩子 ',
    tags: ['#冲突', '冲突', '悬疑'],
    level: 'arc',
    status: 'used',
    sourceId: 'src-1',
    rating: 9,
    scope: '通用',
    source: { title: '测试书', author: '某作者', location: '第1章', note: '备注' },
    breakdown: { goal: '目标' },
    variation: '变体',
    excerpt: '短摘句',
    unknownField: 'must not be copied by normalizeEditable',
  }, 'ready', { level: 'scene', sourceId: 'old', rating: 3 })

  assert.equal(result.title, '标题')
  assert.equal(result.type, '钩子')
  assert.deepEqual(result.tags, ['冲突', '悬疑'])
  assert.equal(result.level, 'arc')
  assert.equal(result.status, 'used')
  assert.equal(result.sourceId, 'src-1')
  assert.equal(result.rating, 5)
  assert.equal(result.scope, '')
  assert.equal(result.source.title, '测试书')
  assert.equal(result.breakdown.goal, '目标')
  assert.equal('unknownField' in result, false)

  const fallback = normalizeEditable({ title: '只有标题', status: 'bogus' }, 'draft', { level: 'book', sourceId: 'keep', rating: 4 })
  assert.equal(fallback.level, 'book')
  assert.equal(fallback.sourceId, 'keep')
  assert.equal(fallback.status, 'draft')
  assert.equal(fallback.rating, 4)
  assert.equal(fallback.useCount, 0)

  assert.throws(() => normalizeEditable({ title: '   ' }, 'ready'), error => error instanceof LibraryError && error.code === 'invalid-card')
})

test('coerceStoredCard repairs ids and preserves unknown fields', () => {
  const card = coerceStoredCard({ id: 'literal-randomUUID', title: '旧卡', extra: { keep: true }, createdAt: 'not-a-date' })
  assert.match(card.id, UUID_RE)
  assert.deepEqual(card.extra, { keep: true })
  assert.equal(Number.isNaN(Date.parse(card.createdAt)), false)
  assert.equal(coerceStoredCard({ title: '' }), undefined)
  assert.equal(coerceStoredCard(null), undefined)
})

test('readLibrary round-trips cards and repairs invalid or duplicate ids on disk', async () => {
  await withTempDir(async dir => {
    const file = join(dir, 'library.json')
    await writeJsonAtomic(file, {
      version: 1,
      cards: [
        { id: 'literal-randomUUID', title: '卡片 A' },
        { id: 'duplicate-id', title: '卡片 B' },
        { id: 'duplicate-id', title: '卡片 C' },
        { title: '卡片 D' },
        { title: '   ' },
      ],
    })
    const cards = await readLibrary(file)
    assert.equal(cards.length, 4)
    const ids = cards.map(card => card.id)
    for (const id of ids) assert.match(id, UUID_RE)
    assert.equal(new Set(ids).size, 4)
    const onDisk = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(onDisk.cards.map(card => card.id), ids)

    await writeLibrary(file, cards)
    const again = await readLibrary(file)
    assert.deepEqual(again.map(card => card.id), ids)

    await writeFile(file, '{ not json', 'utf8')
    await assert.rejects(readLibrary(file), error => error instanceof LibraryError && error.code === 'invalid-library')
  })
})

test('applyQuickPatch only touches quick fields', () => {
  const current = { id: 'x', title: '卡', rating: 2, status: 'ready', level: 'scene', scope: '', breakdown: { goal: 'g' }, variation: 'v', updatedAt: 'old' }
  const next = applyQuickPatch(current, { rating: 5, status: 'used', level: 'book', scope: '玄幻', breakdown: { goal: 'hacked' } })
  assert.equal(next.rating, 5)
  assert.equal(next.status, 'used')
  assert.equal(next.level, 'book')
  assert.equal(next.scope, '玄幻')
  assert.deepEqual(next.breakdown, { goal: 'g' })
  assert.equal(next.variation, 'v')
  assert.notEqual(next.updatedAt, 'old')
})

test('bumpUsage increments, dedupes by chapter label, marks used and decrements', () => {
  const base = { id: 'c1', title: '卡', status: 'ready', useCount: 0, usageLog: [] }
  const first = bumpUsage(base, { label: '第3章', note: '用于开篇', markUsed: true })
  assert.equal(first.changed, true)
  assert.equal(first.card.useCount, 1)
  assert.equal(first.card.status, 'used')
  assert.equal(first.card.usageLog.length, 1)
  assert.equal(first.card.usageLog[0].label, '第3章')
  assert.equal(first.card.usageLog[0].note, '用于开篇')

  const duplicate = bumpUsage(first.card, { label: '第3章', markUsed: true })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.changed, false)
  assert.equal(duplicate.card.useCount, 1)

  const manual1 = bumpUsage(first.card, { label: '手动记录' })
  const manual2 = bumpUsage(manual1.card, { label: '手动记录' })
  assert.equal(manual2.card.useCount, 3)
  assert.equal(manual2.card.usageLog.length, 3)

  const down = bumpUsage(manual2.card, { delta: -1 })
  assert.equal(down.changed, true)
  assert.equal(down.card.useCount, 2)
  assert.equal(down.card.usageLog.length, 2)

  const floor = bumpUsage({ ...base }, { delta: -1 })
  assert.equal(floor.changed, false)
  assert.equal(floor.card.useCount, 0)
})

test('mergeTagsInCards merges and dedupes tags across cards', () => {
  const cards = [
    { id: 'a', title: 'A', tags: ['冲突', '悬疑'], updatedAt: 'old' },
    { id: 'b', title: 'B', tags: ['悬疑', '爽点'] },
    { id: 'c', title: 'C', tags: ['其他'] },
  ]
  const result = mergeTagsInCards(cards, ['冲突', '爽点'], '节奏')
  assert.equal(result.changedCount, 2)
  assert.deepEqual(result.cards[0].tags, ['节奏', '悬疑'])
  assert.deepEqual(result.cards[1].tags, ['悬疑', '节奏'])
  assert.equal(result.cards[2], cards[2])
  assert.notEqual(result.cards[0].updatedAt, 'old')

  assert.throws(() => mergeTagsInCards(cards, ['冲突'], '冲突'), error => error instanceof LibraryError && error.code === 'noop-tags')
  assert.throws(() => mergeTagsInCards(cards, [], '节奏'), error => error instanceof LibraryError && error.code === 'invalid-tags')
})

test('backupDedupeKey normalizes case and whitespace', () => {
  const a = backupDedupeKey({ title: '  Hero  Arc ', source: { title: 'Book', location: ' Ch 1 ' } })
  const b = backupDedupeKey({ title: 'hero arc', source: { title: 'book', location: 'ch 1' } })
  const c = backupDedupeKey({ title: 'hero arc', source: { title: 'book', location: 'ch 2' } })
  assert.equal(a, b)
  assert.notEqual(a, c)
})

test('slugifyTitle transliterates Chinese titles into ASCII skill ids', async () => {
  assert.equal(await slugifyTitle('古言'), 'gu-yan')
  assert.equal(await slugifyTitle('《诡秘之主》'), 'gui-mi-zhi-zhu')
  assert.equal(await slugifyTitle('Hello 世界 2'), 'hello-shi-jie-2')
  assert.equal(await slugifyTitle('！！！'), 'book')
  assert.equal(await slugifyTitle(''), 'book')
  const long = await slugifyTitle('长'.repeat(80))
  assert.equal(long.length <= 64, true)
  assert.match(long, /^[a-z0-9-]+$/)
})

test('decodeText handles UTF-8, BOM variants, UTF-16 and GB18030', () => {
  assert.deepEqual(decodeText(Buffer.from('你好 world', 'utf8')), { text: '你好 world', encoding: 'utf-8' })
  assert.deepEqual(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('你好', 'utf8')])), { text: '你好', encoding: 'utf-8' })

  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('你好', 'utf16le')])
  assert.deepEqual(decodeText(le), { text: '你好', encoding: 'utf-16le' })

  const leBody = Buffer.from('你好', 'utf16le')
  const beBody = Buffer.alloc(leBody.length)
  for (let i = 0; i < leBody.length; i += 2) {
    beBody[i] = leBody[i + 1]
    beBody[i + 1] = leBody[i]
  }
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody])
  assert.deepEqual(decodeText(be), { text: '你好', encoding: 'utf-16be' })

  // "你好" encoded as GBK / GB18030, not valid UTF-8.
  assert.deepEqual(decodeText(Buffer.from([0xc4, 0xe3, 0xba, 0xc3])), { text: '你好', encoding: 'gb18030' })
})

test('looksLikeBinary and safeFileName guard imported files', () => {
  assert.equal(looksLikeBinary('normal text\n第二行'), false)
  assert.equal(looksLikeBinary('abc\u0000def'), true)
  assert.equal(safeFileName('book.txt'), 'book.txt')
  assert.equal(safeFileName('book'), 'book.txt')
  assert.equal(safeFileName('a/b:c?.txt'), 'b_c_.txt')
  assert.equal(safeFileName('..'), 'book.txt')
  assert.equal(safeFileName(''), 'book.txt')
  assert.equal(safeFileName('x'.repeat(300) + '.txt').length, 104)
})

test('uniqueRootFile reuses identical files and avoids overwriting different ones', async () => {
  await withTempDir(async dir => {
    const same = Buffer.from('same content', 'utf8')
    const first = await uniqueRootFile(dir, 'book.txt', same)
    assert.equal(first.name, 'book.txt')
    await writeFile(first.path, same)
    const reused = await uniqueRootFile(dir, 'book.txt', same)
    assert.equal(reused.name, 'book.txt')

    const different = await uniqueRootFile(dir, 'book.txt', Buffer.from('other content', 'utf8'))
    assert.equal(different.name, 'book (2).txt')
  })
})

test('renderMaterialDocument groups cards by book and includes core fields', () => {
  const md = renderMaterialDocument([
    { title: '场景卡', level: 'scene', status: 'draft', tags: ['冲突'], source: { title: '测试书', author: '作者', location: '第1章' }, breakdown: { goal: '主角目标' }, variation: '换成校园背景' },
    { title: '全书卡', level: 'book', status: 'ready', rating: 4, useCount: 2, scope: '玄幻', source: { title: '测试书' } },
  ], [{ title: '测试书', author: '作者', status: 'pending', generateCards: true, generateSkill: true, note: '公版' }], new Date('2026-01-02T03:04:05Z'))

  assert.match(md, new RegExp(`^${MATERIAL_DOC_MARKER}`))
  assert.match(md, /# 小说素材/)
  assert.match(md, /### 《测试书》/)
  assert.match(md, /#### 1\. 全书卡（全书大纲）/)
  assert.match(md, /#### 2\. 场景卡（场景）/)
  assert.match(md, /状态：待整理/)
  assert.match(md, /目标\*\*：主角目标/)
  assert.match(md, /自己的变体\*\*：换成校园背景/)
  assert.match(md, /适用题材：玄幻/)
  assert.match(md, /评分：★★★★/)
  assert.match(md, /使用：2 次/)
  assert.match(md, /状态：待拆解/)
  assert.match(md, /公版/)
})

test('writeMaterialDocument never overwrites a user-authored 小说素材.md', async () => {
  await withTempDir(async dir => {
    const target = join(dir, '小说素材.md')
    const generated = await writeMaterialDocument(dir, [{ title: '卡片', level: 'scene', status: 'draft' }], [])
    assert.equal(generated, target)
    const first = await readFile(target, 'utf8')
    assert.match(first, new RegExp(`^${MATERIAL_DOC_MARKER}`))

    const userDir = join(dir, 'user')
    await mkdir(userDir)
    const userFile = join(userDir, '小说素材.md')
    await writeFile(userFile, '# 我自己的笔记\n', 'utf8')
    const written = await writeMaterialDocument(userDir, [], [])
    assert.equal(written, join(userDir, '小说素材_自动生成.md'))
    assert.equal(await readFile(userFile, 'utf8'), '# 我自己的笔记\n')
    assert.match(await readFile(written, 'utf8'), new RegExp(`^${MATERIAL_DOC_MARKER}`))
  })
})

test('library-tool CLI adds cards, previews/applies safe merges, records usage and marks done', async () => {
  await withTempDir(async dir => {
    const libFile = libraryPath(dir)
    const srcFile = sourcesPath(dir)
    await writeSources(srcFile, [{ id: 'src-1', title: '测试书', status: 'pending', generateCards: true, generateSkill: true, cardCount: 0 }])

    const payloadFile = join(dir, 'cards.json')
    await writeFile(payloadFile, JSON.stringify([
      { title: '卷一套路', level: 'arc', status: 'ready', tags: ['反差'], source: { title: '测试书' } },
      { title: '关键场景', level: 'scene', status: 'used', rating: 5, source: { title: '测试书' } },
    ]), 'utf8')

    const added = await runCli('library-tool.mjs', ['add-cards', dir, payloadFile, '--source', 'src-1'])
    assert.equal(added.ok, true)
    assert.equal(added.added, 2)
    assert.equal(added.totalCards, 2)
    assert.equal(added.docFile, '小说素材.md')
    for (const id of added.cardIds) assert.match(id, UUID_RE)

    let cards = await readLibrary(libFile)
    assert.equal(cards.length, 2)
    assert.equal(cards[0].level, 'arc')
    assert.equal(cards[0].status, 'draft')
    assert.equal(cards[1].status, 'draft')
    assert.equal(cards[1].rating, 5)
    assert.equal(cards[0].sourceId, 'src-1')
    assert.equal(cards[0].useCount, 0)
    let sources = await readSources(srcFile)
    assert.equal(sources[0].cardCount, 2)
    assert.match(await readFile(join(dir, '小说素材.md'), 'utf8'), /卷一套路/)

    // The old destructive replacement flag is retained only as a compatibility
    // error that guides callers to the preview/apply merge flow.
    await assert.rejects(
      runCli('library-tool.mjs', ['add-cards', dir, payloadFile, '--source', 'src-1', '--replace-source']),
      error => /replace-source-removed/.test(String(error.stderr || error.message)),
    )

    const replacementFile = join(dir, 'replacement.json')
    await writeFile(replacementFile, JSON.stringify([{ title: '新场景卡', level: 'scene', originKey: 'new-scene' }]), 'utf8')
    const preview = await runCli('library-tool.mjs', ['merge-cards', dir, replacementFile, '--source', 'src-1', '--preview'])
    assert.equal(preview.summary.add, 1)
    assert.equal(preview.summary.retained, 2)
    const merged = await runCli('library-tool.mjs', ['merge-cards', dir, '--apply', preview.planId])
    assert.equal(merged.added, 1)
    assert.equal(merged.updated, 0)
    assert.equal(merged.retained, 2)
    assert.equal(merged.totalCards, 3)
    cards = await readLibrary(libFile)
    assert.equal(cards.length, 3)
    assert.equal(cards[0].title, '卷一套路')
    assert.equal(cards[2].title, '新场景卡')
    assert.equal(cards[2].status, 'draft')
    sources = await readSources(srcFile)
    assert.equal(sources[0].cardCount, 3)

    const cardId = merged.addedIds[0]
    const used = await runCli('library-tool.mjs', ['use', dir, '--cards', cardId, '--chapter', '第3章', '--note', '开篇', '--mark-used'])
    assert.equal(used.updated, 1)
    assert.equal(used.duplicateSkipped, 0)
    const usedAgain = await runCli('library-tool.mjs', ['use', dir, '--cards', cardId, '--chapter', '第3章', '--mark-used'])
    assert.equal(usedAgain.updated, 0)
    assert.equal(usedAgain.duplicateSkipped, 1)
    cards = await readLibrary(libFile)
    const usedCard = cards.find(card => card.id === cardId)
    assert.equal(usedCard.useCount, 1)
    assert.equal(usedCard.status, 'used')
    assert.equal(usedCard.usageLog.length, 1)
    assert.equal(usedCard.usageLog[0].label, '第3章')
    assert.equal(usedCard.usageLog[0].note, '开篇')

    const marked = await runCli('library-tool.mjs', ['mark-source', dir, 'src-1', 'done'])
    assert.equal(marked.ok, true)
    assert.equal(marked.status, 'done')
    sources = await readSources(srcFile)
    assert.equal(sources[0].status, 'done')
    assert.equal(sources[0].error, '')
    assert.equal(Number.isNaN(Date.parse(sources[0].processedAt)), false)

    const synced = await runCli('library-tool.mjs', ['sync-doc', dir])
    assert.equal(synced.docFile, '小说素材.md')
    const doc = await stat(join(dir, '小说素材.md'))
    assert.equal(doc.isFile(), true)
  })
})

test('analyze-text CLI segments synthetic chapters and writes stats', async () => {
  await withTempDir(async dir => {
    const textRel = '.dsh/novel-materials/texts/src-demo.txt'
    await mkdir(join(dir, dirname(textRel)), { recursive: true })
    const txt = [
      '第一章 开端',
      '主角醒来，发现门外有人。',
      '他推开门，看见一封没有署名的信。',
      '',
      '第二章 转折',
      '信里只有一句话：“别回头。”',
      '身后却传来了脚步声。',
      '',
      '第三章 结局',
      '他回过头，走廊空无一人。',
      '风从窗缝里挤进来，吹动了那封信。',
    ].join('\n')
    await writeFile(join(dir, textRel), txt, 'utf8')
    await writeSources(sourcesPath(dir), [{ id: 'src-demo', title: '测试之书', textPath: textRel, status: 'pending' }])

    const result = await runCli('analyze-text.mjs', [dir, 'src-demo'])
    assert.equal(result.ok, true)
    assert.equal(result.stats.segmentation, 'headings')
    assert.equal(result.stats.chapterCount, 3)
    assert.equal(result.stats.charCount, txt.length)

    const stats = JSON.parse(await readFile(join(dir, result.statsPath), 'utf8'))
    assert.equal(stats.title, '测试之书')
    assert.equal(stats.stats.chapterCount, 3)
    const chapters = JSON.parse(await readFile(join(dir, result.chaptersPath), 'utf8'))
    assert.equal(chapters.segmentation, 'headings')
    assert.deepEqual(chapters.chapters.map(ch => ch.title), ['第一章 开端', '第二章 转折', '第三章 结局'])
    assert.equal(chapters.chapters[0].lineStart, 1)
    assert.equal(chapters.chapters[2].lineEnd, 11)
    for (const chapter of chapters.chapters) {
      assert.equal(chapter.lineEnd >= chapter.lineStart, true)
      assert.equal(chapter.charCount > 0, true)
    }
  })
})
