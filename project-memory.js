/**
 * Canonical long-term memory stored only in the project's own MD/CSV files:
 * 04_state/characters_state.md, character_state_history.csv, timeline.md,
 * foreshadowing.csv and 04_state/memory/*.md|csv. Pending AI memory patches
 * live under .novel/proposals and never reach canon until the author confirms
 * both chapter finalization and proposal application.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LibraryError, isRecord } from './core.js'
import { splitBlocksWithOffsets } from './retrieval.js'
import {
  CHAPTER_STATUSES,
  FORESHADOW_STATUSES,
  chapterNumber,
  ensureCsvColumns,
  getSection,
  parseMarkdownSections,
  parseMarkdownTable,
  renderMarkdownSections,
  renderMarkdownTable,
  setSection,
  stringifyCsv,
} from './project-format.js'
import {
  CHAPTER_SUMMARY_HEADERS,
  CHARACTER_STATE_HEADERS,
  FORESHADOW_HEADERS,
  HISTORY_HEADERS,
  ITEM_HEADERS,
  PROGRESS_HEADERS,
  TIMELINE_HEADERS,
  VOLUME_SUMMARY_HEADERS,
  withProjectRead,
  withProjectTransaction,
} from './project-store.js'

const TABLE_START = '<!-- novel:managed-table:start -->'
const TABLE_END = '<!-- novel:managed-table:end -->'

function clean(value, max = 20000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-field', '字段必须是字符串。')
  const str = value.replace(/\r\n?/g, '\n').trim()
  if (str.length > max) throw new LibraryError('field-too-long', `内容超过 ${max} 个字符。`)
  return str
}

// ---------------------------------------------------------------------------
// Block-level references (P1-3). A reference points at a paragraph of a
// chapter version by the sha256 of its normalized text. When a later chapter
// version no longer contains that paragraph the reference is only marked
// stale — it is never deleted or rewritten.

const REFERENCE_HASH = /^[0-9a-f]{8,128}$/i

export function normalizeBlockText(textValue) {
  return String(textValue ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[ \t]+$/g, '')).join('\n').trim()
}

export function chapterBlockHash(textValue) {
  return createHash('sha256').update(normalizeBlockText(textValue)).digest('hex')
}

/** Split chapter text into blocks with stable hashes and exact offsets. */
export function splitChapterBlocks(textValue) {
  return splitBlocksWithOffsets(textValue).map(block => ({
    block_hash: chapterBlockHash(block.text),
    quote: block.text,
    char_start: block.start,
    char_end: block.end,
  }))
}

export function normalizeReferences(list) {
  if (list === undefined || list === null) return []
  if (!Array.isArray(list)) throw new LibraryError('invalid-reference', 'references 必须是数组。')
  if (list.length > 200) throw new LibraryError('invalid-reference', 'references 最多 200 条。')
  return list.map((item, index) => {
    if (!isRecord(item)) throw new LibraryError('invalid-reference', `references[${index}] 必须是对象。`)
    const chapterId = String(item.chapter_id ?? item.chapterId ?? '').trim()
    if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-reference', `references[${index}].chapter_id 必须是 ch_NNN 形式。`)
    const blockHash = String(item.block_hash ?? item.blockHash ?? '').trim().toLowerCase()
    if (!REFERENCE_HASH.test(blockHash)) throw new LibraryError('invalid-reference', `references[${index}].block_hash 无效。`)
    const version = String(item.version ?? '').trim().slice(0, 20)
    const quote = clean(item.quote === undefined || item.quote === null ? '' : String(item.quote), 4000)
    const charStart = Number.isInteger(item.char_start) && item.char_start >= 0 ? item.char_start : 0
    const charEnd = Number.isInteger(item.char_end) && item.char_end >= charStart ? item.char_end : charStart
    return { chapter_id: chapterId, version, block_hash: blockHash, quote, char_start: charStart, char_end: charEnd, stale: item.stale === true }
  })
}

function parseReferencesCell(cell) {
  if (!cell) return []
  try { return normalizeReferences(JSON.parse(cell)) } catch { return [] }
}

