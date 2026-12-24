/**
 * Multi-level outline, scene planning and immutable draft versions.
 * Canonical files: 03_outline/book.md, vol_NN.md, ch_NNN.md, scenes.csv;
 * 04_state/chapter_progress.csv; 05_drafts/ch_NNN/vN.md.
 */
import { LibraryError, isRecord } from './core.js'
import {
  CHAPTER_STATUSES,
  ensureCsvColumns,
  getSection,
  nonSpaceLength,
  parseMarkdownSections,
  renderMarkdownSections,
  setSection,
  stringifyCsv,
} from './project-format.js'
import {
  BOOK_DEFAULT_SECTIONS,
  PROGRESS_HEADERS,
  SCENE_HEADERS,
  getProject,
  withProjectRead,
  withProjectTransaction,
} from './project-store.js'

export const CHAPTER_SECTION_DEFS = [
  { key: 'goal', title: '章节目标' },
  { key: 'pov', title: '主视角人物' },
  { key: 'conflict', title: '核心冲突' },
  { key: 'plot', title: '情节推进' },
  { key: 'relationshipChange', title: '人物关系变化' },
  { key: 'emotionalBeat', title: '情绪节拍' },
  { key: 'informationReveal', title: '信息揭露' },
  { key: 'foreshadowing', title: '伏笔安排' },
  { key: 'hook', title: '章末钩子' },
  { key: 'relatedCards', title: '关联素材' },
]

export const VOLUME_SECTION_DEFS = [
  { key: 'goal', title: '本卷目标' },
  { key: 'conflictEscalation', title: '阻力升级' },
  { key: 'turningPoints', title: '关键转折' },
  { key: 'newForeshadowing', title: '新伏笔' },
  { key: 'emotionalCurve', title: '情绪曲线' },
  { key: 'volumeEnd', title: '卷末钩子' },
  { key: 'notes', title: '备注' },
]

const METADATA_KEYS = new Set(['id', 'volume', 'title', 'planned_words', 'start_chapter', 'end_chapter'])

function clean(value, max = 30000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-field', '字段必须是字符串。')
  const str = value.replace(/\r\n?/g, '\n').trim()
  if (str.length > max) throw new LibraryError('field-too-long', `内容超过 ${max} 个字符。`)
  return str
}

function chapterIdFromFile(name) {
  return name.replace(/\.md$/i, '')
}

function chapterNumberFromId(id) {
  const match = String(id).match(/(\d+)$/)
  return match ? Number(match[1]) : 0
}

function defaultChapterTitle(id) {
  return `第${chapterNumberFromId(id)}章`
}

function progressFromText(textValue) {
  const parsed = ensureCsvColumns(textValue, PROGRESS_HEADERS)
  return parsed.rows.map(row => ({
    id: String(row.id || '').trim(),
    status: CHAPTER_STATUSES.includes(row.status) ? row.status : '待规划',
    actual_words: Number.isFinite(Number(row.actual_words)) ? Math.max(0, Number(row.actual_words)) : 0,
    current_version: String(row.current_version || '').trim(),
    updated_at: String(row.updated_at || ''),
    finalized_version: String(row.finalized_version || '').trim(),
    finalized_at: String(row.finalized_at || ''),
    accepted_version: String(row.accepted_version || '').trim(),
    accepted_at: String(row.accepted_at || ''),
    acceptance_mode: String(row.acceptance_mode || '').trim(),
    skipped_gates: String(row.skipped_gates || '').trim(),
    acceptance_reason: String(row.acceptance_reason || ''),
  })).filter(row => row.id !== '')
}

function renderProgress(rows) {
  return stringifyCsv(PROGRESS_HEADERS, rows.map(row => ({
    id: row.id,
    status: row.status,
    actual_words: String(row.actual_words ?? 0),
    current_version: row.current_version || '',
    updated_at: row.updated_at || '',
    finalized_version: row.finalized_version || '',
    finalized_at: row.finalized_at || '',
    accepted_version: row.accepted_version || '',
    accepted_at: row.accepted_at || '',
    acceptance_mode: row.acceptance_mode || '',
    skipped_gates: row.skipped_gates || '',
    acceptance_reason: row.acceptance_reason || '',
  })))
}

