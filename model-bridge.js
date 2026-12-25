/**
 * Thin bridge from workbench/audit roles to DSH's configured model service.
 * It does not create a chat, manage credentials or read environment secrets:
 * the provider/model route is the current session's recorded selection, and
 * calls go through ctx.llm.stream (so DSH routing/retries/budget apply).
 */
import { LibraryError, isRecord } from './core.js'

export function resolveSessionModel(ctx, sessionId) {
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
  const agent = agents?.get?.(sessionId)
  if (!agent) throw new LibraryError('model-unavailable', '当前会话没有可用的 DSH Agent，无法解析模型路由。')
  let selection
  try { selection = agent.model?.current?.() } catch {}
  if (!selection) {
    try {
      const header = agent.session?.requestHeader?.()
      if (header?.config) selection = header.config
    } catch {}
  }
  if (!selection) {
    try {
      const context = agent.session?.requestContext?.()
      if (context) selection = context
    } catch {}
  }
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') {
    throw new LibraryError('model-unavailable', '当前会话尚未选择模型；请先在 DSH 会话中选择模型，再运行工作台角色。')
  }
  return { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort }
}

function errorMessage(error) {
  if (error instanceof LibraryError) return error.message
  if (isRecord(error) && typeof error.message === 'string') return error.message
  return String(error)
}

const EFFORT_ORDER = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']

function pickSupportedEffort(available, wanted) {
  const ids = Array.isArray(available) ? available.map(id => String(id).toLowerCase()) : []
  if (ids.length === 0) return wanted
  const wantedId = String(wanted || '').toLowerCase()
  if (ids.includes(wantedId)) return wantedId
  const target = EFFORT_ORDER.includes(wantedId) ? EFFORT_ORDER.indexOf(wantedId) : EFFORT_ORDER.indexOf('medium')
  // Never silently escalate a role above its requested budget. Pick the
  // closest supported effort at or below the request, otherwise the lowest.
  for (let index = target; index >= 0; index -= 1) {
    if (ids.includes(EFFORT_ORDER[index])) return EFFORT_ORDER[index]
  }
  return ids[0]
}

/**
 * Build the invoke(request) function consumed by workbench/audit modules.
 * request: {role, system, user, temperature, reasoning, reasoningEffort, maxTokens, signal}
 * returns {text, meta:{provider,model,reasoningEffort,temperature,usage,finish,attempts}}
 */