async function latestChapterBlocks(session, chapterId) {
  const progress = csvRows((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS)
  const row = progress.find(item => item.id === chapterId)
  const version = String(row?.current_version || row?.accepted_version || '').trim()
  if (!version) return { version: '', blocks: [], hashes: new Set() }
  const text = await session.read(`05_drafts/${chapterId}/${version}.md`)
  if (text === null || text === undefined) return { version, blocks: [], hashes: new Set() }
  const blocks = splitChapterBlocks(text)
  return { version, blocks, hashes: new Set(blocks.map(block => block.block_hash)) }
}

async function annotateReferencesWithSession(session, references, cache = new Map()) {
  const out = []
  for (const ref of normalizeReferences(references)) {
    let entry = cache.get(ref.chapter_id)
    if (!entry) { entry = await latestChapterBlocks(session, ref.chapter_id); cache.set(ref.chapter_id, entry) }
    const next = { ...ref }
    if (!next.version && entry.version) next.version = entry.version
    if (!next.quote || next.char_end <= next.char_start) {
      const block = entry.blocks.find(item => item.block_hash === ref.block_hash)
      if (block) { next.quote = block.quote; next.char_start = block.char_start; next.char_end = block.char_end }
    }
    next.stale = !entry.hashes.has(ref.block_hash)
    out.push(next)
  }
  return out
}

/** Re-evaluate references against each chapter's latest draft version. */
export async function annotateReferencesStale(workspace, projectRef, references) {
  return withProjectRead(workspace, projectRef, async session => annotateReferencesWithSession(session, references))
}

function csvRows(textValue, headers) {
  return ensureCsvColumns(textValue, headers).rows
}

function managedSlice(textValue) {
  const text = String(textValue ?? '')
  const start = text.indexOf(TABLE_START)
  if (start < 0) return text
  const end = text.indexOf(TABLE_END, start + TABLE_START.length)
  if (end < 0) return text
  return text.slice(start + TABLE_START.length, end)
}

function hasAllHeaders(parsed, headers) {
  return parsed.headers.length > 0 && headers.every(header => parsed.headers.includes(header))
}

function onlyManagedLines(textValue, title, headers) {
  if (!textValue || textValue.trim() === '') return true
  const parsed = parseMarkdownTable(textValue)
  if (!hasAllHeaders(parsed, headers)) return false
  const remaining = String(textValue).split(/\r?\n/).filter(line => !/^\s*\|/.test(line) && line.trim() !== '' && line.trim() !== `# ${title}`)
  return remaining.length === 0
}

function renderManagedTable(original, title, headers, rows, sectionTitle = '结构化表格（插件维护）') {
  const table = renderMarkdownTable(headers, rows)
  const block = `${TABLE_START}\n${table}${TABLE_END}\n`
  if (original && original.includes(TABLE_START) && original.includes(TABLE_END)) {
    const start = original.indexOf(TABLE_START)
    const end = original.indexOf(TABLE_END, start)
    return `${original.slice(0, start)}${block}${original.slice(end + TABLE_END.length)}`.replace(/\n{3,}/g, '\n\n')
  }
  if (!original || original.trim() === '') return `# ${title}\n\n${block}`
  if (onlyManagedLines(original, title, headers)) return `# ${title}\n\n${block}`
  // Human-authored custom format: keep every original line and append the
  // plugin-managed table under a clearly separated section. Nothing is
  // converted or overwritten.
  return `${original.trimEnd()}\n\n## ${sectionTitle}\n\n${block}`
}

function parseStates(textValue) {
  const parsed = parseMarkdownTable(managedSlice(textValue))
  if (!hasAllHeaders(parsed, CHARACTER_STATE_HEADERS)) return []
  const rows = parsed.rows.map(row => Object.fromEntries(CHARACTER_STATE_HEADERS.map(header => [header, row[header] || ''])))
  return rows.filter(row => row.character || row['姓名'])
}

function renderStates(rows, original = '') {
  return renderManagedTable(original, '人物当前状态', CHARACTER_STATE_HEADERS, rows, '结构化状态表（插件维护）')
}

function parseTimeline(textValue) {
  const parsed = parseMarkdownTable(managedSlice(textValue))
  if (!hasAllHeaders(parsed, TIMELINE_HEADERS)) return []
  return parsed.rows.map(row => Object.fromEntries(TIMELINE_HEADERS.map(header => [header, row[header] || '']))).filter(row => row.id)
}

function renderTimeline(rows, original = '') {
  return renderManagedTable(original, '时间线', TIMELINE_HEADERS, rows, '结构化时间线（插件维护）')
}

function progressRows(session) {
  return csvRows(session.readSync ? '' : '', PROGRESS_HEADERS)
}

export function foreshadowWarnings(rows, currentChapter = 0) {
  const warnings = []
  const seen = new Set()
  for (const row of rows) {
    const id = row.id || '(无 id)'
    if (seen.has(row.id)) warnings.push({ code: 'duplicate-id', id, severity: 'error', message: `伏笔 id 重复：${id}` })
    seen.add(row.id)
    const planted = chapterNumber(row['埋设章'])
    const planned = chapterNumber(row['计划回收章'])
    const actual = chapterNumber(row['实际回收章'])
    const status = row['状态']
    if (row['计划回收章'] && planned === 0) warnings.push({ code: 'invalid-chapter', id, severity: 'warning', message: `伏笔 ${id} 的计划回收章无法解析：${row['计划回收章']}` })
    if (planned > 0 && planted > 0 && planned < planted) warnings.push({ code: 'plan-before-plant', id, severity: 'warning', message: `伏笔 ${id} 的计划回收章早于埋设章。` })
    if (actual > 0 && planted > 0 && actual < planted) warnings.push({ code: 'early-recovery', id, severity: 'warning', message: `伏笔 ${id} 的实际回收章早于埋设章（可能提前泄露或误填）。` })
    if (status === '已回收' && actual === 0) warnings.push({ code: 'recovered-without-chapter', id, severity: 'warning', message: `伏笔 ${id} 标为已回收，但没有填写实际回收章。` })
    if (actual > 0 && status !== '已回收') warnings.push({ code: 'recovery-status-mismatch', id, severity: 'warning', message: `伏笔 ${id} 已填写实际回收章，但状态仍是「${status || '空'}」。` })
    if (currentChapter > 0 && planned > 0 && currentChapter > planned && !['已回收', '已废弃'].includes(status)) {
      warnings.push({ code: 'overdue', id, severity: 'warning', message: `伏笔 ${id} 计划在第 ${planned} 章回收，当前已写到第 ${currentChapter} 章仍未回收。` })
    }
    if (['已埋设', '推进中', '待回收', '已回收'].includes(status) && planted === 0) warnings.push({ code: 'missing-planted-chapter', id, severity: 'warning', message: `伏笔 ${id} 状态为「${status}」，缺少埋设章。` })
  }
  const byTitle = new Map()
  for (const row of rows) {
    if (!row['标题'] || row['状态'] === '已废弃') continue
    const key = row['标题'].trim()
    if (byTitle.has(key)) warnings.push({ code: 'duplicate-title', id: row.id, severity: 'warning', message: `未回收伏笔里有同名条目“${key}”（${byTitle.get(key)} 与 ${row.id}），可能重复或冲突。` })
    else byTitle.set(key, row.id)
  }
  return warnings
}

function currentWrittenChapter(progress) {
  let max = 0
  for (const row of progress) {
    if (['草稿', '待审稿', '修改中', '已定稿'].includes(row.status)) max = Math.max(max, chapterNumber(row.id))
  }
  return max
}

function findRow(rows, id) {
  return rows.find(row => row.id === id)
}

function applyCharacterStateToFiles(cache, input, now, chapter) {
  const characterId = String(input.character || input.id || '')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(characterId)) throw new LibraryError('invalid-character', '角色状态必须指定有效的角色 ID。')
  const charFile = `02_characters/${characterId}.md`
  const charText = cache.get(charFile)
  if (charText === undefined || charText === null) throw new LibraryError('not-found', `角色不存在：${characterId}`)
  const charParsed = parseMarkdownSections(charText)
  let stateRows = parseStates(cache.get('04_state/characters_state.md') || '')
  let row = stateRows.find(item => item.character === characterId)
  if (!row) {
    row = Object.fromEntries(CHARACTER_STATE_HEADERS.map(header => [header, '']))
    row.character = characterId
    stateRows.push(row)
  }
  row['姓名'] = charParsed.title || row['姓名']
  const mapping = {
    location: '位置', condition: '状态', known: '已知信息', unknown: '未知信息', relationships: '关系', possessions: '持有物',
    位置: '位置', 状态: '状态', 已知信息: '已知信息', 未知信息: '未知信息', 关系: '关系', 持有物: '持有物',
  }
  for (const [key, header] of Object.entries(mapping)) {
    if (input[key] !== undefined) row[header] = clean(input[key], 12000)
  }
  row['更新章节'] = clean(chapter || input.chapter, 60) || row['更新章节'] || ''
  row['更新原因'] = clean(input.reason, 2000) || row['更新原因'] || ''
  cache.set('04_state/characters_state.md', renderStates(stateRows, cache.get('04_state/characters_state.md') || ''))
  const history = csvRows(cache.get('04_state/character_state_history.csv') || '', HISTORY_HEADERS)
  history.push({ ...row, recorded_at: now })
  cache.set('04_state/character_state_history.csv', stringifyCsv(HISTORY_HEADERS, history))

  // Keep the character card's summary and appearance pointers in sync.
  let sections = charParsed.sections.map(section => ({ ...section }))
  const parts = [row['位置'] && `位置：${row['位置']}`, row['状态'] && `状态：${row['状态']}`].filter(Boolean)
  setSection(sections, '当前状态', `${parts.join('；')}${row['更新章节'] ? `（更新于 ${row['更新章节']}${row['更新原因'] ? `：${row['更新原因']}` : ''}）` : ''}`)
  if (chapter) {
    const first = getSection(sections, '首次登场章节')
    if (first.trim() === '') setSection(sections, '首次登场章节', chapter)
    setSection(sections, '最近出现章节', chapter)
  }
  if (input.known !== undefined || input.knownInfo !== undefined) setSection(sections, '已知信息', clean(input.known ?? input.knownInfo, 12000))
  if (input.unknown !== undefined || input.unknownInfo !== undefined) setSection(sections, '未知信息', clean(input.unknown ?? input.unknownInfo, 12000))
  cache.set(charFile, renderMarkdownSections({ title: charParsed.title || characterId, preamble: charParsed.preamble || '', sections }))
  return row
}

