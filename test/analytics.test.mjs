import test from 'node:test'
import assert from 'node:assert/strict'

import {
  analyzeText,
  analyzeProjectChapters,
  buildRelationshipGraph,
  buildTimelineView,
  buildForeshadowBoard,
  buildProgressView,
  buildDashboard,
  CHAPTER_STATUSES,
} from '../analytics-core.js'

// ---------------------------------------------------------------------------
// Text analysis

test('analyzeText reports objective Chinese text, paragraph and sentence metrics', () => {
  const text = '第一段有五个字。\n第二段稍微长一些，也分成两句！最后一句？'
  const result = analyzeText(text)

  assert.equal(result.chars, 29)
  assert.equal(result.nonSpaceChars, 28)
  assert.equal(result.totalChars, result.chars)
  assert.equal(result.nonWhitespaceChars, result.nonSpaceChars)
  assert.equal(result.paragraphCount, 2)
  assert.deepEqual(
    {
      min: result.paragraphStats.min,
      median: result.paragraphStats.median,
      mean: result.paragraphStats.mean,
      max: result.paragraphStats.max,
    },
    { min: 8, median: 14, mean: 14, max: 20 },
  )
  assert.equal(result.paragraphLengthStats.median, 14)
  assert.equal(result.sentenceCount, 3)
  assert.equal(result.sentenceStats.min, 5)
  assert.equal(result.sentenceStats.median, 8)
  assert.equal(result.sentenceStats.p50, 8)
  assert.equal(result.sentenceStats.mean, 9.33)
  assert.equal(result.sentenceStats.p90, 13.6)
  assert.equal(result.sentenceStats.max, 15)
  assert.equal(result.sentenceLengthStats.p90, 13.6)
  assert.equal(result.metrics.chars, 29)
  assert.equal(result.metrics.paragraphLengthStats.mean, 14)
  assert.equal(result.metrics.sentenceLengthStats.mean, 9.33)
})

test('analyzeText counts dialogue inside “”, 「」 and 『』 quotes', () => {
  const text = '“你好。”他说：「再见！」她又道：『保重！』'
  const result = analyzeText(text)

  // Inside the three quote pairs: 你好。 / 再见！ / 保重！ = 9 characters.
  // Quote marks are not counted as dialogue; all non-whitespace chars are the denominator.
  assert.equal(result.dialogueChars, 9)
  assert.equal(result.dialogueSegments, 3)
  assert.equal(result.dialogueCharRatio, 0.4091)
  assert.equal(result.dialogueCharRatio, result.dialogueRatio)
  assert.equal(result.dialogueCharRatio, Math.round((9 / result.nonSpaceChars) * 10000) / 10000)
  assert.ok(result.dialogueCharRatio > 0 && result.dialogueCharRatio < 1)
})

test('analyzeText finds repeated sentences, repeated phrases, top words and warnings', () => {
  const text = [
    '月光洒在湖面上，微风拂过湖面。',
    '月光洒在湖面上，微风拂过湖面。',
    '月光洒在湖面上，微风拂过湖面。',
    '林凡望着月光，微风拂过湖面，他低声说：“今晚真美。”',
  ].join('\n')
  const result = analyzeText(text)

  assert.equal(result.paragraphCount, 4)
  const repeated = result.repeatedSentences.find(item => item.text === '月光洒在湖面上，微风拂过湖面。')
  assert.ok(repeated)
  assert.equal(repeated.count, 3)

  const phrase = result.repeatedPhrases.find(item => item.phrase === '微风拂过湖面')
  assert.ok(phrase)
  assert.equal(phrase.count, 4)
  assert.ok(result.repeatedPhrases.every(item => item.count >= 3 && item.length >= 3))

  const lake = result.topWords.find(item => item.word === '湖面')
  const moon = result.topWords.find(item => item.word === '月光')
  assert.ok(lake)
  assert.ok(moon)
  assert.equal(lake.count, 7)
  assert.equal(moon.count, 4)
  assert.equal(result.topWords[0].word, '湖面')
  for (const stopword of ['的', '了', '在', '他', '说', '，', '。']) {
    assert.ok(!result.topWords.some(item => item.word === stopword), `stopword/punctuation leaked: ${stopword}`)
  }

  const warningCodes = new Set(result.warnings.map(item => item.code))
  assert.ok(warningCodes.has('repeated-sentence'))
  assert.ok(warningCodes.has('repeated-phrase'))
})

