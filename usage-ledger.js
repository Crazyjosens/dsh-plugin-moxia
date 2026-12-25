/**
 * P2-2: per-chapter three-phase token budget ledger.
 *
 * reserve -> observe -> release
 * - reserve holds an estimate before a model call;
 * - observe replaces the hold with provider-reported usage (never estimates
 *   cache hits, and rejects inconsistent hit/miss/total arithmetic);
 * - release settles unused holds and keeps actual usage charged.
 *
 * All writes go through the project's journaled transaction store. The ledger
 * is an accounting sidecar under .novel/usage/<projectId>.json and never
 * modifies canon or the material library.
 */
import { LibraryError, isRecord } from './core.js'
import { withProjectRead, withProjectTransaction } from './project-store.js'

export const PAUSE_REASONS = Object.freeze([
  'budget_exhausted', 'safety', 'data_integrity', 'manual_recovery', 'replan',
])
const MAX_REQUESTS = 2000
const MAX_PAUSES = 100

function isUnresolvedStatus(status) {
  return status === 'dispatched' || status === 'dispatched_unknown'
}

function unresolvedLabel(request) {
  return `${request?.runId || '?'} / ${request?.requestKey || '?'}`
}

function manualRecoveryPause({ runId, chapterId, request, message = '' }) {
  return makePause({
    runId, chapterId, reason: 'manual_recovery', requestKey: request.requestKey, action: request.action,
    message: message || `模型请求“${unresolvedLabel(request)}”已派发但结果未知，系统不会自动重试或重复计费。请在用量台账中核对服务商账单，手动确认“未计费/失败”或“已计费”后再继续。`,
    detail: {
      requestKey: request.requestKey, status: 'dispatched_unknown',
      estimateTokens: request.estimateTokens, reservedTokens: request.reservedTokens,
      dispatchedAt: request.dispatchedAt || '', dispatchedUnknownAt: request.dispatchedUnknownAt || '',
      unknownReason: request.unknownReason || '',
    },
  })
}

function markUnknownInLedger(ledger, request, reason = '') {
  if (!request || !['reserved', 'dispatched', 'dispatched_unknown'].includes(request.status)) return false
  if (request.status === 'dispatched_unknown') return false
  const now = new Date().toISOString()
  request.status = 'dispatched_unknown'
  request.dispatchedUnknownAt = now
  request.unknownReason = String(reason || '模型请求已派发但结果未确认').slice(0, 300)
  if (!request.dispatchedAt) request.dispatchedAt = now
  return true
}

function appendPauseOnce(ledger, pause) {
  const duplicate = ledger.pauses.slice(-5).some(item =>
    item.reason === pause.reason && item.runId === pause.runId && item.requestKey === pause.requestKey)
  if (!duplicate) appendPause(ledger, pause)
}

function cleanNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

function firstNumber(record, keys) {
  for (const key of keys) {
    if (record && record[key] !== undefined && record[key] !== null) {
      const value = cleanNumber(record[key])
      if (value !== null) return { value, key }
    }
  }
  return { value: null, key: '' }
}

function nestedValue(record, path) {
  let current = record
  for (const part of path.split('.')) {
    if (!isRecord(current)) return undefined
    current = current[part]
  }
  return current
}

/**
 * Normalize provider-reported usage. Only explicit provider fields are read:
 * no tokenizer calls and no cache-hit guesses. When cache fields are present
 * their arithmetic must agree, otherwise the record is invalid.
 */
