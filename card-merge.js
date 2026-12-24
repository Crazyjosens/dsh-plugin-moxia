/**
 * Idempotent, non-destructive re-deconstruction.
 *
 * Incoming AI candidates are matched to existing cards by stable originKey
 * (with a conservative legacy title/level fallback). AI-editable fields are
 * updated only when the live value still equals the value the previous AI
 * generation produced. User ratings, status, usage history and any field the
 * user changed are never overwritten.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJsonAtomic } from './atomic-write.js'
import { LIMITS, LibraryError, isRecord } from './core.js'
import {
  AI_EDITABLE_PATHS,
  CONTENT_PATHS,
  assertValidDocuments,
  canonicalJson,
  validateNewCardInput,
  validateStoredCard,
} from './schema.js'
import {
  commitFileChangesLocked,
  loadStoreLocked,
  recoverTransactionsLocked,
  withStoreTransaction,
} from './transaction-store.js'
import { controlDirectory, withWorkspaceLock } from './workspace-lock.js'
import { LIBRARY_RELATIVE, SOURCES_RELATIVE } from './core.js'

export const MERGE_PLAN_TTL_MS = 60 * 60 * 1000

function planDirectory(workspace) {
  return join(controlDirectory(workspace), 'merge-plans')
}

export function fieldValue(card, path) {
  const [head, tail] = path.split('.')
  return tail ? card?.[head]?.[tail] : card?.[head]
}

function setField(card, path, value) {
  const [head, tail] = path.split('.')
  if (tail) {
    card[head] = { ...(isRecord(card[head]) ? card[head] : {}), [tail]: value }
  } else {
    card[head] = value
  }
}

export function hashFieldValue(value) {
  return createHash('sha256').update(canonicalJson(value ?? '')).digest('hex')
}

export function autoOriginKey(card) {
  const basis = [card.level || 'scene', card.source?.location || '', card.type || '', card.title || ''].join('|')
  return `auto:${createHash('sha256').update(basis).digest('hex').slice(0, 32)}`
}

function contentHashes(card, paths = AI_EDITABLE_PATHS) {
  const hashes = { ...(isRecord(card.aiFieldHashes) ? card.aiFieldHashes : {}) }
  for (const path of paths) hashes[path] = hashFieldValue(fieldValue(card, path))
  return hashes
}

function serialized(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

export function normalizeIncomingCandidates(rawCards, options = {}) {
  if (!Array.isArray(rawCards) || rawCards.length === 0) {
    throw new LibraryError('empty-cards', 'cards.json 里必须是非空数组（或 {cards:[...]}）。')
  }
  if (rawCards.length > 20000) throw new LibraryError('too-large', '单次提交的卡片数量过多（上限 20000 条）。')
  const sourceId = String(options.sourceId || '')
  const now = options.now || new Date().toISOString()
  const allowUserMetadata = options.allowUserMetadata === true
  return rawCards.map((raw, index) => {
    if (!isRecord(raw)) throw new LibraryError('invalid-card', `cards[${index}] 必须是对象。`)
    const input = { ...raw }
    if (typeof input.originKey === 'string') {
      input.originKey = input.originKey.trim()
      if (input.originKey.length > 200) throw new LibraryError('field-too-long', `cards[${index}].originKey 过长。`)
    } else {
      input.originKey = ''
    }
    const validateInput = {}
    for (const key of ['title', 'type', 'tags', 'stage', 'level', 'status', 'scope', 'source', 'breakdown', 'variation', 'excerpt']) {
      if (key in input) validateInput[key] = input[key]
    }
    const content = validateNewCardInput(validateInput, { user: false, statusDefault: 'draft' })
    content.status = allowUserMetadata && content.status ? content.status : (options.keepStatus ? content.status : 'draft')
    content.level = content.level || 'scene'
    content.type = content.type || ''
    content.tags = content.tags || []
    content.stage = content.stage || []
    content.scope = content.scope || ''
    content.source = content.source || { title: '', author: '', location: '', note: '' }
    content.breakdown = {
      goal: '', obstacle: '', cost: '', informationGap: '', emotionalBeat: '', technique: '',
      ...(isRecord(content.breakdown) ? content.breakdown : {}),
    }
    content.variation = content.variation || ''
    content.excerpt = content.excerpt || ''
    content.originKey = input.originKey || autoOriginKey(content)
    let rating = 0
    if (allowUserMetadata && input.rating !== undefined) {
      if (!Number.isInteger(input.rating) || input.rating < 0 || input.rating > 5) throw new LibraryError('invalid-field', `cards[${index}].rating 必须是 0–5 的整数。`)
      rating = input.rating
    } else if (input.rating !== undefined) {
      if (!Number.isInteger(input.rating) || input.rating < 0 || input.rating > 5) throw new LibraryError('invalid-field', `cards[${index}].rating 必须是 0–5 的整数。`)
      rating = input.rating
    }
    const candidate = {
      ...content,
      id: '',
      sourceId,
      rating,
      useCount: 0,
      usageLog: [],
      aiFieldHashes: contentHashes(content),
      revision: 0,
      createdAt: now,
      updatedAt: now,
    }
    if (allowUserMetadata && input.useCount !== undefined) {
      if (!Number.isInteger(input.useCount) || input.useCount < 0) throw new LibraryError('invalid-field', `cards[${index}].useCount 非法。`)
      candidate.useCount = input.useCount
    }
    if (allowUserMetadata && input.usageLog !== undefined) {
      const checked = validateStoredCard({ id: randomUUID(), title: content.title, usageLog: input.usageLog, useCount: candidate.useCount }, index)
      candidate.usageLog = checked.usageLog
    }
    for (const [key, value] of Object.entries(raw)) {
      if (!(key in candidate) && !['id', 'createdAt', 'updatedAt', 'revision', 'aiFieldHashes', 'originKey', 'sourceId', 'useCount', 'usageLog'].includes(key)) {
        candidate[key] = value
      }
    }
    return candidate
  })
}

export function parseCardsPayload(parsed) {
  return Array.isArray(parsed) ? parsed : (isRecord(parsed) && Array.isArray(parsed.cards) ? parsed.cards : null)
}

/** Direct insertion used by add-cards (no replacement semantics). */
export async function addCardsSafe(workspace, rawCards, options = {}) {
  const sourceId = String(options.sourceId || '')
  const candidates = normalizeIncomingCandidates(rawCards, { sourceId, keepStatus: options.keepStatus === true })
  return withStoreTransaction(workspace, ({ library, sources }) => {
    if (sourceId && !sources.sources.some(source => source.id === sourceId)) {
      throw new LibraryError('not-found', `找不到来源记录：${sourceId}`)
    }
    if (library.cards.length + candidates.length > LIMITS.cards) {
      throw new LibraryError('limit-reached', `素材库最多 ${LIMITS.cards} 张卡；本次未写入。`)
    }
    const created = []
    for (const candidate of candidates) {
      const card = {
        ...candidate,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        revision: 1,
      }
      library.cards.push(card)
      created.push(card)
    }
    if (sourceId) {
      const source = sources.sources.find(item => item.id === sourceId)
      source.cardCount = library.cards.filter(card => card.sourceId === sourceId).length
      source.updatedAt = new Date().toISOString()
    }
    return { addedIds: created.map(card => card.id), added: created.length, totalCards: library.cards.length }
  }, { kind: 'add-cards', autoBackup: options.autoBackup, purpose: 'add cards' })
}

