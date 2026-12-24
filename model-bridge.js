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

/**
 * Build the invoke(request) function consumed by workbench/audit modules.
 * request: {role, system, user, temperature, reasoning, maxTokens, signal}
 * returns {text, meta:{provider,model,reasoningEffort,temperature,usage,finish}}
 */
export function createModelInvoker(ctx, sessionId) {
  return async request => {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
    if (!llm || typeof llm.stream !== 'function') throw new LibraryError('model-unavailable', '当前 DSH 未提供 llm 模型调用服务。')
    const route = resolveSessionModel(ctx, sessionId)
    let reasoningEffort = request.reasoning === 'off' ? undefined : route.reasoningEffort
    if (request.reasoning === 'off') {
      try {
        const info = await llm.resolveModelInfo?.(route.provider, route.model, request.signal)
        const efforts = info?.reasoning?.efforts?.map(effort => effort.id) || []
        reasoningEffort = efforts.find(id => /^(off|none|minimal|low)$/i.test(String(id)))
      } catch { reasoningEffort = undefined }
    } else if (request.reasoning === 'on') {
      reasoningEffort = route.reasoningEffort || undefined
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
    let text = ''
    let blockText = ''
    let usage = null
    let finish = null
    try {
      const stream = llm.stream({
        ...config,
        messages: [{ role: 'user', content: [{ type: 'text', text: String(request.user || '') }] }],
        system: String(request.system || ''),
        signal: request.signal,
      })
      for await (const chunk of stream) {
        if (!isRecord(chunk)) continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') blockText += chunk.block.text
        else if (chunk.type === 'usage' && isRecord(chunk.usage)) usage = chunk.usage
        else if (chunk.type === 'finish') {
          finish = chunk.reason || null
          if (finish?.kind === 'error') throw new Error(finish.failure?.message || finish.failure?.code || '模型调用失败')
          if (finish?.kind === 'aborted') throw new Error('模型调用被取消或中断')
          if (finish?.kind === 'max-tokens') throw new Error('模型输出达到 token 限制并被截断，未保存不完整内容；请提高 maxTokens 或缩短输出')
        }
      }
    } catch (error) {
      if (request.signal?.aborted) throw new LibraryError('cancelled', '模型调用已取消。')
      throw new LibraryError('model-call-failed', `模型调用失败（${route.provider}/${route.model}）：${errorMessage(error)}`)
    }
    const resultText = (text || blockText).trim()
    if (!resultText) throw new LibraryError('model-empty-output', '模型未返回文本内容。')
    return {
      text: resultText,
      model: config.model || route.model,
      provider: config.provider || route.provider,
      usage,
      finish,
      meta: { provider: config.provider || route.provider, model: config.model || route.model, reasoningEffort: config.reasoningEffort || '', temperature: config.temperature ?? null, maxTokens: config.maxTokens ?? null, usage, finish },
    }
  }
}