test('analyzeText warns on overlong paragraphs, overlong sentences and repeated sentences', () => {
  const text = `${'长'.repeat(501)}。\n重复句。\n重复句。`
  const result = analyzeText(text)
  const codeCounts = new Map()
  for (const warning of result.warnings) codeCounts.set(warning.code, (codeCounts.get(warning.code) ?? 0) + 1)

  assert.equal(result.paragraphCount, 3)
  assert.ok(codeCounts.get('long-paragraph') >= 1)
  assert.ok(codeCounts.get('long-sentence') >= 1)
  assert.ok(codeCounts.get('repeated-sentence') >= 1)

  // Thresholds are options, so the checks remain script-deterministic.
  const tiny = analyzeText('短句。', { longSentenceChars: 1, longParagraphChars: 1 })
  assert.ok(tiny.warnings.some(item => item.code === 'long-sentence'))
  assert.ok(tiny.warnings.some(item => item.code === 'long-paragraph'))
})

test('analyzeText returns a complete zeroed structure for empty text', () => {
  for (const input of ['', null, undefined]) {
    const result = analyzeText(input)
    assert.equal(result.chars, 0)
    assert.equal(result.nonSpaceChars, 0)
    assert.equal(result.paragraphCount, 0)
    assert.equal(result.sentenceCount, 0)
    assert.deepEqual(
      {
        min: result.paragraphStats.min,
        median: result.paragraphStats.median,
        mean: result.paragraphStats.mean,
        max: result.paragraphStats.max,
      },
      { min: 0, median: 0, mean: 0, max: 0 },
    )
    assert.equal(result.sentenceStats.mean, 0)
    assert.equal(result.sentenceStats.p90, 0)
    assert.equal(result.dialogueCharRatio, 0)
    assert.deepEqual(result.topWords, [])
    assert.deepEqual(result.repeatedSentences, [])
    assert.deepEqual(result.repeatedPhrases, [])
    assert.deepEqual(result.warnings, [])
  }

  const blank = analyzeText('   \n\n  ')
  assert.equal(blank.chars, 7)
  assert.equal(blank.nonSpaceChars, 0)
  assert.equal(blank.paragraphCount, 0)
  assert.equal(blank.sentenceCount, 0)
  assert.equal(blank.dialogueCharRatio, 0)
  assert.deepEqual(blank.topWords, [])
  assert.deepEqual(blank.repeatedSentences, [])
  assert.deepEqual(blank.repeatedPhrases, [])
  assert.deepEqual(blank.warnings, [])
})

test('analyzeProjectChapters aggregates chapter metrics, averages and trends in numeric order', () => {
  const result = analyzeProjectChapters([
    { id: 'ch_002', title: '二', order: 2, content: '“你好！”他说。' },
    { id: 'ch_001', title: '一', order: 1, content: '第一段。\n第二段。' },
  ])

  assert.deepEqual(result.chapters.map(chapter => chapter.id), ['ch_001', 'ch_002'])
  assert.deepEqual(result.chapters.map(chapter => chapter.title), ['一', '二'])
  assert.equal(result.chapterCount, 2)
  assert.equal(result.chapters[0].metrics.chars, 9)
  assert.equal(result.chapters[0].metrics.nonSpaceChars, 8)
  assert.equal(result.chapters[1].metrics.dialogueCharRatio, 0.375)
  assert.equal(result.chapters[1].metrics.paragraphStats.median, 8)

  assert.equal(result.averages.chars, 8.5)
  assert.equal(result.averages.nonSpaceChars, 8)
  assert.equal(result.averages.dialogueCharRatio, 0.1875)
  assert.equal(result.averages.totalChars, 8.5)
  assert.equal(result.averages.dialogueRatio, 0.1875)

  assert.deepEqual(result.trend.map(item => item.order), [1, 2])
  assert.equal(result.trend[0].chars, 9)
  assert.equal(result.trend[1].dialogueCharRatio, 0.375)
  assert.equal(result.trends, result.trend)
  // The overall view joins chapters with a blank line: 9 + 2 newlines + 8.
  assert.equal(result.overall.chars, 19)

  const empty = analyzeProjectChapters()
  assert.deepEqual(empty.chapters, [])
  assert.deepEqual(empty.trend, [])
  assert.equal(empty.chapterCount, 0)
  assert.equal(empty.averages.chars, 0)
  assert.equal(empty.averages.dialogueCharRatio, 0)
})