export function createModelInvoker(ctx, sessionId) {
  return async request => {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
    if (!llm || typeof llm.stream !== 'function') throw new LibraryError('model-unavailable', '当前 DSH 未提供 llm 模型调用服务。')
    const route = resolveSessionModel(ctx, sessionId)
    let reasoningEffort
    let availableEfforts = []
    try {
      const info = await llm.resolveModelInfo?.(route.provider, route.model, request.signal)
      availableEfforts = info?.reasoning?.efforts?.map(effort => effort.id) || []
    } catch { availableEfforts = [] }
    if (request.reasoning === 'off') {
      reasoningEffort = pickSupportedEffort(availableEfforts, 'low')
      if (reasoningEffort && !/^(off|none|minimal|low)$/i.test(String(reasoningEffort))) reasoningEffort = undefined
    } else if (request.reasoning === 'on') {
      const requested = request.reasoningEffort || route.reasoningEffort || 'medium'
      reasoningEffort = availableEfforts.length ? pickSupportedEffort(availableEfforts, requested) : requested
    }
    const base = { provider: route.provider, model: route.model }
    const withControls = { ...base, ...(Number.isFinite(request.temperature) ? { temperature: request.temperature } : {}), ...(Number.isFinite(request.maxTokens) ? { maxTokens: request.maxTokens } : {}), ...(reasoningEffort ? { reasoningEffort } : {}) }
    let config
    try {
      config = typeof llm.resolveCallConfig === 'function' ? await llm.resolveCallConfig(withControls, request.signal) : withControls
    } catch {
      // Some provider/model routes reject temperature or reasoning controls.
      // Retry only with validated defaults; never change provider/model.
      const minimal = { ...base, ...(Number.isFinite(request.maxTokens) ? { maxTokens: request.maxTokens } : {}) }
      config = typeof llm.resolveCallConfig === 'function' ? await llm.resolveCallConfig(minimal, request.signal).catch(() => minimal) : minimal
      reasoningEffort = undefined
    }
    const startedAt = new Date().toISOString()
    const started = Date.now()
    const attempts = []
    // Empty output and max-token truncation are transient at the transport
    // level. Retry once with the exact same route/request; never loop
    // unboundedly and never save a partial chapter.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let text = ''
      let blockText = ''
      let usage = null
      let finish = null
      let firstTokenMs = null
      let outcome = null
      const attemptStarted = Date.now()
      // Persist the in-flight marker before the provider stream is opened.
      // The callback is awaited and deliberately outside the try/catch below:
      // if persisting itself fails, no request is sent.
      if (typeof request.onDispatched === 'function') {
        await request.onDispatched({
          attemptNumber: attempt, at: new Date().toISOString(),
          modelRoute: {
            provider: config.provider || route.provider, model: config.model || route.model,
            reasoningEffort: config.reasoningEffort || reasoningEffort || '',
          },
        })
      }
      try {
        const stream = llm.stream({
          ...config,
          messages: [{ role: 'user', content: [{ type: 'text', text: String(request.user || '') }] }],
          system: String(request.system || ''),
          signal: request.signal,
        })
        for await (const chunk of stream) {
          if (!isRecord(chunk)) continue
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
            if (firstTokenMs === null && chunk.text.length > 0) firstTokenMs = Date.now() - attemptStarted
            text += chunk.text
          } else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
            if (firstTokenMs === null && chunk.block.text.length > 0) firstTokenMs = Date.now() - attemptStarted
            blockText += chunk.block.text
          }
          else if (chunk.type === 'usage' && isRecord(chunk.usage)) usage = chunk.usage
          else if (chunk.type === 'finish') {
            finish = chunk.reason || null
            if (finish?.kind === 'error') {
              const error = new Error(finish.failure?.message || finish.failure?.code || '模型调用失败')
              error.outcomeKnown = true
              throw error
            }
            if (finish?.kind === 'aborted') throw new Error('模型调用被取消或中断')
            if (finish?.kind === 'max-tokens') {
              const error = new Error('模型输出达到 token 限制并被截断，未保存不完整内容；请提高 maxTokens 或缩短输出')
              error.retryable = true
              error.outcomeKnown = true
              throw error
            }
          }
        }
        const resultText = (text || blockText).trim()
        if (!resultText) {
          const error = new Error('模型未返回文本内容。')
          error.empty = true
          error.retryable = true
          error.outcomeKnown = true
          throw error
        }
        outcome = { ok: true, text: resultText }
      } catch (error) {
        outcome = { ok: false, error }
      }
      const retryable = !outcome.ok && (outcome.error?.retryable === true || outcome.error?.empty === true)
      const outcomeKnown = outcome.ok || outcome.error?.outcomeKnown === true
      const attemptRecord = {
        attempt, at: new Date().toISOString(), durationMs: Date.now() - started, usage, finish,
        ok: outcome.ok, firstTokenMs, ...(retryable ? { retryable } : {}),
        ...(!outcome.ok ? { error: errorMessage(outcome.error) } : {}),
      }
      attempts.push(attemptRecord)
      // P2-2 hook: the host can attach a ledger callback. It runs for every
      // real stream attempt (including failed/retried ones with provider
      // usage) and is outside the try block so its pause signal propagates.
      if (typeof request.onUsage === 'function') {
        await request.onUsage({
          attemptNumber: attempt, usage, firstTokenMs, durationMs: attemptRecord.durationMs,
          ok: outcome.ok, outcomeKnown, finish, error: outcome.ok ? '' : attemptRecord.error,
          usageContext: isRecord(request.usageContext) ? request.usageContext : null,
          modelRoute: {
            provider: config.provider || route.provider, model: config.model || route.model,
            reasoningEffort: config.reasoningEffort || reasoningEffort || '',
          },
        })
      }
      if (outcome.ok) {
        return {
          text: outcome.text,
          model: config.model || route.model,
          provider: config.provider || route.provider,
          usage,
          finish,
          meta: {
            provider: config.provider || route.provider, model: config.model || route.model,
            reasoningEffort: config.reasoningEffort || '', temperature: config.temperature ?? null,
            maxTokens: config.maxTokens ?? null, usage, finish, attempts,
            startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - started,
          },
        }
      }
      const error = outcome.error
      if (request.signal?.aborted) throw new LibraryError('cancelled', '模型调用已取消。')
      if (retryable && attempt < 2) continue
      if (error?.empty === true) {
        const wrapped = new LibraryError('model-empty-output', '模型未返回文本内容。')
        wrapped.details = { attempts }
        throw wrapped
      }
      const wrapped = new LibraryError('model-call-failed', `模型调用失败（${route.provider}/${route.model}）：${errorMessage(error)}`)
      wrapped.details = { attempts }
      throw wrapped
    }
  }
}

/**
 * Invoke a model and validate its structured output. Transport-level retries
 * stay in createModelInvoker; this wrapper adds at most one corrective retry
 * when the returned text does not satisfy the caller's structured contract.
 * Invalid output is returned with valid=false and parsed diagnostics; callers
 * must not treat it as an accepted suggestion.
 */
export async function invokeStructuredModel(invoke, request = {}, { parse, maxAttempts = 2 } = {}) {
  if (typeof invoke !== 'function') throw new LibraryError('model-unavailable', '当前 DSH 没有可用的模型调用适配器。')
  if (typeof parse !== 'function') throw new LibraryError('invalid-argument', '结构化输出校验器必须是函数。')
  const baseUser = String(request.user || '')
  const attempts = []
  let currentRequest = { ...request }
  let last = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await invoke(currentRequest)
    if (!isRecord(result) || typeof result.text !== 'string' || result.text.trim() === '') {
      throw new LibraryError('model-empty-output', '模型未返回可用于结构化校验的文本。')
    }
    let parsed
    try {
      parsed = await parse(result.text)
    } catch (error) {
      parsed = { valid: false, errors: [errorMessage(error)] }
    }
    const valid = parsed?.valid === true
    const errors = Array.isArray(parsed?.errors) ? parsed.errors.map(item => String(item)) : []
    attempts.push({ attempt, valid, errors })
    last = { ...result, parsed, valid, attempts: attempts.slice() }
    if (valid) return last
    if (attempt >= maxAttempts || currentRequest.signal?.aborted) return last
    currentRequest = {
      ...request,
      user: [
        baseUser,
        '',
        '## 系统校验反馈（上一次结构化输出未通过，最多再试一次）',
        `校验错误：${errors.join('；') || '输出不符合约定结构。'}`,
        '请只按约定 JSON 形状完整修正后重新输出；不要解释，不要 Markdown 代码围栏。',
      ].join('\n'),
    }
  }
  return last
}