export function normalizeProviderUsage(rawUsage) {
  if (!isRecord(rawUsage)) {
    return {
      status: 'unavailable', valid: false, invalidReason: 'usage_missing',
      inputTokens: null, outputTokens: null, totalTokens: null,
      cacheHitTokens: null, cacheMissTokens: null, cacheHitSource: '',
    }
  }
  const input = firstNumber(rawUsage, ['inputTokens', 'promptTokens', 'prompt_tokens', 'input_tokens'])
  const output = firstNumber(rawUsage, ['outputTokens', 'completionTokens', 'completion_tokens', 'output_tokens'])
  const explicitTotal = firstNumber(rawUsage, ['totalTokens', 'total_tokens'])
  const inputTokens = input.value
  const outputTokens = output.value
  const totalTokens = explicitTotal.value !== null
    ? explicitTotal.value
    : (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null)
  if (inputTokens === null || outputTokens === null || totalTokens === null) {
    return {
      status: 'invalid', valid: false, invalidReason: 'usage_incomplete',
      inputTokens, outputTokens, totalTokens,
      cacheHitTokens: null, cacheMissTokens: null, cacheHitSource: '',
    }
  }
  if (totalTokens < inputTokens + outputTokens) {
    return {
      status: 'invalid', valid: false, invalidReason: 'usage_total_mismatch',
      inputTokens, outputTokens, totalTokens,
      cacheHitTokens: null, cacheMissTokens: null, cacheHitSource: '',
    }
  }
  let cacheHit = firstNumber(rawUsage, [
    'prompt_cache_hit_tokens', 'promptCacheHitTokens', 'cacheHitTokens', 'cachedTokens',
    'cache_read_input_tokens', 'cacheReadInputTokens',
  ])
  if (cacheHit.value === null) {
    for (const key of [
      'inputTokensDetails.cached_tokens', 'input_tokens_details.cached_tokens',
      'prompt_tokens_details.cached_tokens', 'promptTokensDetails.cachedTokens',
      'prompt_tokens_details.cachedTokens',
    ]) {
      const value = cleanNumber(nestedValue(rawUsage, key))
      if (value !== null) { cacheHit = { value, key }; break }
    }
  }
  if (cacheHit.value === null) {
    return {
      status: 'valid', valid: true, invalidReason: '',
      inputTokens, outputTokens, totalTokens,
      cacheHitTokens: null, cacheMissTokens: null, cacheHitSource: '',
    }
  }
  // Anthropic reports cache_read/cache_creation separately from input_tokens;
  // combine them into total input so hit + miss = total still holds.
  const anthropicRead = cleanNumber(rawUsage.cache_read_input_tokens ?? rawUsage.cacheReadInputTokens)
  const anthropicCreation = cleanNumber(rawUsage.cache_creation_input_tokens ?? rawUsage.cacheCreationInputTokens)
  let cacheTotalInput = inputTokens
  let cacheMiss = null
  if (anthropicRead !== null && (anthropicCreation !== null || /cache_read_input_tokens|cacheReadInputTokens/.test(cacheHit.key))) {
    const creation = anthropicCreation ?? 0
    cacheTotalInput = inputTokens + anthropicRead + creation
    cacheMiss = inputTokens + creation
  } else {
    const explicitMiss = firstNumber(rawUsage, [
      'prompt_cache_miss_tokens', 'promptCacheMissTokens', 'cacheMissTokens', 'cache_miss_tokens',
    ])
    cacheMiss = explicitMiss.value !== null ? explicitMiss.value : cacheTotalInput - cacheHit.value
  }
  if (cacheHit.value < 0 || cacheMiss < 0 || cacheHit.value + cacheMiss !== cacheTotalInput) {
    return {
      status: 'invalid', valid: false, invalidReason: 'cache_hit_mismatch',
      inputTokens, outputTokens, totalTokens,
      cacheHitTokens: cacheHit.value, cacheMissTokens: cacheMiss, cacheHitSource: cacheHit.key,
    }
  }
  const total = anthropicRead !== null ? cacheTotalInput + outputTokens : totalTokens
  return {
    status: 'valid', valid: true, invalidReason: '',
    inputTokens: anthropicRead !== null ? cacheTotalInput : inputTokens, outputTokens, totalTokens: total,
    cacheHitTokens: cacheHit.value, cacheMissTokens: cacheMiss, cacheHitSource: cacheHit.key,
  }
}

function ledgerRel(projectId) {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(String(projectId || ''))) {
    throw new LibraryError('invalid-project-id', '作品 ID 无法用于用量台账路径。')
  }
  return `.novel/usage/${projectId}.json`
}

export function initialLedger(projectId) {
  return {
    formatVersion: 1, projectId, updatedAt: '', chapters: {}, requests: [], pauses: [],
  }
}

function parseLedger(raw, projectId) {
  if (!raw) return initialLedger(projectId)
  try {
    const parsed = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.formatVersion !== 1) return initialLedger(projectId)
    return {
      formatVersion: 1,
      projectId,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      chapters: isRecord(parsed.chapters) ? parsed.chapters : {},
      requests: Array.isArray(parsed.requests) ? parsed.requests : [],
      pauses: Array.isArray(parsed.pauses) ? parsed.pauses : [],
    }
  } catch {
    throw new LibraryError('invalid-usage-ledger', '用量台账不是合法 JSON，未修改台账；请备份后修复该文件。')
  }
}

