/**
 * Strict schema validation and explicit v1 -> v2 migration.
 *
 * Production store reads never drop cards, rewrite timestamps or silently
 * repair identifiers. The legacy permissive functions remain in core.js for
 * API compatibility, but all RPC/CLI paths use this module.
 */
import { LIMITS, LibraryError, STAGES, TAG_VOCABULARY, isRecord, normalizeExcerptAnchor, normalizeStage, normalizeTags } from './core.js'

export const SCHEMA_VERSION = 2
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = new Set(['draft', 'ready', 'used'])
const LEVELS = new Set(['scene', 'arc', 'book'])
const STAGE_SET = new Set(STAGES)
const TAG_SET = new Set(TAG_VOCABULARY)
const SOURCE_STATUSES = new Set(['pending', 'processing', 'done', 'failed'])
export const CONTENT_PATHS = [
  'title', 'type', 'tags', 'stage', 'level', 'status', 'scope',
  'source.title', 'source.author', 'source.location', 'source.note',
  'breakdown.goal', 'breakdown.obstacle', 'breakdown.cost', 'breakdown.informationGap',
  'breakdown.emotionalBeat', 'breakdown.technique', 'variation', 'excerpt',
]
export const AI_EDITABLE_PATHS = CONTENT_PATHS.filter(path => !['status', 'level'].includes(path))

function invalid(code, message, details = {}) {
  const error = new LibraryError(code, message)
  error.details = details
  return error
}

function validDate(value) {
  return typeof value === 'string' && value !== '' && !Number.isNaN(Date.parse(value))
}

function strictString(value, path, max, options = {}) {
  const { required = false, allowEmpty = true, trim = true } = options
  if (value === undefined || value === null) {
    if (required) throw invalid('invalid-field', `${path} 不能为空。`, { path })
    return ''
  }
  if (typeof value !== 'string') throw invalid('invalid-field', `${path} 必须是字符串。`, { path })
  const result = trim ? value.trim() : value
  if (required && result === '') throw invalid('invalid-field', `${path} 不能为空。`, { path })
  if (!allowEmpty && result === '') throw invalid('invalid-field', `${path} 不能为空。`, { path })
  if (result.length > max) throw invalid('field-too-long', `${path} 超过 ${max} 个字符。`, { path, max, actual: result.length })
  return result
}

function strictInt(value, path, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback = 0 } = {}) {
  if (value === undefined || value === null) return fallback
  if (!Number.isInteger(value) || value < min || value > max) {
    throw invalid('invalid-field', `${path} 必须是 ${min}–${max} 的整数。`, { path })
  }
  return value
}

function strictStage(value, path) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid('invalid-field', `${path} 必须是字符串数组。`, { path })
  if (value.length > STAGES.length) throw invalid('field-too-long', `${path} 最多 ${STAGES.length} 个。`, { path })
  for (const [index, item] of value.entries()) strictString(item, `${path}[${index}]`, 10, { required: true })
  const stage = normalizeStage(value)
  for (const item of value) {
    const clean = typeof item === 'string' ? item.trim() : ''
    if (clean !== '' && !STAGE_SET.has(clean)) throw invalid('invalid-field', `“${clean}”不是有效的适用阶段。可选：${STAGES.join('、')}`, { path })
  }
  return stage
}

