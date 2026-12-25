/**
 * Agent-facing tools for the Moxia workbench.
 *
 * Verified against the running DSH 0.3.0-rc.5 installation: ctx.tools.register
 * accepts a ToolDefinition { name, description, parameters, output: { schema,
 * render }, execute }. Tool parameter/output schemas use DSH's supported JSON
 * Schema subset (type, oneOf, properties, required, additionalProperties,
 * items, enum, const and annotations); pattern/min/max keywords are not part of
 * that subset and are checked in execute instead.
 *
 * These tools intentionally expose no acceptance, memory-application or
 * outline/world/canon editing operation. They only create and advance workbench
 * candidate runs under .novel/workbench/wb_.../; the author remains the only one
 * who can accept a chapter.
 */
import { isRecord, LibraryError } from './core.js'
import { listProjects } from './project-store.js'
import { getOutline } from './project-outline.js'
import {
  getWorkbenchState,
  runWorkbenchRole,
  startWorkbench,
  submitAgentDraft,
} from './workbench-core.js'

const WRITING_MODES = Object.freeze(['fast', 'standard', 'refined'])
const DRAFT_SOURCES = Object.freeze(['workbench', 'agent'])
const WORKBENCH_ACTIONS = Object.freeze(['write', 'review', 'revise', 'proofread'])
const OUTPUT_OBJECT = Object.freeze({ type: 'object', additionalProperties: true })
const OUTPUT_PROJECT_LIST = Object.freeze({
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      title: { type: 'string' },
      chapterCount: { type: 'integer' },
      nextChapter: { type: 'string' },
    },
    required: ['id', 'title', 'chapterCount'],
    additionalProperties: false,
  },
})

function objectSchema(properties, required = []) {
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  }
}

function normalizeToolError(error) {
  if (!(error instanceof LibraryError)) return error
  const wrapped = new Error(`${error.code}: ${error.message}`)
  wrapped.name = 'LibraryError'
  wrapped.code = error.code
  wrapped.details = error.details
  wrapped.cause = error
  return wrapped
}

function makeTool({ name, description, parameters, outputSchema = OUTPUT_OBJECT, execute, isConcurrencySafe }) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: outputSchema,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    ...(typeof isConcurrencySafe === 'function' ? { isConcurrencySafe } : {}),
    async execute(args, exec) {
      try {
        return await execute(args, exec)
      } catch (error) {
        throw normalizeToolError(error)
      }
    },
  }
}

function asArgs(value) {
  return isRecord(value) ? value : {}
}

function requiredString(args, key, label = key) {
  const value = typeof args[key] === 'string' ? args[key].trim() : ''
  if (value === '') throw new LibraryError('invalid-request', `缺少 ${label}。`)
  return value
}

function optionalString(args, key) {
  if (args[key] === undefined || args[key] === null) return ''
  if (typeof args[key] !== 'string') throw new LibraryError('invalid-request', `${key} 必须是字符串。`)
  return args[key]
}

function sessionIdOf(exec) {
  return typeof exec?.agent?.id === 'string' ? exec.agent.id : ''
}

function lastErrorText(value) {
  if (!value) return ''
  if (typeof value === 'string') return value
  const role = value.role || value.action || ''
  const message = value.message || value.error || ''
  return [role, message].filter(Boolean).join(': ').slice(0, 1200)
}

function summarizeGate(gate) {
  if (!isRecord(gate)) return null
  const reasons = []
  const push = item => {
    const value = typeof item === 'string'
      ? item
      : (item?.title || item?.problem || item?.detail || item?.message || '')
    const textValue = String(value || '').trim()
    if (textValue && !reasons.includes(textValue)) reasons.push(textValue)
  }
  if (gate.valid === false) push(gate.note || '审稿结果无效')
  for (const item of Array.isArray(gate.blockers) ? gate.blockers : []) push(item)
  for (const item of Array.isArray(gate.mustFix) ? gate.mustFix : []) push(item)
  if (reasons.length === 0 && gate.verdict === 'revise') push(gate.note || '审稿证据中有值得作者关注的问题（不阻断验收）')
  return {
    verdict: gate.verdict || '',
    valid: gate.valid !== false,
    reasons: reasons.slice(0, 5),
    advisory: true,
  }
}

