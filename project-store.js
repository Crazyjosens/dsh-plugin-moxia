/**
 * File-first project store for Chuangzuo.md-compatible novels.
 *
 * Canonical story data lives in each project's Markdown/CSV files. The only
 * JSON metadata is `.novel/project.json` (id, title, genre, preferences, bound
 * skills). `.dsh/novel-projects/registry.json` is a rebuildable index only.
 * All writes use the same workspace lock + journaled transaction engine as the
 * material library, so project edits are atomic and crash-recoverable.
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { LibraryError, isRecord, text } from './core.js'
import {
  CHAPTER_STATUSES,
  FORESHADOW_STATUSES,
  ensureCsvColumns,
  getSection,
  parseMarkdownSections,
  parseMarkdownTable,
  parseCsv,
  renderMarkdownSections,
  renderMarkdownTable,
  setSection,
  sha1,
  stringifyCsv,
} from './project-format.js'
import { commitFileChangesLocked, recoverTransactionsLocked } from './transaction-store.js'
import { withWorkspaceLock } from './workspace-lock.js'
import { analyzeProposalImpact, buildParagraphAnchors, evaluateWriteGuard, removeDependencyCycles, validateProposalGraph, valuesEqual } from './write-guard.js'

export const PROJECT_META_REL = '.novel/project.json'
export const REGISTRY_REL = '.dsh/novel-projects/registry.json'
export const PROJECT_STATUSES = ['planning', 'writing', 'paused', 'completed']
export const DEFAULT_CHARACTER_RANKS = ['男主', '女主', '男二', '女二', '男三', '女三', '配角', '龙套']

export const FORESHADOW_HEADERS = ['id', '标题', '内容', '埋设章', '涉及人物', '关联剧情', '推进记录', '计划回收章', '实际回收章', '重要程度', '状态', '更新说明']
export const CHARACTER_STATE_HEADERS = ['character', '姓名', '位置', '状态', '已知信息', '未知信息', '关系', '持有物', '更新章节', '更新原因']
export const HISTORY_HEADERS = [...CHARACTER_STATE_HEADERS, 'recorded_at']
export const TIMELINE_HEADERS = ['id', '故事时间', '叙述顺序', '章节', '故事线', '标题', '描述', '人物', '状态']
export const SCENE_HEADERS = ['id', '章节', '顺序', '标题', '地点', '人物', '目标', '冲突', '转折', '备注']
// acceptance_mode / skipped_gates / acceptance_reason are blank for ordinary
// drafts. They preserve how an accepted chapter passed (or was explicitly
// exempted from) the author acceptance gate, even when it is later revised.
export const PROGRESS_HEADERS = ['id', 'status', 'actual_words', 'current_version', 'updated_at', 'finalized_version', 'finalized_at', 'accepted_version', 'accepted_at', 'acceptance_mode', 'skipped_gates', 'acceptance_reason']
export const VOLUME_SUMMARY_HEADERS = ['volume', 'title', 'summary', 'key_events', 'open_conflicts', 'updated_at']
export const CHAPTER_SUMMARY_HEADERS = ['chapter', 'title', 'summary', 'characters', 'events', 'open_conflicts', 'version', 'updated_at', 'references']
export const ITEM_HEADERS = ['id', 'item', 'owner', 'location', 'status', 'chapter', 'notes']

const WORLD_LOCK_MARKER = '<!-- novel:locked -->'
const DEFAULT_SKILL = 'novel-creation-preferences'

export const CHARACTER_FIELDS = [
  { key: 'roleRank', title: '角色地位' },
  { key: 'gender', title: '性别' },
  { key: 'species', title: '种族/物种', optional: true },
  { key: 'faction', title: '阵营/所属', optional: true },
  { key: 'pronoun', title: '代词/称呼', optional: true },
  { key: 'aliases', title: '别名' },
  { key: 'identity', title: '身份' },
  { key: 'age', title: '年龄' },
  { key: 'appearance', title: '外貌' },
  { key: 'personality', title: '性格' },
  { key: 'background', title: '背景经历' },
  { key: 'motivation', title: '行为动机' },
  { key: 'coreDesire', title: '核心欲望' },
  { key: 'weaknesses', title: '缺点与弱点' },
  { key: 'speechHabits', title: '语言习惯' },
  { key: 'speechVocabulary', title: '常用词汇与句式倾向' },
  { key: 'speechLength', title: '说话长短、语气与称呼' },
  { key: 'speechUnderPressure', title: '激动/紧张/愤怒时的变化' },
  { key: 'speechByRelationship', title: '面对不同角色的表达差异' },
  { key: 'speechFormality', title: '正式与私下场合的差异' },
  { key: 'speechForbidden', title: '不符合角色性格的表达' },
  { key: 'subtext', title: '潜台词与言行不一致' },
  { key: 'neverDoes', title: '绝不会做的事' },
  { key: 'relationships', title: '角色关系' },
  { key: 'arc', title: '成长弧线' },
  { key: 'currentState', title: '当前状态' },
  { key: 'knownInfo', title: '已知信息' },
  { key: 'unknownInfo', title: '未知信息' },
  { key: 'firstAppearance', title: '首次登场章节' },
  { key: 'lastAppearance', title: '最近出现章节' },
]

// Old character cards used 人物 in these headings. Accept both spellings on
// read and write the new 角色 wording on the next save.
const CHARACTER_TITLE_ALIASES = {
  '人物关系': '角色关系',
  '面对不同人物的表达差异': '面对不同角色的表达差异',
  '不符合人物性格的表达': '不符合角色性格的表达',
}

export function normalizeCharacterRanks(value) {
  if (!Array.isArray(value)) return DEFAULT_CHARACTER_RANKS.slice()
  const ranks = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const rank = item.trim().slice(0, 20)
    if (rank !== '' && !ranks.includes(rank)) ranks.push(rank)
    if (ranks.length >= 30) break
  }
  return ranks.length > 0 ? ranks : DEFAULT_CHARACTER_RANKS.slice()
}

export const WORLD_DEFAULT_SECTIONS = [
  { title: '硬性规则', content: '', locked: true },
  { title: '地理与地点', content: '' },
  { title: '历史背景', content: '' },
  { title: '社会制度', content: '' },
  { title: '势力与组织', content: '' },
  { title: '力量体系', content: '' },
  { title: '经济体系', content: '' },
  { title: '特殊能力', content: '' },
  { title: '重要物品', content: '' },
  { title: '术语表', content: '' },
]

export const BOOK_DEFAULT_SECTIONS = ['全书主线', '主线升级阶梯', '分卷规划', '结局方向', '情绪曲线']

function cleanText(value, max = 20000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-field', '字段必须是字符串。')
  const str = value.replace(/\r\n?/g, '\n').trim()
  if (str.length > max) throw new LibraryError('field-too-long', `内容超过 ${max} 个字符。`)
  return str
}

export function safeDirName(name) {
  const cleaned = String(name ?? '').trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '')
  if (cleaned === '' || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    throw new LibraryError('invalid-project-name', '作品目录名无效。')
  }
  if (cleaned.length > 80) throw new LibraryError('invalid-project-name', '作品目录名不能超过 80 个字符。')
  return cleaned
}

function normalizeProjectRel(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0') || isAbsolute(rel)) throw new LibraryError('invalid-project-path', '项目文件路径无效。')
  const normalized = rel.replace(/\\/g, '/')
  if (normalized.split('/').some(part => part === '' || part === '.' || part === '..')) throw new LibraryError('invalid-project-path', '项目文件路径不能越界。')
  return normalized
}

function projectIdFor(dirRel, meta) {
  return meta && typeof meta.id === 'string' && meta.id !== '' ? meta.id : `proj_${sha1(dirRel.toLowerCase()).slice(0, 12)}`
}

export function defaultMeta({ id, title, genre = '', preferences = '', status = 'planning', skills = [] }) {
  const now = new Date().toISOString()
  return {
    formatVersion: 1,
    id,
    title,
    genre,
    preferences,
    status: PROJECT_STATUSES.includes(status) ? status : 'planning',
    skills: Array.isArray(skills) ? skills.filter(name => typeof name === 'string' && name !== DEFAULT_SKILL) : [],
    characterRanks: DEFAULT_CHARACTER_RANKS.slice(),
    createdAt: now,
    updatedAt: now,
  }
}

function initialWorldText(title) {
  const lines = [`# ${title} · 世界观圣经`, '']
  for (const section of WORLD_DEFAULT_SECTIONS) {
    lines.push(`## ${section.title}`, '')
    if (section.locked) lines.push(WORLD_LOCK_MARKER)
    if (section.content) lines.push(section.content)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

function initialPremiseText(title, intro = '') {
  return renderMarkdownSections({
    title: `《${title}》`,
    sections: [
      { title: '一句话核心', content: intro || '（填写：谁想要什么、遇到什么阻碍、要付出什么代价。）' },
      { title: '三幕式一句话', content: '- 第一幕：\n- 第二幕：\n- 第三幕：' },
    ],
  })
}

export function initialFiles(meta) {
  const files = new Map()
  files.set('00_premise.md', initialPremiseText(meta.title))
  files.set('01_world.md', initialWorldText(meta.title))
  files.set('03_outline/book.md', renderMarkdownSections({
    title: '全书大纲',
    sections: [
      { title: '全书主线', content: '' },
      { title: '主线升级阶梯', content: '' },
      { title: '分卷规划', content: '' },
      { title: '结局方向', content: '' },
      { title: '情绪曲线', content: '' },
    ],
  }))
  files.set('03_outline/scenes.csv', stringifyCsv(SCENE_HEADERS, []))
  files.set('04_state/characters_state.md', `# 人物当前状态\n\n${renderMarkdownTable(CHARACTER_STATE_HEADERS, [])}`)
  files.set('04_state/character_state_history.csv', stringifyCsv(HISTORY_HEADERS, []))
  files.set('04_state/timeline.md', `# 时间线\n\n${renderMarkdownTable(TIMELINE_HEADERS, [])}`)
  files.set('04_state/foreshadowing.csv', stringifyCsv(FORESHADOW_HEADERS, []))
  files.set('04_state/chapter_progress.csv', stringifyCsv(PROGRESS_HEADERS, []))
  files.set('04_state/style_guide.md', renderMarkdownSections({
    title: '文风锚点',
    sections: [
      { title: '叙述视角', content: '' },
      { title: '范例（3–5 段）', content: '' },
      { title: '禁用词表', content: '' },
      { title: '默认偏好', content: '沿用 novel-creation-preferences，不擅自覆盖。' },
    ],
  }))
  files.set('04_state/memory/book_summary.md', renderMarkdownSections({
    title: '全书摘要',
    sections: [
      { title: '全书摘要', content: '' },
      { title: '主要角色弧光', content: '' },
      { title: '未解决冲突', content: '' },
    ],
  }))
  files.set('04_state/memory/volume_summaries.csv', stringifyCsv(VOLUME_SUMMARY_HEADERS, []))
  files.set('04_state/memory/chapter_summaries.csv', stringifyCsv(CHAPTER_SUMMARY_HEADERS, []))
  files.set('04_state/memory/items.csv', stringifyCsv(ITEM_HEADERS, []))
  files.set('tasks/board.md', renderMarkdownSections({ title: '任务板', sections: [{ title: '待办', content: '- [ ] ' }] }))
  files.set('02_characters/.keep', '')
  files.set('05_drafts/.keep', '')
  files.set('06_review/.keep', '')
  return files
}

function sessionFor(workspace, dirRel, projectId) {
  const cache = new Map()
  const workspaceAbs = resolve(workspace)
  async function read(rel) {
    rel = normalizeProjectRel(rel)
    if (cache.has(rel)) return cache.get(rel).content
    const abs = resolve(workspaceAbs, dirRel, ...rel.split('/'))
    const inside = relative(workspaceAbs, abs)
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) throw new LibraryError('invalid-project-path', `项目路径越界：${rel}`)
    let content
    try {
      content = await readFile(abs, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') content = null
      else throw error
    }
    cache.set(rel, { content, original: content, changed: false })
    return content
  }
  async function write(rel, content) {
    rel = normalizeProjectRel(rel)
    if (typeof content !== 'string') throw new LibraryError('invalid-project-content', '文件内容必须是字符串。')
    if (rel.startsWith('05_drafts/') && /\/v\d+\.md$/.test(rel)) {
      const existing = await read(rel)
      if (existing !== null) throw new LibraryError('immutable-version', `草稿版本不可修改：${rel}`)
    }
    cache.set(rel, { content, original: cache.get(rel)?.original ?? null, changed: true })
  }
  async function list(relDir) {
    const abs = join(workspaceAbs, dirRel, ...normalizeProjectRel(relDir).split('/'))
    try {
      const entries = await readdir(abs, { withFileTypes: true })
      return entries.filter(entry => entry.isFile() || entry.isDirectory()).map(entry => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() }))
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }
  return {
    dirRel,
    projectId,
    workspace,
    read,
    write,
    list,
    async exists(rel) { return (await read(rel)) !== null },
    changes() {
      const out = []
      for (const [rel, entry] of cache.entries()) {
        if (!entry.changed) continue
        if (entry.original === entry.content) continue
        out.push({ path: normalizeProjectRel(`${dirRel}/${rel}`), data: entry.content, kind: 'project-file' })
      }
      return out
    },
  }
}

async function projectCandidateDirs(workspace) {
  let entries
  try {
    entries = await readdir(workspace, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const dirs = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '人类的创作技巧') continue
    const abs = join(workspace, entry.name)
    const markers = ['.novel/project.json', '00_premise.md', '03_outline', '04_state']
    let candidate = false
    for (const marker of markers) {
      try {
        await lstat(join(abs, ...marker.split('/')))
        candidate = true
        break
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }
    if (candidate) dirs.push(entry.name)
  }
  return dirs.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

async function readMetaFor(workspace, dirRel) {
  let raw
  try {
    raw = await readFile(join(workspace, dirRel, '.novel', 'project.json'), 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    let premise = ''
    try { premise = await readFile(join(workspace, dirRel, '00_premise.md'), 'utf8') } catch {}
    const parsed = parseMarkdownSections(premise)
    const fallbackTitle = parsed.title.replace(/^《|》$/g, '') || dirRel
    const id = projectIdFor(dirRel, null)
    const meta = defaultMeta({ id, title: fallbackTitle, genre: '', preferences: '', status: 'planning', skills: [] })
    meta.adopted = false
    return meta
  }
  let meta
  try { meta = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch { throw new LibraryError('invalid-project-meta', `项目元数据不是合法 JSON：${dirRel}/.novel/project.json`) }
  if (!isRecord(meta)) throw new LibraryError('invalid-project-meta', `项目元数据格式无效：${dirRel}`)
  return {
    formatVersion: 1,
    ...meta,
    id: projectIdFor(dirRel, meta),
    title: typeof meta.title === 'string' && meta.title.trim() !== '' ? meta.title.trim() : dirRel,
    genre: typeof meta.genre === 'string' ? meta.genre.trim() : '',
    preferences: typeof meta.preferences === 'string' ? meta.preferences : '',
    status: PROJECT_STATUSES.includes(meta.status) ? meta.status : 'planning',
    skills: Array.isArray(meta.skills) ? meta.skills.filter(name => typeof name === 'string' && name !== DEFAULT_SKILL) : [],
    characterRanks: normalizeCharacterRanks(meta.characterRanks),
  }
}

async function resolveProjectLocked(workspace, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') throw new LibraryError('project-required', '需要指定作品。')
  const wanted = ref.trim()
  const candidates = await projectCandidateDirs(workspace)
  // Directory name is an accepted convenience reference; IDs are preferred.
  for (const dirRel of candidates) {
    const meta = await readMetaFor(workspace, dirRel)
    if (meta.id === wanted || dirRel === wanted) return { dirRel, meta: { ...meta, adopted: true } }
  }
  throw new LibraryError('project-not-found', `找不到作品：${wanted}`)
}

async function metaText(session, workspace, dirRel) {
  const meta = await readMetaFor(workspace, dirRel)
  const existing = await session.read(PROJECT_META_REL)
  if (existing === null) return { meta, wasAdopted: true, raw: null }
  return { meta, wasAdopted: false, raw: existing }
}

export async function withProjectRead(workspace, projectRef, reader, options = {}) {
  return withWorkspaceLock(workspace, { purpose: options.purpose || 'read project', timeoutMs: options.timeoutMs }, async () => {
    await recoverTransactionsLocked(workspace)
    const { dirRel, meta } = await resolveProjectLocked(workspace, projectRef)
    const session = sessionFor(workspace, dirRel, meta.id)
    return reader(session, { ...meta, directory: dirRel })
  })
}

export async function withProjectTransaction(workspace, projectRef, mutator, options = {}) {
  return withWorkspaceLock(workspace, { purpose: options.purpose || 'edit project', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    if (options.autoBackup !== false) {
      await (await import('./backup.js')).ensureDailyAutoBackupLocked(workspace)
    }
    const { dirRel, meta } = await resolveProjectLocked(workspace, projectRef)
    const session = sessionFor(workspace, dirRel, meta.id)
    // Existing Chuangzuo folders gain metadata on their first write; all
    // missing layout files are created without overwriting user content.
    const metaExisting = await session.exists(PROJECT_META_REL)
    if (!metaExisting) {
      const now = new Date().toISOString()
      const persisted = { formatVersion: 1, id: meta.id, title: meta.title, genre: meta.genre, preferences: meta.preferences, status: meta.status, skills: meta.skills, characterRanks: meta.characterRanks, createdAt: meta.createdAt || now, updatedAt: now }
      await session.write(PROJECT_META_REL, JSON.stringify(persisted, null, 2) + '\n')
    }
    const defaults = initialFiles(meta)
    for (const [rel, content] of defaults.entries()) {
      if (!(await session.exists(rel))) await session.write(rel, content)
    }
    // Ensure extension files exist even in adopted projects.
    const extraDefaults = new Map([
      ['02_characters/.keep', ''],
      ['05_drafts/.keep', ''],
      ['06_review/.keep', ''],
      ['03_outline/scenes.csv', stringifyCsv(SCENE_HEADERS, [])],
      ['04_state/chapter_progress.csv', stringifyCsv(PROGRESS_HEADERS, [])],
      ['04_state/character_state_history.csv', stringifyCsv(HISTORY_HEADERS, [])],
      ['04_state/memory/book_summary.md', defaults.get('04_state/memory/book_summary.md')],
      ['04_state/memory/volume_summaries.csv', stringifyCsv(VOLUME_SUMMARY_HEADERS, [])],
      ['04_state/memory/chapter_summaries.csv', stringifyCsv(CHAPTER_SUMMARY_HEADERS, [])],
      ['04_state/memory/items.csv', stringifyCsv(ITEM_HEADERS, [])],
    ])
    for (const [rel, content] of extraDefaults.entries()) {
      if (!(await session.exists(rel))) await session.write(rel, content)
    }
    const result = await mutator(session, { ...meta, directory: dirRel })
    const changes = session.changes()
    if (changes.length > 0) {
      await commitFileChangesLocked(workspace, changes, { kind: options.kind || 'project-edit', lock, meta: { projectId: meta.id, directory: dirRel } })
    }
    return result
  })
}

function premiseIntro(session, textValue) {
  const parsed = parseMarkdownSections(textValue)
  const core = getSection(parsed.sections, '一句话核心').split('\n').find(line => line.trim() !== '' && !line.trim().startsWith('（填写')) || ''
  return core.trim()
}

async function projectSummaryFromSession(session, meta, dirRel) {
  const premise = parseMarkdownSections((await session.read('00_premise.md')) || '')
  const progressCsv = ensureCsvColumns((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS)
  const byStatus = Object.fromEntries(CHAPTER_STATUSES.map(status => [status, 0]))
  let totalWords = 0
  for (const row of progressCsv.rows) {
    if (!CHAPTER_STATUSES.includes(row.status)) continue
    byStatus[row.status] += 1
    const n = Number(row.actual_words)
    if (Number.isFinite(n)) totalWords += n
  }
  const knownChapters = new Set(progressCsv.rows.map(row => row.id))
  for (const entry of await session.list('03_outline')) {
    if (!entry.isFile || !/^ch_\d+\.md$/.test(entry.name)) continue
    const id = entry.name.replace(/\.md$/, '')
    if (knownChapters.has(id)) continue
    // Adopted Chuangzuo folders may not have chapter_progress.csv yet.
    byStatus['待写作'] += 1
    knownChapters.add(id)
  }
  let draftVersions = 0
  for (const chapterDir of await session.list('05_drafts')) {
    if (!chapterDir.isDirectory) continue
    const files = await session.list(`05_drafts/${chapterDir.name}`)
    draftVersions += files.filter(file => file.isFile && /^v\d+\.md$/.test(file.name)).length
  }
  return {
    id: meta.id,
    directory: dirRel,
    title: meta.title,
    genre: meta.genre,
    intro: premiseIntro(session, (await session.read('00_premise.md')) || ''),
    preferences: meta.preferences,
    status: meta.status,
    skills: meta.skills,
    characterRanks: normalizeCharacterRanks(meta.characterRanks),
    createdAt: meta.createdAt || '',
    updatedAt: meta.updatedAt || '',
    progress: { chapters: knownChapters.size, totalWords, byStatus, draftVersions },
    adopted: meta.adopted === true,
  }
}

export async function listProjects(workspace) {
  return withWorkspaceLock(workspace, { purpose: 'list projects' }, async () => {
    await recoverTransactionsLocked(workspace)
    const out = []
    for (const dirRel of await projectCandidateDirs(workspace)) {
      const meta = await readMetaFor(workspace, dirRel)
      const session = sessionFor(workspace, dirRel, meta.id)
      out.push(await projectSummaryFromSession(session, { ...meta, adopted: true }, dirRel))
    }
    return out
  })
}

export async function getProject(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const summary = await projectSummaryFromSession(session, { ...meta, adopted: true }, meta.directory)
    return {
      ...summary,
      documents: {
        premise: (await session.read('00_premise.md')) || '',
        world: (await session.read('01_world.md')) || '',
        styleGuide: (await session.read('04_state/style_guide.md')) || '',
        board: (await session.read('tasks/board.md')) || '',
      },
    }
  })
}

/**
 * Create a new project (or adopt/initialize an existing compatible folder).
 * Existing non-empty incompatible folders are never overwritten.
 */
