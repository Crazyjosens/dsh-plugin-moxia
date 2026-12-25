import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

// Dependency-free mini React hook runtime: renders one component per mount() so
// nested function components stay plain element nodes we can locate and mount.
function createMiniReact() {
  const Fragment = Symbol('Fragment')
  let current = null
  const createElement = (type, props, ...children) => {
    const flat = []
    const visit = value => {
      if (value === null || value === undefined || typeof value === 'boolean') return
      if (Array.isArray(value)) value.forEach(visit)
      else flat.push(value)
    }
    children.forEach(visit)
    return { type, props: { ...(props || {}), children: flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat } }
  }
  const useState = initial => {
    const inst = current
    const index = inst.cursor++
    if (!inst.hooks[index]) {
      const seeded = inst.seed ? inst.seed(initial, index) : undefined
      inst.hooks[index] = { value: seeded !== undefined ? seeded : (typeof initial === 'function' ? initial() : initial) }
    }
    const slot = inst.hooks[index]
    return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
  }
  const useRef = initial => {
    const inst = current
    const index = inst.cursor++
    if (!inst.hooks[index]) inst.hooks[index] = { current: initial }
    return inst.hooks[index]
  }
  const useMemo = fn => fn()
  const useEffect = (fn, deps) => {
    const inst = current
    const index = inst.cursor++
    if (!inst.hooks[index]) inst.hooks[index] = { deps: undefined, cleanup: null, first: true }
    const slot = inst.hooks[index]
    const changed = slot.first || !deps || !slot.deps || deps.length !== slot.deps.length || deps.some((value, i) => !Object.is(value, slot.deps[i]))
    if (changed && inst.runEffects) {
      inst.pendingEffects.push({ slot, fn, deps })
      slot.first = false
    }
  }
  const flushEffects = inst => {
    const pending = inst.pendingEffects.splice(0)
    for (const { slot, fn, deps } of pending) {
      if (typeof slot.cleanup === 'function') slot.cleanup()
      slot.deps = deps
      const cleanup = fn()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : null
    }
  }
  const mount = (Component, props, { seed, runEffects = true } = {}) => {
    const inst = { hooks: [], cursor: 0, pendingEffects: [], seed, runEffects, tree: null }
    const render = () => {
      inst.cursor = 0
      inst.pendingEffects = []
      const previous = current
      current = inst
      try { inst.tree = Component(props) } finally { current = previous }
      flushEffects(inst)
      return inst.tree
    }
    render()
    return {
      get tree() { return inst.tree },
      render,
      async settle(rounds = 3) {
        for (let i = 0; i < rounds; i++) {
          render()
          await new Promise(resolve => setTimeout(resolve, 8))
        }
        render()
      },
      unmount() {
        for (const slot of inst.hooks) if (typeof slot?.cleanup === 'function') slot.cleanup()
      },
    }
  }
  return { Fragment, createElement, useState, useRef, useMemo, useEffect, mount }
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  visit(node)
  walk(node.props?.children, visit)
}

