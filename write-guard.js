/**
 * P2-3: pure write-guard, impact preview and proposal DAG helpers.
 *
 * This module never reads or writes canon. It only evaluates values supplied
 * by project-store and returns apply / skip / conflict decisions. Author
 * confirmation and the actual canon write remain in the project RPC layer.
 */
import { isRecord } from './core.js'
import { analyzeTextBlocks } from './review-core.js'

export const GUARD_REASONS = Object.freeze([
  'version_switched', 'manual_locked', 'field_modified_concurrently', 'related_context_changed',
])

/** Normalize strings/arrays/objects so key order and CRLF do not cause noise. */
export function canonicalizeValue(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value.replace(/\r\n?/g, '\n').trim()
  if (Array.isArray(value)) return value.map(item => canonicalizeValue(item))
  if (isRecord(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalizeValue(value[key])]))
  }
  return value
}

export function valuesEqual(left, right) {
  return JSON.stringify(canonicalizeValue(left)) === JSON.stringify(canonicalizeValue(right))
}

/**
 * Evaluate whether a proposal may be applied.
 * - manual_locked alone -> skip (never overwrite an author-locked field);
 * - version_switched / field_modified_concurrently / related_context_changed
 *   -> conflict;
 * - otherwise -> apply.
 */
export function evaluateWriteGuard(input = {}) {
  const reasons = []
  const sourceVersion = input.sourceVersion === undefined || input.sourceVersion === null ? '' : String(input.sourceVersion)
  const currentVersion = input.currentVersion === undefined || input.currentVersion === null ? '' : String(input.currentVersion)
  if (sourceVersion && currentVersion && sourceVersion !== currentVersion) reasons.push('version_switched')
  if (input.manualLocked === true) reasons.push('manual_locked')
  if (input.expectedValue !== undefined && !valuesEqual(input.expectedValue, input.currentValue)) reasons.push('field_modified_concurrently')
  let relatedChanged = input.relatedContextChanged === true
  if (!relatedChanged && input.expectedRelatedContext !== undefined && input.currentRelatedContext !== undefined) {
    relatedChanged = !valuesEqual(input.expectedRelatedContext, input.currentRelatedContext)
  }
  if (relatedChanged) reasons.push('related_context_changed')
  const conflicts = reasons.filter(reason => ['version_switched', 'field_modified_concurrently', 'related_context_changed'].includes(reason))
  const action = conflicts.length > 0 ? 'conflict' : (reasons.includes('manual_locked') ? 'skip' : 'apply')
  return {
    action,
    allowed: action === 'apply',
    reasons,
    details: {
      sourceVersion, currentVersion,
      manualLocked: input.manualLocked === true,
      fieldMatches: input.expectedValue === undefined ? null : valuesEqual(input.expectedValue, input.currentValue),
      relatedContextChanged: relatedChanged,
    },
  }
}

export function buildParagraphAnchors(textValue) {
  const analysis = analyzeTextBlocks(textValue)
  return analysis.blocks.map(block => ({
    anchor_id: block.block_id,
    block_id: block.block_id,
    excerpt: block.text,
    hash: block.hash,
    char_start: block.char_start,
    char_end: block.char_end,
  }))
}

function textChangeSize(beforeText, afterText) {
  const a = String(beforeText ?? '').replace(/\r\n?/g, '\n')
  const b = String(afterText ?? '').replace(/\r\n?/g, '\n')
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1
  const removed = a.length - prefix - suffix
  const added = b.length - prefix - suffix
  return { changedChars: Math.max(removed, added), removedChars: removed, addedChars: added }
}

function changedFieldKeys(before, after) {
  const keys = new Set()
  if (isRecord(before)) for (const key of Object.keys(before)) keys.add(key)
  if (isRecord(after)) for (const key of Object.keys(after)) keys.add(key)
  if (!isRecord(before) && !isRecord(after)) return []
  return [...keys].filter(key => !valuesEqual(before?.[key], after?.[key])).sort()
}

function collectLeafStrings(value, out = [], depth = 0) {
  if (depth > 6 || value === undefined || value === null) return out
  if (typeof value === 'string') {
    if (value.trim().length >= 2) out.push(value.trim())
    return out
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push(String(value))
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectLeafStrings(item, out, depth + 1)
  } else if (isRecord(value)) {
    for (const item of Object.values(value)) collectLeafStrings(item, out, depth + 1)
  }
  return out
}

/**
 * Impact preview: name hits plus semantic field scan over caller-supplied
 * resources. Large changes are prose-touching or >6000 changed characters.
 */