// ---------------------------------------------------------------------------
// Relationship graph

const CHARACTERS = [
  {
    id: 'c1',
    name: '林凡',
    fields: {
      identity: '外门弟子',
      firstAppearance: 'ch_001',
      lastAppearance: 'ch_010',
      relationships: '与林晚是同窗，信任她。\n把沈砚视作宿敌。\n和路人甲合作。',
    },
  },
  {
    id: 'c2',
    name: '林晚',
    fields: {
      identity: '医女',
      relationships: {
        林凡: '同窗',
        沈砚: { label: '表亲', evidence: '族谱记载' },
      },
    },
  },
  {
    id: 'c3',
    name: '沈砚',
    fields: {
      relationships: [{ target: '林凡', label: '宿敌' }, '林晚：表亲'],
    },
  },
]

test('buildRelationshipGraph supports natural text, objects and arrays without inventing names', () => {
  const graph = buildRelationshipGraph(CHARACTERS)

  assert.deepEqual(graph.nodes, [
    { id: 'c1', name: '林凡', identity: '外门弟子', firstAppearance: 'ch_001', lastAppearance: 'ch_010' },
    { id: 'c2', name: '林晚', identity: '医女', firstAppearance: '', lastAppearance: '' },
    { id: 'c3', name: '沈砚', identity: '', firstAppearance: '', lastAppearance: '' },
  ])
  for (const node of graph.nodes) {
    assert.deepEqual(Object.keys(node), ['id', 'name', 'identity', 'firstAppearance', 'lastAppearance'])
  }

  const knownIds = new Set(graph.nodes.map(node => node.id))
  assert.ok(graph.edges.length > 0)
  assert.ok(graph.edges.every(edge => knownIds.has(edge.source) && knownIds.has(edge.target)))
  assert.ok(!graph.edges.some(edge => edge.label.includes('路人甲') || edge.evidence.includes('路人甲')))
  assert.ok(!graph.nodes.some(node => node.name === '路人甲'))

  const natural = graph.edges.find(edge => edge.source === 'c1' && edge.target === 'c2')
  assert.ok(natural)
  assert.match(natural.label, /同窗/u)
  assert.match(natural.evidence, /林晚/u)

  assert.ok(graph.edges.some(edge => edge.source === 'c1' && edge.target === 'c3' && /宿敌/u.test(edge.label)))
  const objectEdge = graph.edges.find(edge => edge.source === 'c2' && edge.target === 'c3')
  assert.deepEqual(objectEdge, { source: 'c2', target: 'c3', label: '表亲', evidence: '族谱记载' })
  assert.ok(graph.edges.some(edge => edge.source === 'c2' && edge.target === 'c1' && edge.label === '同窗'))
  assert.ok(graph.edges.some(edge => edge.source === 'c3' && edge.target === 'c1' && edge.label === '宿敌'))
  assert.ok(graph.edges.some(edge => edge.source === 'c3' && edge.target === 'c2' && edge.label === '表亲'))
})