function strictVocabulary(tags, path = 'tags') {
  for (const tag of tags) {
    if (TAG_SET.has(tag)) continue
    throw invalid('invalid-tags', `标签“${tag}”不在受控词表内。标签只接受可复用的技法、关系、情绪、结构；人名、地名、机构名、作品名和单次事件不能作为标签，请写进标题或拆解。`, {
      path,
      tag,
      allowed: TAG_VOCABULARY,
    })
  }
  return tags
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function normalizeStoredUsageLog(value, path = 'usageLog') {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid('invalid-field', `${path} 必须是数组。`, { path })
  if (value.length > LIMITS.usageLog) {
    // Old files may have longer logs. Keep the newest entries, but never
    // invent timestamps or use the truncated length as the cumulative count.
    value = value.slice(-LIMITS.usageLog)
  }
  return value.map((item, index) => {
    const atPath = `${path}[${index}]`
    if (typeof item === 'string') {
      const label = strictString(item, atPath, LIMITS.usageLabel, { required: true })
      return { label, at: '', note: '', legacyTimestamp: true }
    }
    if (!isRecord(item)) throw invalid('invalid-field', `${atPath} 必须是对象或字符串。`, { path: atPath })
    const label = strictString(item.label, `${atPath}.label`, LIMITS.usageLabel, { required: true })
    const note = strictString(item.note, `${atPath}.note`, LIMITS.usageNote)
    let at = ''
    let legacyTimestamp = false
    if (item.at !== undefined && item.at !== null && item.at !== '') {
      if (validDate(item.at)) at = item.at
      else if (typeof item.at === 'string') legacyTimestamp = true
      else throw invalid('invalid-field', `${atPath}.at 必须是时间字符串。`, { path: `${atPath}.at` })
    } else {
      legacyTimestamp = true
    }
    const entry = { ...item, label, at, note }
    if (legacyTimestamp) entry.legacyTimestamp = true
    else delete entry.legacyTimestamp
    if (item.id !== undefined) entry.id = strictString(item.id, `${atPath}.id`, 80)
    return entry
  })
}

function normalizeStoredSource(value, path) {
  if (value === undefined || value === null) value = {}
  if (!isRecord(value)) throw invalid('invalid-field', `${path} 必须是对象。`, { path })
  return {
    title: strictString(value.title, `${path}.title`, LIMITS.sourceTitle),
    author: strictString(value.author, `${path}.author`, LIMITS.sourceAuthor),
    location: strictString(value.location, `${path}.location`, LIMITS.sourceLocation),
    note: strictString(value.note, `${path}.note`, LIMITS.sourceNote),
  }
}

function normalizeStoredBreakdown(value, path) {
  if (value === undefined || value === null) value = {}
  if (!isRecord(value)) throw invalid('invalid-field', `${path} 必须是对象。`, { path })
  const result = { ...value }
  for (const key of ['goal', 'obstacle', 'cost', 'informationGap', 'emotionalBeat', 'technique']) {
    result[key] = strictString(value[key], `${path}.${key}`, LIMITS.breakdown)
  }
  return result
}

export function validateStoredCard(raw, index = 0, options = {}) {
  const path = `cards[${index}]`
  if (!isRecord(raw)) throw invalid('invalid-card', `${path} 必须是对象。`, { path })
  const id = strictString(raw.id, `${path}.id`, 64, { required: true })
  if (!UUID_RE.test(id)) throw invalid('invalid-card-id', `${path}.id 不是有效的 UUID：${id}`, { path, id })
  const title = strictString(raw.title, `${path}.title`, LIMITS.title, { required: true })
  const tagsRaw = raw.tags === undefined ? [] : raw.tags
  if (!Array.isArray(tagsRaw)) throw invalid('invalid-field', `${path}.tags 必须是数组。`, { path: `${path}.tags` })
  for (const [tagIndex, tag] of tagsRaw.entries()) strictString(tag, `${path}.tags[${tagIndex}]`, LIMITS.tag, { required: true })
  const tags = normalizeTags(tagsRaw)
  if (raw.tags && raw.tags.length > LIMITS.tags) throw invalid('field-too-long', `${path}.tags 最多 ${LIMITS.tags} 个。`, { path: `${path}.tags` })
  // Stored libraries may still contain legacy tags until the author applies a
  // migration. Reads stay permissive; write paths enforce the vocabulary.
  const stage = normalizeStage(raw.stage)
  const level = raw.level === undefined ? 'scene' : raw.level
  if (!LEVELS.has(level)) throw invalid('invalid-field', `${path}.level 无效。`, { path: `${path}.level` })
  const status = raw.status === undefined ? 'ready' : raw.status
  if (!STATUSES.has(status)) throw invalid('invalid-field', `${path}.status 无效。`, { path: `${path}.status` })
  const rating = raw.rating === undefined ? 0 : raw.rating
  if (!Number.isInteger(rating) || rating < 0 || rating > 5) throw invalid('invalid-field', `${path}.rating 必须是 0–5 的整数。`, { path: `${path}.rating` })
  const usageLog = normalizeStoredUsageLog(raw.usageLog, `${path}.usageLog`)
  let useCount = strictInt(raw.useCount, `${path}.useCount`, { fallback: usageLog.length })
  if (useCount < usageLog.length) {
    if (options.migrating) useCount = usageLog.length
    else throw invalid('invalid-field', `${path}.useCount 小于保留的使用记录条数。`, { path: `${path}.useCount` })
  }
  let aiFieldHashes = {}
  if (raw.aiFieldHashes !== undefined) {
    if (!isRecord(raw.aiFieldHashes)) throw invalid('invalid-field', `${path}.aiFieldHashes 必须是对象。`, { path: `${path}.aiFieldHashes` })
    for (const [key, hash] of Object.entries(raw.aiFieldHashes)) {
      aiFieldHashes[key] = strictString(hash, `${path}.aiFieldHashes.${key}`, 128)
    }
  }
  const createdAt = raw.createdAt === undefined ? '' : raw.createdAt
  const updatedAt = raw.updatedAt === undefined ? '' : raw.updatedAt
  for (const [key, value] of [['createdAt', createdAt], ['updatedAt', updatedAt]]) {
    if (value !== '' && !validDate(value)) throw invalid('invalid-field', `${path}.${key} 不是有效时间。`, { path: `${path}.${key}` })
  }
  const excerptAnchor = raw.excerptAnchor === undefined ? undefined : normalizeExcerptAnchor(raw.excerptAnchor)
  const card = {
    ...raw,
    id,
    title,
    type: strictString(raw.type, `${path}.type`, LIMITS.type),
    tags,
    stage,
    level,
    status,
    sourceId: strictString(raw.sourceId, `${path}.sourceId`, LIMITS.sourceId),
    rating,
    useCount,
    usageLog,
    scope: strictString(raw.scope, `${path}.scope`, LIMITS.scope).replace(/\s+/g, ' ').replace(/^通用$/, ''),
    source: normalizeStoredSource(raw.source, `${path}.source`),
    breakdown: normalizeStoredBreakdown(raw.breakdown, `${path}.breakdown`),
    variation: strictString(raw.variation, `${path}.variation`, LIMITS.variation),
    excerpt: strictString(raw.excerpt, `${path}.excerpt`, LIMITS.excerpt),
    originKey: strictString(raw.originKey, `${path}.originKey`, 200),
    aiFieldHashes,
    revision: strictInt(raw.revision, `${path}.revision`, { fallback: 0 }),
    createdAt,
    updatedAt,
  }
  if (excerptAnchor) card.excerptAnchor = excerptAnchor
  else if ('excerptAnchor' in card) delete card.excerptAnchor
  return card
}

export function migrateLibraryDocument(raw) {
  if (!isRecord(raw)) throw invalid('invalid-library', '素材库顶层必须是对象。')
  const version = raw.version === undefined ? 1 : raw.version
  if (!Number.isInteger(version) || version < 1) throw invalid('invalid-library-version', `无法识别素材库版本：${String(raw.version)}`)
  if (version > SCHEMA_VERSION) throw invalid('unsupported-library-version', `素材库版本 ${version} 高于本插件支持的 ${SCHEMA_VERSION}，已拒绝写入。`)
  if (version !== 1 && version !== 2) throw invalid('unsupported-library-version', `不支持素材库版本 ${version}。`)
  if (!Array.isArray(raw.cards)) throw invalid('invalid-library', '素材库缺少 cards 数组，未修改磁盘数据。')
  const seen = new Set()
  const cards = raw.cards.map((card, index) => {
    const normalized = validateStoredCard(card, index, { migrating: version === 1 })
    if (seen.has(normalized.id)) throw invalid('duplicate-card-id', `cards[${index}] 使用了重复 ID：${normalized.id}`, { index, id: normalized.id })
    seen.add(normalized.id)
    return normalized
  })
  const revision = strictInt(raw.revision, 'revision', { fallback: 0 })
  const updatedAt = raw.updatedAt === undefined ? '' : raw.updatedAt
  if (updatedAt !== '' && !validDate(updatedAt)) throw invalid('invalid-field', 'updatedAt 不是有效时间。', { path: 'updatedAt' })
  return { version: SCHEMA_VERSION, revision, updatedAt, cards, migrated: version !== SCHEMA_VERSION }
}

function normalizeStoredSourceRecord(raw, index) {
  const path = `sources[${index}]`
  if (!isRecord(raw)) throw invalid('invalid-sources', `${path} 必须是对象。`, { path })
  const id = strictString(raw.id, `${path}.id`, LIMITS.sourceId, { required: true })
  const status = raw.status === undefined ? 'pending' : raw.status
  if (!SOURCE_STATUSES.has(status)) throw invalid('invalid-field', `${path}.status 无效。`, { path: `${path}.status` })
  const record = {
    ...raw,
    id,
    title: strictString(raw.title, `${path}.title`, LIMITS.title),
    author: strictString(raw.author, `${path}.author`, LIMITS.sourceAuthor),
    note: strictString(raw.note, `${path}.note`, LIMITS.sourceNote),
    status,
    cardCount: strictInt(raw.cardCount, `${path}.cardCount`, { fallback: 0 }),
    updatedAt: raw.updatedAt === undefined ? '' : raw.updatedAt,
  }
  for (const [key, max] of Object.entries({ fileName: 300, originalPath: 1000, textPath: 1000, encoding: 40, skillTitle: LIMITS.title, skillSlug: 80, skillPath: 500, error: 2000, importedAt: 80, processedAt: 80 })) {
    if (raw[key] !== undefined) record[key] = strictString(raw[key], `${path}.${key}`, max)
  }
  if (raw.generateCards !== undefined && typeof raw.generateCards !== 'boolean') throw invalid('invalid-field', `${path}.generateCards 必须是布尔值。`, { path: `${path}.generateCards` })
  if (raw.generateSkill !== undefined && typeof raw.generateSkill !== 'boolean') throw invalid('invalid-field', `${path}.generateSkill 必须是布尔值。`, { path: `${path}.generateSkill` })
  for (const key of ['bytes', 'charCount']) {
    if (raw[key] !== undefined) record[key] = strictInt(raw[key], `${path}.${key}`, { fallback: 0 })
  }
  if (raw.rights !== undefined) {
    if (!isRecord(raw.rights)) throw invalid('invalid-field', `${path}.rights 必须是对象。`, { path: `${path}.rights` })
    record.rights = {
      ...raw.rights,
      confirmed: raw.rights.confirmed === true,
      confirmedAt: strictString(raw.rights.confirmedAt, `${path}.rights.confirmedAt`, 80),
      basis: strictString(raw.rights.basis, `${path}.rights.basis`, 500),
      note: strictString(raw.rights.note, `${path}.rights.note`, 2000),
    }
  }
  if (raw.task !== undefined && !isRecord(raw.task)) throw invalid('invalid-field', `${path}.task 必须是对象。`, { path: `${path}.task` })
  return record
}

export function migrateSourcesDocument(raw) {
  if (!isRecord(raw)) throw invalid('invalid-sources', '来源文件顶层必须是对象，未覆盖原数据。')
  const version = raw.version === undefined ? 1 : raw.version
  if (!Number.isInteger(version) || version < 1) throw invalid('invalid-sources-version', `无法识别来源文件版本：${String(raw.version)}`)
  if (version > SCHEMA_VERSION) throw invalid('unsupported-sources-version', `来源文件版本 ${version} 高于本插件支持的 ${SCHEMA_VERSION}，已拒绝写入。`)
  if (version !== 1 && version !== 2) throw invalid('unsupported-sources-version', `不支持来源文件版本 ${version}。`)
  if (!Array.isArray(raw.sources)) throw invalid('invalid-sources', '来源文件缺少 sources 数组，未修改磁盘数据。')
  const seen = new Set()
  const sources = raw.sources.map((source, index) => {
    const normalized = normalizeStoredSourceRecord(source, index)
    if (seen.has(normalized.id)) throw invalid('duplicate-source-id', `sources[${index}] 使用了重复 ID：${normalized.id}`, { index, id: normalized.id })
    seen.add(normalized.id)
    return normalized
  })
  const revision = strictInt(raw.revision, 'revision', { fallback: 0 })
  const updatedAt = raw.updatedAt === undefined ? '' : raw.updatedAt
  if (updatedAt !== '' && !validDate(updatedAt)) throw invalid('invalid-field', 'updatedAt 不是有效时间。', { path: 'updatedAt' })
  return { version: SCHEMA_VERSION, revision, updatedAt, sources, migrated: version !== SCHEMA_VERSION }
}

/**
 * Validate a content patch without touching ratings or usage data. Unknown
 * fields are rejected so typos never silently disappear.
 */
export function validateContentPatch(patch) {
  if (!isRecord(patch)) throw invalid('invalid-card', '卡片修改内容必须是对象。')
  const allowed = new Set(['title', 'type', 'tags', 'stage', 'level', 'status', 'scope', 'source', 'breakdown', 'variation', 'excerpt', 'excerptAnchor'])
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) throw invalid('field-not-editable', `字段 ${key} 不能通过普通内容编辑修改。`, { path: key })
  }
  const out = {}
  if ('title' in patch) out.title = strictString(patch.title, 'title', LIMITS.title, { required: true })
  if ('type' in patch) out.type = strictString(patch.type, 'type', LIMITS.type)
  if ('tags' in patch) {
    if (!Array.isArray(patch.tags)) throw invalid('invalid-field', 'tags 必须是字符串数组。', { path: 'tags' })
    if (patch.tags.length > LIMITS.tags) throw invalid('field-too-long', `tags 最多 ${LIMITS.tags} 个。`, { path: 'tags' })
    for (const [index, tag] of patch.tags.entries()) strictString(tag, `tags[${index}]`, LIMITS.tag, { required: true })
    out.tags = strictVocabulary(normalizeTags(patch.tags), 'tags')
  }
  if ('stage' in patch) out.stage = strictStage(patch.stage, 'stage')
  if ('level' in patch) {
    if (!LEVELS.has(patch.level)) throw invalid('invalid-field', 'level 无效。', { path: 'level' })
    out.level = patch.level
  }
  if ('status' in patch) {
    if (!STATUSES.has(patch.status)) throw invalid('invalid-field', 'status 无效。', { path: 'status' })
    out.status = patch.status
  }
  if ('scope' in patch) out.scope = strictString(patch.scope, 'scope', LIMITS.scope).replace(/\s+/g, ' ').replace(/^通用$/, '')
  if ('source' in patch) out.source = normalizeStoredSource(patch.source, 'source')
  if ('breakdown' in patch) out.breakdown = normalizeStoredBreakdown(patch.breakdown, 'breakdown')
  if ('variation' in patch) out.variation = strictString(patch.variation, 'variation', LIMITS.variation)
  if ('excerpt' in patch) out.excerpt = strictString(patch.excerpt, 'excerpt', LIMITS.excerpt)
  if ('excerptAnchor' in patch) {
    const anchor = normalizeExcerptAnchor(patch.excerptAnchor)
    out.excerptAnchor = anchor || null
  }
  return out
}