function ensureChapter(ledger, chapterId, limitTokens) {
  if (!/^ch_\d+$/.test(String(chapterId || ''))) throw new LibraryError('invalid-chapter-id', '用量台账需要有效章节 ID。')
  if (!isRecord(ledger.chapters[chapterId])) {
    ledger.chapters[chapterId] = { limitTokens: null, usedTokens: 0, reservedTokens: 0, updatedAt: '' }
  }
  const chapter = ledger.chapters[chapterId]
  if (!Number.isFinite(chapter.usedTokens)) chapter.usedTokens = 0
  if (!Number.isFinite(chapter.reservedTokens)) chapter.reservedTokens = 0
  if (limitTokens !== undefined) {
    if (limitTokens === null) chapter.limitTokens = null
    else {
      const value = cleanNumber(limitTokens)
      if (value === null) throw new LibraryError('invalid-budget', '预算上限必须是非负数字或 null（不限）。')
      chapter.limitTokens = Math.floor(value)
    }
  }
  return chapter
}

function chapterStatus(chapter, chapterId) {
  const limitTokens = chapter?.limitTokens ?? null
  const usedTokens = chapter?.usedTokens || 0
  const reservedTokens = chapter?.reservedTokens || 0
  return {
    chapterId, limitTokens, usedTokens, reservedTokens,
    remainingTokens: limitTokens === null ? null : Math.max(0, limitTokens - usedTokens - reservedTokens),
    overBudget: limitTokens !== null && (usedTokens > limitTokens || usedTokens + reservedTokens > limitTokens),
  }
}

function requestKeyOf(runId, requestKey) {
  const run = String(runId || '').trim()
  const key = String(requestKey || '').trim()
  if (!run || !key) throw new LibraryError('invalid-usage-request', '用量记录需要 runId 与 requestKey。')
  return { runId: run.slice(0, 120), requestKey: key.slice(0, 200) }
}

function findRequest(ledger, runId, requestKey) {
  return ledger.requests.find(item => item.runId === runId && item.requestKey === requestKey)
}

function appendPause(ledger, pause) {
  ledger.pauses.push(pause)
  if (ledger.pauses.length > MAX_PAUSES) ledger.pauses = ledger.pauses.slice(-MAX_PAUSES)
}

function makePause({ runId, chapterId, reason, requestKey = '', action = '', message = '', detail = {} }) {
  if (!PAUSE_REASONS.includes(reason)) throw new LibraryError('invalid-pause-reason', `未知预算暂停原因：${reason}`)
  return {
    at: new Date().toISOString(), runId, chapterId, reason,
    message: message || `运行因 ${reason} 暂停，等待作者决定追加额度或停止。`,
    requestKey, action, detail,
  }
}

async function withLedgerTransaction(workspace, projectRef, mutator, kind = 'usage-ledger') {
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const rel = ledgerRel(meta.id)
    const ledger = parseLedger(await session.read(rel), meta.id)
    const result = await mutator(ledger, meta)
    ledger.updatedAt = new Date().toISOString()
    if (ledger.requests.length > MAX_REQUESTS) ledger.requests = ledger.requests.slice(-MAX_REQUESTS)
    await session.write(rel, JSON.stringify(ledger, null, 2) + '\n')
    return { result, ledger }
  }, { kind, autoBackup: false })
}

/**
 * Phase 1: reserve an estimate. Repeating the same runId + requestKey is
 * idempotent and converges the hold to the maximum estimate seen.
 */