export function parseChapterOutline(id, textValue) {
  const parsed = parseMarkdownSections(textValue || '')
  const meta = parsed.meta
  const chapter = {
    id,
    title: meta.title || parsed.title || defaultChapterTitle(id),
    volume: meta.volume || '',
    planned_words: Number.isFinite(Number(meta.planned_words)) ? Math.max(0, Number(meta.planned_words)) : 0,
    extraSections: [],
    preamble: parsed.preamble || '',
  }
  const knownTitles = new Set(CHAPTER_SECTION_DEFS.map(def => def.title))
  for (const def of CHAPTER_SECTION_DEFS) chapter[def.key] = getSection(parsed.sections, def.title)
  for (const section of parsed.sections) if (!knownTitles.has(section.title)) chapter.extraSections.push({ ...section })
  return chapter
}

function renderChapterOutline(chapter) {
  const sections = CHAPTER_SECTION_DEFS.map(def => ({ title: def.title, content: chapter[def.key] || '' }))
  for (const extra of chapter.extraSections || []) sections.push(extra)
  const id = chapter.id
  const title = chapter.title || defaultChapterTitle(id)
  const displayTitle = /^第\d+章/.test(title) ? title : `第${chapterNumberFromId(id)}章 ${title}`
  return renderMarkdownSections({
    title: displayTitle,
    meta: { id, volume: chapter.volume || '', title, planned_words: chapter.planned_words ?? 0 },
    preamble: chapter.preamble || '',
    sections,
  })
}

function parseVolume(id, textValue) {
  const parsed = parseMarkdownSections(textValue || '')
  const volume = {
    id,
    title: parsed.meta.title || parsed.title || id,
    start_chapter: Number.isFinite(Number(parsed.meta.start_chapter)) ? Number(parsed.meta.start_chapter) : 0,
    end_chapter: Number.isFinite(Number(parsed.meta.end_chapter)) ? Number(parsed.meta.end_chapter) : 0,
    extraSections: [],
    preamble: parsed.preamble || '',
  }
  const known = new Set(VOLUME_SECTION_DEFS.map(def => def.title))
  for (const def of VOLUME_SECTION_DEFS) volume[def.key] = getSection(parsed.sections, def.title)
  for (const section of parsed.sections) if (!known.has(section.title)) volume.extraSections.push({ ...section })
  return volume
}

function renderVolume(volume) {
  const sections = VOLUME_SECTION_DEFS.map(def => ({ title: def.title, content: volume[def.key] || '' }))
  for (const extra of volume.extraSections || []) sections.push(extra)
  return renderMarkdownSections({
    title: volume.title,
    meta: { id: volume.id, start_chapter: volume.start_chapter ?? 0, end_chapter: volume.end_chapter ?? 0 },
    preamble: volume.preamble || '',
    sections,
  })
}

function parseSceneCsv(textValue) {
  const parsed = ensureCsvColumns(textValue, SCENE_HEADERS)
  return parsed.rows.map(row => ({ ...Object.fromEntries(SCENE_HEADERS.map(header => [header, row[header] || ''])) }))
}

function renderSceneCsv(rows) {
  return stringifyCsv(SCENE_HEADERS, rows.map(row => ({
    id: row.id, 章节: row['章节'], 顺序: row['顺序'] || '0', 标题: row['标题'] || '', 地点: row['地点'] || '',
    人物: row['人物'] || '', 目标: row['目标'] || '', 冲突: row['冲突'] || '', 转折: row['转折'] || '', 备注: row['备注'] || '',
  })))
}

async function draftVersionFiles(session, chapterId) {
  const files = await session.list(`05_drafts/${chapterId}`)
  return files.filter(file => file.isFile && /^v\d+\.md$/.test(file.name)).map(file => {
    const version = Number(file.name.match(/^v(\d+)\.md$/)[1])
    return { version, name: `v${version}`, file: file.name }
  }).sort((a, b) => a.version - b.version)
}