export async function createProject(workspace, input = {}) {
  const title = cleanText(input.title || input.name, 200)
  if (title === '') throw new LibraryError('invalid-title', '请填写作品名称。')
  const rawName = String(input.directory || input.name || title).trim()
  const dirRel = safeDirName(rawName)
  return withWorkspaceLock(workspace, { purpose: 'create project' }, async lock => {
    await recoverTransactionsLocked(workspace)
    await (await import('./backup.js')).ensureDailyAutoBackupLocked(workspace)
    const existingDirs = await projectCandidateDirs(workspace)
    const dirAbs = join(workspace, dirRel)
    let exists = false
    try { const info = await lstat(dirAbs); exists = true; if (!info.isDirectory()) throw new LibraryError('invalid-project-directory', `路径已存在且不是目录：${dirRel}`) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    const hasExistingMeta = await readFile(join(dirAbs, '.novel', 'project.json'), 'utf8').then(() => true).catch(() => false)
    if (hasExistingMeta) throw new LibraryError('project-exists', `作品已存在：${dirRel}`)
    if (existingDirs.includes(dirRel) && input.adopt !== true) throw new LibraryError('project-exists', `发现已有作品目录：${dirRel}；如要接管现有 Chuangzuo 作品，请传入 adopt=true。`)
    if (exists) {
      const entries = await readdir(dirAbs)
      if (entries.length > 0 && input.adopt !== true) throw new LibraryError('project-directory-not-empty', `目录“${dirRel}”非空；如确认是 Chuangzuo 兼容作品目录，请选择导入/接管已有作品。`)
    }
    const session = sessionFor(workspace, dirRel, '')
    // Determine id (reuse existing metadata id for adopted folders).
    let existingMeta = null
    try { existingMeta = JSON.parse((await readFile(join(dirAbs, '.novel', 'project.json'), 'utf8')).replace(/^\uFEFF/, '')) } catch {}
    const id = existingMeta && typeof existingMeta.id === 'string' && existingMeta.id !== '' ? existingMeta.id : randomUUID()
    const meta = defaultMeta({ id, title, genre: cleanText(input.genre, 80), preferences: cleanText(input.preferences, 4000), status: input.status || 'planning', skills: Array.isArray(input.skills) ? input.skills : [] })
    await session.write(PROJECT_META_REL, JSON.stringify(meta, null, 2) + '\n')
    const defaults = initialFiles(meta)
    for (const [rel, content] of defaults.entries()) {
      if (!(await session.exists(rel))) await session.write(rel, content)
    }
    // Write minimal registry index; it is not authoritative and can be rebuilt.
    let registry = { version: 1, projects: [] }
    try {
      const raw = await readFile(join(workspace, REGISTRY_REL), 'utf8')
      const parsed = JSON.parse(raw)
      if (isRecord(parsed) && Array.isArray(parsed.projects)) registry = parsed
    } catch {}
    registry.projects = registry.projects.filter(item => item && item.id !== id)
    registry.projects.push({ id, path: dirRel, title, createdAt: meta.createdAt, updatedAt: meta.updatedAt })
    const changes = session.changes()
    changes.push({ path: REGISTRY_REL, data: JSON.stringify(registry, null, 2) + '\n', kind: 'project-registry' })
    await commitFileChangesLocked(workspace, changes, { kind: 'create-project', lock })
    return projectSummaryFromSession(session, meta, dirRel)
  })
}

export async function updateProjectMeta(workspace, projectRef, patch = {}) {
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const existingRaw = await session.read(PROJECT_META_REL)
    const current = existingRaw ? JSON.parse(existingRaw.replace(/^\uFEFF/, '')) : { ...meta }
    const next = { ...current, id: meta.id, createdAt: current.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() }
    if (patch.title !== undefined) {
      const title = cleanText(patch.title, 200)
      if (title === '') throw new LibraryError('invalid-title', '作品名不能为空。')
      next.title = title
    }
    if (patch.genre !== undefined) next.genre = cleanText(patch.genre, 80)
    if (patch.preferences !== undefined) next.preferences = cleanText(patch.preferences, 4000)
    if (patch.status !== undefined) {
      if (!PROJECT_STATUSES.includes(patch.status)) throw new LibraryError('invalid-field', '作品状态无效。')
      next.status = patch.status
    }
    if (Array.isArray(patch.skills)) next.skills = patch.skills.filter(name => typeof name === 'string' && name !== DEFAULT_SKILL)
    if (patch.characterRanks !== undefined) {
      if (!Array.isArray(patch.characterRanks)) throw new LibraryError('invalid-field', '角色地位顺序必须是数组。')
      const ranks = []
      for (const item of patch.characterRanks) {
        if (typeof item !== 'string') throw new LibraryError('invalid-field', '角色地位必须是文字。')
        const rank = item.trim()
        if (rank === '') throw new LibraryError('invalid-field', '角色地位不能为空。')
        if (rank.length > 20) throw new LibraryError('field-too-long', '角色地位名称最多 20 个字符。')
        if (ranks.includes(rank)) throw new LibraryError('invalid-field', `角色地位名称重复：${rank}`)
        ranks.push(rank)
        if (ranks.length > 30) throw new LibraryError('field-too-long', '角色地位最多 30 个。')
      }
      if (ranks.length === 0) throw new LibraryError('invalid-field', '至少保留一个角色地位。')
      const characters = await listCharacters(session)
      const used = new Set(characters.map(character => String(character.fields?.roleRank || '').trim()).filter(Boolean))
      const missing = Array.from(used).filter(rank => !ranks.includes(rank))
      if (missing.length > 0) throw new LibraryError('rank-in-use', `以下角色地位仍有角色在使用，不能删除或改名：${missing.join('、')}。请先把这些角色改到其他地位。`)
      next.characterRanks = ranks
    }
    await session.write(PROJECT_META_REL, JSON.stringify(next, null, 2) + '\n')
    if (patch.intro !== undefined) {
      const intro = cleanText(patch.intro, 4000)
      const premiseText = (await session.read('00_premise.md')) || initialPremiseText(next.title || meta.title)
      const parsed = parseMarkdownSections(premiseText)
      setSection(parsed.sections, '一句话核心', intro)
      await session.write('00_premise.md', renderMarkdownSections({ title: parsed.title, preamble: parsed.preamble || '', sections: parsed.sections }))
    }
    return { ...next, directory: meta.directory }
  }, { kind: 'update-project-meta' })
}