function summarizeHardCheck(run) {
  const check = run?.hardCheck
  if (!isRecord(check)) return null
  return {
    passed: check.passed === true,
    summary: check.summary || '',
    draftFile: check.draftFile || '',
    textFile: check.textFile || check.draftFile || '',
    findings: (Array.isArray(check.findings) ? check.findings : []).slice(0, 5).map(item => ({
      title: item.title || '', count: Number(item.count) || 0, message: item.message || '',
    })),
  }
}

/**
 * Register the workbench agent tools on the plugin context.
 * @param {object} ctx DSH plugin context with `tools` injected.
 * @param {{ resolveWorkspace: Function, invokeFactory: Function }} deps
 * @returns {string[]} registered tool names
 */
export function registerMoxiaTools(ctx, deps = {}) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') return []
  if (typeof deps.resolveWorkspace !== 'function') throw new Error('registerMoxiaTools: resolveWorkspace is required')
  if (typeof deps.invokeFactory !== 'function') throw new Error('registerMoxiaTools: invokeFactory is required')

  const workspaceFor = (exec) => {
    const sessionId = sessionIdOf(exec)
    if (sessionId === '') throw new LibraryError('workspace-unavailable', '无法从当前会话确定工作区。')
    const resolved = deps.resolveWorkspace(ctx, sessionId)
    const workspace = typeof resolved === 'string' ? resolved : resolved?.path
    if (typeof workspace !== 'string' || workspace.trim() === '') {
      throw new LibraryError('workspace-unavailable', '当前会话没有可用工作区。')
    }
    return { ws: workspace, sessionId }
  }

  const tools = [
    makeTool({
      name: 'moxia_list_projects',
      description: '列出当前工作区中的墨匣小说项目，返回 id、书名、章节数与下一待写章节；只读，用于找到 projectId。',
      parameters: objectSchema({}),
      outputSchema: OUTPUT_PROJECT_LIST,
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const { ws } = workspaceFor(exec)
        const projects = await listProjects(ws)
        const out = []
        for (const project of projects) {
          let nextChapter
          try {
            const outline = await getOutline(ws, project.id)
            nextChapter = (outline.chapters || []).find(chapter => chapter.status !== '已定稿')?.id
          } catch {}
          out.push({
            id: project.id,
            title: project.title,
            chapterCount: Number(project.progress?.chapters) || 0,
            ...(nextChapter ? { nextChapter } : {}),
          })
        }
        return out
      },
    }),
    makeTool({
      name: 'moxia_workbench_start',
      description: '为指定作品与章节创建一次墨匣工作台候选运行，只组装并保存上下文与推荐素材，不调用模型、不写正式草稿。创建后按模式继续：workbench 由 moxia_workbench_step(write) 出初稿；agent 由当前 AI 用 moxia_workbench_submit_draft 供稿。故事内核、章纲、验收与记忆入库仍只能由作者确认。',
      parameters: objectSchema({
        projectId: { type: 'string', description: '作品 ID（可先用 moxia_list_projects 查询）。' },
        chapterId: { type: 'string', description: '章节 ID，必须匹配 /^ch_\\d+$/，且章纲已有章节目标。' },
        mode: {
          type: 'string',
          enum: [...WRITING_MODES],
          default: 'fast',
          description: '创作模式，默认 fast；仅作者要求或重要章/关键章显式选择 standard/refined，不因字数升级。',
        },
        budgetTokens: {
          type: 'integer',
          default: 36000,
          description: '上下文预算（token），默认 36000；必须是 2000–60000 的整数。',
        },
        goals: { type: 'string', description: '可选的本章写作目标补充，默认沿用章纲目标。' },
        constraints: { type: 'string', description: '可选的本章限制（如项目 anti-ai 约束原文）。' },
        draftSource: {
          type: 'string',
          enum: [...DRAFT_SOURCES],
          default: 'workbench',
          description: '草稿来源：workbench（默认，工作台写手生成）或 agent（当前 AI 供稿）。',
        },
      }, ['projectId', 'chapterId']),
      async execute(args, exec) {
        const input = asArgs(args)
        const { ws } = workspaceFor(exec)
        const projectId = requiredString(input, 'projectId')
        const chapterId = requiredString(input, 'chapterId', 'chapterId')
        if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', 'chapterId 必须匹配 /^ch_\\d+$/。')
        const mode = input.mode === undefined ? 'fast' : input.mode
        if (!WRITING_MODES.includes(mode)) throw new LibraryError('invalid-writing-mode', 'mode 必须是 fast / standard / refined。')
        const draftSource = input.draftSource === undefined ? 'workbench' : input.draftSource
        if (!DRAFT_SOURCES.includes(draftSource)) throw new LibraryError('invalid-draft-source', 'draftSource 必须是 workbench 或 agent。')
        const budgetTokens = input.budgetTokens === undefined ? 36000 : input.budgetTokens
        if (!Number.isInteger(budgetTokens) || budgetTokens < 2000 || budgetTokens > 60000) {
          throw new LibraryError('invalid-budget', 'budgetTokens 必须是 2000–60000 的整数。')
        }
        const goals = optionalString(input, 'goals')
        const constraints = optionalString(input, 'constraints')
        const started = await startWorkbench(ws, projectId, {
          chapter: chapterId,
          mode,
          maxTokens: budgetTokens,
          goals,
          constraints,
          draftSource,
        })
        const { run, context } = started
        const excluded = Array.isArray(context.excluded)
          ? context.excluded.filter(item => item !== undefined && item !== null && (typeof item !== 'string' || item.trim() !== ''))
          : []
        const result = {
          runId: run.id,
          stage: run.stage,
          chapterId: run.chapterId,
          draftSource: run.draftSource,
          contextTokens: run.contextTokens,
          contextBudget: run.contextBudget,
          recommendedCards: (run.recommendedCards || []).map(card => card.title),
          runDir: `.novel/workbench/${run.id}`,
          contextFile: `.novel/workbench/${run.id}/context.md`,
        }
        if (excluded.length > 0) result.excluded = excluded
        return result
      },
    }),
    makeTool({
      name: 'moxia_workbench_step',
      description: '执行工作台候选流程的一个步骤：write（写手初稿，仅 workbench 来源；完成后自动做本地确定性硬检）、review（按需审稿，只产出参考证据，不阻断验收）、revise（按审稿或作者修改要求做最小局部修改补丁）、proofread（按需校对）。fast 默认只需 write；review/revise/proofread 由作者按需要求。使用当前会话模型路由并透传 exec.signal；不验收、不定稿、不改章纲/世界观/记忆。AI 供稿运行（draftSource=agent）会拒绝 write，请用 moxia_workbench_submit_draft 提交正文。',
      parameters: objectSchema({
        projectId: { type: 'string', description: '作品 ID。' },
        runId: { type: 'string', description: '工作台运行 ID（wb_...）。' },
        action: {
          type: 'string',
          enum: [...WORKBENCH_ACTIONS],
          description: '要执行的候选流程步骤；agent 供稿来源不能使用 write。',
        },
      }, ['projectId', 'runId', 'action']),
      async execute(args, exec) {
        const input = asArgs(args)
        const { ws, sessionId } = workspaceFor(exec)
        const projectId = requiredString(input, 'projectId')
        const runId = requiredString(input, 'runId')
        const action = input.action
        if (!WORKBENCH_ACTIONS.includes(action)) {
          throw new LibraryError('invalid-action', 'action 必须是 write / review / revise / proofread。')
        }
        const invoke = deps.invokeFactory(ctx, sessionId)
        const result = await runWorkbenchRole(ws, projectId, {
          runId,
          action,
          invoke,
          signal: exec?.signal,
        })
        const run = result?.run
        if (!isRecord(run)) throw new Error('工作台未返回有效运行状态。')
        const output = {
          runId: run.id || runId,
          stage: run.stage,
          hardCheck: summarizeHardCheck(run),
          gate: summarizeGate(run.gate || result.gate || null),
          revisionRound: run.revisionRound || 0,
          maxRevisionRounds: run.maxRevisionRounds || 0,
          modelCallCount: Number.isInteger(run.modelCallCount) ? run.modelCallCount : 0,
        }
        if (run.currentDraftFile) output.draftPath = `.novel/workbench/${run.id || runId}/${run.currentDraftFile}`
        if (result.paused === true || run.paused) output.paused = true
        const lastError = lastErrorText(run.lastError || result.lastError)
        if (lastError) output.lastError = lastError
        return output
      },
    }),
    makeTool({
      name: 'moxia_workbench_status',
      description: '读取一个工作台运行的精简状态：阶段、模式、草稿来源、当前调用/模型计数、本地确定性硬检结果、审稿证据摘要（仅供参考、不阻断验收）、当前候选稿路径、推荐素材与最近一次审稿建议。只读，不回传整章正文。',
      parameters: objectSchema({
        projectId: { type: 'string', description: '作品 ID。' },
        runId: { type: 'string', description: '工作台运行 ID（wb_...）。' },
      }, ['projectId', 'runId']),
      outputSchema: OUTPUT_OBJECT,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const input = asArgs(args)
        const { ws } = workspaceFor(exec)
        const projectId = requiredString(input, 'projectId')
        const runId = requiredString(input, 'runId')
        const state = await getWorkbenchState(ws, projectId, { runId })
        if (!state.run || state.run.id !== runId) throw new LibraryError('run-not-found', '找不到工作台运行记录。')
        const run = state.run
        const gate = summarizeGate(run.gate)
        const output = {
          runId: run.id,
          chapterId: run.chapterId,
          stage: run.stage,
          mode: run.mode,
          draftSource: run.draftSource || 'workbench',
          revisionRound: run.revisionRound || 0,
          maxRevisionRounds: run.maxRevisionRounds || 0,
          modelCallCount: Number.isInteger(run.modelCallCount) ? run.modelCallCount : (run.modelCalls?.length || 0),
          currentDraftFile: run.currentDraftFile || '',
          recommendedCards: (run.recommendedCards || []).map(card => card.title),
          mustFix: (run.gate?.mustFix || []).map(issue => issue.title || issue.problem || issue.dimension || '').filter(Boolean).slice(0, 5),
          hardCheck: summarizeHardCheck(run),
          readiness: state.run.acceptanceReadiness || null,
          gate,
        }
        if (run.activeCall) {
          output.activeCall = {
            action: run.activeCall.action || '',
            role: run.activeCall.role || '',
            label: run.activeCall.label || '',
            startedAt: run.activeCall.startedAt || '',
          }
        }
        if (run.currentDraftFile) output.draftPath = `.novel/workbench/${run.id}/${run.currentDraftFile}`
        if (run.paused) output.paused = true
        const lastError = lastErrorText(run.lastError)
        if (lastError) output.lastError = lastError
        return output
      },
    }),
    makeTool({
      name: 'moxia_workbench_submit_draft',
      description: '为 AI 供稿模式（moxia_workbench_start 时 draftSource=agent）提交工作台候选正文。每次写入新的不可变文件 draft-vN.md，绝不覆盖旧版本、不写 05_drafts；首次提交前不调用模型，提交后立即做本地确定性硬检（只拦元文本、截断、占位符、格式损坏），之后即可由作者阅读验收；review/proofread 仅在作者要求时按需调用。只接受纯小说正文，最多 30000 字符；不要标题、Markdown 围栏或【写作说明】等元文本。',
      parameters: objectSchema({
        projectId: { type: 'string', description: '作品 ID。' },
        runId: { type: 'string', description: 'draftSource=agent 的工作台运行 ID。' },
        text: {
          type: 'string',
          description: '要保存的完整纯小说正文，最多 30000 字符；不含标题、写作说明、作者按或代码围栏。',
        },
      }, ['projectId', 'runId', 'text']),
      async execute(args, exec) {
        const input = asArgs(args)
        const { ws } = workspaceFor(exec)
        const projectId = requiredString(input, 'projectId')
        const runId = requiredString(input, 'runId')
        if (typeof input.text !== 'string') throw new LibraryError('invalid-request', 'text 必须是字符串。')
        const result = await submitAgentDraft(ws, projectId, { runId, text: input.text })
        return {
          runId,
          ...result,
          draftPath: `.novel/workbench/${runId}/${result.file}`,
        }
      },
    }),
  ]

  for (const tool of tools) {
    const register = () => ctx.tools.register(tool)
    if (typeof ctx.effect === 'function') ctx.effect(register, `novel-materials: agent tool ${tool.name}`)
    else register()
  }
  return tools.map(tool => tool.name)
}