async function chaptersInSession(session) {
  const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
  const rowMap = new Map(rows.map(row => [row.id, row]))
  // Adopt existing Chuangzuo outline files that have no progress row yet.
  for (const file of await session.list('03_outline')) {
    if (!file.isFile || !/^ch_\d+\.md$/.test(file.name)) continue
    const id = chapterIdFromFile(file.name)
    if (rowMap.has(id)) continue
    const versions = await draftVersionFiles(session, id)
    const latest = versions.length > 0 ? versions[versions.length - 1] : null
    const content = latest ? await session.read(`05_drafts/${id}/${latest.file}`) : null
    const row = { id, status: latest ? '草稿' : '待写作', actual_words: content ? nonSpaceLength(content) : 0, current_version: latest ? latest.name : '', updated_at: '', finalized_version: '', finalized_at: '', accepted_version: '', accepted_at: '', acceptance_mode: '', skipped_gates: '', acceptance_reason: '' }
    rows.push(row)
    rowMap.set(id, row)
  }
  for (const row of rows) {
    row._violations = []
    const textValue = await session.read(`03_outline/${row.id}.md`)
    const versions = await draftVersionFiles(session, row.id)
    row.versions = versions.map(item => item.name)
    row.outlineExists = textValue !== null
    if (row.current_version && !versions.some(item => item.name === row.current_version)) row.current_version = versions.length > 0 ? versions[versions.length - 1].name : ''
    if (!row.current_version && versions.length > 0) row.current_version = versions[versions.length - 1].name
    row.plan = textValue === null ? { id: row.id, title: defaultChapterTitle(row.id), volume: '', planned_words: 0, extraSections: [] } : parseChapterOutline(row.id, textValue)
    row.plan.extraSections = undefined
    row.title = row.plan.title
  }
  return { rows, rowMap }
}

function publicChapter(row) {
  return {
    id: row.id,
    title: row.title || row.plan?.title || defaultChapterTitle(row.id),
    status: row.status,
    volume: row.plan?.volume || '',
    planned_words: row.plan?.planned_words || 0,
    actual_words: row.actual_words || 0,
    current_version: row.current_version || '',
    updated_at: row.updated_at || '',
    finalized_version: row.finalized_version || '',
    finalized_at: row.finalized_at || '',
    accepted_version: row.accepted_version || '',
    accepted_at: row.accepted_at || '',
    acceptance_mode: row.acceptance_mode || '',
    skipped_gates: row.skipped_gates || '',
    acceptance_reason: row.acceptance_reason || '',
    versions: row.versions || [],
    outlineExists: row.outlineExists !== false,
    plan: row.plan,
  }
}

function ensureProgress(rows, id, now) {
  let row = rows.find(item => item.id === id)
  if (!row) {
    row = { id, status: '待写作', actual_words: 0, current_version: '', updated_at: now, finalized_version: '', finalized_at: '', accepted_version: '', accepted_at: '', acceptance_mode: '', skipped_gates: '', acceptance_reason: '' }
    rows.push(row)
  }
  return row
}

export async function getOutline(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const bookRaw = await session.read('03_outline/book.md')
    const book = parseMarkdownSections(bookRaw || '')
    const bookSections = BOOK_DEFAULT_SECTIONS.map(title => ({ title, content: getSection(book.sections, title) }))
    const volumes = []
    for (const file of await session.list('03_outline')) {
      if (!file.isFile || !/^vol_\d+\.md$/.test(file.name)) continue
      volumes.push(parseVolume(file.name.replace(/\.md$/i, ''), await session.read(`03_outline/${file.name}`) || ''))
    }
    volumes.sort((a, b) => a.id.localeCompare(b.id))
    const { rows } = await chaptersInSession(session)
    const scenes = parseSceneCsv((await session.read('03_outline/scenes.csv')) || '')
      .sort((a, b) => String(a['章节']).localeCompare(String(b['章节'])) || (Number(a['顺序']) || 0) - (Number(b['顺序']) || 0))
    return {
      projectId: meta.id,
      book: { title: book.title || '全书大纲', sections: bookSections, extraSections: book.sections.filter(section => !BOOK_DEFAULT_SECTIONS.includes(section.title)) },
      volumes,
      chapters: rows.map(publicChapter),
      scenes,
    }
  })
}

export async function saveBookOutline(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const raw = (await session.read('03_outline/book.md')) || renderMarkdownSections({ title: '全书大纲', sections: BOOK_DEFAULT_SECTIONS.map(title => ({ title, content: '' })) })
    const parsed = parseMarkdownSections(raw)
    const values = isRecord(input.sections) ? input.sections : input
    for (const title of BOOK_DEFAULT_SECTIONS) {
      if (values[title] !== undefined) setSection(parsed.sections, title, clean(values[title], 50000))
    }
    // Also accept key aliases used by the UI.
    const aliases = { mainline: '全书主线', escalation: '主线升级阶梯', volumes: '分卷规划', ending: '结局方向', emotionCurve: '情绪曲线' }
    for (const [key, title] of Object.entries(aliases)) if (values[key] !== undefined) setSection(parsed.sections, title, clean(values[key], 50000))
    await session.write('03_outline/book.md', renderMarkdownSections({ title: parsed.title || '全书大纲', preamble: parsed.preamble || '', sections: parsed.sections }))
    return parseMarkdownSections(await session.read('03_outline/book.md'))
  }, { kind: 'save-book-outline' })
}