function findAll(tree, predicate) {
  const out = []
  walk(tree, node => { if (predicate(node)) out.push(node) })
  return out
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

function buttonByText(tree, label) {
  return findAll(tree, node => node.type === 'button' && textOf(node) === label)[0]
}

function loadClientEnv() {
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const mini = createMiniReact()
  let factory = null
  const confirmCalls = []
  let confirmAnswer = true
  const win = {
    confirm(message) { confirmCalls.push(String(message)); return confirmAnswer },
    __ModuleLoader__: { load(definition) { factory = definition.factory } },
  }
  const rpcCalls = []
  const rpcHandlers = new Map()
  const ctx = {
    locale: { bind: () => key => key, register: () => () => {} },
    effect: fn => { fn(); return () => {} },
    connection: {
      rpc: {
        handle() {},
        async call(channel, endpoint, payload) {
          rpcCalls.push({ channel, endpoint, payload })
          const handler = rpcHandlers.get(endpoint)
          const value = handler ? await handler(payload) : {}
          return { ok: true, value }
        },
      },
    },
    sidebarRight: {
      mounted: { getSnapshot: () => 's1' },
      openTabs: { getSnapshot: () => [{ sessionId: 's1', kind: 'dsh-plugin-moxia:novel-materials' }] },
      openTab() {}, closeIn() {},
    },
    sidebarRightTabs: { register: () => () => {} },
    slots: {
      inject: (name, fn) => fn(),
      register() { return () => {} },
    },
    systemPrompt: { section: () => () => {} },
  }
  let Workspace = null
  ctx.slots.register = (options, component) => {
    if (options.name === 'sidebar.right.pane.tab') Workspace = component
    return () => {}
  }
  const sandbox = { window: win, console, setTimeout, clearTimeout, setInterval, clearInterval, URL, Blob, TextEncoder, TextDecoder }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  factory(name => (name === 'react' ? mini : name)).apply(ctx)
  assert.ok(Workspace, 'MoxiaWorkspace registered')

  const ws = mini.mount(Workspace, { sessionId: 's1', t: key => key }, { runEffects: false })
  findAll(ws.tree, node => node.props?.key === 'section-studio')[0].props.onClick()
  ws.render()
  const StudioBody = findAll(ws.tree, node => node.type?.name === 'StudioBody')[0].type

  const outline = {
    book: { sections: [] }, volumes: [{ id: 'vol_01', title: '第一卷' }],
    chapters: [{ id: 'ch_003', title: '雨夜', status: '待写作', plan: { goal: '试探' } }],
  }
  const mountStudio = (tabKey, workbenchSeed = null) => mini.mount(StudioBody, { sessionId: 's1', t: key => key }, {
    runEffects: false,
    // StudioBody hook slots: 1=projectId, 2=view, 5=data, 6=tab, 10=form, 15=workbench.
    seed: (initial, index) => {
      if (index === 1) return 'p1'
      if (index === 2) return 'project'
      if (index === 5) return { project: { id: 'p1', title: '测试书' }, outline, memory: {}, characters: [], world: { sections: [] }, skills: [] }
      if (index === 6) return tabKey
      if (index === 10) return { wbChapter: 'ch_003', wbMode: 'fast' }
      if (index === 15 && workbenchSeed) return workbenchSeed
      return undefined
    },
  })

  return {
    mini, rpcCalls, rpcHandlers, confirmCalls,
    setConfirmAnswer: value => { confirmAnswer = value },
    mountStudio,
  }
}

test('P2-4 界面：批量章纲面板展示证据对照，采纳/拒绝与应用分开且应用带 confirmed=true', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers, setConfirmAnswer } = env
  let itemStatus = 'pending'
  let itemAction = 'pending_review'
  const batchSummary = () => ({ id: 'ob_1', status: itemStatus === 'applied' ? 'applied' : 'pending', mode: 'append', range: { startChapter: 5, endChapter: 5 }, itemCount: 1, createdAt: '2026-12-25', counts: { pending: itemStatus === 'pending' ? 1 : 0, accepted: itemStatus === 'accepted' ? 1 : 0, rejected: 0, applied: itemStatus === 'applied' ? 1 : 0, conflict: 0 } })
  rpcHandlers.set('outlineBatchesList', async () => ({ batches: [batchSummary()] }))
  rpcHandlers.set('outlineBatchPreview', async () => ({
    ...batchSummary(),
    items: [{
      id: 'it_01', chapter: 'ch_005', status: itemStatus, evidence: '全书大纲里的证据原句',
      source: { path: '03_outline/book.md', revision: 'r1' }, before: { exists: false, text: '', hash: 'abc' },
      after: { text: '第五章新章纲：主角夜探藏书楼', hash: 'def' }, action: itemAction,
      reasons: itemAction === 'pending_review' ? ['not_accepted'] : [],
    }],
  }))
  rpcHandlers.set('outlineBatchDecide', async payload => {
    itemStatus = payload.decision === 'accept' ? 'accepted' : 'rejected'
    itemAction = payload.decision === 'accept' ? 'apply' : 'done'
    return { proposalId: payload.proposalId }
  })
  rpcHandlers.set('outlineBatchApplyItem', async () => {
    itemStatus = 'applied'; itemAction = 'done'
    return { applied: true, chapter: 'ch_005' }
  })

  const studio = env.mountStudio('outline')
  const element = findAll(studio.tree, node => node.type?.name === 'OutlineBatchPanel')[0]
  assert.ok(element, 'OutlineBatchPanel is rendered on the outline tab')
  const mounted = mini.mount(element.type, { ...element.props, onApplied: async () => {} })
  await mounted.settle()

  const select = findAll(mounted.tree, node => node.type === 'select')[0]
  select.props.onChange({ target: { value: 'ob_1' } })
  await mounted.settle()
  assert.ok(textOf(mounted.tree).includes('全书大纲里的证据原句'), 'evidence is visible for comparison')
  assert.ok(textOf(mounted.tree).includes('第五章新章纲：主角夜探藏书楼'), 'proposed outline text is rendered')

  buttonByText(mounted.tree, '采纳').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'outlineBatchDecide' && call.payload.itemId === 'it_01' && call.payload.decision === 'accept'))
  assert.equal(rpcCalls.filter(call => call.endpoint === 'outlineBatchApplyItem').length, 0, 'accept alone never writes canonical outline')

  setConfirmAnswer(false)
  buttonByText(mounted.tree, '确认应用此条').props.onClick()
  await mounted.settle()
  assert.equal(rpcCalls.filter(call => call.endpoint === 'outlineBatchApplyItem').length, 0, 'window.confirm=false cancels apply')

  setConfirmAnswer(true)
  buttonByText(mounted.tree, '确认应用此条').props.onClick()
  await mounted.settle()
  const appliedCalls = rpcCalls.filter(call => call.endpoint === 'outlineBatchApplyItem')
  assert.equal(appliedCalls.length, 1)
  assert.equal(appliedCalls[0].payload.confirmed, true)
  mounted.unmount()
})