function findExisting(existing, candidate, usedIds) {
  const byOrigin = existing.find(card => !usedIds.has(card.id) && card.originKey && card.originKey === candidate.originKey)
  if (byOrigin) return byOrigin
  // Legacy cards without a fingerprint are matched only when the identity
  // tuple is unambiguous. All field changes on them remain conflicts.
  const legacyMatches = existing.filter(card => !usedIds.has(card.id) && !card.originKey &&
    card.title === candidate.title && card.level === candidate.level &&
    (card.source?.location || '') === (candidate.source?.location || ''))
  return legacyMatches.length === 1 ? legacyMatches[0] : undefined
}

function buildMergePlan(baseLibrary, incoming, sourceId) {
  const existing = baseLibrary.cards.filter(card => card.sourceId === sourceId)
  const usedIds = new Set()
  const items = []
  const resultingCards = structuredClone(baseLibrary.cards)
  const now = new Date().toISOString()
  let adds = 0
  let updates = 0
  let unchanged = 0
  let conflicts = 0
  for (const [index, candidate] of incoming.entries()) {
    const old = findExisting(existing, candidate, usedIds)
    const item = {
      index,
      originKey: candidate.originKey,
      title: candidate.title,
      previousTitle: old?.title || '',
      action: 'add',
      matchedId: old?.id || '',
      candidate,
      fields: [],
      conflicts: [],
    }
    if (!old) {
      adds += 1
      item.action = 'add'
      const newCard = { ...structuredClone(candidate), id: randomUUID(), sourceId, createdAt: now, updatedAt: now, revision: 1 }
      resultingCards.push(newCard)
      item.newCardId = newCard.id
      item.newCard = newCard
      items.push(item)
      continue
    }
    usedIds.add(old.id)
    const planned = structuredClone(old)
    const changedPaths = []
    for (const path of AI_EDITABLE_PATHS) {
      const oldValue = fieldValue(old, path)
      const newValue = fieldValue(candidate, path)
      if (hashFieldValue(oldValue) === hashFieldValue(newValue)) {
        item.fields.push({ path, status: 'same', old: oldValue, new: newValue })
        continue
      }
      const storedHash = old.aiFieldHashes?.[path]
      const currentHash = hashFieldValue(oldValue)
      const isGenerated = Boolean(storedHash) && storedHash === currentHash
      const entry = { path, old: oldValue, new: newValue, status: isGenerated ? 'update' : 'conflict' }
      if (isGenerated) {
        setField(planned, path, newValue)
        if (isRecord(planned.aiFieldHashes)) planned.aiFieldHashes[path] = hashFieldValue(newValue)
        changedPaths.push(path)
      } else {
        item.conflicts.push(entry)
      }
      item.fields.push(entry)
    }
    if (item.conflicts.length > 0) {
      item.action = 'conflict'
      conflicts += 1
    }
    if (changedPaths.length > 0) {
      if (item.conflicts.length === 0) item.action = 'update'
      updates += 1
    }
    if (item.conflicts.length === 0 && changedPaths.length === 0) {
      item.action = 'unchanged'
      unchanged += 1
    }
    if (old.originKey === '' || old.originKey === undefined) planned.originKey = candidate.originKey
    if (!isRecord(planned.aiFieldHashes)) planned.aiFieldHashes = {}
    // Store hashes only for fields with a trustworthy provenance: an existing
    // AI hash that still matches the live value, or fields equal to incoming.
    for (const path of AI_EDITABLE_PATHS) {
      if (planned.aiFieldHashes[path]) continue
      if (hashFieldValue(fieldValue(old, path)) === hashFieldValue(fieldValue(candidate, path))) {
        // Legacy cards: recording an identical value is safe because no value
        // changed. Subsequent manual edits will stop matching this fingerprint.
        planned.aiFieldHashes[path] = hashFieldValue(fieldValue(old, path))
      }
    }
    if (changedPaths.length > 0) {
      planned.updatedAt = now
      planned.revision = (old.revision || 0) + 1
      const at = resultingCards.findIndex(card => card.id === old.id)
      resultingCards[at] = planned
    }
    item.plannedCard = planned
    items.push(item)
  }
  const retained = existing.filter(card => !usedIds.has(card.id)).map(card => ({ id: card.id, title: card.title, originKey: card.originKey || '' }))
  return {
    items,
    retained,
    resultingCards,
    summary: { incoming: incoming.length, add: adds, update: updates, unchanged, conflict: conflicts, retained: retained.length },
  }
}