test('buildRelationshipGraph keeps distinct labels on one pair and de-duplicates identical triples', () => {
  const graph = buildRelationshipGraph([
    {
      id: 'a',
      name: '甲',
      fields: {
        relationships: [
          { target: '乙', label: '朋友', evidence: '同窗共读' },
          { target: '乙', label: '邻居', evidence: '住在隔壁' },
          { target: '乙', label: '朋友', evidence: '同窗共读' },
          '与丙是同门。与丙是同门。',
        ],
      },
    },
    { id: 'b', name: '乙', fields: { relationships: { 甲: '朋友' } } },
    { id: 'c', name: '丙', fields: { relationships: { 甲: '同门' } } },
  ])

  const triples = graph.edges.map(edge => `${edge.source}\u0000${edge.target}\u0000${edge.label}`)
  assert.equal(new Set(triples).size, triples.length)

  const aToB = graph.edges.filter(edge => edge.source === 'a' && edge.target === 'b')
  assert.deepEqual(aToB.map(edge => edge.label).sort(), ['朋友', '邻居'])
  assert.ok(graph.edges.some(edge => edge.source === 'a' && edge.target === 'c'))
  assert.ok(graph.edges.some(edge => edge.source === 'b' && edge.target === 'a' && edge.label === '朋友'))
  assert.ok(graph.edges.some(edge => edge.source === 'c' && edge.target === 'a' && edge.label === '同门'))

  // "陌生人" is not a registered character, so no edge may mention them.
  const withUnknown = buildRelationshipGraph([
    { id: 'a', name: '甲', fields: { relationships: '乙是朋友，陌生人不是。' } },
    { id: 'b', name: '乙', fields: {} },
  ])
  assert.equal(withUnknown.nodes.length, 2)
  assert.ok(withUnknown.edges.every(edge => !edge.label.includes('陌生人')))
  assert.ok(withUnknown.edges.every(edge => edge.target === 'b'))
  assert.ok(!withUnknown.nodes.some(node => node.name.includes('陌生人')))

  assert.deepEqual(buildRelationshipGraph(), { nodes: [], edges: [] })
  assert.deepEqual(buildRelationshipGraph([]), { nodes: [], edges: [] })
})

// ---------------------------------------------------------------------------
// Timeline

const TIMELINE = [
  {
    id: 't1',
    故事时间: '第三年春',
    叙述顺序: '10',
    章节: '第10章',
    故事线: '主线',
    标题: '果实',
    描述: '三年后的春天',
    人物: '林凡',
    状态: '已发生',
  },
  {
    id: 't2',
    故事时间: '第一年冬',
    叙述顺序: '2',
    章节: '第1章',
    故事线: '回忆',
    标题: '起因',
    描述: '初遇',
    人物: '林凡、林晚',
    状态: '回忆',
  },
  {
    id: 't3',
    故事时间: '第二年夏',
    叙述顺序: '1',
    章节: '第2章',
    故事线: '主线',
    标题: '倒叙开场',
    描述: '山门变故',
    人物: '沈砚',
    状态: '已发生',
  },
]

test('buildTimelineView sorts numeric narrative order, preserves story time and supports flashbacks', () => {
  const view = buildTimelineView(TIMELINE)

  assert.deepEqual(view.items.map(item => item.id), ['t3', 't2', 't1'])
  assert.deepEqual(view.byNarrative.map(item => item.id), ['t3', 't2', 't1'])
  // Story chronology differs from narrative order: this is a flashback timeline.
  assert.deepEqual(view.byStory.map(item => item.id), ['t2', 't3', 't1'])

  const latestNarrative = view.items[2]
  assert.equal(latestNarrative['故事时间'], '第三年春')
  assert.equal(latestNarrative.storyTime, '第三年春')
  assert.equal(latestNarrative['叙述顺序'], '10')
  assert.equal(latestNarrative['标题'], '果实')
  assert.equal(latestNarrative.title, '果实')
  assert.equal(latestNarrative['章节'], '第10章')
  assert.equal(latestNarrative.line, '主线')

  assert.deepEqual(view.lines.map(group => group.line), ['主线', '回忆'])
  assert.deepEqual(view.lines[0].events.map(item => item.id), ['t3', 't1'])
  assert.equal(view.lines[0].count, 2)

  assert.deepEqual(view.chapters.map(group => group.chapter), ['第1章', '第2章', '第10章'])
  assert.deepEqual(view.chapters.map(group => group.events.map(item => item.id)), [['t2'], ['t3'], ['t1']])
})