export async function saveVolume(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    let id = typeof input.id === 'string' && input.id !== '' ? input.id : ''
    if (id !== '' && !/^vol_\d+$/.test(id)) throw new LibraryError('invalid-volume-id', '卷 ID 必须是 vol_01 格式。')
    if (id === '') {
      let max = 0
      for (const file of await session.list('03_outline')) {
        const match = file.name.match(/^vol_(\d+)\.md$/)
        if (match) max = Math.max(max, Number(match[1]))
      }
      id = `vol_${String(max + 1).padStart(2, '0')}`
    }
    const existing = await session.read(`03_outline/${id}.md`)
    const volume = parseVolume(id, existing || '')
    if (input.title !== undefined) volume.title = clean(input.title, 200) || volume.title || id
    if (input.start_chapter !== undefined) volume.start_chapter = Math.max(0, Math.floor(Number(input.start_chapter) || 0))
    if (input.end_chapter !== undefined) volume.end_chapter = Math.max(0, Math.floor(Number(input.end_chapter) || 0))
    if (volume.end_chapter > 0 && volume.start_chapter > volume.end_chapter) throw new LibraryError('invalid-field', '卷的起始章不能晚于结束章。')
    for (const def of VOLUME_SECTION_DEFS) {
      if (input[def.key] !== undefined) volume[def.key] = clean(input[def.key], 50000)
    }
    await session.write(`03_outline/${id}.md`, renderVolume(volume))
    return volume
  }, { kind: 'save-volume' })
}

export async function saveChapterPlan(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    let id = typeof input.id === 'string' && input.id !== '' ? input.id : ''
    if (id !== '' && !/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 必须是 ch_001 格式。')
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const now = new Date().toISOString()
    if (id === '') {
      let max = 0
      for (const row of rows) max = Math.max(max, chapterNumberFromId(row.id))
      for (const file of await session.list('03_outline')) {
        const match = file.name.match(/^ch_(\d+)\.md$/)
        if (match) max = Math.max(max, Number(match[1]))
      }
      id = `ch_${String(max + 1).padStart(3, '0')}`
    }
    const existing = await session.read(`03_outline/${id}.md`)
    const chapter = existing === null ? { id, title: defaultChapterTitle(id), volume: '', planned_words: 0, extraSections: [] } : parseChapterOutline(id, existing)
    if (input.title !== undefined) chapter.title = clean(input.title, 200) || chapter.title
    if (input.volume !== undefined) chapter.volume = clean(input.volume, 40)
    if (input.planned_words !== undefined) {
      const n = Number(input.planned_words)
      if (!Number.isFinite(n) || n < 0) throw new LibraryError('invalid-field', '计划字数必须是非负数字。')
      chapter.planned_words = Math.round(n)
    }
    for (const def of CHAPTER_SECTION_DEFS) {
      if (input[def.key] !== undefined) chapter[def.key] = clean(input[def.key], 30000)
    }
    await session.write(`03_outline/${id}.md`, renderChapterOutline(chapter))
    if (input.status === '已定稿') throw new LibraryError('use-finalize', '请通过“确认定稿/验收”操作设置已定稿，并保留验收版本记录。')
    if (!rows.some(row => row.id === id)) {
      rows.push({ id, status: input.status && CHAPTER_STATUSES.includes(input.status) ? input.status : '待写作', actual_words: 0, current_version: '', updated_at: now, finalized_version: '', finalized_at: '', accepted_version: '', accepted_at: '', acceptance_mode: '', skipped_gates: '', acceptance_reason: '' })
    } else if (input.status && CHAPTER_STATUSES.includes(input.status)) {
      rows.find(row => row.id === id).status = input.status
      rows.find(row => row.id === id).updated_at = now
    }
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return { chapter, status: rows.find(row => row.id === id).status }
  }, { kind: 'save-chapter-plan' })
}

export async function setChapterStatus(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const id = String(input.id || '')
    if (!CHAPTER_STATUSES.includes(input.status)) throw new LibraryError('invalid-field', '章节状态无效。')
    if (input.status === '已定稿') throw new LibraryError('use-finalize', '请通过“确认定稿/验收”操作设置已定稿，并保留验收版本记录。')
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const outline = await session.read(`03_outline/${id}.md`)
    if (outline === null) throw new LibraryError('chapter-not-found', `找不到章节：${id}`)
    const row = ensureProgress(rows, id, new Date().toISOString())
    row.status = input.status
    row.updated_at = new Date().toISOString()
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return row
  }, { kind: 'set-chapter-status' })
}