export function analyzeProposalImpact(input = {}) {
  const before = input.before
  const after = input.after
  const beforeText = typeof input.beforeText === 'string' ? input.beforeText : (typeof before === 'string' ? before : JSON.stringify(before ?? ''))
  const afterText = typeof input.afterText === 'string' ? input.afterText : (typeof after === 'string' ? after : JSON.stringify(after ?? ''))
  const size = textChangeSize(beforeText, afterText)
  const changedFields = changedFieldKeys(before, after)
  const nameSet = new Set()
  for (const name of Array.isArray(input.names) ? input.names : []) {
    if (typeof name === 'string' && name.trim().length >= 2) nameSet.add(name.trim())
  }
  for (const value of [before, after]) {
    if (isRecord(value)) {
      for (const key of ['name', 'title', 'character', 'characterName']) {
        if (typeof value[key] === 'string' && value[key].trim().length >= 2) nameSet.add(value[key].trim())
      }
    }
  }
  const semanticFields = new Set([
    ...(Array.isArray(input.semanticFields) ? input.semanticFields : []),
    ...changedFields,
  ].filter(value => typeof value === 'string' && value.trim()))
  const resources = Array.isArray(input.resources) ? input.resources : []
  const affected = []
  const namesHit = new Set()
  for (const resource of resources) {
    if (!isRecord(resource)) continue
    const haystack = JSON.stringify(resource).toLowerCase()
    const hits = [...nameSet].filter(name => haystack.includes(name.toLowerCase()))
    const fieldHits = new Set()
    for (const field of changedFields) {
      const values = [...collectLeafStrings(before?.[field]), ...collectLeafStrings(after?.[field])]
      if (values.some(value => value.length >= 2 && haystack.includes(value.toLowerCase()))) fieldHits.add(field)
    }
    if (hits.length === 0 && fieldHits.size === 0) continue
    for (const hit of hits) namesHit.add(hit)
    affected.push({
      type: resource.type || '', id: resource.id || '', name: resource.name || resource.title || '',
      reasons: [...(hits.length ? ['name_hit'] : []), ...(fieldHits.size ? ['semantic_field'] : [])],
      matchedNames: hits, matchedFields: [...fieldHits],
    })
  }
  const largeChange = input.proseTouched === true || size.changedChars > 6000
  return {
    affectedResources: affected,
    namesHit: [...namesHit],
    semanticFields: [...semanticFields],
    changedFields,
    changedChars: size.changedChars,
    removedChars: size.removedChars,
    addedChars: size.addedChars,
    largeChange,
    requiresManualReview: largeChange,
    reasons: [
      ...(input.proseTouched === true ? ['prose_touched'] : []),
      ...(size.changedChars > 6000 ? ['over_6000_chars'] : []),
    ],
  }
}

/**
 * Validate dependsOn references, detect cycles and report upstream gaps when
 * a prerequisite was cancelled/rejected/failed/skipped.
 */
export function validateProposalGraph(operations = []) {
  const list = Array.isArray(operations) ? operations : []
  const ids = []
  const byId = new Map()
  const errors = []
  for (const raw of list) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim()) {
      errors.push('operation_missing_id')
      continue
    }
    const id = raw.id.trim()
    if (byId.has(id)) { errors.push(`duplicate_id:${id}`); continue }
    const deps = Array.isArray(raw.dependsOn) ? raw.dependsOn.map(item => String(item || '').trim()).filter(Boolean) : []
    const operation = { id, dependsOn: [...new Set(deps)], status: String(raw.status || 'pending') }
    ids.push(id)
    byId.set(id, operation)
  }
  const missingRefs = []
  for (const operation of byId.values()) {
    for (const dep of operation.dependsOn) {
      if (!byId.has(dep)) missingRefs.push({ operationId: operation.id, dependencyId: dep })
    }
  }
  const cycles = []
  const visiting = new Set()
  const visited = new Set()
  const stack = []
  const visit = id => {
    if (visiting.has(id)) {
      const at = stack.indexOf(id)
      cycles.push([...stack.slice(at), id])
      return
    }
    if (visited.has(id)) return
    visiting.add(id)
    stack.push(id)
    for (const dep of byId.get(id)?.dependsOn || []) if (byId.has(dep)) visit(dep)
    stack.pop()
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of ids) visit(id)
  const missingUpstream = []
  const blockedStatuses = new Set(['cancelled', 'rejected', 'failed', 'skipped'])
  for (const operation of byId.values()) {
    for (const dep of operation.dependsOn) {
      const upstream = byId.get(dep)
      if (upstream && blockedStatuses.has(upstream.status)) {
        missingUpstream.push({ operationId: operation.id, dependencyId: dep, status: upstream.status })
      }
    }
  }
  let order = []
  if (cycles.length === 0 && errors.length === 0) {
    const done = new Set()
    const visitOrder = id => {
      if (done.has(id)) return
      for (const dep of byId.get(id)?.dependsOn || []) if (byId.has(dep)) visitOrder(dep)
      done.add(id)
      order.push(id)
    }
    for (const id of ids) visitOrder(id)
  }
  return {
    valid: errors.length === 0 && missingRefs.length === 0 && cycles.length === 0 && missingUpstream.length === 0,
    errors, missingRefs, cycles, missingUpstream, order,
  }
}

/**
 * Remove dependency edges that would create a cycle. The first occurrence in
 * input order wins; removed edges are reported for author review. Operations
 * themselves are never dropped.
 */
export function removeDependencyCycles(operations = []) {
  const list = (Array.isArray(operations) ? operations : []).filter(isRecord).map(item => ({
    ...item,
    dependsOn: Array.isArray(item.dependsOn) ? [...new Set(item.dependsOn.map(String))] : [],
  }))
  const byId = new Map(list.map(item => [item.id, item]))
  const removedEdges = []
  const reaches = (start, target, seen = new Set()) => {
    if (start === target) return true
    if (seen.has(start)) return false
    seen.add(start)
    for (const dep of byId.get(start)?.dependsOn || []) {
      if (byId.has(dep) && reaches(dep, target, seen)) return true
    }
    return false
  }
  for (const operation of list) {
    const kept = []
    for (const dep of operation.dependsOn) {
      if (byId.has(dep) && reaches(dep, operation.id)) removedEdges.push({ operationId: operation.id, dependencyId: dep })
      else kept.push(dep)
    }
    operation.dependsOn = kept
  }
  return { operations: list, removedEdges, valid: validateProposalGraph(list).valid }
}
