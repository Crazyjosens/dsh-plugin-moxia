/**
 * Shared data layer for the novel material library.
 * Used by both the Host RPC plugin (index.js) and the CLI helpers
 * (library-tool.mjs) that the session AI runs, so validation, id repair and
 * atomic writes behave identically for UI actions and AI actions.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeMaterialDocument } from './doc.js'
import { writeFileAtomic, writeJsonAtomic as writeJsonDurable } from './atomic-write.js'

export const VERSION = 1
export const STATUSES = new Set(['draft', 'ready', 'used'])
export const LEVELS = new Set(['scene', 'arc', 'book'])
export const SOURCE_STATUSES = new Set(['pending', 'processing', 'done', 'failed'])
export const STAGES = ['开局', '上升', '冲突', '转折', '高潮', '收束', '通用']
// Tags describe reusable narrative methods, relationships, emotions or
// structures only. People, places, organisations, titles and one-off plot
// events are not tags; keep such information in the card title/breakdown.
export const TAG_VOCABULARY = [
  '暧昧', '吃醋', '修罗场', '反差', '嘴硬心软', '边界感', '孤独', '童年创伤', '信任崩塌', '告白', '情敌', '女追男',
  '信息差', '误会', '打脸', '反杀', '英雄救美', '身份反转', '权力反转', '反套路', '契约', '赌约', '同居', '假系统',
  '日常细节', '伏笔', '章末钩子', '长线换挡', '轻喜剧', '爽点',
]
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const LIBRARY_RELATIVE = '.dsh/novel-materials/library.json'
export const SOURCES_RELATIVE = '.dsh/novel-materials/sources.json'
export const TEXTS_RELATIVE = '.dsh/novel-materials/texts'
export const ANALYSIS_RELATIVE = '.dsh/novel-materials/analysis'
export const SKILLS_RELATIVE = '.dsh/skills'

export const LIMITS = {
  cards: 5000,
  title: 200,
  type: 80,
  tag: 40,
  tags: 30,
  sourceTitle: 200,
  sourceAuthor: 120,
  sourceLocation: 160,
  sourceNote: 2000,
  breakdown: 6000,
  variation: 12000,
  excerpt: 2000,
  sourceId: 64,
  scope: 40,
  usageLabel: 80,
  usageNote: 300,
  usageLog: 50,
  importBytes: 30 * 1024 * 1024,
}

export class LibraryError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function isoOrNow(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString()
}

export function libraryPath(workspacePath) {
  return join(workspacePath, '.dsh', 'novel-materials', 'library.json')
}

export function sourcesPath(workspacePath) {
  return join(workspacePath, '.dsh', 'novel-materials', 'sources.json')
}

export function normalizeTags(value) {
  if (!Array.isArray(value)) return []
  const tags = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const tag = item.trim().replace(/^#+/, '').slice(0, LIMITS.tag)
    if (tag && !tags.includes(tag)) tags.push(tag)
    if (tags.length >= LIMITS.tags) break
  }
  return tags
}

export function normalizeStage(value) {
  if (!Array.isArray(value)) return []
  const stages = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const stage = item.trim()
    if (!STAGES.includes(stage) || stages.includes(stage)) continue
    if (stage === '通用') return ['通用']
    stages.push(stage)
  }
  return stages
}

export function normalizeSource(value) {
  const source = isRecord(value) ? value : {}
  return {
    title: text(source.title, LIMITS.sourceTitle),
    author: text(source.author, LIMITS.sourceAuthor),
    location: text(source.location, LIMITS.sourceLocation),
    note: text(source.note, LIMITS.sourceNote),
  }
}

export function normalizeBreakdown(value) {
  const breakdown = isRecord(value) ? value : {}
  return {
    goal: text(breakdown.goal, LIMITS.breakdown),
    obstacle: text(breakdown.obstacle, LIMITS.breakdown),
    cost: text(breakdown.cost, LIMITS.breakdown),
    informationGap: text(breakdown.informationGap, LIMITS.breakdown),
    emotionalBeat: text(breakdown.emotionalBeat, LIMITS.breakdown),
    technique: text(breakdown.technique, LIMITS.breakdown),
  }
}

export function normalizeRating(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(5, Math.round(n)))
}

export function normalizeUsageLog(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item === 'string') {
      const label = text(item, LIMITS.usageLabel)
      if (label) out.push({ label, at: '', note: '', legacyTimestamp: true })
      continue
    }
    if (!isRecord(item)) continue
    const label = text(item.label, LIMITS.usageLabel)
    if (!label) continue
    const validAt = typeof item.at === 'string' && item.at !== '' && !Number.isNaN(Date.parse(item.at))
    const entry = { ...item, label, at: validAt ? item.at : '', note: text(item.note, LIMITS.usageNote) }
    if (!validAt) entry.legacyTimestamp = true
    else delete entry.legacyTimestamp
    out.push(entry)
  }
  return out.slice(-LIMITS.usageLog)
}

export function normalizeScope(value, fallback = '') {
  if (value === undefined) return fallback
  const s = text(value, LIMITS.scope).replace(/\s+/g, ' ')
  return s === '通用' ? '' : s
}

/**
 * Optional paragraph anchor for a card excerpt (P1-3): points at a chapter
 * block by its normalized-text hash so the author can tell when the quoted
 * source paragraph has changed (stale) without deleting the reference.
 */
