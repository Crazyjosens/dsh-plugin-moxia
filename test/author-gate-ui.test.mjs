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
  const mountStudio = (tabKey, workbenchSeed = null, viewName = 'project', dataSeed = null) => mini.mount(StudioBody, { sessionId: 's1', t: key => key }, {
    runEffects: false,
    // StudioBody hook slots: 1=projectId, 2=view, 5=data, 6=tab, 10=form, 15=workbench, 16=wbFinalText.
    seed: (initial, index) => {
      if (index === 1) return viewName === 'project' ? 'p1' : ''
      if (index === 2) return viewName
      if (index === 5) return dataSeed || { project: { id: 'p1', title: '测试书' }, outline, memory: {}, characters: [], world: { sections: [] }, skills: [] }
      if (index === 6) return tabKey
      if (index === 10) return { wbChapter: 'ch_003', wbMode: 'fast' }
      if (index === 15 && workbenchSeed) return workbenchSeed
      if (index === 16 && workbenchSeed) return workbenchSeed.proofread || workbenchSeed.draft || workbenchSeed.finalText || ''
      return undefined
    },
  })

  return {
    mini, rpcCalls, rpcHandlers, confirmCalls,
    workspaceMounted: ws,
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

test('P4-3 界面：导入自己的书为项目先预览切章，确认后回调进入全新项目', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  rpcHandlers.set('load', async () => ({ sources: [{ id: 'src_1', title: '旧书A', rights: { confirmed: true } }] }))
  rpcHandlers.set('importProjectPreview', async () => ({
    title: '旧书A', directory: '旧书A', targetAvailable: true, chapterCount: 2, totalChars: 5000,
    rights: { confirmed: true }, chapters: [{ id: 'ch_001', title: '第1章', charCount: 2500 }],
  }))
  rpcHandlers.set('importProjectApply', async () => ({ project: { id: 'p_new', title: '旧书A' }, note: '已导入' }))
  let created = null
  const studio = env.mountStudio('overview', null, 'library')
  const element = findAll(studio.tree, node => node.type?.name === 'ImportProjectPanel')[0]
  assert.ok(element, 'ImportProjectPanel rendered in library')
  const mounted = mini.mount(element.type, { ...element.props, onCreated: async (id, note) => { created = { id, note } } })
  await mounted.settle()

  const sourceSelect = findAll(mounted.tree, node => node.type === 'select').find(node => node.props.children.some(child => child.props?.value === 'src_1'))
  sourceSelect.props.onChange({ target: { value: 'src_1' } })
  mounted.render()
  await buttonByText(mounted.tree, '① 预览切章与目标目录').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'importProjectPreview' && call.payload.sourceId === 'src_1'))
  assert.ok(textOf(mounted.tree).includes('5000'))

  await buttonByText(mounted.tree, '② 确认导入为新项目').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'importProjectApply' && call.payload.sourceId === 'src_1'))
  assert.equal(created?.id, 'p_new')
  mounted.unmount()
})

test('P4-4 界面：从备份恢复为新项目走预览 planId + 确认，绝不调用覆盖恢复接口', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  rpcHandlers.set('listBackups', async () => ({ backups: [{ id: 'bak_1', kind: 'manual', createdAt: '2026-12-20T08:00:00Z' }] }))
  rpcHandlers.set('restoreProjectPreview', async payload => ({ plan: { id: 'plan-uuid-1', backupId: payload.backupId, sourceTitle: '旧书', title: payload.title || '旧书副本', targetDir: payload.directory || '旧书副本', fileCount: 12, totalBytes: 10000, expiresAt: '2026-12-26T00:00:00Z' } }))
  rpcHandlers.set('restoreProjectApply', async () => ({ projectId: 'p_restored', title: '旧书副本' }))
  let createdId = ''
  const studio = env.mountStudio('overview', null, 'library')
  const element = findAll(studio.tree, node => node.type?.name === 'RestoreProjectPanel')[0]
  const mounted = mini.mount(element.type, { ...element.props, onCreated: async id => { createdId = id } })
  await mounted.settle()

  const backupSelect = findAll(mounted.tree, node => node.type === 'select').find(node => node.props.children.some(child => child.props?.value === 'bak_1'))
  backupSelect.props.onChange({ target: { value: 'bak_1' } })
  mounted.render()
  await buttonByText(mounted.tree, '① 校验备份并预览恢复').props.onClick()
  await mounted.settle()
  await buttonByText(mounted.tree, '② 确认恢复为新项目').props.onClick()
  await mounted.settle()
  assert.ok(rpcCalls.some(call => call.endpoint === 'restoreProjectApply' && call.payload.planId === 'plan-uuid-1'))
  assert.equal(rpcCalls.filter(call => call.endpoint === 'applyRestore').length, 0, 'never calls destructive applyRestore')
  assert.equal(createdId, 'p_restored')
  mounted.unmount()
})