test('buildTimelineView handles empty input and Chinese-number narrative orders', () => {
  const empty = buildTimelineView()
  assert.deepEqual(empty.items, [])
  assert.deepEqual(empty.byNarrative, [])
  assert.deepEqual(empty.byStory, [])
  assert.deepEqual(empty.lines, [])
  assert.deepEqual(empty.chapters, [])

  const numeric = buildTimelineView([
    { id: 'b', 叙述顺序: '第十', 故事时间: '第10日' },
    { id: 'a', 叙述顺序: '第二', 故事时间: '第2日' },
  ])
  assert.deepEqual(numeric.byNarrative.map(item => item.id), ['a', 'b'])
  assert.deepEqual(numeric.byStory.map(item => item.id), ['a', 'b'])

  const relative = buildTimelineView([
    { id: 'now', 叙述顺序: '1', 故事时间: '现在' },
    { id: 'old', 叙述顺序: '2', 故事时间: '三年前' },
    { id: 'later', 叙述顺序: '3', 故事时间: '两年后' },
  ])
  assert.deepEqual(relative.byStory.map(item => item.id), ['old', 'now', 'later'])
  assert.equal(relative.items.find(item => item.id === 'old').storyTime, '三年前')
})

// ---------------------------------------------------------------------------
// Foreshadowing board

const FORESHADOWING = [
  { id: 'f1', 标题: '玉佩', 状态: '已埋设', 埋设章: '第1章', 计划回收章: '第5章', 重要程度: '高' },
  { id: 'f2', 标题: '身世', 状态: '已回收', 埋设章: '第1章', 计划回收章: '第8章', 实际回收章: '第7章' },
  { id: 'f3', 标题: '旧案', 状态: '已废弃', 埋设章: '第1章', 计划回收章: '第3章' },
  { id: 'f4', 标题: '密信', 状态: '待回收', 计划回收章: '第12章' },
]

const FORESHADOW_WARNINGS = [
  { foreshadowId: 'f1', type: 'overdue', message: '伏笔 f1 已超过计划回收章。' },
]

test('buildForeshadowBoard marks overdue items and computes counts and recovery rate', () => {
  const board = buildForeshadowBoard(FORESHADOWING, FORESHADOW_WARNINGS)

  assert.equal(board.items.length, 4)
  const f1 = board.items.find(item => item.id === 'f1')
  assert.equal(f1.overdue, true)
  assert.equal(f1.warnings.length, 1)
  assert.equal(f1.warnings[0].code, 'overdue')
  assert.match(f1.warnings[0].message, /超过计划回收章/u)

  for (const id of ['f2', 'f3', 'f4']) {
    assert.equal(board.items.find(item => item.id === id).overdue, false)
  }

  assert.deepEqual(board.counts, { active: 2, overdue: 1, recovered: 1, abandoned: 1, total: 4 })
  assert.equal(board.total, 4)
  assert.equal(board.active, 2)
  assert.equal(board.overdue, 1)
  assert.equal(board.recovered, 1)
  assert.equal(board.abandoned, 1)
  // Abandoned entries are excluded from the denominator: 1 / (4 - 1).
  assert.equal(board.recoveryRate, 0.3333)
  assert.equal(board.recoveryRateExcludingAbandoned, 0.3333)
  assert.equal(board.recoveryRateIncludingAbandoned, 0.25)
})

test('buildForeshadowBoard returns an empty board and ignores overdue warnings on terminal items', () => {
  const empty = buildForeshadowBoard()
  assert.deepEqual(empty.items, [])
  assert.deepEqual(empty.counts, { active: 0, overdue: 0, recovered: 0, abandoned: 0, total: 0 })
  assert.equal(empty.recoveryRate, 0)

  const terminal = buildForeshadowBoard(
    [{ id: 'done', 状态: '已回收', 实际回收章: '第3章' }, { id: 'gone', 状态: '已废弃' }],
    [{ id: 'done', code: 'overdue', message: 'ignored' }, { id: 'gone', code: 'overdue', message: 'ignored' }],
  )
  assert.equal(terminal.overdue, 0)
  assert.ok(terminal.items.every(item => item.overdue === false))
  assert.equal(terminal.counts.recovered, 1)
  assert.equal(terminal.counts.abandoned, 1)
  assert.equal(terminal.recoveryRate, 1)
})

// ---------------------------------------------------------------------------
// Progress view