export function normalizeExcerptAnchor(value) {
  if (value === undefined || value === null || value === '') return undefined
  if (!isRecord(value)) throw new LibraryError('invalid-field', 'excerptAnchor 必须是对象。')
  const chapterId = text(value.chapter_id, 20)
  if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-field', 'excerptAnchor.chapter_id 必须是 ch_NNN 形式。')
  const blockHash = text(value.block_hash, 128)
  if (!/^[0-9a-f]{8,128}$/i.test(blockHash)) throw new LibraryError('invalid-field', 'excerptAnchor.block_hash 必须是十六进制哈希。')
  const anchor = { chapter_id: chapterId, block_hash: blockHash.toLowerCase() }
  const projectId = text(value.project_id, 100)
  if (projectId) anchor.project_id = projectId
  const project = text(value.project, 200)
  if (project) anchor.project = project
  const version = text(value.version, 20)
  if (version) anchor.version = version
  return anchor
}

function normalizeUseCount(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.round(n))
}

/**
 * Editable fields. Preserves existing `level` and `sourceId` via fallbacks so
 * UI form edits never strip a macro-level card's level or its source link.
 */
export function normalizeEditable(value, fallbackStatus, fallbackMeta) {
  if (!isRecord(value)) throw new LibraryError('invalid-card', '卡片内容必须是对象。')
  const title = text(value.title, LIMITS.title)
  if (!title) throw new LibraryError('invalid-card', '卡片标题不能为空。')
  const meta = isRecord(fallbackMeta) ? fallbackMeta : {}
  const fallbackLevel = LEVELS.has(meta.level) ? meta.level : 'scene'
  const fallbackSourceId = typeof meta.sourceId === 'string' ? text(meta.sourceId, LIMITS.sourceId) : ''
  const fallbackRating = normalizeRating(meta.rating, 0)
  const fallbackUseCount = normalizeUseCount(meta.useCount, 0)
  const fallbackUsageLog = normalizeUsageLog(meta.usageLog)
  const fallbackScope = normalizeScope(meta.scope, '')
  const usageLog = value.usageLog !== undefined ? normalizeUsageLog(value.usageLog) : fallbackUsageLog
  const useCount = value.useCount !== undefined
    ? normalizeUseCount(value.useCount, fallbackUseCount)
    : (value.usageLog !== undefined ? usageLog.length : fallbackUseCount)
  const card = {
    title,
    type: text(value.type, LIMITS.type),
    tags: normalizeTags(value.tags),
    stage: normalizeStage(value.stage !== undefined ? value.stage : meta.stage),
    level: LEVELS.has(value.level) ? value.level : fallbackLevel,
    status: STATUSES.has(value.status) ? value.status : (STATUSES.has(fallbackStatus) ? fallbackStatus : 'ready'),
    sourceId: value.sourceId !== undefined ? text(value.sourceId, LIMITS.sourceId) : fallbackSourceId,
    rating: normalizeRating(value.rating, fallbackRating),
    useCount,
    usageLog,
    scope: normalizeScope(value.scope, fallbackScope),
    source: normalizeSource(value.source),
    breakdown: normalizeBreakdown(value.breakdown),
    variation: text(value.variation, LIMITS.variation),
    excerpt: text(value.excerpt, LIMITS.excerpt),
  }
  const anchor = normalizeExcerptAnchor(value.excerptAnchor !== undefined ? value.excerptAnchor : meta.excerptAnchor)
  if (anchor) card.excerptAnchor = anchor
  return card
}