test('P4-1 界面：四层卷规划影响确认跳过已有正文草稿章节，新场景不覆写已有场景 ID', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  rpcHandlers.set('volumePlansList', async () => ({ candidates: [{ id: 'vp_1', volume: { title: '第一卷' }, counts: { chapters: 3 }, stale: false }] }))
  rpcHandlers.set('volumePlanGet', async () => ({
    id: 'vp_1', stale: false,
    plan: {
      volume: { id: 'vol_01', title: '第一卷', start_chapter: 1, end_chapter: 3, goal: '新目标' },
      arcs: [{ id: 'arc_01', title: '开局弧' }],
      chapters: [
        { id: 'ch_001', title: '已写章', goal: '不应覆盖' },
        { id: 'ch_002', title: '待写章改', goal: '章二目标' },
        { id: 'ch_003', title: '新增第三章', goal: '章三目标' },
      ],
      scenes: [{ id: 'scene_01', chapter: 'ch_003', order: 1, title: '新场景', characters: '甲、乙' }],
    },
    currentImpact: { counts: { arcs: 1, scenes: 1, chapters: 3, characterStates: 1, foreshadowing: 0 }, chapters: { planned: 3, newCount: 1, existingCount: 2, writtenCount: 1 } },
  }))
  for (const endpoint of ['volumeSave', 'chapterPlanSave', 'sceneSave']) rpcHandlers.set(endpoint, async payload => ({ ok: true, payload }))

  const volumes = [{ id: 'vol_01', title: '第一卷', start_chapter: 1, end_chapter: 3 }]
  const chapters = [
    { id: 'ch_001', title: '已写章', status: '草稿', actual_words: 2000, current_version: 'v1' },
    { id: 'ch_002', title: '待写章', status: '待写作', actual_words: 0, current_version: '' },
  ]
  let appliedReloaded = false
  const mounted = mini.mount(VolumePlanPanelRef(env), { projectId: 'p1', volumes, chapters, callChecked: async (ep, p) => { const v = await (rpcHandlers.get(ep) ? rpcHandlers.get(ep)(p) : {}); rpcCalls.push({ endpoint: ep, payload: p }); return v }, setError: () => {}, setNotice: () => {}, onApplied: async () => { appliedReloaded = true } })
  await mounted.settle()
  const select = findAll(mounted.tree, node => node.type === 'select').find(node => node.props.children.some(child => child.props?.value === 'vp_1'))
  select.props.onChange({ target: { value: 'vp_1' } })
  await mounted.settle()

  const applyBtnBefore = buttonByText(mounted.tree, '确认卷启动包并写入大纲')
  assert.equal(applyBtnBefore.props.disabled, true, 'apply disabled until impact confirmed')
  const checkboxes = findAll(mounted.tree, node => node.type === 'input' && node.props.type === 'checkbox')
  checkboxes[0].props.onChange({ target: { checked: true } })
  mounted.render()
  await buttonByText(mounted.tree, '确认卷启动包并写入大纲').props.onClick()
  await mounted.settle()

  const firstPass = rpcCalls.filter(call => call.endpoint === 'chapterPlanSave').map(call => call.payload.chapter.id)
  assert.deepEqual(firstPass, ['ch_003'], 'default only writes new chapters, skips both written and existing outline chapters')

  const checkboxes2 = findAll(mounted.tree, node => node.type === 'input' && node.props.type === 'checkbox')
  checkboxes2[0].props.onChange({ target: { checked: true } })
  checkboxes2[1].props.onChange({ target: { checked: true } })
  mounted.render()
  await buttonByText(mounted.tree, '确认卷启动包并写入大纲').props.onClick()
  await mounted.settle()
  const allSaved = rpcCalls.filter(call => call.endpoint === 'chapterPlanSave').map(call => call.payload.chapter.id)
  assert.deepEqual(allSaved, ['ch_003', 'ch_002', 'ch_003'], 'ch_001 written chapter never overwritten even when allowExisting enabled')
  assert.ok(rpcCalls.some(call => call.endpoint === 'volumeSave' && call.payload.volume.id === 'vol_01'))
  const sceneCalls = rpcCalls.filter(call => call.endpoint === 'sceneSave')
  assert.ok(sceneCalls.length >= 1)
  assert.ok(sceneCalls.every(call => call.payload.scene.id === undefined), 'scene id omitted so existing scene_01 is never overwritten')
  assert.equal(appliedReloaded, true)
  mounted.unmount()
})