/** Read-only preview. Only a control plan file is created, never live data. */
export async function previewMerge(workspace, rawCards, options = {}) {
  const sourceId = String(options.sourceId || '')
  if (!sourceId) throw new LibraryError('usage', '预览合并需要指定来源 --source <id>。')
  const candidates = normalizeIncomingCandidates(rawCards, { sourceId, keepStatus: options.keepStatus === true })
  return withWorkspaceLock(workspace, { purpose: 're-deconstruct preview', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    const current = await loadStoreLocked(workspace)
    const source = current.sources.sources.find(item => item.id === sourceId)
    if (!source) throw new LibraryError('not-found', `找不到来源记录：${sourceId}`)
    const baseRevision = Math.max(current.library.revision || 0, current.sources.revision || 0)
    const merge = buildMergePlan(current.library, candidates, sourceId)
    const plan = {
      formatVersion: 1,
      id: randomUUID(),
      sourceId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + MERGE_PLAN_TTL_MS).toISOString(),
      baseRevision,
      candidates,
      resultCards: merge.resultingCards,
    }
    await mkdirControl(workspace)
    await writeJsonAtomic(join(planDirectory(workspace), `${plan.id}.json`), plan)
    return {
      planId: plan.id,
      sourceId,
      title: source.title,
      createdAt: plan.createdAt,
      expiresAt: plan.expiresAt,
      baseRevision,
      summary: merge.summary,
      items: merge.items.map(item => ({
        index: item.index,
        originKey: item.originKey,
        title: item.title,
        previousTitle: item.previousTitle,
        action: item.action,
        matchedId: item.matchedId || '',
        fields: item.fields.filter(field => field.status !== 'same'),
        conflicts: item.conflicts,
      })),
      retained: merge.retained,
    }
  })
}