function applyTimelineToFiles(cache, input, now) {
  const rows = parseTimeline(cache.get('04_state/timeline.md') || '')
  let id = clean(input.id, 80)
  const mapping = {
    storyTime: '故事时间', narrativeOrder: '叙述顺序', chapter: '章节', line: '故事线', title: '标题', description: '描述', characters: '人物', status: '状态',
  }
  let row = rows.find(item => item.id === id)
  if (!row) {
    id = id || `tl_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new LibraryError('invalid-id', '时间线事件 ID 只能包含字母、数字、下划线和连字符。')
    row = Object.fromEntries(TIMELINE_HEADERS.map(header => [header, '']))
    row.id = id
    rows.push(row)
  }
  for (const [key, header] of Object.entries(mapping)) if (input[key] !== undefined) row[header] = clean(input[key], 12000)
  for (const header of TIMELINE_HEADERS) if (input[header] !== undefined) row[header] = clean(input[header], 12000)
  if (!row['标题'] && !row['描述']) throw new LibraryError('invalid-field', '时间线事件至少要填写标题或描述。')
  if (row['章节'] === '') row['章节'] = clean(input.chapter, 60)
  cache.set('04_state/timeline.md', renderTimeline(rows, cache.get('04_state/timeline.md') || ''))
  return row
}

function applyForeshadowToFiles(cache, input, now) {
  const originalCsv = cache.get('04_state/foreshadowing.csv') || ''
  const { headers: csvHeaders, rows } = ensureCsvColumns(originalCsv, FORESHADOW_HEADERS)
  let id = clean(input.id, 60)
  let row = rows.find(item => item.id === id)
  if (!row) {
    id = id || `fs_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(id)) throw new LibraryError('invalid-id', '伏笔 ID 只能包含字母、数字、下划线和连字符。')
    row = Object.fromEntries(FORESHADOW_HEADERS.map(header => [header, '']))
    row.id = id
    row['状态'] = '待埋设'
    rows.push(row)
  }
  const mapping = {
    title: '标题', content: '内容', plantedChapter: '埋设章', characters: '涉及人物', relatedPlot: '关联剧情', progress: '推进记录',
    plannedChapter: '计划回收章', actualChapter: '实际回收章', importance: '重要程度', status: '状态', note: '更新说明',
  }
  for (const [key, header] of Object.entries(mapping)) if (input[key] !== undefined) row[header] = clean(input[key], 8000)
  for (const header of FORESHADOW_HEADERS) if (input[header] !== undefined) row[header] = clean(input[header], 8000)
  if (row['状态'] && !FORESHADOW_STATUSES.includes(row['状态'])) throw new LibraryError('invalid-field', `伏笔状态无效：${row['状态']}（允许：${FORESHADOW_STATUSES.join('/')}）`)
  if (!row['状态']) row['状态'] = '待埋设'
  if (!row['内容'] && !row['标题']) throw new LibraryError('invalid-field', '伏笔必须填写内容或标题。')
  if (!row['标题']) row['标题'] = row['内容'].slice(0, 40)
  // 更新说明 acts as a compact recent note; full progression stays in 推进记录.
  row['更新说明'] = clean(input.note, 2000) || row['更新说明']
  cache.set('04_state/foreshadowing.csv', stringifyCsv(csvHeaders, rows))
  return { row, rows }
}