export async function reorderChapters(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const ids = Array.isArray(input.ids) ? input.ids.map(String) : []
    const { rows, rowMap } = await chaptersInSession(session)
    const all = new Set(rows.map(row => row.id))
    if (ids.length === 0 || ids.some(id => !all.has(id))) throw new LibraryError('invalid-order', '章节排序列表包含未知章节。')
    const ordered = [...new Set(ids)].map(id => rowMap.get(id))
    for (const row of rows) if (!ids.includes(row.id)) ordered.push(row)
    await session.write('04_state/chapter_progress.csv', renderProgress(ordered))
    return { ids: ordered.map(row => row.id) }
  }, { kind: 'reorder-chapters' })
}

export async function saveScene(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const rows = parseSceneCsv((await session.read('03_outline/scenes.csv')) || '')
    let id = typeof input.id === 'string' && input.id !== '' ? input.id : ''
    if (id !== '' && !/^scene_[A-Za-z0-9_-]{1,40}$/.test(id)) throw new LibraryError('invalid-scene-id', '场景 ID 格式无效。')
    let row = rows.find(item => item.id === id)
    if (!row) {
      id = id || `scene_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`
      const chapter = String(input['章节'] || input.chapter || '')
      const siblings = rows.filter(item => item['章节'] === chapter)
      const maxOrder = siblings.reduce((max, item) => Math.max(max, Number(item['顺序']) || 0), 0)
      row = { id, 章节: chapter, 顺序: String(maxOrder + 1), 标题: '', 地点: '', 人物: '', 目标: '', 冲突: '', 转折: '', 备注: '' }
      rows.push(row)
    }
    const mapping = { chapter: '章节', order: '顺序', title: '标题', location: '地点', characters: '人物', goal: '目标', conflict: '冲突', turn: '转折', notes: '备注' }
    for (const [key, header] of Object.entries(mapping)) {
      if (input[key] !== undefined) row[header] = clean(input[key], 5000)
    }
    for (const header of SCENE_HEADERS) if (input[header] !== undefined) row[header] = clean(input[header], 5000)
    if (!row['章节']) throw new LibraryError('invalid-field', '场景必须关联章节。')
    const ordered = rows.slice().sort((a, b) => String(a['章节']).localeCompare(String(b['章节'])) || (Number(a['顺序']) || 0) - (Number(b['顺序']) || 0))
    await session.write('03_outline/scenes.csv', renderSceneCsv(ordered))
    return row
  }, { kind: 'save-scene' })
}

export async function deleteScene(workspace, projectRef, sceneId) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const rows = parseSceneCsv((await session.read('03_outline/scenes.csv')) || '')
    const next = rows.filter(row => row.id !== sceneId)
    if (next.length === rows.length) throw new LibraryError('not-found', '场景不存在。')
    await session.write('03_outline/scenes.csv', renderSceneCsv(next))
    return { id: sceneId }
  }, { kind: 'delete-scene' })
}

export async function reorderScenes(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const chapter = String(input.chapter || '')
    const ids = Array.isArray(input.ids) ? input.ids.map(String) : []
    const rows = parseSceneCsv((await session.read('03_outline/scenes.csv')) || '')
    const chapterRows = rows.filter(row => row['章节'] === chapter)
    if (ids.length === 0 || ids.some(id => !chapterRows.some(row => row.id === id))) throw new LibraryError('invalid-order', '场景排序列表无效。')
    ids.forEach((id, index) => { chapterRows.find(row => row.id === id)['顺序'] = String(index + 1) })
    for (const row of chapterRows) if (!ids.includes(row.id)) row['顺序'] = String(ids.length + chapterRows.filter(item => !ids.includes(item.id)).indexOf(row) + 1)
    const ordered = rows.slice().sort((a, b) => String(a['章节']).localeCompare(String(b['章节'])) || (Number(a['顺序']) || 0) - (Number(b['顺序']) || 0))
    await session.write('03_outline/scenes.csv', renderSceneCsv(ordered))
    return { chapter, ids }
  }, { kind: 'reorder-scenes' })
}

// ---------------------------------------------------------------------------
// Immutable drafts