async function mkdirControl(workspace) {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(planDirectory(workspace), { recursive: true })
}

/**
 * Apply a previewed merge. Each item/path is re-derived from the stored plan;
 * optional `acceptConflicts` explicitly accepts user-visible new values for
 * listed {index, path} conflicts. Ignored/expired/stale plans never write.
 */
export async function applyMerge(workspace, planId, options = {}) {
  return withWorkspaceLock(workspace, { purpose: 're-deconstruct apply', timeoutMs: options.timeoutMs }, async lock => {
    await recoverTransactionsLocked(workspace)
    if (!/^[0-9a-f-]{36}$/i.test(String(planId || ''))) throw new LibraryError('invalid-plan', '合并计划 ID 非法。')
    let plan
    try {
      plan = JSON.parse(await readFile(join(planDirectory(workspace), `${planId}.json`), 'utf8'))
    } catch (error) {
      if (error?.code === 'ENOENT') throw new LibraryError('plan-not-found', '合并预览不存在或已被应用。')
      throw new LibraryError('invalid-plan', '合并预览文件无法读取。')
    }
    if (plan.usedAt) throw new LibraryError('plan-used', '这个合并方案已经应用过，不会重复写入。')
    if (Date.now() > Date.parse(plan.expiresAt)) throw new LibraryError('plan-expired', '合并预览已过期，请重新预览。')
    const current = await loadStoreLocked(workspace)
    const baseRevision = Math.max(current.library.revision || 0, current.sources.revision || 0)
    if (baseRevision !== plan.baseRevision) throw new LibraryError('version-conflict', '预览后素材库已变化，请重新预览合并。')
    if (!current.sources.sources.some(item => item.id === plan.sourceId)) throw new LibraryError('not-found', '来源记录已被删除，无法合并。')
    const accept = new Set((Array.isArray(options.acceptConflicts) ? options.acceptConflicts : []).map(item => `${Number(item.index)}:${String(item.path)}`))
    // Rebuild from current data for the protected fields, while reusing the
    // already-validated intent captured in the preview. The revision equality
    // above guarantees the plan matches the snapshot it was built from.
    const merge = buildMergePlan(current.library, plan.candidates, plan.sourceId)
    const now = new Date().toISOString()
    const cardsById = new Map(current.library.cards.map(card => [card.id, card]))
    const addedIds = []
    let updated = 0
    for (const item of merge.items) {
      if (item.action === 'add') {
        const added = { ...item.newCard, createdAt: now, updatedAt: now, revision: 1 }
        current.library.cards.push(added)
        addedIds.push(added.id)
        continue
      }
      const original = cardsById.get(item.matchedId)
      if (!original) throw new LibraryError('version-conflict', '合并目标卡片已不存在，请重新预览。')
      let changed = false
      const planned = structuredClone(original)
      for (const field of item.fields) {
        if (field.status === 'update') {
          setField(planned, field.path, field.new)
          changed = true
        } else if (field.status === 'conflict' && accept.has(`${item.index}:${field.path}`)) {
          setField(planned, field.path, field.new)
          changed = true
        }
      }
      // Fill provenance hashes for unchanged/updated fields, but never for a
      // conflict whose old value was kept.
      if (!isRecord(planned.aiFieldHashes)) planned.aiFieldHashes = {}
      for (const field of item.fields) {
        if (field.status === 'update' || (field.status === 'conflict' && accept.has(`${item.index}:${field.path}`))) {
          planned.aiFieldHashes[field.path] = hashFieldValue(fieldValue(planned, field.path))
        } else if (field.status === 'same') {
          planned.aiFieldHashes[field.path] = hashFieldValue(fieldValue(planned, field.path))
        }
      }
      if (!original.originKey) planned.originKey = item.originKey
      if (changed) {
        planned.updatedAt = now
        planned.revision = (original.revision || 0) + 1
        const at = current.library.cards.findIndex(card => card.id === original.id)
        current.library.cards[at] = planned
        updated += 1
      } else if (planned.originKey !== original.originKey || JSON.stringify(planned.aiFieldHashes) !== JSON.stringify(original.aiFieldHashes || {})) {
        planned.updatedAt = now
        planned.revision = (original.revision || 0) + 1
        const at = current.library.cards.findIndex(card => card.id === original.id)
        current.library.cards[at] = planned
      }
    }
    const revision = baseRevision + 1
    current.library.revision = revision
    current.library.version = 2
    current.library.updatedAt = now
    const source = current.sources.sources.find(item => item.id === plan.sourceId)
    source.cardCount = current.library.cards.filter(card => card.sourceId === plan.sourceId).length
    source.updatedAt = now
    current.sources.revision = revision
    current.sources.version = 2
    current.sources.updatedAt = now
    let checked
    try {
      checked = assertValidDocuments(current.library, current.sources)
    } catch (error) {
      const wrapped = new LibraryError(error.code || 'invalid-transaction', error.message)
      wrapped.details = error.details || {}
      throw wrapped
    }
    await commitFileChangesLocked(workspace, [
      { path: LIBRARY_RELATIVE, data: serialized(checked.library), kind: 'library' },
      { path: SOURCES_RELATIVE, data: serialized(checked.sources), kind: 'sources' },
    ], { kind: 'merge-cards', meta: { planId: plan.id, sourceId: plan.sourceId }, lock })
    await writeJsonAtomic(join(planDirectory(workspace), `${plan.id}.json`), { ...plan, usedAt: now, resultRevision: revision })
    return {
      applied: true,
      planId: plan.id,
      revision,
      added: addedIds.length,
      addedIds,
      updated,
      keptConflicts: merge.items.reduce((sum, item) => sum + item.conflicts.length, 0) - accept.size,
      retained: merge.retained.length,
      summary: merge.summary,
      totalCards: checked.library.cards.length,
    }
  })
}