/**
 * Coerce a card from disk. Keeps unknown extra fields (so future fields survive
 * UI edits) and guarantees a non-empty id; caller deduplicates ids.
 */
export function coerceStoredCard(value) {
  if (!isRecord(value)) return undefined
  const title = text(value.title, LIMITS.title)
  if (!title) return undefined
  const editable = normalizeEditable(value, value.status, value)
  return {
    ...value,
    ...editable,
    id: UUID_RE.test(typeof value.id === 'string' ? value.id.trim() : '') ? value.id.trim() : randomUUID(),
    createdAt: isoOrNow(value.createdAt),
    updatedAt: isoOrNow(value.updatedAt),
  }
}

export async function writeJsonAtomic(file, data) {
  return writeJsonDurable(file, data)
}

export async function readLibrary(file) {
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return []
    throw error
  }
  let data
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw new LibraryError('invalid-library', `素材库文件 ${LIBRARY_RELATIVE} 不是合法的 JSON。`)
  }
  if (!isRecord(data) || !Array.isArray(data.cards)) {
    throw new LibraryError('invalid-library', `素材库文件 ${LIBRARY_RELATIVE} 缺少 cards 数组。`)
  }
  const cards = []
  const seen = new Set()
  let repaired = false
  for (const item of data.cards) {
    const card = coerceStoredCard(item)
    if (card === undefined) {
      repaired = true
      continue
    }
    const rawId = isRecord(item) && typeof item.id === 'string' ? item.id.trim() : ''
    if (rawId !== card.id) repaired = true
    if (seen.has(card.id)) {
      card.id = randomUUID()
      repaired = true
    }
    seen.add(card.id)
    cards.push(card)
  }
  if (repaired) {
    await writeLibrary(file, cards).catch(() => undefined)
  }
  return cards
}

export async function writeLibrary(file, cards) {
  await writeJsonAtomic(file, { version: VERSION, updatedAt: new Date().toISOString(), cards })
}

export async function readSources(file) {
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return []
    throw error
  }
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''))
    if (!isRecord(data) || !Array.isArray(data.sources)) return []
    return data.sources.filter(isRecord)
  } catch (error) {
    if (error instanceof LibraryError) throw error
    throw new LibraryError('invalid-sources', `来源文件 ${SOURCES_RELATIVE} 不是合法的 JSON。`)
  }
}

export async function writeSources(file, sources) {
  await writeJsonAtomic(file, { version: VERSION, updatedAt: new Date().toISOString(), sources })
}

/**
 * Apply a quick field patch from UI buttons (rating / status / scope / level).
 * Does not touch breakdown/source/variation so concurrent edits aren't lost.
 */
export function applyQuickPatch(current, patch) {
  if (!isRecord(patch)) return current
  const next = { ...current }
  if (patch.rating !== undefined) next.rating = normalizeRating(patch.rating, current.rating || 0)
  if (patch.status !== undefined && STATUSES.has(patch.status)) next.status = patch.status
  if (patch.level !== undefined && LEVELS.has(patch.level)) next.level = patch.level
  if (patch.scope !== undefined) next.scope = normalizeScope(patch.scope, current.scope || '')
  next.updatedAt = new Date().toISOString()
  return next
}