export function validateNewCardInput(input, options = {}) {
  const { user = false, statusDefault = 'ready' } = options
  if (!isRecord(input)) throw invalid('invalid-card', '卡片内容必须是对象。')
  if (typeof input.title !== 'string' || input.title.trim() === '') throw invalid('invalid-field', 'title 不能为空。', { path: 'title' })
  const content = validateContentPatch(Object.fromEntries(Object.entries(input).filter(([key]) => ['title', 'type', 'tags', 'stage', 'level', 'status', 'scope', 'source', 'breakdown', 'variation', 'excerpt', 'excerptAnchor'].includes(key))))
  content.status = content.status || statusDefault
  if (content.level === undefined) content.level = 'scene'
  if (user && input.rating !== undefined) {
    if (!Number.isInteger(input.rating) || input.rating < 0 || input.rating > 5) throw invalid('invalid-field', 'rating 必须是 0–5 的整数。', { path: 'rating' })
    content.rating = input.rating
  }
  return content
}

export function validateQuickPatch(patch) {
  if (!isRecord(patch)) throw invalid('invalid-card', '快捷修改必须是对象。')
  const allowed = new Set(['rating', 'status', 'level', 'scope'])
  for (const key of Object.keys(patch)) if (!allowed.has(key)) throw invalid('field-not-editable', `字段 ${key} 不能通过快捷修改更新。`, { path: key })
  const out = {}
  if ('rating' in patch) {
    if (!Number.isInteger(patch.rating) || patch.rating < 0 || patch.rating > 5) throw invalid('invalid-field', 'rating 必须是 0–5 的整数。', { path: 'rating' })
    out.rating = patch.rating
  }
  if ('status' in patch) {
    if (!STATUSES.has(patch.status)) throw invalid('invalid-field', 'status 无效。', { path: 'status' })
    out.status = patch.status
  }
  if ('level' in patch) {
    if (!LEVELS.has(patch.level)) throw invalid('invalid-field', 'level 无效。', { path: 'level' })
    out.level = patch.level
  }
  if ('scope' in patch) out.scope = strictString(patch.scope, 'scope', LIMITS.scope).replace(/\s+/g, ' ').replace(/^通用$/, '')
  return out
}

export function assertValidDocuments(library, sources) {
  const lib = migrateLibraryDocument(library)
  const src = migrateSourcesDocument(sources)
  const sourceIds = new Set(src.sources.map(item => item.id))
  for (const card of lib.cards) {
    if (card.sourceId && !sourceIds.has(card.sourceId)) {
      throw invalid('dangling-source', `卡片“${card.title}”引用了不存在的来源 ${card.sourceId}。`, { cardId: card.id, sourceId: card.sourceId })
    }
  }
  return { library: { ...lib, migrated: false }, sources: { ...src, migrated: false } }
}