function applyItemToFiles(cache, input, now) {
  const rows = csvRows(cache.get('04_state/memory/items.csv') || '', ITEM_HEADERS)
  let id = clean(input.id, 60)
  let row = rows.find(item => item.id === id)
  if (!row) {
    id = id || `item_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(id)) throw new LibraryError('invalid-id', '物品 ID 格式无效。')
    row = Object.fromEntries(ITEM_HEADERS.map(header => [header, '']))
    row.id = id
    rows.push(row)
  }
  const mapping = { item: 'item', owner: 'owner', location: 'location', status: 'status', chapter: 'chapter', notes: 'notes' }
  for (const [key, header] of Object.entries(mapping)) if (input[key] !== undefined) row[header] = clean(input[key], 4000)
  if (!row.item) throw new LibraryError('invalid-field', '物品名称不能为空。')
  cache.set('04_state/memory/items.csv', stringifyCsv(ITEM_HEADERS, rows))
  return row
}

function upsertSummaryRow(rows, keyName, key, fields, now) {
  let row = rows.find(item => item[keyName] === key)
  if (!row) {
    row = Object.fromEntries([...new Set([...Object.keys(fields), keyName])].map(header => [header, '']))
    rows.push(row)
  }
  row[keyName] = key
  for (const [keyField, value] of Object.entries(fields)) row[keyField] = clean(value, 12000)
  row.updated_at = now
  return row
}

function applyChapterSummaryToFiles(cache, input, now) {
  const chapter = String(input.chapter || '')
  if (!/^ch_\d+$/.test(chapter)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
  const progress = csvRows(cache.get('04_state/chapter_progress.csv') || '', PROGRESS_HEADERS)
  const row = progress.find(item => item.id === chapter)
  if (!row || row.status !== '已定稿') throw new LibraryError('chapter-not-finalized', '正文尚未由作者确认定稿，不能写入正式章节记忆。')
  const outline = parseMarkdownSections(cache.get(`03_outline/${chapter}.md`) || '')
  const rows = csvRows(cache.get('04_state/memory/chapter_summaries.csv') || '', CHAPTER_SUMMARY_HEADERS)
  let summary = rows.find(item => item.chapter === chapter)
  if (!summary) { summary = Object.fromEntries(CHAPTER_SUMMARY_HEADERS.map(header => [header, ''])); rows.push(summary) }
  summary.chapter = chapter
  summary.title = outline.meta.title || outline.title || summary.title
  if (input.summary !== undefined) summary.summary = clean(input.summary, 12000)
  if (input.characters !== undefined) summary.characters = Array.isArray(input.characters) ? input.characters.join(', ') : clean(input.characters, 2000)
  if (input.events !== undefined) summary.events = Array.isArray(input.events) ? input.events.join('；') : clean(input.events, 12000)
  if (input.openConflicts !== undefined) summary.open_conflicts = Array.isArray(input.openConflicts) ? input.openConflicts.join('；') : clean(input.openConflicts, 12000)
  if (input.references !== undefined) summary.references = JSON.stringify(normalizeReferences(input.references))
  summary.version = row.current_version || ''
  summary.updated_at = now
  cache.set('04_state/memory/chapter_summaries.csv', stringifyCsv(CHAPTER_SUMMARY_HEADERS, rows))
  return summary
}

function ensureCacheDefaults(session, cache) {
  // Cache is a Map<path,text|null>; preload the state files we may touch.
  return Promise.all([
    session.read('04_state/characters_state.md').then(text => cache.set('04_state/characters_state.md', text || '')),
    session.read('04_state/character_state_history.csv').then(text => cache.set('04_state/character_state_history.csv', text || stringifyCsv(HISTORY_HEADERS, []))),
    session.read('04_state/timeline.md').then(text => cache.set('04_state/timeline.md', text || '# 时间线\n\n' + renderMarkdownTable(TIMELINE_HEADERS, []))),
    session.read('04_state/foreshadowing.csv').then(text => cache.set('04_state/foreshadowing.csv', text || stringifyCsv(FORESHADOW_HEADERS, []))),
    session.read('04_state/memory/items.csv').then(text => cache.set('04_state/memory/items.csv', text || stringifyCsv(ITEM_HEADERS, []))),
    session.read('04_state/memory/chapter_summaries.csv').then(text => cache.set('04_state/memory/chapter_summaries.csv', text || stringifyCsv(CHAPTER_SUMMARY_HEADERS, []))),
    session.read('04_state/memory/volume_summaries.csv').then(text => cache.set('04_state/memory/volume_summaries.csv', text || stringifyCsv(VOLUME_SUMMARY_HEADERS, []))),
    session.read('04_state/chapter_progress.csv').then(text => cache.set('04_state/chapter_progress.csv', text || stringifyCsv(PROGRESS_HEADERS, []))),
  ])
}

function mutateCache(session, cache, mutator) {
  return withCacheWriter(session, cache, mutator)
}

async function withCacheWriter(session, cache, mutator) {
  const virtual = {
    get(path) { return cache.has(path) ? cache.get(path) : undefined },
    set(path, value) { cache.set(path, value) },
  }
  // Load unknown project files lazily when accessed via preload helpers.
  const result = await mutator(virtual)
  for (const [path, value] of cache.entries()) {
    if (path.includes('chapter_state_history') || path.includes('chapter_progress') || path.endsWith('.csv') || path.endsWith('.md')) {
      // Only write paths that changed from the session's current content.
      const original = await session.read(path)
      if (typeof value === 'string' && value !== original) await session.write(path, value)
    }
  }
  return result
}

export async function updateCharacterState(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const cache = new Map()
    await ensureCacheDefaults(session, cache)
    const characterId = String(input.character || input.id || '')
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(characterId)) throw new LibraryError('invalid-character', '角色状态必须指定有效的角色 ID。')
    const charText = await session.read(`02_characters/${characterId}.md`)
    if (charText === null) throw new LibraryError('not-found', `角色不存在：${characterId}`)
    cache.set(`02_characters/${characterId}.md`, charText)
    const now = new Date().toISOString()
    const chapter = clean(input.chapter, 60)
    let row
    const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
    row = applyCharacterStateToFiles(virtual, input, now, chapter)
    // Flush all cache entries that differ from disk.
    for (const [path, value] of cache.entries()) {
      if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
    }
    return row
  }, { kind: 'update-character-state' })
}

export async function upsertTimelineEvent(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const cache = new Map()
    await ensureCacheDefaults(session, cache)
    const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
    const row = applyTimelineToFiles(virtual, input, new Date().toISOString())
    for (const [path, value] of cache.entries()) if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
    return row
  }, { kind: 'upsert-timeline' })
}

export async function deleteTimelineEvent(workspace, projectRef, id) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const rows = parseTimeline((await session.read('04_state/timeline.md')) || '')
    const next = rows.filter(row => row.id !== id)
    if (next.length === rows.length) throw new LibraryError('not-found', '时间线事件不存在。')
    await session.write('04_state/timeline.md', renderTimeline(next, (await session.read('04_state/timeline.md')) || ''))
    return { id }
  }, { kind: 'delete-timeline' })
}

export async function upsertForeshadowing(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const cache = new Map()
    await ensureCacheDefaults(session, cache)
    const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
    const { row, rows } = applyForeshadowToFiles(virtual, input, new Date().toISOString())
    const progress = csvRows(cache.get('04_state/chapter_progress.csv') || '', PROGRESS_HEADERS)
    const current = currentWrittenChapter(progress)
    const warnings = foreshadowWarnings(rows, current)
    for (const [path, value] of cache.entries()) if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
    return { item: row, warnings: warnings.filter(warning => warning.id === row.id) }
  }, { kind: 'upsert-foreshadowing' })
}

export async function deleteForeshadowing(workspace, projectRef, id) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const originalCsv = (await session.read('04_state/foreshadowing.csv')) || ''
    const { headers, rows } = ensureCsvColumns(originalCsv, FORESHADOW_HEADERS)
    const next = rows.filter(row => row.id !== id)
    if (next.length === rows.length) throw new LibraryError('not-found', '伏笔不存在。')
    await session.write('04_state/foreshadowing.csv', stringifyCsv(headers, next))
    return { id }
  }, { kind: 'delete-foreshadowing' })
}

export async function upsertItem(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const cache = new Map()
    await ensureCacheDefaults(session, cache)
    const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
    const row = applyItemToFiles(virtual, input, new Date().toISOString())
    for (const [path, value] of cache.entries()) if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
    return row
  }, { kind: 'upsert-item' })
}

export async function deleteItem(workspace, projectRef, id) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const original = (await session.read('04_state/memory/items.csv')) || ''
    const { headers, rows } = ensureCsvColumns(original, ITEM_HEADERS)
    const next = rows.filter(row => row.id !== id)
    if (next.length === rows.length) throw new LibraryError('not-found', '重要物品不存在。')
    await session.write('04_state/memory/items.csv', stringifyCsv(headers, next))
    return { id }
  }, { kind: 'delete-item' })
}

export async function saveMemorySummary(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const scope = input.scope
    const now = new Date().toISOString()
    if (scope === 'book') {
      const raw = (await session.read('04_state/memory/book_summary.md')) || renderMarkdownSections({ title: '全书摘要', sections: [{ title: '全书摘要', content: '' }] })
      const parsed = parseMarkdownSections(raw)
      if (input.summary !== undefined) setSection(parsed.sections, '全书摘要', clean(input.summary, 20000))
      if (input.sections && isRecord(input.sections)) {
        for (const [title, content] of Object.entries(input.sections)) setSection(parsed.sections, title, clean(content, 20000))
      }
      await session.write('04_state/memory/book_summary.md', renderMarkdownSections({ title: parsed.title || '全书摘要', preamble: parsed.preamble || '', sections: parsed.sections }))
      return { scope: 'book' }
    }
    if (scope === 'volume') {
      const volume = clean(input.volume || input.key, 60)
      if (!/^vol_\d+$/.test(volume)) throw new LibraryError('invalid-field', '需要有效的卷 ID（vol_01）。')
      const rows = csvRows((await session.read('04_state/memory/volume_summaries.csv')) || '', VOLUME_SUMMARY_HEADERS)
      const fields = {
        title: clean(input.title, 200),
        summary: clean(input.summary, 12000),
        key_events: Array.isArray(input.keyEvents) ? input.keyEvents.join('；') : clean(input.keyEvents, 12000),
        open_conflicts: Array.isArray(input.openConflicts) ? input.openConflicts.join('；') : clean(input.openConflicts, 12000),
      }
      const existing = rows.find(row => row.volume === volume)
      for (const [key, value] of Object.entries(fields)) if (value === '' && existing) fields[key] = existing[key] || ''
      const row = upsertSummaryRow(rows, 'volume', volume, fields, now)
      await session.write('04_state/memory/volume_summaries.csv', stringifyCsv(VOLUME_SUMMARY_HEADERS, rows))
      return { scope: 'volume', row }
    }
    if (scope === 'chapter') {
      const cache = new Map()
      await ensureCacheDefaults(session, cache)
      const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
      const row = applyChapterSummaryToFiles(virtual, input, now)
      for (const [path, value] of cache.entries()) if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
      return { scope: 'chapter', row }
    }
    throw new LibraryError('invalid-field', '摘要范围必须是 book / volume / chapter。')
  }, { kind: 'save-memory-summary' })
}

export async function getMemory(workspace, projectRef, options = {}) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const bookRaw = (await session.read('04_state/memory/book_summary.md')) || ''
    const book = parseMarkdownSections(bookRaw)
    const progress = csvRows((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS)
    const foreshadowing = csvRows((await session.read('04_state/foreshadowing.csv')) || '', FORESHADOW_HEADERS)
    const currentChapter = currentWrittenChapter(progress)
    const proposals = []
    // Writing context needs the confirmed ledger, never every historical review
    // report or pending proposal. Full memory reads keep the existing contract.
    if (options?.contextOnly !== true) {
      for (const entry of await session.list('.novel/proposals')) {
        if (!entry.isFile || !entry.name.endsWith('.json')) continue
        try {
          const value = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}')
          if (value && value.type === 'chapter-memory') proposals.push({ ...value, fileName: entry.name })
        } catch {}
      }
    }
    return {
      projectId: meta.id,
      bookSummary: getSection(book.sections, '全书摘要'),
      bookSummarySections: book.sections,
      volumeSummaries: csvRows((await session.read('04_state/memory/volume_summaries.csv')) || '', VOLUME_SUMMARY_HEADERS),
      chapterSummaries: csvRows((await session.read('04_state/memory/chapter_summaries.csv')) || '', CHAPTER_SUMMARY_HEADERS)
        .map(row => ({ ...row, references: parseReferencesCell(row.references) })),
      characterStates: parseStates((await session.read('04_state/characters_state.md')) || ''),
      stateHistory: options?.contextOnly === true ? [] : csvRows((await session.read('04_state/character_state_history.csv')) || '', HISTORY_HEADERS),
      foreshadowing,
      foreshadowingWarnings: foreshadowWarnings(foreshadowing, currentChapter),
      timeline: parseTimeline((await session.read('04_state/timeline.md')) || ''),
      items: csvRows((await session.read('04_state/memory/items.csv')) || '', ITEM_HEADERS),
      pendingProposals: proposals.filter(proposal => proposal.status !== 'applied' && proposal.status !== 'rejected'),
      proposals,
      currentChapter,
    }
  })
}

function assertProposalPayload(proposal, chapter) {
  if (!isRecord(proposal)) throw new LibraryError('invalid-proposal', '记忆候选必须是 JSON 对象。')
  if (proposal.type !== 'chapter-memory') throw new LibraryError('invalid-proposal', '只支持 chapter-memory 类型的记忆候选。')
  if (String(proposal.chapter || '') !== chapter) throw new LibraryError('invalid-proposal', '候选的章节与存放路径不一致。')
  const payload = proposal.payload
  if (!isRecord(payload)) throw new LibraryError('invalid-proposal', '候选缺少 payload 对象。')
  for (const key of ['characterStates', 'timeline', 'foreshadowing', 'items']) {
    if (payload[key] !== undefined && !Array.isArray(payload[key])) throw new LibraryError('invalid-proposal', `payload.${key} 必须是数组。`)
  }
  // P1-3: optional block references. Old proposals without this field remain valid.
  if (payload.references !== undefined) normalizeReferences(payload.references)
}

/**
 * Store a candidate memory patch proposed by the session AI. It never edits
 * canonical memory; application is a separate owner-confirmed operation.
 */
export async function proposeChapterMemory(workspace, projectRef, input = {}) {
  const chapter = String(input.chapter || '')
  if (!/^ch_\d+$/.test(chapter)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
  const payload = input.payload
  if (!isRecord(payload)) throw new LibraryError('invalid-proposal', '记忆候选缺少 payload。')
  const proposal = {
    formatVersion: 1,
    id: `mem_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
    type: 'chapter-memory',
    chapter,
    createdAt: new Date().toISOString(),
    createdBy: String(input.createdBy || 'session-ai'),
    status: 'pending',
    payload,
  }
  if (typeof input.sourceVersion === 'string' && input.sourceVersion.trim() !== '') proposal.sourceVersion = input.sourceVersion.trim().slice(0, 20)
  if (typeof input.sourceRunId === 'string' && input.sourceRunId.trim() !== '') proposal.sourceRunId = input.sourceRunId.trim().slice(0, 100)
  if (isRecord(input.model)) proposal.model = { provider: String(input.model.provider || '').slice(0, 120), model: String(input.model.model || '').slice(0, 160) }
  if (Array.isArray(input.warnings)) proposal.warnings = input.warnings.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim().slice(0, 500)).slice(0, 30)
  assertProposalPayload(proposal, chapter)
  return withProjectTransaction(workspace, projectRef, async session => {
    if ((await session.read(`03_outline/${chapter}.md`)) === null) throw new LibraryError('chapter-not-found', `找不到章节：${chapter}`)
    // Auto-generation runs only after acceptance. Manual/session proposals keep
    // the old contract (no sourceVersion) and are checked at apply time.
    if (input.sourceVersion) {
      const progress = csvRows((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS)
      const row = progress.find(item => item.id === chapter)
      if (!row || row.status !== '已定稿' || row.accepted_version !== String(input.sourceVersion)) {
        throw new LibraryError('chapter-not-accepted', '候选记忆只能基于当前作者验收定稿的最终正文生成。')
      }
      // A crash between creating the candidate and updating its background job
      // must not cause a second model call or duplicate candidate for the same
      // accepted run/version. An author-rejected candidate does not block a retry.
      if (input.sourceRunId) {
        for (const entry of await session.list('.novel/proposals')) {
          if (!entry.isFile || !entry.name.endsWith('.json')) continue
          let existing
          try { existing = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}') } catch { continue }
          if (existing && existing.sourceRunId === proposal.sourceRunId && existing.sourceVersion === proposal.sourceVersion && existing.status !== 'rejected') {
            return { ...existing, fileName: `.novel/proposals/${entry.name}`, existing: true }
          }
        }
      }
    }
    const fileName = `.novel/proposals/memory-${chapter}-${proposal.id}.json`
    if (payload.references !== undefined) {
      // Fill quote/offsets when omitted and flag references that already point
      // at text the latest chapter version no longer contains.
      proposal.payload = { ...payload, references: await annotateReferencesWithSession(session, payload.references) }
    }
    await session.write(fileName, JSON.stringify(proposal, null, 2) + '\n')
    return { ...proposal, fileName }
  }, { kind: 'propose-memory' })
}