export async function getChapterDraft(workspace, projectRef, chapterId, version = '') {
  return withProjectRead(workspace, projectRef, async session => {
    if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    const files = await draftVersionFiles(session, chapterId)
    const selected = version ? files.find(item => item.name === version) : files[files.length - 1]
    if (!selected) throw new LibraryError('draft-not-found', version ? `找不到版本：${version}` : '这一章还没有草稿。')
    const raw = await session.read(`05_drafts/${chapterId}/${selected.file}`)
    const content = (raw || '').replace(/\n$/, '')
    return { chapter: chapterId, version: selected.name, versions: files.map(item => item.name), content, words: nonSpaceLength(content) }
  })
}

export async function saveChapterDraft(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const id = String(input.chapter || input.id || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    if ((await session.read(`03_outline/${id}.md`)) === null) throw new LibraryError('chapter-not-found', `请先创建章节大纲：${id}`)
    if (typeof input.content !== 'string') throw new LibraryError('invalid-field', '正文内容必须是字符串。')
    if (input.content.length > 4000000) throw new LibraryError('field-too-long', '单章正文超过 4,000,000 字符上限。')
    const content = input.content.replace(/\r\n?/g, '\n').trim()
    if (content === '') throw new LibraryError('invalid-field', '正文不能为空。')
    const files = await draftVersionFiles(session, id)
    const latest = files[files.length - 1]
    if (latest) {
      const latestText = (await session.read(`05_drafts/${id}/${latest.file}`) || '').trim()
      if (latestText === content) {
        const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
        const row = rows.find(item => item.id === id)
        return { chapter: id, version: latest.name, created: false, words: nonSpaceLength(content), status: row?.status || '草稿', versions: files.map(item => item.name) }
      }
    }
    const nextVersion = files.length === 0 ? 1 : files[files.length - 1].version + 1
    const versionName = `v${nextVersion}`
    await session.write(`05_drafts/${id}/${versionName}.md`, `${content}\n`)
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const now = new Date().toISOString()
    const row = ensureProgress(rows, id, now)
    const defaultStatus = row.status === '已定稿' ? '修改中' : (row.status === '待审稿' || row.status === '修改中' ? row.status : '草稿')
    row.status = CHAPTER_STATUSES.includes(input.status) ? input.status : defaultStatus
    if (row.status === '已定稿') throw new LibraryError('confirmation-required', '保存新版本不能直接标为已定稿，请使用定稿确认操作。')
    row.actual_words = nonSpaceLength(content)
    row.current_version = versionName
    row.updated_at = now
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return { chapter: id, version: versionName, created: true, words: nonSpaceLength(content), status: row.status, versions: [...files.map(item => item.name), versionName] }
  }, { kind: 'save-draft' })
}