/** Increment or decrement usage count with a usageLog entry. Returns { card, changed }. */
export function bumpUsage(current, options = {}) {
  const delta = options.delta === -1 ? -1 : 1
  const now = new Date().toISOString()
  const prevLog = normalizeUsageLog(current.usageLog)
  const prevCount = normalizeUseCount(current.useCount, prevLog.length)
  if (delta === 1) {
    const label = text(options.label, LIMITS.usageLabel) || '手动记录'
    // Optional dedupe by non-empty chapter label when requested (AI chapter write-back).
    if (options.dedupeLabel !== false && label !== '手动记录' && prevLog.some(entry =>
      entry.label === label && (!options.projectId || entry.projectId === text(options.projectId, 80)))) {
      const marked = options.markUsed && current.status !== 'used'
        ? { ...current, status: 'used', updatedAt: now }
        : current
      return { card: marked, changed: marked !== current, duplicate: true }
    }
    const entry = { label, at: now, note: text(options.note, LIMITS.usageNote) }
    if (options.projectId) entry.projectId = text(options.projectId, 80)
    if (options.volumeId) entry.volumeId = text(options.volumeId, 40)
    if (options.chapterId) entry.chapterId = text(options.chapterId, 60)
    return {
      card: {
        ...current,
        useCount: prevCount + 1,
        usageLog: [...prevLog, entry].slice(-LIMITS.usageLog),
        status: options.markUsed ? 'used' : current.status,
        updatedAt: now,
      },
      changed: true,
    }
  }
  if (prevCount <= 0) return { card: current, changed: false }
  // The log is a bounded recent-history window; cumulative useCount may be
  // larger than its length. Do not erase a retained recent entry merely
  // because the cumulative counter was decremented.
  const nextLog = prevCount <= prevLog.length ? prevLog.slice(0, -1) : prevLog
  return {
    card: {
      ...current,
      useCount: Math.max(0, prevCount - 1),
      usageLog: nextLog,
      updatedAt: now,
    },
    changed: true,
  }
}