export async function applyMemoryProposal(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) throw new LibraryError('confirmation-required', '应用候选记忆必须由作者明确确认。')
  const proposalId = String(input.proposalId || '')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(proposalId)) throw new LibraryError('invalid-proposal', '候选记忆 ID 无效。')
  return withProjectTransaction(workspace, projectRef, async session => {
    let fileName = ''
    let proposal = null
    const proposals = []
    for (const entry of await session.list('.novel/proposals')) {
      if (!entry.isFile || !entry.name.endsWith('.json')) continue
      try {
        const value = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}')
        if (value && value.id) proposals.push({ fileName: `.novel/proposals/${entry.name}`, value })
        if (value && value.id === proposalId) { fileName = `.novel/proposals/${entry.name}`; proposal = value }
      } catch {}
    }
    if (!proposal) throw new LibraryError('proposal-not-found', '找不到候选记忆。')
    if (proposal.status === 'applied') throw new LibraryError('proposal-applied', '这份候选记忆已经应用过。')
    if (proposal.status === 'rejected') throw new LibraryError('proposal-rejected', '这份候选记忆已被驳回。')
    if (proposal.sourceRunId && proposals.some(item => item.value.id !== proposalId && item.value.sourceRunId === proposal.sourceRunId && item.value.status === 'applied')) {
      throw new LibraryError('proposal-run-already-applied', '这次验收运行产生的另一份候选记忆已经应用过；同一份最终正文只允许应用一次，避免重复写入新时间线/物品。')
    }
    const chapter = proposal.chapter
    assertProposalPayload(proposal, chapter)
    const progress = csvRows((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS)
    const progressRow = progress.find(row => row.id === chapter)
    if (!progressRow || progressRow.status !== '已定稿') throw new LibraryError('chapter-not-finalized', '只有作者确认定稿的章节才能更新正式剧情记忆。请先确认定稿本章正文。')
    if (proposal.sourceVersion && progressRow.accepted_version !== proposal.sourceVersion) {
      throw new LibraryError('proposal-stale', `这份候选记忆基于 ${proposal.sourceVersion} 生成，但当前正式验收版本是 ${progressRow.accepted_version || '（无）'}；不能用旧正文的候选覆盖新定稿的账本，请基于最新验收正文重新生成。`)
    }
    const cache = new Map()
    await ensureCacheDefaults(session, cache)
    const payload = proposal.payload
    const virtual = { get: path => cache.get(path), set: (path, value) => cache.set(path, value) }
    const now = new Date().toISOString()
    const counts = { characterStates: 0, timeline: 0, foreshadowing: 0, items: 0, summary: 0 }
    for (const state of payload.characterStates || []) {
      const characterId = String(state.character || state.id || '')
      if (/^[A-Za-z0-9_-]{1,80}$/.test(characterId)) {
        const charFile = `02_characters/${characterId}.md`
        if (!cache.has(charFile)) cache.set(charFile, await session.read(charFile))
      }
      applyCharacterStateToFiles(virtual, { ...state, chapter: state.chapter || chapter }, now, state.chapter || chapter)
      counts.characterStates += 1
    }
    for (const event of payload.timeline || []) {
      applyTimelineToFiles(virtual, { ...event, chapter: event.chapter || chapter }, now)
      counts.timeline += 1
    }
    for (const item of payload.foreshadowing || []) {
      applyForeshadowToFiles(virtual, item, now)
      counts.foreshadowing += 1
    }
    for (const item of payload.items || []) {
      applyItemToFiles(virtual, item, now)
      counts.items += 1
    }
    applyChapterSummaryToFiles(virtual, {
      chapter,
      summary: payload.summary || '',
      characters: payload.characters || [],
      events: payload.events || [],
      openConflicts: payload.openConflicts || [],
      references: payload.references,
    }, now)
    counts.summary = 1
    for (const [path, value] of cache.entries()) if (typeof value === 'string' && value !== await session.read(path)) await session.write(path, value)
    await session.write(fileName, JSON.stringify({ ...proposal, status: 'applied', appliedAt: now, appliedBy: 'author-confirmed', result: counts }, null, 2) + '\n')
    return { proposalId, chapter, applied: true, counts }
  }, { kind: 'apply-memory-proposal' })
}