// ---------------------------------------------------------------------------
// Characters

function characterFromText(fileName, textValue) {
  const id = fileName.replace(/\.md$/i, '')
  const parsed = parseMarkdownSections(textValue)
  const fields = {}
  const knownTitles = new Set(CHARACTER_FIELDS.map(field => field.title))
  for (const oldTitle of Object.keys(CHARACTER_TITLE_ALIASES)) knownTitles.add(oldTitle)
  for (const field of CHARACTER_FIELDS) {
    let value = getSection(parsed.sections, field.title)
    if (value === '') {
      const oldTitle = Object.keys(CHARACTER_TITLE_ALIASES).find(title => CHARACTER_TITLE_ALIASES[title] === field.title)
      if (oldTitle) value = getSection(parsed.sections, oldTitle)
    }
    fields[field.key] = value
  }
  const extraSections = parsed.sections.filter(section => !knownTitles.has(section.title)).map(section => ({ ...section }))
  return { id, fileName, name: parsed.title || fields.identity || id, fields, extraSections, preamble: parsed.preamble || '' }
}

function renderCharacter(character) {
  const sections = CHARACTER_FIELDS
    .filter(field => !field.optional || String(character.fields?.[field.key] || '').trim() !== '')
    .map(field => ({ title: field.title, content: character.fields?.[field.key] || '' }))
  for (const extra of character.extraSections || []) sections.push({ title: extra.title, content: extra.content })
  return renderMarkdownSections({ title: character.name, preamble: character.preamble || '', sections })
}