/** Pure tag merge/rename across cards. Returns { cards, changedCount }. */
export function mergeTagsInCards(cards, fromTags, toTag) {
  const fromSet = new Set(normalizeTags(fromTags))
  const toClean = text(toTag, LIMITS.tag).replace(/^#+/, '')
  if (fromSet.size === 0 || !toClean) throw new LibraryError('invalid-tags', '请选择要合并的标签，并填写目标标签名。')
  if (fromSet.size === 1 && fromSet.has(toClean)) {
    throw new LibraryError('noop-tags', '目标标签名与原来的标签一样，不需要合并。')
  }
  let changedCount = 0
  const next = cards.map(card => {
    const oldTags = Array.isArray(card.tags) ? card.tags : []
    if (!oldTags.some(tag => fromSet.has(tag))) return card
    const mapped = []
    for (const tag of oldTags) {
      const nextTag = fromSet.has(tag) ? toClean : tag
      if (nextTag && !mapped.includes(nextTag)) mapped.push(nextTag)
    }
    changedCount += 1
    return { ...card, tags: normalizeTags(mapped), updatedAt: new Date().toISOString() }
  })
  return { cards: next, changedCount }
}

/** Dedupe key for backup merge: title + book title + location. */
export function backupDedupeKey(card) {
  const title = String(card?.title ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  const book = String(card?.source?.title ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  const loc = String(card?.source?.location ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return `${title}||${book}||${loc}`
}

let pinyinMapCache

export async function loadPinyinMap() {
  if (pinyinMapCache !== undefined) return pinyinMapCache
  try {
    const file = join(dirname(fileURLToPath(import.meta.url)), 'pinyin-data.json')
    pinyinMapCache = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    pinyinMapCache = {}
  }
  return pinyinMapCache
}

export async function slugifyTitle(title) {
  const map = await loadPinyinMap()
  const parts = []
  let ascii = ''
  const flushAscii = () => {
    if (ascii !== '') {
      parts.push(ascii)
      ascii = ''
    }
  }
  for (const ch of Array.from(title)) {
    if (/[A-Za-z0-9]/.test(ch)) {
      ascii += ch.toLowerCase()
      continue
    }
    flushAscii()
    if (map[ch]) {
      parts.push(map[ch])
      continue
    }
    if (/[\u3400-\u9fff]/.test(ch)) continue
    // Spaces, punctuation and symbols act as word separators.
  }
  flushAscii()
  let slug = parts.join('-').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-')
  if (slug.length > 64) slug = slug.slice(0, 64).replace(/-+$/g, '')
  if (!slug) slug = 'book'
  return slug
}

/**
 * Reserve a skill slug against BOTH existing skill directories on disk and
 * slugs already recorded in sources.json (a skill folder is only written later
 * during deconstruction, so disk-only checks miss same-session duplicates).
 */
export async function uniqueSkillSlug(workspacePath, base, sources, selfId) {
  const root = join(workspacePath, '.dsh', 'skills')
  let names = []
  try {
    names = await readdir(root)
  } catch {
    names = []
  }
  const taken = new Set(names.map(item => String(item).toLowerCase()))
  for (const item of Array.isArray(sources) ? sources : []) {
    if (!isRecord(item)) continue
    if (selfId && item.id === selfId) continue
    if (typeof item.skillSlug === 'string' && item.skillSlug !== '') {
      taken.add(item.skillSlug.toLowerCase())
    }
  }
  let candidate = base
  let index = 2
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}`
    index += 1
  }
  return candidate
}

export function decodeText(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buffer.subarray(3)), encoding: 'utf-8' }
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buffer.subarray(2)), encoding: 'utf-16le' }
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buffer.subarray(2)), encoding: 'utf-16be' }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }
  } catch {
    // Fall through to GB18030.
  }
  try {
    return { text: new TextDecoder('gb18030', { fatal: true }).decode(buffer), encoding: 'gb18030' }
  } catch {
    return { text: new TextDecoder('gb18030').decode(buffer), encoding: 'gb18030' }
  }
}

export function looksLikeBinary(textValue) {
  const sample = textValue.slice(0, 20000)
  if (sample.includes('\u0000')) return true
  let weird = 0
  for (let i = 0; i < sample.length; i += 1) {
    const code = sample.charCodeAt(i)
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) weird += 1
  }
  return sample.length > 0 && weird / sample.length > 0.02
}

export function safeFileName(value) {
  let name = basename(String(value || 'book.txt').replace(/\\/g, '/'))
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/g, '')
  if (name === '') name = 'book.txt'
  if (!/\.txt$/i.test(name)) name += '.txt'
  const stem = name.slice(0, -4)
  if (stem.length > 100) name = `${stem.slice(0, 100)}.txt`
  return name
}

export async function uniqueRootFile(workspacePath, fileName, buffer) {
  const base = fileName.slice(0, -4)
  for (let index = 1; index < 10000; index += 1) {
    const name = index === 1 ? fileName : `${base} (${index}).txt`
    const target = join(workspacePath, name)
    try {
      const existing = await readFile(target)
      if (existing.length === buffer.length && existing.equals(buffer)) return { path: target, name }
    } catch (error) {
      if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
        return { path: target, name }
      }
      throw error
    }
  }
  throw new LibraryError('file-name-conflict', '当前文件夹下找不到可用的文件名。')
}

export async function syncDoc(workspacePath, cards, sources) {
  try {
    const target = await writeMaterialDocument(workspacePath, cards, sources)
    const rel = target.startsWith(workspacePath)
      ? target.slice(workspacePath.length).replace(/^[/\\]/, '').replace(/\\/g, '/')
      : target
    return rel
  } catch (error) {
    console.warn('[novel-materials] could not write 小说素材.md:', error)
    return ''
  }
}