export async function reserveBudget(workspace, projectRef, input = {}) {
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const estimate = Math.max(0, Math.ceil(cleanNumber(input.estimateTokens) ?? 0))
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId, input.limitTokens)
    const existing = findRequest(ledger, runId, requestKey)
    if (existing) {
      if (existing.status === 'reserved') {
        const next = Math.max(existing.reservedTokens || 0, estimate)
        chapter.reservedTokens += next - (existing.reservedTokens || 0)
        existing.reservedTokens = next
        existing.estimateTokens = Math.max(existing.estimateTokens || 0, estimate)
        return { ok: true, duplicate: true, request: existing, chapter: chapterStatus(chapter, chapterId) }
      }
      if (isUnresolvedStatus(existing.status)) {
        // Process restart/crash recovery: an in-flight request from a previous
        // process is never resent automatically. Keep its hold and wait for an
        // explicit author reconciliation.
        markUnknownInLedger(ledger, existing, '进程重启或超时后的在途请求，结果未确认')
        const pause = manualRecoveryPause({ runId, chapterId, request: existing })
        appendPauseOnce(ledger, pause)
        return {
          ok: false, duplicate: true, reason: 'dispatched_unknown', request: existing,
          pause, chapter: chapterStatus(chapter, chapterId),
        }
      }
      return { ok: true, duplicate: true, request: existing, chapter: chapterStatus(chapter, chapterId) }
    }
    const blocking = ledger.requests.find(item => item.runId === runId && isUnresolvedStatus(item.status))
    if (blocking) {
      markUnknownInLedger(ledger, blocking, '同一运行的上一次模型请求结果未知，未自动继续')
      const pause = manualRecoveryPause({ runId, chapterId, request: blocking })
      appendPauseOnce(ledger, pause)
      return {
        ok: false, duplicate: false, reason: 'dispatched_unknown', blockingRequest: blocking,
        pause, chapter: chapterStatus(chapter, chapterId),
      }
    }
    const status = chapterStatus(chapter, chapterId)
    if (status.limitTokens !== null && (status.overBudget || estimate > status.remainingTokens)) {
      const pause = makePause({
        runId, chapterId, reason: 'budget_exhausted', requestKey, action: input.action || '',
        detail: { estimateTokens: estimate, ...status },
      })
      appendPause(ledger, pause)
      return { ok: false, duplicate: false, reason: 'budget_exhausted', pause, chapter: status }
    }
    const request = {
      runId, requestKey, chapterId, status: 'reserved', action: String(input.action || '').slice(0, 80),
      role: String(input.role || '').slice(0, 80), estimateTokens: estimate, reservedTokens: estimate,
      observedTokens: 0, actualTokens: 0, attemptNumber: null, chainId: '', parentInvocationId: '',
      firstTokenMs: null, attribution: 'unattributed', modelRoute: null,
      createdAt: new Date().toISOString(), observedAt: '', releasedAt: '', duplicateCount: 0,
    }
    ledger.requests.push(request)
    chapter.reservedTokens += estimate
    return { ok: true, duplicate: false, request, chapter: chapterStatus(chapter, chapterId) }
  }, 'usage-reserve')
  return { ...outcome.result, ledger: outcome.ledger }
}

/**
 * Persist the in-flight marker before a real transport stream is started. The
 * hold stays reserved. If the process dies or no outcome arrives, recovery
 * treats this row as dispatched_unknown instead of retrying.
 */
export async function markRequestDispatched(workspace, projectRef, input = {}) {
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    const request = findRequest(ledger, runId, requestKey)
    if (!request) return { ok: false, reason: 'request-not-found', chapter: chapterStatus(chapter, chapterId) }
    if (request.status === 'dispatched') {
      return { ok: true, duplicate: true, request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (request.status !== 'reserved') {
      return { ok: false, duplicate: true, reason: 'request-already-settled', request, chapter: chapterStatus(chapter, chapterId) }
    }
    request.status = 'dispatched'
    request.dispatchedAt = new Date().toISOString()
    if (Number.isInteger(input.attemptNumber)) request.dispatchedAttempt = input.attemptNumber
    return { ok: true, duplicate: false, request, chapter: chapterStatus(chapter, chapterId) }
  }, 'usage-dispatched')
  return { ...outcome.result, ledger: outcome.ledger }
}

/**
 * Mark a request that was (or may have been) sent, but whose outcome is not
 * known: crash, timeout, abort, transport error or missing provider receipt.
 * The reserved hold is intentionally kept; no retry and no second charge.
 * When `onlyIfDispatched` is true (used by cleanup paths), a merely reserved
 * request is left alone so pre-dispatch failures can still be released safely.
 */