export async function listCharacters(session) {
  const out = []
  for (const entry of await session.list('02_characters')) {
    if (!entry.isFile || !/\.md$/i.test(entry.name)) continue
    const content = await session.read(`02_characters/${entry.name}`)
    out.push(characterFromText(entry.name, content || ''))
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

export async function getCharacters(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => ({ characters: await listCharacters(session) }))
}

export async function saveCharacter(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    let character
    if (input.id) {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(input.id)) throw new LibraryError('invalid-character-id', '角色 ID 只能包含字母、数字、下划线和连字符。')
      const existing = await session.read(`02_characters/${input.id}.md`)
      if (existing === null) character = { id: input.id, fileName: `${input.id}.md`, name: '', fields: {}, extraSections: [] }
      else character = characterFromText(`${input.id}.md`, existing)
    } else {
      character = { id: `char_${randomUUID().slice(0, 8)}`, fileName: '', name: '', fields: {}, extraSections: [] }
      character.fileName = `${character.id}.md`
    }
    if (input.name !== undefined) {
      const name = cleanText(input.name, 120)
      if (name === '') throw new LibraryError('invalid-field', '角色姓名不能为空。')
      character.name = name
    }
    if (!character.name) throw new LibraryError('invalid-field', '角色姓名不能为空。')
    for (const field of CHARACTER_FIELDS) {
      if (input.fields && input.fields[field.key] !== undefined) character.fields[field.key] = cleanText(input.fields[field.key], 12000)
      else if (input[field.key] !== undefined) character.fields[field.key] = cleanText(input[field.key], 12000)
      else if (character.fields[field.key] === undefined) character.fields[field.key] = ''
    }
    if (input.raw !== undefined && typeof input.raw === 'string') {
      const parsed = characterFromText(character.fileName, input.raw)
      character.name = parsed.title || character.name
      character.fields = { ...character.fields, ...parsed.fields }
      if (input.keepExtra !== true) character.extraSections = parsed.extraSections
    }
    await session.write(`02_characters/${character.fileName}`, renderCharacter(character))
    return character
  }, { kind: 'save-character' })
}