const PROJECT = {
  progress: {
    chapters: 4,
    totalWords: 3300,
    byStatus: { 待规划: 0, 待写作: 0, 草稿: 1, 待审稿: 0, 修改中: 1, 已定稿: 2 },
    draftVersions: 5,
  },
}

const OUTLINE = {
  chapters: [
    { id: 'ch_001', title: '第1章', status: '已定稿', planned_words: 1000, actual_words: 1000, volume: 'vol_01' },
    { id: 'ch_002', title: '第2章', status: '已定稿', planned_words: 1000, actual_words: 1200, volume: 'vol_01' },
    { id: 'ch_003', title: '第3章', status: '修改中', planned_words: 1000, actual_words: 800, volume: 'vol_01' },
    { id: 'ch_004', title: '第4章', status: '草稿', planned_words: 1000, actual_words: 300, volume: 'vol_02' },
  ],
}

const MEMORY = {
  chapterSummaries: [
    { chapter: 'ch_001', summary: '第一章已经定稿并有摘要。' },
    { chapter: 'ch_002', summary: '   ' },
    { chapter: 'ch_003', summary: '未定稿章节即使有摘要也不计入覆盖。' },
  ],
}

test('buildProgressView computes status counts, word totals, chapter progress, volumes and memory coverage', () => {
  const view = buildProgressView(PROJECT, OUTLINE, MEMORY)

  assert.deepEqual(view.statusCounts, {
    待规划: 0,
    待写作: 0,
    草稿: 1,
    待审稿: 0,
    修改中: 1,
    已定稿: 2,
  })
  assert.deepEqual(Object.keys(view.statusCounts), CHAPTER_STATUSES)
  assert.equal(view.plannedTotal, 4000)
  assert.equal(view.actualTotal, 3300)
  assert.equal(view.percent, 82.5)
  assert.equal(view.draftVersions, 5)

  assert.deepEqual(view.chapters.map(chapter => chapter.id), ['ch_001', 'ch_002', 'ch_003', 'ch_004'])
  assert.deepEqual(view.chapters.map(chapter => chapter.progress), [100, 120, 80, 30])
  assert.deepEqual(view.chapters.map(chapter => chapter.percent), [100, 120, 80, 30])
  assert.equal(view.chapters[0].finalized, true)
  assert.equal(view.chapters[0].hasSummary, true)
  assert.equal(view.chapters[1].hasSummary, false)

  assert.deepEqual(
    view.volumes.map(volume => ({
      volume: volume.volume,
      chapterCount: volume.chapterCount,
      plannedTotal: volume.plannedTotal,
      actualTotal: volume.actualTotal,
      finalizedCount: volume.finalizedCount,
      percent: volume.percent,
    })),
    [
      { volume: 'vol_01', chapterCount: 3, plannedTotal: 3000, actualTotal: 3000, finalizedCount: 2, percent: 100 },
      { volume: 'vol_02', chapterCount: 1, plannedTotal: 1000, actualTotal: 300, finalizedCount: 0, percent: 30 },
    ],
  )

  // Only finalized chapters participate: ch_001 has a summary, ch_002 does not.
  assert.deepEqual(view.memoryCoverage, { finalized: 2, withSummary: 1 })
  assert.equal(view.memory.summaryCoverage, 0.5)
})