export async function markRequestDispatchedUnknown(workspace, projectRef, input = {}) {
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    const request = findRequest(ledger, runId, requestKey)
    if (!request) return { ok: false, reason: 'request-not-found', chapter: chapterStatus(chapter, chapterId) }
    if (input.onlyIfDispatched === true && request.status !== 'dispatched') {
      return { ok: false, reason: 'not-dispatched', request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (request.status === 'dispatched_unknown') {
      return { ok: true, duplicate: true, request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (!['reserved', 'dispatched'].includes(request.status)) {
      return { ok: false, duplicate: true, reason: 'request-already-settled', request, chapter: chapterStatus(chapter, chapterId) }
    }
    markUnknownInLedger(ledger, request, input.reason)
    const pause = manualRecoveryPause({ runId, chapterId, request })
    appendPauseOnce(ledger, pause)
    return { ok: true, duplicate: false, request, pause, chapter: chapterStatus(chapter, chapterId) }
  }, 'usage-dispatched-unknown')
  return { ...outcome.result, ledger: outcome.ledger }
}

/**
 * Author-confirmed reconciliation of a dispatched_unknown request:
 *   outcome 'failed' -> release the hold (provider not billed / call failed)
 *   outcome 'billed' -> charge the author-verified actual tokens from
 *                      `usage` or `billedTokens`, then release the hold.
 * The original request row and its audit fields are never deleted.
 */
export async function resolveBudgetRequest(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) {
    throw new LibraryError('confirmation-required', '核对并结算结果未知的模型请求必须由作者明确确认（confirmed: true）。')
  }
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const outcomeKind = input.outcome
  if (!['failed', 'billed'].includes(outcomeKind)) {
    throw new LibraryError('invalid-resolution', '核对结果只能是 failed（未计费/失败）或 billed（已计费）。')
  }
  let verifiedUsage = null
  let billedTokens = null
  if (outcomeKind === 'billed') {
    if (input.usage !== undefined && input.usage !== null) {
      const normalized = normalizeProviderUsage(input.usage)
      if (!normalized.valid) {
        throw new LibraryError('invalid-usage', `服务商用量字段无效或不完整（${normalized.invalidReason || 'usage_incomplete'}），未结算。`)
      }
      verifiedUsage = normalized
      billedTokens = normalized.totalTokens
    } else {
      const value = cleanNumber(input.billedTokens)
      if (value === null) throw new LibraryError('invalid-usage', '确认已计费时需要提供 billedTokens 或合法的 usage 对象。')
      billedTokens = Math.floor(value)
      verifiedUsage = {
        status: 'author_confirmed', valid: true, invalidReason: '',
        inputTokens: null, outputTokens: null, totalTokens: billedTokens,
        cacheHitTokens: null, cacheMissTokens: null, cacheHitSource: '',
      }
    }
  }
  const note = String(input.note || '').trim().slice(0, 300)
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    const request = findRequest(ledger, runId, requestKey)
    if (!request) throw new LibraryError('request-not-found', '找不到要核对的用量请求。')
    if (!isUnresolvedStatus(request.status)) {
      throw new LibraryError('request-not-unresolved', '该模型请求已经不是“已派发、结果未知”状态，不能重复结算。')
    }
    markUnknownInLedger(ledger, request, '作者核对前已按在途请求处理')
    const now = new Date().toISOString()
    const held = request.reservedTokens || 0
    chapter.reservedTokens = Math.max(0, (chapter.reservedTokens || 0) - held)
    request.reservedTokens = 0
    if (outcomeKind === 'failed') {
      request.status = 'released'
      request.releasedAt = now
      request.resolution = { outcome: 'failed', by: 'author', at: now, note }
      return { ok: true, resolved: true, outcome: 'failed', request, chapter: chapterStatus(chapter, chapterId) }
    }
    request.status = 'observed'
    request.observedTokens = billedTokens
    request.actualTokens = billedTokens
    request.observedAt = now
    request.usageStatus = 'author_confirmed'
    request.usage = {
      status: verifiedUsage.status, invalidReason: '',
      inputTokens: verifiedUsage.inputTokens, outputTokens: verifiedUsage.outputTokens, totalTokens: billedTokens,
      cacheHitTokens: verifiedUsage.cacheHitTokens, cacheMissTokens: verifiedUsage.cacheMissTokens,
      cacheHitSource: verifiedUsage.cacheHitSource,
    }
    request.resolution = { outcome: 'billed', by: 'author', at: now, note, billedTokens }
    chapter.usedTokens = (chapter.usedTokens || 0) + billedTokens
    chapter.updatedAt = now
    const status = chapterStatus(chapter, chapterId)
    if (status.overBudget) {
      const pause = makePause({
        runId, chapterId, reason: 'budget_exhausted', requestKey, action: request.action,
        detail: { actualTokens: billedTokens, ...status },
      })
      appendPauseOnce(ledger, pause)
      return { ok: false, resolved: true, duplicate: false, reason: 'budget_exhausted', pause, request, chapter: status }
    }
    return { ok: true, resolved: true, outcome: 'billed', request, chapter: status }
  }, 'usage-resolve')
  return { ...outcome.result, ledger: outcome.ledger }
}