// ---------------------------------------------------------------------------
// World bible

export function parseWorld(textValue) {
  const parsed = parseMarkdownSections(textValue || '')
  const sections = parsed.sections.map(section => {
    const marker = section.content.startsWith(WORLD_LOCK_MARKER)
    const content = marker ? section.content.slice(WORLD_LOCK_MARKER.length).replace(/^\n+/, '') : section.content
    return { title: section.title, content, locked: marker }
  })
  if (sections.length === 0) for (const section of WORLD_DEFAULT_SECTIONS) sections.push({ title: section.title, content: section.content, locked: section.locked === true })
  return { title: parsed.title || '世界观圣经', preamble: parsed.preamble || '', sections }
}

export function renderWorld(world) {
  const lines = [`# ${world.title || '世界观圣经'}`, '']
  if (world.preamble && String(world.preamble).trim() !== '') lines.push(String(world.preamble).trimEnd(), '')
  for (const section of world.sections) {
    lines.push(`## ${section.title}`, '')
    if (section.locked) lines.push(WORLD_LOCK_MARKER)
    if (section.content) lines.push(section.content.trimEnd())
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export async function getWorld(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => parseWorld((await session.read('01_world.md')) || initialWorldText('世界观圣经')))
}

export async function saveWorldSection(workspace, projectRef, input = {}) {
  return withProjectTransaction(workspace, projectRef, async session => {
    const title = cleanText(input.title || input.section, 120)
    if (title === '') throw new LibraryError('invalid-field', '世界观条目名称不能为空。')
    const world = parseWorld((await session.read('01_world.md')) || initialWorldText('世界观圣经'))
    let target = world.sections.find(section => section.title === title)
    const content = cleanText(input.content, 50000)
    if (target && target.locked && target.content.trim() !== '' && input.confirmLocked !== true && target.content !== content) {
      throw new LibraryError('core-setting-locked', `“${title}”是不可擅自变更的核心设定；请由作者明确确认后再修改。`)
    }
    if (!target) {
      target = { title, content: '', locked: false }
      world.sections.push(target)
    }
    target.content = content
    if (input.locked !== undefined) {
      if (target.locked && input.locked === false && input.confirmLocked !== true) throw new LibraryError('core-setting-locked', '解除核心设定锁定需要作者明确确认。')
      target.locked = input.locked === true
    }
    await session.write('01_world.md', renderWorld(world))
    return world
  }, { kind: 'save-world-section' })
}

// ---------------------------------------------------------------------------
// Generic project documents

export const EDITABLE_DOCUMENTS = {
  premise: '00_premise.md',
  styleGuide: '04_state/style_guide.md',
  board: 'tasks/board.md',
}

export async function getProjectDocument(workspace, projectRef, key) {
  const rel = EDITABLE_DOCUMENTS[key]
  if (!rel) throw new LibraryError('invalid-document', '不支持直接编辑该文档；请使用对应的结构化操作。')
  return withProjectRead(workspace, projectRef, async session => ({ key, content: (await session.read(rel)) || '' }))
}

export async function saveProjectDocument(workspace, projectRef, key, content) {
  const rel = EDITABLE_DOCUMENTS[key]
  if (!rel) throw new LibraryError('invalid-document', '不支持直接编辑该文档；请使用对应的结构化操作。')
  const value = cleanText(content, 200000)
  return withProjectTransaction(workspace, projectRef, async session => {
    await session.write(rel, `${value}\n`)
    return { key, content: `${value}\n` }
  }, { kind: 'save-project-document' })
}

// ---------------------------------------------------------------------------
// P2-3 write proposals (proposal-only; canon changes only after author confirm)

const WRITE_PROPOSAL_TYPES = new Set(['character', 'world', 'chapter_outline', 'book_outline', 'volume_outline', 'premise', 'prose', 'generic'])

function hashProposalText(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex')
}

function allowedWritePath(path, kind) {
  if (kind === 'prose') return /^05_drafts\/ch_\d+\/v\d+\.md$/.test(path) || /^05_drafts\/ch_\d+\/[A-Za-z0-9_.-]+\.md$/.test(path)
  return path === '00_premise.md' || path === '01_world.md'
    || /^02_characters\/[A-Za-z0-9_-]+\.md$/.test(path)
    || /^03_outline\/(book|vol_\d+|ch_\d+)\.md$/.test(path)
    || path === '03_outline/scenes.csv'
}

async function proposalTargetInfo(session, input, proposalId) {
  const kind = String(input.kind || '')
  if (!WRITE_PROPOSAL_TYPES.has(kind)) throw new LibraryError('invalid-proposal-kind', `不支持的提议类型：${kind}`)
  const target = isRecord(input.target) ? { ...input.target } : {}
  const afterInput = isRecord(input.after) ? input.after : {}
  let path = ''
  let beforeText = ''
  let afterText = ''
  let beforeValue = undefined
  let afterValue = undefined
  let manualLocked = target.manualLocked === true
  if (kind === 'character') {
    const id = String(target.id || target.characterId || '')
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new LibraryError('invalid-character-id', '角色提议需要有效角色 ID。')
    path = `02_characters/${id}.md`
    beforeText = (await session.read(path)) ?? null
    if (beforeText === null) throw new LibraryError('character-not-found', `找不到角色：${id}`)
    const before = characterFromText(`${id}.md`, beforeText)
    beforeValue = before
    if (typeof input.afterText === 'string') afterText = input.afterText
    else {
      const after = {
        ...before,
        name: afterInput.name !== undefined ? cleanText(afterInput.name, 120) : before.name,
        fields: { ...before.fields },
      }
      for (const [key, value] of Object.entries(isRecord(afterInput.fields) ? afterInput.fields : {})) {
        if (value !== undefined) after.fields[key] = cleanText(value, 12000)
      }
      afterValue = after
      afterText = renderCharacter(after)
    }
    target.id = id
  } else if (kind === 'world') {
    path = '01_world.md'
    beforeText = (await session.read(path)) ?? initialWorldText('世界观圣经')
    const worldBefore = parseWorld(beforeText)
    const sectionTitle = cleanText(target.section || target.title || afterInput.title || '', 120)
    if (!sectionTitle) throw new LibraryError('invalid-field', '世界观提议需要条目名称。')
    const beforeSection = worldBefore.sections.find(section => section.title === sectionTitle) || null
    beforeValue = beforeSection
    manualLocked = beforeSection?.locked === true || target.manualLocked === true
    if (typeof input.afterText === 'string') afterText = input.afterText
    else {
      const worldAfter = { ...worldBefore, sections: worldBefore.sections.map(section => ({ ...section })) }
      let targetSection = worldAfter.sections.find(section => section.title === sectionTitle)
      if (!targetSection) { targetSection = { title: sectionTitle, content: '', locked: false }; worldAfter.sections.push(targetSection) }
      targetSection.content = cleanText(afterInput.content ?? '', 50000)
      afterValue = targetSection
      afterText = renderWorld(worldAfter)
    }
    target.section = sectionTitle
  } else if (kind === 'chapter_outline') {
    const id = String(target.chapter || target.id || '')
    if (!/^ch_\d+$/.test(id)) throw new LibraryError('invalid-chapter-id', '章纲提议需要有效章节 ID。')
    path = `03_outline/${id}.md`
    beforeText = (await session.read(path)) ?? null
    if (beforeText === null) throw new LibraryError('chapter-not-found', `找不到章节：${id}`)
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof input.after === 'string' ? input.after : '')
    beforeValue = beforeText
    afterValue = afterText
    target.id = id
  } else if (kind === 'book_outline') {
    path = '03_outline/book.md'
    beforeText = (await session.read(path)) ?? ''
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof input.after === 'string' ? input.after : '')
    beforeValue = beforeText
    afterValue = afterText
  } else if (kind === 'volume_outline') {
    const id = String(target.volume || target.id || '')
    if (!/^vol_\d+$/.test(id)) throw new LibraryError('invalid-volume-id', '卷纲提议需要有效卷 ID。')
    path = `03_outline/${id}.md`
    beforeText = (await session.read(path)) ?? ''
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof input.after === 'string' ? input.after : '')
    beforeValue = beforeText
    afterValue = afterText
    target.id = id
  } else if (kind === 'premise') {
    path = '00_premise.md'
    beforeText = (await session.read(path)) ?? ''
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof input.after === 'string' ? input.after : '')
    beforeValue = beforeText
    afterValue = afterText
  } else if (kind === 'prose') {
    const chapterId = String(target.chapter || target.chapterId || '')
    if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', '正文提议需要有效章节 ID。')
    path = target.path ? normalizeProjectRel(String(target.path)) : ''
    if (!path) {
      const files = (await session.list(`05_drafts/${chapterId}`))
        .filter(entry => entry.isFile && /^v\d+\.md$/.test(entry.name))
        .sort((a, b) => Number(a.name.slice(1, -3)) - Number(b.name.slice(1, -3)))
      if (files.length === 0) throw new LibraryError('draft-not-found', '本章没有可引用的正文草稿。')
      path = `05_drafts/${chapterId}/${files[files.length - 1].name}`
    }
    beforeText = (await session.read(path)) ?? ''
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof afterInput.text === 'string' ? afterInput.text : '')
    beforeValue = beforeText
    afterValue = afterText
    target.chapter = chapterId
    manualLocked = false
  } else {
    path = normalizeProjectRel(String(target.path || ''))
    beforeText = path ? ((await session.read(path)) ?? '') : ''
    afterText = typeof input.afterText === 'string' ? input.afterText : (typeof input.after === 'string' ? input.after : '')
    beforeValue = beforeText
    afterValue = afterText
  }
  if (!allowedWritePath(path, kind)) throw new LibraryError('invalid-proposal-target', `该提议路径不在允许的设定/角色/章纲范围内：${path}`)
  if (typeof afterText !== 'string') throw new LibraryError('invalid-proposal-after', '提议缺少 afterText 或结构化 after。')
  if (afterText.length > 4000000) throw new LibraryError('field-too-long', '提议内容超过 4,000,000 字符上限。')
  target.path = path
  return { kind, target, path, beforeText, afterText, beforeValue, afterValue, manualLocked }
}