test('P4-2 界面：关系力导向图渲染 SVG 节点与边，并按快照拓扑 diff 高亮新增项', async () => {
  const env = loadClientEnv()
  const { mini, rpcCalls, rpcHandlers } = env
  const graph = { nodes: [{ id: 'n1', name: '甲' }, { id: 'n2', name: '乙' }], edges: [{ id: 'e1', source: 'n1', target: 'n2', labels: ['师徒'], directed: true }] }
  rpcHandlers.set('relationshipGraphGet', async payload => ({
    graph, nodes: graph.nodes, edges: graph.edges, snapshotHash: 'snap2', topologyHash: 'top2',
    ...(payload.baseSnapshotId ? {
      baseSnapshotId: payload.baseSnapshotId,
      diff: { topologyChanged: true, addedNodes: [graph.nodes[1]], removedNodes: [], changedNodes: [], addedEdges: [graph.edges[0]], removedEdges: [], changedEdges: [] },
    } : {}),
  }))
  rpcHandlers.set('relationshipGraphSnapshots', async () => ({ snapshots: [{ id: 'gs_base1', createdAt: '2026-12-01T00:00:00Z', nodes: 1, edges: 0 }] }))

  const studio = env.mountStudio('characters')
  const element = findAll(studio.tree, node => node.type?.name === 'RelationshipGraphPanel')[0]
  assert.ok(element, 'RelationshipGraphPanel rendered on characters tab')
  const mounted = mini.mount(element.type, element.props)
  await mounted.settle()
  let svg = findAll(mounted.tree, node => node.type === 'svg')[0]
  assert.equal(findAll(svg, node => node.type === 'circle').length, 2)
  assert.equal(findAll(svg, node => node.type === 'line').length, 1)

  const baseSelect = findAll(mounted.tree, node => node.type === 'select').find(node => node.props.children.some(child => child.props?.value === 'gs_base1'))
  baseSelect.props.onChange({ target: { value: 'gs_base1' } })
  mounted.render()
  await buttonByText(mounted.tree, '与基准快照对比').props.onClick()
  await mounted.settle()
  assert.ok(textOf(mounted.tree).includes('拓扑已变化'))
  svg = findAll(mounted.tree, node => node.type === 'svg')[0]
  const addedCircle = findAll(svg, node => node.type === 'circle' && node.props.fill === '#1e9e5a')
  assert.equal(addedCircle.length, 1, 'added node highlighted green in SVG diff view')
  assert.ok(rpcCalls.some(call => call.endpoint === 'relationshipGraphGet' && call.payload.baseSnapshotId === 'gs_base1'))
  mounted.unmount()
})

function VolumePlanPanelRef(env) {
  const studio = env.mountStudio('outline')
  const element = findAll(studio.tree, node => node.type?.name === 'VolumePlanPanel')[0]
  return element.type
}

test('P5 界面：一级页签只有作品创作与素材库，作品创作默认落在工作台，设置收在右上角', async () => {
  const env = loadClientEnv()
  const { workspaceMounted, mini } = env
  const tree = workspaceMounted.tree
  const nav = findAll(tree, node => node.type === 'nav')[0]
  const navButtons = findAll(nav, node => node.type === 'button')
  assert.deepEqual(navButtons.map(textOf), ['nav.studio', 'nav.materials'])
  assert.equal(navButtons[0].props['aria-selected'], true, '作品创作 is the default primary tab')
  assert.equal(navButtons[1].props['aria-selected'], false)

  // Default project tab is the workbench (StudioBody hook 6 is seeded with its initial state when not forced).
  const StudioBody = findAll(tree, node => node.type?.name === 'StudioBody')[0].type
  const unseeded = mini.mount(StudioBody, { sessionId: 's1', t: key => key }, {
    runEffects: false,
    seed: (initial, index) => {
      if (index === 1) return 'p1'
      if (index === 2) return 'project'
      if (index === 5) return { project: { id: 'p1', title: '测试书' }, outline: { book: { sections: [] }, volumes: [], chapters: [{ id: 'ch_003', title: '雨夜', status: '待写作', plan: { goal: '试探' } }], scenes: [] }, memory: {}, characters: [], world: { sections: [] }, skills: [] }
      if (index === 10) return { wbChapter: 'ch_003', wbMode: 'fast' }
      return undefined
    },
  })
  const tabs = findAll(unseeded.tree, node => node.props?.role === 'tab' && node.type === 'button').map(textOf)
  assert.ok(tabs.includes('创作工作台'))
  // StudioBody's default tab state is 'workbench': the workbench content (not just the tab label) renders.
  assert.ok(buttonByText(unseeded.tree, '继续写'), 'workbench content is the default tab without saved preferences')

  const settings = buttonByText(tree, '设置')
  assert.ok(settings, '设置 button lives in the top-right bar')
  assert.ok(!findAll(nav, node => node.type === 'button' && textOf(node) === '设置').length, '设置 is outside the primary tab list')
  settings.props.onClick()
  workspaceMounted.render()
  assert.ok(findAll(workspaceMounted.tree, node => node.type?.name === 'SettingsDrawer').length > 0, 'clicking 设置 opens the settings drawer')
})