/**
 * Phase 2: replace the reservation with actual provider usage. Duplicate
 * observations never charge twice. Invalid cache arithmetic pauses the run as
 * data_integrity instead of estimating or trusting the number.
 */
export async function observeUsage(workspace, projectRef, input = {}) {
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const usage = normalizeProviderUsage(input.usage)
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    let request = findRequest(ledger, runId, requestKey)
    if (request && ['observed', 'released', 'invalid', 'unavailable'].includes(request.status)) {
      request.duplicateCount = (request.duplicateCount || 0) + 1
      return { ok: true, duplicate: true, usageStatus: request.usageStatus || usage.status, request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (!request) {
      request = {
        runId, requestKey, chapterId, status: 'reserved', action: String(input.action || '').slice(0, 80),
        role: String(input.role || '').slice(0, 80), estimateTokens: 0, reservedTokens: 0,
        observedTokens: 0, actualTokens: 0, createdAt: new Date().toISOString(), releasedAt: '', duplicateCount: 0,
      }
      ledger.requests.push(request)
    }
    request.attemptNumber = Number.isInteger(input.attemptNumber) ? input.attemptNumber : (request.attemptNumber || 1)
    request.chainId = String(input.chainId || request.chainId || '').slice(0, 120)
    request.parentInvocationId = String(input.parentInvocationId || request.parentInvocationId || '').slice(0, 120)
    request.firstTokenMs = Number.isFinite(input.firstTokenMs) ? Math.max(0, Math.round(input.firstTokenMs)) : (request.firstTokenMs ?? null)
    request.attribution = ['step', 'task', 'unattributed'].includes(input.attribution) ? input.attribution : (request.attribution || 'unattributed')
    request.modelRoute = isRecord(input.modelRoute) ? {
      provider: String(input.modelRoute.provider || '').slice(0, 120),
      model: String(input.modelRoute.model || '').slice(0, 160),
      reasoningEffort: String(input.modelRoute.reasoningEffort || '').slice(0, 40),
    } : (request.modelRoute || null)
    request.usage = {
      status: usage.status, invalidReason: usage.invalidReason,
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens,
      cacheHitTokens: usage.cacheHitTokens, cacheMissTokens: usage.cacheMissTokens, cacheHitSource: usage.cacheHitSource,
    }
    request.usageStatus = usage.status
    request.observedAt = new Date().toISOString()
    const held = request.reservedTokens || 0
    chapter.reservedTokens = Math.max(0, (chapter.reservedTokens || 0) - held)
    request.reservedTokens = 0
    if (usage.status === 'valid') {
      const actual = usage.totalTokens
      request.status = 'observed'
      request.observedTokens = actual
      request.actualTokens = actual
      chapter.usedTokens = (chapter.usedTokens || 0) + actual
      chapter.updatedAt = request.observedAt
      const status = chapterStatus(chapter, chapterId)
      if (status.overBudget) {
        const pause = makePause({
          runId, chapterId, reason: 'budget_exhausted', requestKey, action: request.action,
          detail: { actualTokens: actual, ...status },
        })
        appendPause(ledger, pause)
        return { ok: false, duplicate: false, reason: 'budget_exhausted', pause, request, chapter: status }
      }
      return { ok: true, duplicate: false, usageStatus: 'valid', request, chapter: status }
    }
    if (usage.status === 'invalid') {
      request.status = 'invalid'
      const pause = makePause({
        runId, chapterId, reason: 'data_integrity', requestKey, action: request.action,
        message: `模型用量字段不一致（${usage.invalidReason}），已拒绝估算并按数据完整性暂停。`,
        detail: { usage: request.usage },
      })
      appendPause(ledger, pause)
      return { ok: false, duplicate: false, reason: 'data_integrity', pause, request, chapter: chapterStatus(chapter, chapterId) }
    }
    request.status = 'unavailable'
    return { ok: true, duplicate: false, usageStatus: 'unavailable', request, chapter: chapterStatus(chapter, chapterId) }
  }, 'usage-observe')
  return { ...outcome.result, ledger: outcome.ledger }
}