async function collectWriteResources(session) {
  const resources = []
  try {
    for (const character of await listCharacters(session)) {
      resources.push({ type: 'character', id: character.id, name: character.name, fields: character.fields || {}, title: character.name })
    }
  } catch {}
  try {
    const world = parseWorld((await session.read('01_world.md')) || initialWorldText('世界观圣经'))
    for (const section of world.sections) resources.push({ type: 'world', id: section.title, name: section.title, content: section.content, locked: section.locked === true })
  } catch {}
  try {
    for (const entry of await session.list('03_outline')) {
      if (!entry.isFile || !/\.md$/i.test(entry.name)) continue
      const textValue = (await session.read(`03_outline/${entry.name}`)) || ''
      const titleMatch = textValue.match(/^#\s+(.+)$/m)
      resources.push({ type: 'outline', id: entry.name.replace(/\.md$/i, ''), name: titleMatch ? titleMatch[1].trim() : entry.name, text: textValue })
    }
  } catch {}
  for (const rel of ['04_state/characters_state.md', '04_state/timeline.md', '04_state/foreshadowing.csv', '04_state/memory/items.csv']) {
    const textValue = await session.read(rel)
    if (typeof textValue === 'string' && textValue.trim()) resources.push({ type: 'state', id: rel, name: rel, text: textValue })
  }
  return resources
}

async function relatedContextHash(session, excludePath = '') {
  const files = ['00_premise.md', '01_world.md']
  for (const dir of ['02_characters', '03_outline', '04_state']) {
    const entries = await session.list(dir)
    for (const entry of entries) {
      if (entry.isFile && !entry.name.startsWith('.keep')) files.push(`${dir}/${entry.name}`)
    }
  }
  const unique = [...new Set(files)].filter(rel => rel !== excludePath).sort()
  const parts = []
  for (const rel of unique) {
    const content = await session.read(rel)
    if (content !== null) parts.push(`${rel}\n${hashProposalText(content)}`)
  }
  return hashProposalText(parts.join('\n'))
}

async function proposalVersionFor(session, kind, path, currentText) {
  if (kind === 'chapter_outline' || /^03_outline\/ch_\d+\.md$/.test(path)) {
    const progress = ensureCsvColumns((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS).rows
    const chapterId = path.match(/ch_\d+/)?.[0] || ''
    const row = progress.find(item => item.id === chapterId)
    if (row && (row.current_version || row.accepted_version)) return String(row.current_version || row.accepted_version)
  }
  return hashProposalText(currentText).slice(0, 24)
}

function proposalNames(kind, target, beforeValue, afterValue) {
  const names = []
  const add = value => { if (typeof value === 'string' && value.trim().length >= 2) names.push(value.trim()) }
  for (const value of [beforeValue, afterValue]) {
    if (isRecord(value)) { add(value.name); add(value.title) }
  }
  add(target.name)
  if (kind === 'world') add(target.section || target.title)
  for (const name of Array.isArray(target.names) ? target.names : []) add(name)
  return [...new Set(names)]
}

async function readWriteProposal(session, proposalId) {
  if (!/^wp_[A-Za-z0-9_-]{6,80}$/.test(String(proposalId || ''))) throw new LibraryError('invalid-proposal', '提议 ID 无效。')
  const rel = `.novel/proposals/write-${proposalId}.json`
  const raw = await session.read(rel)
  if (raw === null) throw new LibraryError('proposal-not-found', '找不到改设定提议。')
  let proposal
  try { proposal = JSON.parse(raw) } catch { throw new LibraryError('invalid-proposal', '改设定提议不是合法 JSON。') }
  if (!isRecord(proposal) || proposal.type !== 'write-proposal' || proposal.id !== proposalId) throw new LibraryError('invalid-proposal', '改设定提议格式无效。')
  return { proposal, rel }
}

async function evaluateStoredProposal(session, proposal) {
  const kind = proposal.kind
  const path = proposal.target?.path || ''
  const currentText = (await session.read(path)) ?? ''
  let currentValue = currentText
  let manualLocked = proposal.guard?.manualLocked === true
  if (kind === 'character') currentValue = characterFromText(`${proposal.target.id}.md`, currentText)
  else if (kind === 'world') {
    const world = parseWorld(currentText)
    const section = world.sections.find(item => item.title === proposal.target.section) || null
    currentValue = section
    manualLocked = section?.locked === true || proposal.guard?.manualLocked === true
  }
  const currentVersion = await proposalVersionFor(session, kind, path, currentText)
  const currentRelated = await relatedContextHash(session, path)
  const guard = evaluateWriteGuard({
    sourceVersion: proposal.guard?.sourceVersion,
    currentVersion,
    manualLocked,
    expectedValue: proposal.guard?.expectedValue,
    currentValue,
    expectedRelatedContext: proposal.guard?.relatedContextHash,
    currentRelatedContext: currentRelated,
  })
  // Build the DAG across all write proposals so a cancelled prerequisite is
  // surfaced as missing_upstream at preview/apply time.
  const allOperations = []
  const ownIds = new Set()
  for (const entry of await session.list('.novel/proposals')) {
    if (!entry.isFile || !entry.name.startsWith('write-') || !entry.name.endsWith('.json')) continue
    let other
    try { other = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}') } catch { continue }
    if (!isRecord(other) || other.type !== 'write-proposal') continue
    const status = other.status === 'rejected' ? 'rejected' : other.status === 'cancelled' ? 'cancelled' : other.status === 'applied' ? 'applied' : 'pending'
    for (const operation of (Array.isArray(other.operations) ? other.operations : [])) {
      const id = String(operation.id || other.id)
      if (other.id === proposal.id) ownIds.add(id)
      allOperations.push({ ...operation, id, status: other.id === proposal.id ? (operation.status || 'pending') : status })
    }
  }
  const graph = validateProposalGraph(allOperations)
  const missingUpstream = graph.missingUpstream.filter(item => ownIds.has(item.operationId))
  const reasons = [...guard.reasons]
  if (missingUpstream.length > 0) reasons.push('missing_upstream')
  const action = guard.action !== 'apply' ? guard.action : (missingUpstream.length > 0 ? 'conflict' : 'apply')
  return { guard: { ...guard, action, reasons }, currentText, currentValue, currentVersion, currentRelated, missingUpstream, graph }
}

function summarizeWriteProposal(proposal) {
  return {
    id: proposal.id, type: proposal.type, kind: proposal.kind, status: proposal.status,
    target: proposal.target, createdAt: proposal.createdAt, createdBy: proposal.createdBy,
    requiresManualReview: proposal.requiresManualReview === true,
    impact: proposal.impact ? {
      changedChars: proposal.impact.changedChars, affectedResources: proposal.impact.affectedResources,
      largeChange: proposal.impact.largeChange, requiresManualReview: proposal.impact.requiresManualReview,
    } : null,
    paragraphAnchors: proposal.paragraphAnchors, affectedResources: proposal.affectedResources,
    dependsOn: proposal.dependsOn || [], operations: proposal.operations || [],
  }
}

/** Create a pending write proposal with before snapshot, paragraph anchors and impact preview. */
export async function createWriteProposal(workspace, projectRef, input = {}) {
  const proposalId = `wp_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
  return withProjectTransaction(workspace, projectRef, async session => {
    const info = await proposalTargetInfo(session, input, proposalId)
    if (valuesEqual(info.beforeText, info.afterText)) throw new LibraryError('proposal-no-change', '提议内容与当前正典一致，无需创建。')
    const beforeHash = hashProposalText(info.beforeText)
    const sourceVersion = input.sourceVersion ?? input.target?.version ?? await proposalVersionFor(session, info.kind, info.path, info.beforeText)
    const paragraphAnchors = Array.isArray(input.paragraphAnchors) && input.paragraphAnchors.length > 0
      ? input.paragraphAnchors : buildParagraphAnchors(info.beforeText)
    const resources = await collectWriteResources(session)
    const names = proposalNames(info.kind, info.target, info.beforeValue, info.afterValue)
    const impact = analyzeProposalImpact({
      kind: info.kind, before: info.beforeValue, after: info.afterValue,
      beforeText: info.beforeText, afterText: info.afterText, resources, names,
      semanticFields: input.semanticFields,
      proseTouched: info.kind === 'prose' || /^05_drafts\//.test(info.path),
    })
    const affectedResources = Array.isArray(input.affectedResources) ? input.affectedResources : impact.affectedResources
    const expectedValue = input.guard?.expectedValue !== undefined ? input.guard.expectedValue
      : (input.expectedValue !== undefined ? input.expectedValue : (info.beforeValue !== undefined ? info.beforeValue : info.beforeText))
    const relatedHash = await relatedContextHash(session, info.path)
    const dependsOn = Array.isArray(input.dependsOn) ? input.dependsOn.map(String).filter(Boolean) : []
    const rawOperations = Array.isArray(input.operations) && input.operations.length > 0
      ? input.operations : [{ id: proposalId, dependsOn, status: 'pending' }]
    const sanitizedGraph = removeDependencyCycles(rawOperations)
    const operations = sanitizedGraph.operations
    const graph = validateProposalGraph(operations)
    const explicitOperations = Array.isArray(input.operations) && input.operations.length > 0
    if (graph.errors.length > 0 || graph.cycles.length > 0 || (explicitOperations && graph.missingRefs.length > 0)) {
      const error = new LibraryError('invalid-proposal-graph', '提议操作依赖图无效或存在环，已拒绝创建。')
      error.details = graph
      throw error
    }
    const proposal = {
      formatVersion: 1, id: proposalId, type: 'write-proposal', status: 'pending',
      kind: info.kind, target: info.target, createdAt: new Date().toISOString(),
      createdBy: String(input.createdBy || 'session-ai'),
      before: {
        snapshot: info.beforeValue !== undefined ? info.beforeValue : info.beforeText,
        text: info.beforeText, hash: beforeHash, version: sourceVersion,
      },
      after: { text: info.afterText, value: info.afterValue !== undefined ? info.afterValue : info.afterText },
      paragraphAnchors, affectedResources, impact,
      requiresManualReview: impact.requiresManualReview === true,
      guard: {
        sourceVersion, expectedValue, manualLocked: info.manualLocked, relatedContextHash: relatedHash,
      },
      dependsOn, operations, operationGraph: { ...graph, removedEdges: sanitizedGraph.removedEdges },
    }
    const rel = `.novel/proposals/write-${proposalId}.json`
    await session.write(rel, JSON.stringify(proposal, null, 2) + '\n')
    return { proposal, fileName: rel }
  }, { kind: 'create-write-proposal' })
}

export async function listWriteProposals(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const proposals = []
    for (const entry of await session.list('.novel/proposals')) {
      if (!entry.isFile || !entry.name.startsWith('write-') || !entry.name.endsWith('.json')) continue
      try {
        const proposal = JSON.parse((await session.read(`.novel/proposals/${entry.name}`)) || '{}')
        if (isRecord(proposal) && proposal.type === 'write-proposal') proposals.push(summarizeWriteProposal(proposal))
      } catch {}
    }
    proposals.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { proposals }
  })
}

export async function previewWriteProposal(workspace, projectRef, input = {}) {
  return withProjectRead(workspace, projectRef, async session => {
    const { proposal } = await readWriteProposal(session, String(input.proposalId || input.id || ''))
    const evaluated = await evaluateStoredProposal(session, proposal)
    const resources = await collectWriteResources(session)
    const impact = analyzeProposalImpact({
      kind: proposal.kind, before: proposal.before?.snapshot, after: proposal.after?.value,
      beforeText: proposal.before?.text || '', afterText: proposal.after?.text || '', resources,
      names: proposalNames(proposal.kind, proposal.target || {}, proposal.before?.snapshot, proposal.after?.value),
      semanticFields: proposal.impact?.semanticFields,
      proseTouched: proposal.kind === 'prose' || /^05_drafts\//.test(proposal.target?.path || ''),
    })
    const manualReviewSatisfied = input.manualReviewConfirmed === true || input.reviewed === true
    const requiresManualReview = proposal.requiresManualReview === true || impact.requiresManualReview === true
    const proseBlocked = proposal.kind === 'prose'
    const canApply = proposal.status === 'pending' && evaluated.guard.action === 'apply'
      && (!requiresManualReview || manualReviewSatisfied) && !proseBlocked
    return {
      proposalId: proposal.id, status: proposal.status, kind: proposal.kind, target: proposal.target,
      action: evaluated.guard.action, allowed: evaluated.guard.allowed, reasons: evaluated.guard.reasons,
      guard: evaluated.guard, impact, requiresManualReview, manualReviewSatisfied,
      missingUpstream: evaluated.missingUpstream, canApply,
      note: proseBlocked ? '正文提议只供审阅；请通过创作工作台的草稿版本流程应用，不能直接覆盖正典。' : undefined,
    }
  })
}

export async function applyWriteProposal(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) throw new LibraryError('confirmation-required', '应用改设定提议必须由作者明确确认。')
  const proposalId = String(input.proposalId || input.id || '')
  return withProjectTransaction(workspace, projectRef, async session => {
    const { proposal, rel } = await readWriteProposal(session, proposalId)
    if (proposal.status === 'applied') throw new LibraryError('proposal-applied', '这份改设定提议已经应用过。')
    if (proposal.status === 'rejected' || proposal.status === 'cancelled') throw new LibraryError('proposal-closed', '这份改设定提议已被驳回或取消。')
    const manualReviewSatisfied = input.manualReviewConfirmed === true || input.reviewed === true
    if (proposal.requiresManualReview === true && !manualReviewSatisfied) {
      return {
        proposalId, applied: false, action: 'manual_review_required', reasons: ['manual_review_required'],
        requiresManualReview: true, message: '大改动（涉及正文或超过 6000 字）必须完成人工 review 后才能应用。',
      }
    }
    if (proposal.kind === 'prose') {
      return {
        proposalId, applied: false, action: 'conflict', reasons: ['prose_requires_draft_workflow'],
        message: '正文提议不能直接写入不可变版本；请通过创作工作台的草稿版本流程应用。',
      }
    }
    if (!allowedWritePath(proposal.target?.path || '', proposal.kind)) throw new LibraryError('invalid-proposal-target', '提议目标路径不在允许范围内。')
    const evaluated = await evaluateStoredProposal(session, proposal)
    if (evaluated.guard.action !== 'apply') {
      return {
        proposalId, applied: false, action: evaluated.guard.action, reasons: evaluated.guard.reasons,
        guard: evaluated.guard, missingUpstream: evaluated.missingUpstream,
      }
    }
    await session.write(proposal.target.path, proposal.after.text)
    const now = new Date().toISOString()
    const updated = {
      ...proposal, status: 'applied', appliedAt: now, appliedBy: 'author-confirmed',
      appliedGuard: evaluated.guard, manualReviewConfirmed: manualReviewSatisfied,
    }
    await session.write(rel, JSON.stringify(updated, null, 2) + '\n')
    return {
      proposalId, applied: true, action: 'apply', path: proposal.target.path,
      guard: evaluated.guard, impact: proposal.impact, requiresManualReview: proposal.requiresManualReview === true,
      beforeHash: proposal.before?.hash, afterHash: hashProposalText(proposal.after.text),
    }
  }, { kind: 'apply-write-proposal' })
}

export async function rejectWriteProposal(workspace, projectRef, input = {}) {
  return setWriteProposalClosed(workspace, projectRef, input, 'rejected')
}

export async function cancelWriteProposal(workspace, projectRef, input = {}) {
  return setWriteProposalClosed(workspace, projectRef, input, 'cancelled')
}

async function setWriteProposalClosed(workspace, projectRef, input, status) {
  const proposalId = String(input.proposalId || input.id || '')
  return withProjectTransaction(workspace, projectRef, async session => {
    const { proposal, rel } = await readWriteProposal(session, proposalId)
    if (proposal.status === 'applied') throw new LibraryError('proposal-applied', '已应用的提议不能驳回或取消。')
    const now = new Date().toISOString()
    const updated = {
      ...proposal, status, ...(status === 'rejected' ? { rejectedAt: now } : { cancelledAt: now }),
    }
    await session.write(rel, JSON.stringify(updated, null, 2) + '\n')
    return { proposalId, status }
  }, { kind: `${status}-write-proposal` })
}