export async function rollbackChapterDraft(workspace, projectRef, input = {}) {
  const version = String(input.version || '')
  if (!/^v\d+$/.test(version)) throw new LibraryError('invalid-version', '版本号格式无效。')
  return withProjectTransaction(workspace, projectRef, async session => {
    const id = String(input.chapter || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    const files = await draftVersionFiles(session, id)
    const source = files.find(item => item.name === version)
    if (!source) throw new LibraryError('draft-not-found', `找不到版本：${version}`)
    const content = (await session.read(`05_drafts/${id}/${source.file}`) || '').trim()
    const latest = files[files.length - 1]
    const latestText = latest ? (await session.read(`05_drafts/${id}/${latest.file}`) || '').trim() : ''
    let next = latest
    let created = false
    if (!latest || latestText !== content) {
      next = { version: latest ? latest.version + 1 : 1, name: `v${latest ? latest.version + 1 : 1}`, file: `v${latest ? latest.version + 1 : 1}.md` }
      await session.write(`05_drafts/${id}/${next.file}`, `${content}\n`)
      created = true
    }
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const now = new Date().toISOString()
    const row = ensureProgress(rows, id, now)
    row.current_version = next.name
    row.actual_words = nonSpaceLength(content)
    row.status = '修改中'
    row.updated_at = now
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return { chapter: id, version: next.name, restoredFrom: version, created, words: nonSpaceLength(content), status: '修改中' }
  }, { kind: 'rollback-draft' })
}

export async function diffChapterDrafts(workspace, projectRef, input = {}) {
  return withProjectRead(workspace, projectRef, async session => {
    const id = String(input.chapter || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    const a = String(input.a || '')
    const b = String(input.b || '')
    if (!/^v\d+$/.test(a) || !/^v\d+$/.test(b)) throw new LibraryError('invalid-version', '版本号格式无效。')
    const left = await session.read(`05_drafts/${id}/${a}.md`)
    const right = await session.read(`05_drafts/${id}/${b}.md`)
    if (left === null || right === null) throw new LibraryError('draft-not-found', '要比较的草稿版本不存在。')
    return { chapter: id, a, b, ...lineDiff(left, right) }
  })
}

function lineDiff(left, right) {
  const a = left.replace(/\r\n?/g, '\n').split('\n')
  const b = right.replace(/\r\n?/g, '\n').split('\n')
  if (a.length > 4000 || b.length > 4000) {
    // Very long drafts: bounded prefix/suffix comparison still reports safe
    // line-level changes without a huge LCS matrix.
    let prefix = 0
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
    let suffix = 0
    while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1
    return {
      changes: [
        ...a.slice(0, prefix).map(textValue => ({ type: 'same', text: textValue })),
        ...a.slice(prefix, a.length - suffix).map(textValue => ({ type: 'remove', text: textValue })),
        ...b.slice(prefix, b.length - suffix).map(textValue => ({ type: 'add', text: textValue })),
        ...b.slice(b.length - suffix).map(textValue => ({ type: 'same', text: textValue })),
      ],
      added: b.length - prefix - suffix,
      removed: a.length - prefix - suffix,
      approximate: true,
    }
  }
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const changes = []
  let i = 0
  let j = 0
  let added = 0
  let removed = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) { changes.push({ type: 'same', text: a[i] }); i += 1; j += 1 }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { changes.push({ type: 'remove', text: a[i] }); i += 1; removed += 1 }
    else { changes.push({ type: 'add', text: b[j] }); j += 1; added += 1 }
  }
  while (i < m) { changes.push({ type: 'remove', text: a[i] }); i += 1; removed += 1 }
  while (j < n) { changes.push({ type: 'add', text: b[j] }); j += 1; added += 1 }
  return { changes, added, removed }
}

export async function finalizeChapter(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) throw new LibraryError('confirmation-required', '正文定稿必须由作者明确确认。')
  // The draft editor has no quality-gate / proofreading evidence. It is an
  // explicit author override, never the normal workbench acceptance path.
  if (input.skipGate !== true) {
    throw new LibraryError('author-gate-required', '手动定稿不经过工作台质量门与校对，不能按正常验收通过。请先在创作工作台完成审稿、校对与验收；如确需作者特批跳过，必须显式确认并填写特批原因。')
  }
  const skipReason = clean(input.skipReason, 2000)
  if (skipReason.length < 2) throw new LibraryError('skip-reason-required', '作者特批跳过质量门/校对时必须填写特批原因（至少 2 个字符），系统会写入章节验收台账。')
  return withProjectTransaction(workspace, projectRef, async session => {
    const id = String(input.chapter || input.id || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    const files = await draftVersionFiles(session, id)
    const wanted = input.version ? String(input.version) : ''
    const selected = wanted ? files.find(item => item.name === wanted) : files[files.length - 1]
    if (!selected) throw new LibraryError('draft-not-found', wanted ? `找不到要定稿的版本：${wanted}` : '这一章还没有可定稿的正文。')
    const content = await session.read(`05_drafts/${id}/${selected.file}`)
    if (!content || content.trim() === '') throw new LibraryError('draft-empty', '正文为空，不能定稿。')
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const now = new Date().toISOString()
    const row = ensureProgress(rows, id, now)
    row.status = '已定稿'
    row.current_version = selected.name
    row.actual_words = nonSpaceLength(content)
    row.updated_at = now
    row.finalized_version = selected.name
    row.finalized_at = now
    row.accepted_version = selected.name
    row.accepted_at = now
    row.acceptance_mode = 'author-override'
    row.skipped_gates = 'workbench-quality-gate,workbench-proofread'
    row.acceptance_reason = skipReason
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return {
      chapter: id, status: '已定稿', version: selected.name, words: row.actual_words, finalizedAt: now,
      acceptance: { mode: 'author-override', skippedGates: ['workbench-quality-gate', 'workbench-proofread'], reason: skipReason },
    }
  }, { kind: 'finalize-chapter' })
}

/**
 * Author acceptance of the current text. Creates an immutable version if the
 * supplied text differs from the latest one, then atomically marks the chapter
 * finalized/accepted with version provenance. Used by the workbench accept
 * action (confirmed must be true).
 */
