import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModelInvoker, resolveSessionModel } from '../model-bridge.js'
import { LibraryError } from '../core.js'

function fakeContext(overrides = {}) {
  const calls = []
  const agent = {
    model: { current: () => ({ provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' }) },
    session: { requestHeader: () => ({ config: { provider: 'provider-a', model: 'model-a' } }) },
  }
  const llm = {
    async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } } },
    async resolveCallConfig(config) {
      calls.push(['resolveCallConfig', { ...config }])
      if (overrides.rejectControls && config.temperature !== undefined) throw new Error('temperature unsupported')
      return { provider: config.provider, model: config.model, temperature: config.temperature, maxTokens: config.maxTokens, reasoningEffort: config.reasoningEffort }
    },
    async *stream(options) {
      calls.push(['stream', options])
      if (overrides.finishError) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream failure' } } }
        return
      }
      if (overrides.empty) { yield { type: 'finish', reason: { kind: 'stop' } }; return }
      if (overrides.blockOnly) {
        yield { type: 'block-end', block: { type: 'text', text: '整块文本' } }
        yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 4 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (overrides.truncated) {
        yield { type: 'text-delta', text: '这是被截断的半章' }
        yield { type: 'finish', reason: { kind: 'max-tokens' } }
        return
      }
      if (overrides.truncateOnce) {
        overrides.truncateCount = (overrides.truncateCount || 0) + 1
        if (overrides.truncateCount === 1) {
          yield { type: 'text-delta', text: '第一次被截断的半章' }
          yield { type: 'finish', reason: { kind: 'max-tokens' } }
          return
        }
      }
      yield { type: 'text-delta', text: '你是' }
      yield { type: 'text-delta', text: '测试正文' }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 20 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = {
    get(key) {
      if (key === 'agents') return { get: id => id === 's1' ? agent : undefined }
      if (key === 'llm') return overrides.noLlm ? undefined : llm
      return undefined
    },
  }
  return { ctx, calls, agent }
}

test('model bridge reuses the current session provider/model and forwards role controls', async () => {
  const { ctx, calls } = fakeContext()
  assert.deepEqual(resolveSessionModel(ctx, 's1'), { provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' })
  const invoke = createModelInvoker(ctx, 's1')
  const result = await invoke({ role: 'writer', system: 'SYS', user: 'USER', temperature: 0.85, reasoning: 'off', maxTokens: 123 })
  assert.equal(result.text, '你是测试正文')
  assert.equal(result.provider, 'provider-a')
  assert.equal(result.model, 'model-a')
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 20 })
  assert.deepEqual(result.finish, { kind: 'stop' })
  assert.deepEqual(result.meta.usage, { inputTokens: 10, outputTokens: 20 })
  const streamCall = calls.find(([name]) => name === 'stream')[1]
  assert.equal(streamCall.system, 'SYS')
  assert.deepEqual(streamCall.messages, [{ role: 'user', content: [{ type: 'text', text: 'USER' }] }])
  assert.equal(streamCall.temperature, 0.85)
  assert.equal(streamCall.maxTokens, 123)
  assert.equal(streamCall.reasoningEffort, 'low', 'off reasoning picks a supported low/off effort instead of inventing one')
  assert.equal(calls.filter(([name]) => name === 'stream').length, 1)
})

test('model bridge falls back to validated defaults without switching provider or model', async () => {
  const { ctx, calls } = fakeContext({ rejectControls: true })
  const result = await createModelInvoker(ctx, 's1')({ role: 'planner', system: 'S', user: 'U', temperature: 0.4, reasoning: 'on', maxTokens: 99 })
  assert.equal(result.text, '你是测试正文')
  const resolves = calls.filter(([name]) => name === 'resolveCallConfig')
  assert.equal(resolves.length >= 2, true)
  const last = resolves[resolves.length - 1][1]
  assert.equal(last.provider, 'provider-a')
  assert.equal(last.model, 'model-a')
  assert.equal(last.temperature, undefined)
  assert.equal(last.maxTokens, 99)
})

test('model bridge accepts block-end text, reports empty/error outputs and missing model services clearly', async () => {
  const block = fakeContext({ blockOnly: true })
  const blockResult = await createModelInvoker(block.ctx, 's1')({ role: 'writer', system: 'S', user: 'U', temperature: 0.8 })
  assert.equal(blockResult.text, '整块文本')
  const empty = fakeContext({ empty: true })
  await assert.rejects(createModelInvoker(empty.ctx, 's1')({ role: 'writer', system: 'S', user: 'U' }), error => error instanceof LibraryError && error.code === 'model-empty-output')
  const failure = fakeContext({ finishError: true })
  await assert.rejects(createModelInvoker(failure.ctx, 's1')({ role: 'writer', system: 'S', user: 'U' }), error => error instanceof LibraryError && error.code === 'model-call-failed' && /upstream failure/.test(error.message))
  const truncated = fakeContext({ truncated: true })
  await assert.rejects(createModelInvoker(truncated.ctx, 's1')({ role: 'writer', system: 'S', user: 'U' }), error => error instanceof LibraryError && error.code === 'model-call-failed' && /截断/.test(error.message))
  const none = fakeContext({ noLlm: true })
  await assert.rejects(createModelInvoker(none.ctx, 's1')({ role: 'writer', system: 'S', user: 'U' }), error => error instanceof LibraryError && error.code === 'model-unavailable')
  const missingAgent = fakeContext()
  assert.throws(() => resolveSessionModel(missingAgent.ctx, 'other'), error => error instanceof LibraryError && error.code === 'model-unavailable')
})

test('model bridge retries a truncated stream once on the same route and never exceeds its requested reasoning tier', async () => {
  const options = { truncateOnce: true }
  const { ctx, calls } = fakeContext(options)
  const invoke = createModelInvoker(ctx, 's1')
  const result = await invoke({ role: 'writer', system: 'SYS', user: 'USER', temperature: 0.85, reasoning: 'off', maxTokens: 2000 })
  assert.equal(result.text, '你是测试正文')
  assert.equal(calls.filter(([name]) => name === 'stream').length, 2)
  assert.equal(result.meta.attempts.length, 2)
  assert.equal(result.meta.attempts[0].ok, false)
  assert.equal(result.meta.attempts[1].ok, true)
  for (const [, request] of calls.filter(([name]) => name === 'stream')) {
    assert.equal(request.provider, 'provider-a')
    assert.equal(request.model, 'model-a')
  }

  const budget = fakeContext()
  const planner = await createModelInvoker(budget.ctx, 's1')({ role: 'reviewer', system: 'S', user: 'U', reasoning: 'on', reasoningEffort: 'medium', maxTokens: 6500 })
  assert.equal(planner.text, '你是测试正文')
  const request = budget.calls.find(([name]) => name === 'stream')[1]
  assert.equal(request.reasoningEffort, 'low', 'model supports low/high; medium must map down to low rather than silently high')
})