test('P5 界面：工作台主区是候选稿加一个主动作，证据折叠在稿下且不显示总分与阈值', async () => {
  const env = loadClientEnv()
  const run = {
    id: 'wb_run_1', chapterId: 'ch_003', chapterTitle: '雨夜', stage: 'draft_ready', mode: 'fast',
    currentDraftFile: 'draft-v1.md', revisionRound: 0, maxRevisionRounds: 1,
    acceptanceReadiness: { ready: true, hardCheckPassed: true, hardCheckCompleted: true, proofreadCompleted: false, blockers: [] },
    hardCheck: { passed: true, draftFile: 'draft-v1.md', textFile: 'draft-v1.md', summary: '本地确定性硬检通过：未发现元文本、截断、占位符或格式损坏。', findings: [] },
    artifacts: [{ type: 'draft', file: 'draft-v1.md' }], gate: null,
  }
  const studio = env.mountStudio('workbench', { projectId: 'p1', runs: [], run, contextText: '', draft: '门外的雨下了一夜。', review: null })
  const accept = buttonByText(studio.tree, '接受本章 / 定稿')
  assert.ok(accept, 'accept is the primary action for a candidate draft')
  assert.match(accept.props.className, /nml-btn-primary/)
  assert.equal(accept.props.disabled, false)
  assert.ok(buttonByText(studio.tree, '审稿（按需）'), 'review stays available on demand')
  assert.ok(buttonByText(studio.tree, '校对（按需）'), 'proofread stays available on demand')
  assert.ok(findAll(studio.tree, node => node.type === 'summary' && textOf(node).startsWith('说哪里改'))[0], 'author feedback box stays available without a review')
  const evidenceSummary = findAll(studio.tree, node => node.type === 'summary' && textOf(node).startsWith('证据清单'))[0]
  assert.ok(evidenceSummary, 'evidence checklist is a collapsed details block under the draft')
  const plain = textOf(studio.tree)
  assert.ok(plain.includes('本地确定性硬检：通过'))
  assert.equal(plain.includes('总分'), false, 'no aggregate score is shown in the main flow')
  assert.equal(plain.includes('阈值'), false, 'no score threshold is shown in the main flow')
  // No review/proofread/write model call is auto-queued when merely displaying the candidate.
  assert.equal(env.rpcCalls.filter(call => call.endpoint === 'workbenchRole' || call.endpoint === 'workbenchStart').length, 0)
})

test('P5 界面：记忆/状态/时间线/物品候选可批量一次采用，故事内核与章纲不在该入口', async () => {
  const env = loadClientEnv()
  const { rpcCalls, rpcHandlers, confirmCalls } = env
  const proposals = [
    { id: 'mp_1', chapter: 'ch_001', sourceVersion: 'v1', payload: { summary: '第一章摘要', events: ['事件一'], characterStates: [], timeline: [], foreshadowing: [], items: [] } },
    { id: 'mp_2', chapter: 'ch_002', sourceVersion: 'v3', payload: { summary: '第二章摘要', events: ['事件二'], characterStates: [], timeline: [], foreshadowing: [], items: [] } },
  ]
  const memory = { pendingProposals: proposals, foreshadowing: [], timeline: [], chapterSummaries: [], volumeSummaries: [], characterStates: [], foreshadowingWarnings: [] }
  rpcHandlers.set('memoryProposalApply', async payload => ({ counts: { summary: 1 }, proposalId: payload.proposalId }))
  rpcHandlers.set('memoryGet', async () => ({ ...memory, pendingProposals: [] }))
  const dataSeed = {
    project: { id: 'p1', title: '测试书' },
    outline: { book: { sections: [] }, volumes: [], chapters: [], scenes: [] },
    memory, characters: [], world: { sections: [] }, skills: [],
  }
  const studio = env.mountStudio('memory', null, 'project', dataSeed)
  const batch = buttonByText(studio.tree, '批量采用全部候选（2 份）')
  assert.ok(batch, 'batch adopt button is shown for pending memory proposals')
  await batch.props.onClick()
  const applied = rpcCalls.filter(call => call.endpoint === 'memoryProposalApply')
  assert.deepEqual(applied.map(call => call.payload.proposalId), ['mp_1', 'mp_2'])
  assert.ok(applied.every(call => call.payload.confirmed === true))
  assert.ok(confirmCalls.some(message => message.includes('故事内核') && message.includes('章纲') && message.includes('不会被改动')))
  assert.ok(rpcCalls.some(call => call.endpoint === 'memoryGet'))
  assert.equal(rpcCalls.filter(call => call.endpoint === 'premiseSave' || call.endpoint === 'outlineSave').length, 0, 'batch adopt never writes settings or outline')
})