export async function acceptChapterDraft(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) throw new LibraryError('confirmation-required', '作者验收/定稿必须明确确认。')
  const gate = isRecord(input.acceptance) ? input.acceptance : {}
  const mode = gate.mode === 'author-override' ? 'author-override' : 'normal'
  const skippedGates = mode === 'author-override' && Array.isArray(gate.skippedGates)
    ? [...new Set(gate.skippedGates.map(item => String(item || '').trim()).filter(Boolean))]
    : []
  const overrideReason = mode === 'author-override' ? clean(gate.reason, 2000) : ''
  if (mode === 'author-override' && overrideReason === '') throw new LibraryError('skip-reason-required', '作者特批跳过质量门/校对时必须填写特批原因。')
  return withProjectTransaction(workspace, projectRef, async session => {
    const id = String(input.chapter || input.id || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
    if ((await session.read(`03_outline/${id}.md`)) === null) throw new LibraryError('chapter-not-found', `找不到章节：${id}`)
    if (typeof input.content !== 'string') throw new LibraryError('invalid-field', '验收正文必须是字符串。')
    if (input.content.length > 4000000) throw new LibraryError('field-too-long', '单章正文超过上限。')
    const content = input.content.replace(/\r\n?/g, '\n').trim()
    if (content === '') throw new LibraryError('draft-empty', '验收正文不能为空。')
    const files = await draftVersionFiles(session, id)
    const latest = files[files.length - 1]
    const latestText = latest ? (await session.read(`05_drafts/${id}/${latest.file}`, 'utf8') || '').trim() : ''
    let selected = latest
    let created = false
    if (!latest || latestText !== content) {
      const nextVersion = latest ? latest.version + 1 : 1
      selected = { version: nextVersion, name: `v${nextVersion}`, file: `v${nextVersion}.md` }
      await session.write(`05_drafts/${id}/${selected.file}`, `${content}\n`)
      created = true
    }
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const now = new Date().toISOString()
    const row = ensureProgress(rows, id, now)
    row.status = '已定稿'
    row.current_version = selected.name
    row.actual_words = nonSpaceLength(content)
    row.updated_at = now
    row.finalized_version = selected.name
    row.finalized_at = now
    row.accepted_version = selected.name
    row.accepted_at = now
    row.acceptance_mode = mode
    row.skipped_gates = mode === 'author-override' ? skippedGates.join(',') : ''
    row.acceptance_reason = overrideReason
    await session.write('04_state/chapter_progress.csv', renderProgress(rows))
    return {
      chapter: id, status: '已定稿', version: selected.name, created, words: row.actual_words, acceptedAt: now,
      note: input.note ? String(input.note).slice(0, 2000) : '',
      acceptance: { mode, skippedGates, reason: overrideReason, gateVerdict: String(gate.gateVerdict || ''), gateScore: gate.gateScore ?? null, proofreadFile: String(gate.proofreadFile || ''), runId: String(gate.runId || '') },
    }
  }, { kind: 'accept-chapter' })
}

/** Previous chapter context must use the author-accepted version, never an unaccepted newer draft. */
export function acceptedVersionOf(chapter) {
  if (!chapter) return ''
  if (chapter.finalized_version) return chapter.finalized_version
  if (chapter.status === '已定稿' && chapter.current_version) return chapter.current_version
  return ''
}

/** Read-only gate used before recording formal material usage for a project/chapter. */
export async function assertChapterAcceptedForUsage(workspace, projectRef, chapterId) {
  return withProjectRead(workspace, projectRef, async session => {
    const rows = progressFromText((await session.read('04_state/chapter_progress.csv')) || '')
    const row = rows.find(item => item.id === chapterId)
    if (!row) throw new LibraryError('chapter-not-found', `找不到章节：${chapterId}`)
    if (!row.accepted_version || row.status !== '已定稿' || row.accepted_version !== row.current_version) {
      throw new LibraryError('chapter-not-accepted', `章节 ${chapterId} 尚未经作者验收定稿（或定稿后又有新的未验收版本），素材正式使用记录只能在验收后写入。`)
    }
    return { chapterId, acceptedVersion: row.accepted_version, acceptedAt: row.accepted_at || '' }
  })
}

export async function getProjectOverview(workspace, projectRef) {
  // Convenience reader for UI dashboards: project + outline in one snapshot.
  const project = await getProject(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  return { project, outline }
}