/** Phase 3: release an unused hold; observed actual usage stays charged. */
export async function releaseBudget(workspace, projectRef, input = {}) {
  const { runId, requestKey } = requestKeyOf(input.runId, input.requestKey)
  const chapterId = String(input.chapterId || '')
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    const request = findRequest(ledger, runId, requestKey)
    if (!request) return { ok: true, duplicate: true, released: false, chapter: chapterStatus(chapter, chapterId) }
    if (isUnresolvedStatus(request.status)) {
      // A sent request with an unknown outcome must be reconciled by the
      // author; cleanup must never turn it into a free retry/release.
      return { ok: true, released: false, reason: 'dispatched_unknown', request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (request.status === 'reserved') {
      chapter.reservedTokens = Math.max(0, (chapter.reservedTokens || 0) - (request.reservedTokens || 0))
      request.reservedTokens = 0
      request.status = 'released'
      request.releasedAt = new Date().toISOString()
      return { ok: true, released: true, request, chapter: chapterStatus(chapter, chapterId) }
    }
    if (request.status === 'observed') {
      request.status = 'released'
      request.releasedAt = new Date().toISOString()
      return { ok: true, released: true, request, chapter: chapterStatus(chapter, chapterId) }
    }
    return { ok: true, released: false, request, chapter: chapterStatus(chapter, chapterId) }
  }, 'usage-release')
  return { ...outcome.result, ledger: outcome.ledger }
}

/** Author sets a chapter limit (null = unlimited). */
export async function setChapterBudget(workspace, projectRef, input = {}) {
  const chapterId = String(input.chapterId || '')
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId, input.limitTokens === undefined ? null : input.limitTokens)
    chapter.updatedAt = new Date().toISOString()
    return chapterStatus(chapter, chapterId)
  }, 'usage-set-budget')
  return outcome.result
}

/** Author adds tokens after a budget_exhausted pause. */
export async function addChapterBudget(workspace, projectRef, input = {}) {
  const chapterId = String(input.chapterId || '')
  const add = cleanNumber(input.addTokens)
  if (add === null || add <= 0) throw new LibraryError('invalid-budget', '追加额度必须是正数。')
  const outcome = await withLedgerTransaction(workspace, projectRef, ledger => {
    const chapter = ensureChapter(ledger, chapterId)
    const base = chapter.limitTokens === null ? (chapter.usedTokens || 0) + (chapter.reservedTokens || 0) : chapter.limitTokens
    chapter.limitTokens = Math.floor(base + add)
    chapter.updatedAt = new Date().toISOString()
    return chapterStatus(chapter, chapterId)
  }, 'usage-add-budget')
  return outcome.result
}

export async function getUsageLedger(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const ledger = parseLedger(await session.read(ledgerRel(meta.id)), meta.id)
    const chapters = Object.fromEntries(Object.keys(ledger.chapters).map(id => [id, chapterStatus(ledger.chapters[id], id)]))
    const unresolvedRequests = ledger.requests.filter(item => isUnresolvedStatus(item.status)).map(item => ({
      ...item, displayStatus: 'dispatched_unknown', dispatched: item.status === 'dispatched',
    }))
    return { ...ledger, chapterStatus: chapters, unresolvedRequests }
  })
}

/** List requests that still need an explicit author reconciliation. */
export async function listUnresolvedUsageRequests(workspace, projectRef, input = {}) {
  const ledger = await getUsageLedger(workspace, projectRef)
  return ledger.unresolvedRequests.filter(item =>
    (!input.runId || item.runId === input.runId) && (!input.chapterId || item.chapterId === input.chapterId))
}

export function budgetStatusFromLedger(ledger, chapterId) {
  const chapter = isRecord(ledger?.chapters?.[chapterId]) ? ledger.chapters[chapterId] : null
  return chapterStatus(chapter, chapterId)
}