export async function rejectMemoryProposal(workspace, projectRef, proposalId) {
  const id = String(proposalId || '')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new LibraryError('invalid-proposal', '候选记忆 ID 无效。')
  return withProjectTransaction(workspace, projectRef, async session => {
    for (const entry of await session.list('.novel/proposals')) {
      if (!entry.isFile || !entry.name.endsWith('.json')) continue
      const path = `.novel/proposals/${entry.name}`
      try {
        const value = JSON.parse((await session.read(path)) || '{}')
        if (value && value.id === id) {
          if (value.status === 'applied') throw new LibraryError('proposal-applied', '已应用的候选不能驳回。')
          await session.write(path, JSON.stringify({ ...value, status: 'rejected', rejectedAt: new Date().toISOString() }, null, 2) + '\n')
          return { proposalId: id, rejected: true }
        }
      } catch (error) { if (error instanceof LibraryError) throw error }
    }
    throw new LibraryError('proposal-not-found', '找不到候选记忆。')
  }, { kind: 'reject-memory-proposal' })
}

/**
 * Data-layer view of every block reference for a project (P1-3): formal
 * chapter-summary references, proposal references and material-card excerpt
 * anchors. Stale flags are computed against the latest chapter version; the
 * stored references themselves are never rewritten or deleted here.
 */