test('buildProgressView falls back to project progress and returns empty structures safely', () => {
  const fallback = buildProgressView({
    progress: { chapters: 2, totalWords: 1234, byStatus: { 草稿: 1, 已定稿: 1 }, draftVersions: 3 },
  })
  assert.equal(fallback.statusCounts.草稿, 1)
  assert.equal(fallback.statusCounts.已定稿, 1)
  assert.equal(fallback.plannedTotal, 0)
  assert.equal(fallback.actualTotal, 1234)
  assert.equal(fallback.percent, 0)
  assert.equal(fallback.draftVersions, 3)
  assert.deepEqual(fallback.chapters, [])
  assert.deepEqual(fallback.volumes, [])
  assert.deepEqual(fallback.memoryCoverage, { finalized: 1, withSummary: 0 })
  assert.equal(fallback.memory.finalizedChapters, 1)

  // If outline rows omit status, fall back to project.progress.byStatus.
  const statusFallback = buildProgressView(PROJECT, {
    chapters: [{ id: 'ch_001', planned_words: 100, actual_words: 50 }],
  })
  assert.equal(statusFallback.statusCounts.已定稿, 2)
  assert.equal(statusFallback.chapters[0].progress, 50)

  const empty = buildProgressView()
  assert.deepEqual(empty.statusCounts, Object.fromEntries(CHAPTER_STATUSES.map(status => [status, 0])))
  assert.equal(empty.plannedTotal, 0)
  assert.equal(empty.actualTotal, 0)
  assert.equal(empty.percent, 0)
  assert.deepEqual(empty.chapters, [])
  assert.deepEqual(empty.volumes, [])
  assert.deepEqual(empty.memoryCoverage, { finalized: 0, withSummary: 0 })
})

// ---------------------------------------------------------------------------
// Dashboard

test('buildDashboard composes relationships, timeline, foreshadowing and progress', () => {
  const memory = {
    ...MEMORY,
    timeline: TIMELINE,
    foreshadowing: FORESHADOWING,
    foreshadowingWarnings: FORESHADOW_WARNINGS,
  }
  const dashboard = buildDashboard(PROJECT, OUTLINE, memory, CHARACTERS)

  assert.deepEqual(dashboard.relationships, buildRelationshipGraph(CHARACTERS))
  assert.equal(dashboard.relationshipGraph, dashboard.relationships)
  assert.deepEqual(dashboard.timeline.items.map(item => item.id), ['t3', 't2', 't1'])
  assert.deepEqual(dashboard.timeline.byStory.map(item => item.id), ['t2', 't3', 't1'])
  assert.equal(dashboard.foreshadowing, dashboard.foreshadow)
  assert.deepEqual(dashboard.foreshadowing.counts, { active: 2, overdue: 1, recovered: 1, abandoned: 1, total: 4 })
  assert.equal(dashboard.foreshadowing.recoveryRate, 0.3333)
  assert.equal(dashboard.foreshadowing.items.find(item => item.id === 'f1').overdue, true)
  assert.equal(dashboard.progress.percent, 82.5)
  assert.deepEqual(dashboard.progress.memoryCoverage, { finalized: 2, withSummary: 1 })
  assert.equal(dashboard.relationships.nodes.length, 3)
})

test('buildDashboard returns an empty, non-throwing structure for empty inputs', () => {
  for (const call of [
    () => buildDashboard(),
    () => buildDashboard(null, null, null, null),
    () => buildDashboard({}, { chapters: [] }, {}, []),
  ]) {
    let dashboard
    assert.doesNotThrow(() => {
      dashboard = call()
    })

    assert.deepEqual(dashboard.relationships, { nodes: [], edges: [] })
    assert.deepEqual(dashboard.timeline.items, [])
    assert.deepEqual(dashboard.timeline.byNarrative, [])
    assert.deepEqual(dashboard.timeline.byStory, [])
    assert.deepEqual(dashboard.timeline.lines, [])
    assert.deepEqual(dashboard.timeline.chapters, [])

    assert.deepEqual(dashboard.foreshadowing.items, [])
    assert.deepEqual(dashboard.foreshadowing.counts, { active: 0, overdue: 0, recovered: 0, abandoned: 0, total: 0 })
    assert.equal(dashboard.foreshadowing.recoveryRate, 0)

    assert.equal(dashboard.progress.plannedTotal, 0)
    assert.equal(dashboard.progress.actualTotal, 0)
    assert.equal(dashboard.progress.percent, 0)
    assert.deepEqual(dashboard.progress.chapters, [])
    assert.deepEqual(dashboard.progress.volumes, [])
    assert.deepEqual(dashboard.progress.memoryCoverage, { finalized: 0, withSummary: 0 })
    assert.equal(dashboard.summary.relationshipCount, 0)
    assert.equal(dashboard.summary.timelineEventCount, 0)
    assert.equal(dashboard.summary.foreshadowingTotal, 0)
    assert.equal(dashboard.summary.chapterCount, 0)
  }
})