test('P2-6 界面：分支推演显示 stale 与 beats/风险，选分支只生成候选计划并携带备注', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  const forecast = {
    id: 'fc_123456abcd', chapterId: 'ch_003', horizon: 3, stale: true, divergence: '误会升级',
    branches: [
      { branchId: 'branch-1', title: '雨夜对峙', premise: '主角撞破密会', intentFit: 85, intentRationale: '贴合误会方向', beats: [{ chapter: 4, summary: '雨夜跟踪到废仓' }], risks: [{ kind: '人设', description: '主角过于冲动' }], characterDecisions: [], projectedChanges: { characters: [], relationships: [], world: [], hooks: [] }, uncertainties: [] },
      { branchId: 'branch-2', title: '借刀试探', premise: '借他人之手试探', intentFit: 70, intentRationale: '偏稳', beats: [{ chapter: 4, summary: '放出假消息' }], risks: [], characterDecisions: [], projectedChanges: { characters: [], relationships: [], world: [], hooks: [] }, uncertainties: [] },
    ],
  }
  rpcHandlers.set('forecastsList', async () => ({ forecasts: [forecast], currentFingerprint: 'new' }))
  rpcHandlers.set('forecastGet', async () => forecast)
  rpcHandlers.set('forecastGenerate', async payload => ({ ...forecast, ...payload, id: 'fc_new123456' }))
  rpcHandlers.set('forecastSelect', async payload => ({ forecastId: payload.id, branchId: payload.branchId, planPath: `.novel/forecasts/${payload.id}/selected-branch-plan.md`, stale: true }))

  const studio = env.mountStudio('workbench')
  const element = findAll(studio.tree, node => node.type?.name === 'ForecastPanel')[0]
  assert.ok(element, 'ForecastPanel is rendered on the workbench tab')
  const mounted = mini.mount(element.type, element.props)
  await mounted.settle()

  const historySelect = findAll(mounted.tree, node => node.type === 'select').find(node => node.props.children.some(child => child.props?.value === 'fc_123456abcd'))
  historySelect.props.onChange({ target: { value: 'fc_123456abcd' } })
  await mounted.settle()
  assert.ok(textOf(mounted.tree).includes('stale 过期提醒'))
  assert.ok(textOf(mounted.tree).includes('雨夜跟踪到废仓'))
  assert.ok(textOf(mounted.tree).includes('主角过于冲动'))

  const noteInput = findAll(mounted.tree, node => node.type === 'input' && node.props.maxLength === 2000)[0]
  noteInput.props.onChange({ target: { value: '采用第一条但延后揭底' } })
  mounted.render()
  const selectButtons = findAll(mounted.tree, node => node.type === 'button' && textOf(node) === '选这条分支（生成候选计划）')
  await selectButtons[0].props.onClick()
  await mounted.settle()
  const selectCall = rpcCalls.find(call => call.endpoint === 'forecastSelect')
  assert.equal(selectCall.payload.branchId, 'branch-1')
  assert.equal(selectCall.payload.note, '采用第一条但延后揭底')
  assert.ok(textOf(mounted.tree).includes('selected-branch-plan.md'))
  assert.ok(!rpcCalls.some(call => call.endpoint === 'chapterPlanSave'), 'selecting branch never saves chapter plan directly')
  mounted.unmount()
})