export async function listReferenceReport(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const cache = new Map()
    const summaryRows = csvRows((await session.read('04_state/memory/chapter_summaries.csv')) || '', CHAPTER_SUMMARY_HEADERS)
    const summaryReferences = []
    for (const row of summaryRows) {
      const refs = parseReferencesCell(row.references)
      if (refs.length === 0) continue
      summaryReferences.push({
        chapter: row.chapter,
        summaryVersion: row.version || '',
        references: await annotateReferencesWithSession(session, refs, cache),
      })
    }
    const proposalReferences = []
    for (const entry of await session.list('.novel/proposals')) {
      if (!entry.isFile || !entry.name.endsWith('.json')) continue
      let value
      try { value = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}') } catch { continue }
      if (!value || value.type !== 'chapter-memory' || !isRecord(value.payload) || !Array.isArray(value.payload.references)) continue
      proposalReferences.push({
        proposalId: value.id,
        chapter: value.chapter,
        status: value.status,
        references: await annotateReferencesWithSession(session, value.payload.references, cache),
      })
    }
    const cardAnchors = []
    let libraryRaw = null
    try { libraryRaw = await readFile(join(workspace, '.dsh', 'novel-materials', 'library.json'), 'utf8') } catch {}
    if (libraryRaw) {
      try {
        const library = JSON.parse(libraryRaw.replace(/^\uFEFF/, ''))
        for (const card of Array.isArray(library?.cards) ? library.cards : []) {
          if (!card || card.deletedAt || card.archivedAt || !isRecord(card.excerptAnchor)) continue
          const anchor = card.excerptAnchor
          if (anchor.project_id && anchor.project_id !== meta.id) continue
          if (anchor.project && anchor.project !== meta.directory && anchor.project !== meta.id && anchor.project !== meta.title) continue
          const chapterId = String(anchor.chapter_id || '')
          if (!/^ch_\d+$/.test(chapterId)) continue
          let entry = cache.get(chapterId)
          if (!entry) { entry = await latestChapterBlocks(session, chapterId); cache.set(chapterId, entry) }
          cardAnchors.push({
            cardId: card.id,
            title: card.title || '',
            excerptAnchor: anchor,
            stale: !entry.hashes.has(String(anchor.block_hash || '').toLowerCase()),
          })
        }
      } catch { /* a malformed library is reported elsewhere; references stay readable */ }
    }
    return { projectId: meta.id, projectDirectory: meta.directory, summaryReferences, proposalReferences, cardAnchors }
  })
}