test('P2-1/P3-5 界面：工作台修订区撤销修订、追加预算与回滚均需作者确认并带 confirmed=true', async () => {
  const env = loadClientEnv()
  const { rpcCalls, rpcHandlers, setConfirmAnswer } = env
  const run = {
    id: 'run_1', chapterId: 'ch_003', chapterTitle: '雨夜', stage: 'revised', mode: 'fast',
    currentDraftFile: 'draft-v2.md', revisionRound: 1, maxRevisionRounds: 1,
    revisions: [{ round: 1, fromDraftFile: 'draft-v1.md', toDraftFile: 'draft-v2.md', snapshotFile: 'snapshot-before-v1.json' }],
    artifacts: [{ type: 'draft', file: 'draft-v1.md' }, { type: 'draft', file: 'draft-v2.md' }],
    paused: { reason: 'budget_exhausted', message: '本章 Token 预算已用尽' },
  }
  rpcHandlers.set('workbenchGet', async () => ({ projectId: 'p1', runs: [], run, contextText: '', draft: '候选正文' }))
  rpcHandlers.set('workbenchUndoRevision', async () => ({ run, file: 'draft-v3.md', undo: { round: 1 } }))
  rpcHandlers.set('workbenchResumeBudget', async payload => ({ resumed: !payload.stop, stopped: Boolean(payload.stop), run, checkpoint: { action: 'revise' } }))
  rpcHandlers.set('workbenchDraftRollback', async payload => ({ run, file: 'draft-v3.md', rolledBackTo: payload.targetFile }))

  const studio = env.mountStudio('workbench', { projectId: 'p1', runs: [], run, contextText: '', draft: '候选正文', review: null })
  assert.ok(textOf(studio.tree).includes('修订安全与预算恢复（作者确认）'))

  setConfirmAnswer(false)
  await buttonByText(studio.tree, '撤销本轮修订（哈希校验）').props.onClick()
  assert.equal(rpcCalls.filter(call => call.endpoint === 'workbenchUndoRevision').length, 0, 'declining confirm blocks undo')

  setConfirmAnswer(true)
  await buttonByText(studio.tree, '撤销本轮修订（哈希校验）').props.onClick()
  const undoCall = rpcCalls.find(call => call.endpoint === 'workbenchUndoRevision')
  assert.equal(undoCall.payload.runId, 'run_1')
  assert.equal(undoCall.payload.round, 1)
  assert.equal(undoCall.payload.confirmed, true)

  await buttonByText(studio.tree, '追加预算继续').props.onClick()
  const budgetCall = rpcCalls.find(call => call.endpoint === 'workbenchResumeBudget')
  assert.equal(budgetCall.payload.addTokens, 50000)
  assert.equal(budgetCall.payload.confirmed, true)

  await buttonByText(studio.tree, '不如刚才·回滚到此版本').props.onClick()
  const rollbackCall = rpcCalls.find(call => call.endpoint === 'workbenchDraftRollback')
  assert.equal(rollbackCall.payload.targetFile, 'draft-v1.md')
  assert.equal(rollbackCall.payload.confirmed, true)
})

test('P3-2/P3-4 界面：文风中心手动重算量化风格与生命周期晋升/降级均调用对应 RPC', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  const rule = { id: 'pref_1', scope: 'project', status: 'active', text: '多用短句', confidence: 'medium', useCount: 5, unusedCycles: 3, category: '句式', revision: 1 }
  rpcHandlers.set('styleCenterGet', async () => ({ profile: { revision: 2, objective: {}, subjective: {} }, voices: [], rules: [rule], editCandidates: [], drift: null, detectorSettings: {} }))
  rpcHandlers.set('styleQuantitativeGenerate', async () => ({ profile: { revision: 3, quantitative: { sampleCount: 2 } }, quantitative: { sampleCount: 2 } }))
  rpcHandlers.set('stylePreferenceLifecyclePlan', async () => ({
    dryRun: true,
    promotions: [{ id: 'pref_1', text: '多用短句', useCount: 5 }],
    demotionsNeedingConfirmation: [{ id: 'pref_1', text: '多用短句', unusedCycles: 3, requiresAuthorConfirmation: true }],
    compression: { needed: false, totalActiveOrPending: 1 },
  }))
  rpcHandlers.set('styleRuleAction', async payload => ({ preference: { ...rule, ...payload } }))

  const studio = env.mountStudio('style')
  const element = findAll(studio.tree, node => node.type?.name === 'StyleCenter')[0]
  assert.ok(element, 'StyleCenter rendered')
  const mounted = mini.mount(element.type, element.props)
  await mounted.settle()

  await buttonByText(mounted.tree, '手动重算量化风格').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'styleQuantitativeGenerate' && call.payload.projectId === 'p1'))

  await buttonByText(mounted.tree, '检查晋升/降级/压缩建议').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'stylePreferenceLifecyclePlan'))

  await buttonByText(mounted.tree, '确认晋升为高置信度').props.onClick()
  await mounted.settle()
  const promoteCall = rpcCalls.filter(call => call.endpoint === 'styleRuleAction').find(call => call.payload.confidence === 'high')
  assert.ok(promoteCall, 'promotion calls styleRuleAction with confidence=high')
  assert.equal(promoteCall.payload.id, 'pref_1')

  await buttonByText(mounted.tree, '确认降级为 low').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'styleRuleAction' && call.payload.action === 'edit' && call.payload.confidence === 'low'))
  mounted.unmount()
})
