/**
 * Single-model five-role workbench (Chuangzuo.md L1):
 * 策划 → 章纲(作者门禁) → 写手 → 审稿 → 写手修改(最多2轮) → 审稿复核 → 校对 → 作者验收.
 *
 * Model calls are supplied by the Host as an injected `invoke` function (using
 * DSH's configured model route). This module owns prompts, workflow state,
 * artifacts and gates, never credentials or another chat system. Generated
 * drafts remain candidate artifacts until the author explicitly accepts them.
 */
import { randomUUID } from 'node:crypto'
import { LibraryError, bumpUsage, isRecord, syncDoc } from './core.js'
import { chapterNumber, getSection, nonSpaceLength, parseMarkdownSections } from './project-format.js'
import {
  withProjectRead,
  withProjectTransaction,
  getProject,
} from './project-store.js'
import {
  acceptChapterDraft,
  getOutline,
  parseChapterOutline,
} from './project-outline.js'
import { getMemory } from './project-memory.js'
import { getActiveSkillsForProject } from './skill-store.js'
import { assembleWritingContext, recommendCards } from './recommend-core.js'
import {
  GATE_THRESHOLD,
  GATE_WEIGHTS,
  REVIEWER_SYSTEM_PROMPT,
  buildReviewerUserPrompt,
  computeQualityGate,
  parseReviewerOutput,
  renderReviewMarkdown,
} from './review-core.js'
import { readStoreSnapshot, withStoreTransaction } from './transaction-store.js'

export const ROLE_CONFIGS = {
  planner: {
    label: '策划', temperature: 0.4, reasoning: 'on', maxTokens: 3500,
    system: '你是长篇小说的结构编辑，只输出结构化 Markdown，不写正文。不擅自裁定作者冲突；提出方案与取舍供作者确认。',
  },
  writer: {
    label: '写手', temperature: 0.85, reasoning: 'off', maxTokens: 6000,
    system: '你是职业小说家。只输出正文，不解释、不总结、不列提纲。必须遵守写作上下文中的作者创作偏好、硬性设定、章纲目标与限制。只借鉴素材的叙事方法，不照搬来源人物、专名、具体桥段或表达。不得自行改写正典记忆。',
  },
  reviewer: {
    label: '审稿', temperature: 0.3, reasoning: 'on', maxTokens: 4000,
    system: REVIEWER_SYSTEM_PROMPT,
  },
  proofreader: {
    label: '校对', temperature: 0.2, reasoning: 'off', maxTokens: 6000,
    system: '你是专业校对员。只改错别字、标点和明显的字词错误，不得改动风格、句式、人称、叙事节奏和作者表达；不得润色、扩写、缩写或增加删除情节。只输出校对后的完整正文，不解释。',
  },
  continuity: {
    label: '连续性审计', temperature: 0.2, reasoning: 'on', maxTokens: 4000,
    system: '你是 continuity checker，只报告矛盾与遗漏，不评价文笔。每条必须引用原文并指出与哪一章/哪条设定冲突。只输出合法 JSON，对象不要 Markdown 代码围栏。',
  },
}

function cleanOutput(textValue) {
  return String(textValue ?? '').replace(/^\s*```(?:markdown|md|text)?\s*\n?/i, '').replace(/\n?\s*```\s*$/i, '').trim()
}

function validateRunId(runId) {
  if (!/^wb_[A-Za-z0-9_-]{6,80}$/.test(String(runId))) throw new LibraryError('invalid-run-id', '工作台运行 ID 无效。')
}

function runDirectory(runId) {
  validateRunId(runId)
  return `.novel/workbench/${runId}`
}

function parseJson(textValue, fallback = null) {
  try { return JSON.parse(textValue) } catch { return fallback }
}

async function preferencesFor(workspace, projectRef) {
  try {
    const active = await getActiveSkillsForProject(workspace, projectRef)
    const parts = []
    if (active.defaultSkill) parts.push(`# 默认创作偏好 novel-creation-preferences\n${active.defaultSkill.content}`)
    for (const skill of active.specialSkills) parts.push(`# 作品专项 Skill ${skill.name}\n${skill.content}`)
    return { text: parts.join('\n\n'), conflicts: active.conflicts, skills: [active.defaultSkill?.name, ...active.specialSkills.map(skill => skill.name)].filter(Boolean) }
  } catch {
    return { text: '', conflicts: [], skills: [] }
  }
}

function buildWriterUserPrompt({ run, contextText, project, chapter, revision }) {
  const lines = [
    `# 写作任务：《${project.title}》 ${chapter?.id || run.chapterId} ${chapter?.title || run.chapterTitle}${revision ? '（修改稿）' : ''}`,
    '',
    '## 写作上下文（权威来源与限制，必须遵守；素材只是方法参考）',
    contextText,
    '',
  ]
  if (revision) {
    lines.push('## 当前候选正文', revision.draft, '', '## 上一轮审稿质量门必须修改项（最多3条）')
    for (const [index, issue] of (revision.mustFix || []).entries()) {
      lines.push(`${index + 1}. ${issue.problem}${issue.quote ? `（原文引用：“${issue.quote}”）` : ''} → ${issue.suggestion}`)
    }
    lines.push('', `## 本轮修改要求（第 ${revision.round} / 2 轮，最多两轮）`, '请严格围绕必改项修改，保留其余已合格内容、风格与连续性；不新增未经作者确认的硬性设定或剧情事实。只输出修改后的完整正文，不解释，不列改动清单，不使用 Markdown 代码围栏。')
  } else {
    lines.push('## 本章目标与限制')
    lines.push(`- 本章目标：${run.goals || chapter?.plan?.goal || ''}`)
    lines.push(`- 额外约束：${run.constraints || '无额外约束（仍须遵守上下文中的全部设定与偏好）'}`)
    lines.push(`- 计划字数：${chapter?.planned_words ?? run.plannedWords ?? 0}`)
    lines.push('', '请只输出本章正文。不要输出标题页、创作说明、提纲或总结；不要提前使用未定稿的上一章草稿（上下文已按规则选择定稿版本）；不得泄露或照搬来源作品原文。')
  }
  return lines.join('\n')
}

function buildProofreadUserPrompt({ run, contextText, draft, styleGuide }) {
  return [
    `# 校对任务：《${run.chapterTitle}》（${run.chapterId}）`,
    '',
    '只做错别字、标点和明显字词错误的校对；不得改风格、句式、人称、节奏，不得润色或改情节。只输出校对后的完整正文，不解释。',
    '',
    '## 文风与禁用词约束（校对时只检查错别字/标点，不必改写风格）',
    styleGuide || '（无）',
    '',
    '## 关键设定/限制摘录（防止校对时改错专名）',
    contextText.slice(0, 3500),
    '',
    '## 待校对正文',
    draft,
  ].join('\n')
}

function normalizeInvokeResult(result, role) {
  if (!isRecord(result) || typeof result.text !== 'string' || result.text.trim() === '') {
    throw new LibraryError('model-empty-output', `模型角色「${role}」未返回可用文本。`)
  }
  return { text: result.text, meta: isRecord(result.meta) ? result.meta : {}, usage: result.usage || null, model: result.model || result.meta?.model || '', provider: result.provider || result.meta?.provider || '' }
}

async function invokeModel(invoke, config, options) {
  if (typeof invoke !== 'function') throw new LibraryError('model-unavailable', '当前 DSH 没有可用的模型调用适配器。请确认已配置模型后重试。')
  const started = Date.now()
  const result = normalizeInvokeResult(await invoke({
    role: options.role,
    system: config.system,
    user: options.user,
    temperature: config.temperature,
    reasoning: config.reasoning,
    maxTokens: config.maxTokens,
    signal: options.signal,
  }), options.role)
  return { ...result, durationMs: Date.now() - started }
}

/** Shared role invocation for workbench/audit modules. `invoke` is injected by the Host. */
export async function invokeRoleModel(invoke, roleName, user, signal) {
  const config = ROLE_CONFIGS[roleName]
  if (!config) throw new LibraryError('invalid-role', `未知模型角色：${roleName}`)
  return invokeModel(invoke, config, { role: roleName, user, signal })
}

async function readRunForRead(workspace, projectRef, runId) {
  const dir = runDirectory(runId)
  return withProjectRead(workspace, projectRef, async (session, project) => {
    const raw = await session.read(`${dir}/run.json`)
    if (raw === null) throw new LibraryError('run-not-found', '找不到创作工作台运行记录。')
    const run = parseJson(raw, null)
    if (!isRecord(run) || run.id !== runId) throw new LibraryError('invalid-run', '工作台运行记录损坏。')
    return { run, dir, projectId: project.id }
  })
}

/**
 * Start a workbench run for a chapter. Assembles context and keeps only the
 * recommended 1–2 material cards by default. Model calls happen separately.
 */
export async function startWorkbench(workspace, projectRef, input = {}) {
  const chapterId = String(input.chapter || '')
  if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', '工作台需要选择有效章节。')
  const outline = await getOutline(workspace, projectRef)
  const chapter = outline.chapters.find(item => item.id === chapterId)
  if (!chapter) throw new LibraryError('chapter-not-found', `找不到章节：${chapterId}`)
  if (!chapter.plan || !String(chapter.plan.goal || '').trim()) {
    throw new LibraryError('chapter-plan-required', '本章章纲尚未填写“章节目标”。请先与作者确认章纲，再进入写作；不能跳过章纲门禁。')
  }
  const context = await assembleWritingContext(workspace, projectRef, {
    chapter: chapterId,
    maxChars: input.maxChars,
    query: input.query || '',
    emotion: input.emotion || '',
    goals: input.goals || '',
    constraints: input.constraints || '',
    materialLimit: input.materialLimit || 2,
    writeLog: true,
  })
  const recommendedIds = context.cards.map(card => card.cardId)
  let usedCardIds = recommendedIds
  if (Array.isArray(input.usedCardIds)) {
    usedCardIds = [...new Set(input.usedCardIds.map(String))]
    const unknown = usedCardIds.filter(id => !recommendedIds.includes(id))
    if (unknown.length > 0) throw new LibraryError('invalid-used-card', '本次采用的素材必须来自工作台推荐列表；不能录入未推荐的未知卡片。')
  }
  const project = await getProject(workspace, projectRef)
  const id = `wb_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
  const now = new Date().toISOString()
  const run = {
    formatVersion: 1,
    id,
    projectId: project.id,
    projectTitle: project.title,
    chapterId,
    chapterTitle: chapter.title,
    volumeId: chapter.volume || '',
    createdAt: now,
    updatedAt: now,
    stage: 'context_ready',
    goals: String(input.goals || chapter.plan.goal || ''),
    constraints: String(input.constraints || ''),
    plannedWords: chapter.planned_words || 0,
    contextChars: context.chars,
    contextBudget: context.budget,
    contextProvenancePath: context.provenancePath,
    recommendedCardIds: recommendedIds,
    usedCardIds,
    recommendedCards: context.cards.map(card => ({ cardId: card.cardId, title: card.title, score: card.score, reasons: card.reasons, risks: card.risks, variationSuggestion: card.variationSuggestion })),
    revisionRound: 0,
    currentDraftFile: '',
    latestReviewFile: '',
    reviewDraftFile: '',
    proofreadFile: '',
    gate: null,
    reviews: [],
    artifacts: [{ type: 'context', file: 'context.md', at: now }],
    modelCalls: [],
  }
  await withProjectTransaction(workspace, projectRef, async session => {
    const dir = runDirectory(id)
    await session.write(`${dir}/run.json`, JSON.stringify(run, null, 2) + '\n')
    await session.write(`${dir}/context.md`, context.text)
    await session.write(`${dir}/context.json`, JSON.stringify({ provenancePath: context.provenancePath, chars: context.chars, budget: context.budget, included: context.included, excluded: context.excluded, cards: context.cards, usedCardIds, generatedAt: now }, null, 2) + '\n')
  }, { kind: 'workbench-start' })
  return { run, context }
}

/**
 * Run one workbench action using the injected model adapter.
 * action: write | review | revise | proofread
 */
export async function runWorkbenchRole(workspace, projectRef, input = {}) {
  const runId = String(input.runId || '')
  const action = String(input.action || '')
  if (!['write', 'review', 'revise', 'proofread'].includes(action)) throw new LibraryError('invalid-action', '未知工作台动作。')
  const dir = runDirectory(runId)
  const snapshot = await withProjectRead(workspace, projectRef, async session => {
    const raw = await session.read(`${dir}/run.json`)
    if (raw === null) throw new LibraryError('run-not-found', '找不到创作工作台运行记录。')
    const run = parseJson(raw, null)
    if (!isRecord(run) || run.id !== runId) throw new LibraryError('invalid-run', '工作台运行记录损坏。')
    const contextText = (await session.read(`${dir}/context.md`)) || ''
    const draft = run.currentDraftFile ? (await session.read(`${dir}/${run.currentDraftFile}`) || '') : ''
    const review = run.latestReviewFile ? parseJson((await session.read(`${dir}/${run.latestReviewFile}`)) || '', null) : null
    const proofread = run.proofreadFile ? (await session.read(`${dir}/${run.proofreadFile}`) || '') : ''
    const styleGuide = (await session.read('04_state/style_guide.md')) || ''
    return { run, contextText, draft, review, proofread, styleGuide }
  })
  const { run, contextText, draft, review, proofread, styleGuide } = snapshot
  if (run.stage === 'accepted') throw new LibraryError('run-accepted', '本次运行已由作者验收；请新建一次运行继续修改。')

  let config
  let user
  let role
  let kind = action
  let reviewChapterPlan = null
  let reviewMemory = null
  if (action === 'write') {
    if (run.currentDraftFile) throw new LibraryError('draft-exists', '本次运行已有候选正文；请审稿/修改，或新建运行。')
    role = 'writer'; config = ROLE_CONFIGS.writer
    user = buildWriterUserPrompt({ run, contextText, project: { title: run.projectTitle }, chapter: null })
  } else if (action === 'review') {
    if (!run.currentDraftFile || !draft.trim()) throw new LibraryError('draft-required', '请先让写手生成本章候选正文。')
    role = 'reviewer'; config = ROLE_CONFIGS.reviewer
    const outline = await getOutline(workspace, projectRef)
    const chapter = outline.chapters.find(item => item.id === run.chapterId)
    const memory = await getMemory(workspace, projectRef)
    reviewChapterPlan = chapter?.plan || {}
    reviewMemory = memory
    const prefs = await preferencesFor(workspace, projectRef)
    const summaries = (memory.chapterSummaries || []).slice(-2).map(row => `${row.chapter}：${row.summary}`).join('\n')
    user = buildReviewerUserPrompt({ draft, chapterPlan: chapter?.plan || {}, preferences: prefs.text, memorySummary: summaries })
    kind = 'review'
  } else if (action === 'revise') {
    if (!run.currentDraftFile || !draft.trim()) throw new LibraryError('draft-required', '请先生成候选正文并审稿。')
    if (!run.latestReviewFile || !run.gate) throw new LibraryError('review-required', '请先对当前正文运行审稿与质量门，不能跳过审稿直接修改。')
    if (run.gate.verdict !== 'revise') throw new LibraryError('revision-not-needed', run.gate.verdict === 'pass' ? '当前质量门已通过，请进入校对与作者验收；确需重写可新建运行。' : '当前审稿无效，请先重新审稿或交由作者判断。')
    if ((run.revisionRound || 0) >= 2) throw new LibraryError('revision-limit', '本章自动修改已达两轮上限；按 Chuangzuo.md 标记为需要作者裁决的问题章，不再自动修改。')
    role = 'writer'; config = ROLE_CONFIGS.writer
    const nextRound = (run.revisionRound || 0) + 1
    user = buildWriterUserPrompt({ run, contextText, project: { title: run.projectTitle }, chapter: null, revision: { draft, mustFix: run.gate.mustFix || [], round: nextRound } })
    kind = 'revise'
  } else {
    if (!run.currentDraftFile || !draft.trim()) throw new LibraryError('draft-required', '没有可校对的正文。')
    if (!run.gate || run.reviewDraftFile !== run.currentDraftFile || run.gate.verdict !== 'pass') throw new LibraryError('quality-gate-required', '当前正文尚未通过审稿质量门（或修订后未重新审稿），不能进入校对。')
    role = 'proofreader'; config = ROLE_CONFIGS.proofreader
    user = buildProofreadUserPrompt({ run, contextText, draft, styleGuide })
  }
  const modelResult = await invokeModel(input.invoke, config, { role, user, signal: input.signal })
  const text = cleanOutput(modelResult.text)
  if (!text) throw new LibraryError('model-empty-output', '模型输出为空，未修改工作台工件。')
  const now = new Date().toISOString()
  const saved = await withProjectTransaction(workspace, projectRef, async session => {
    const current = parseJson((await session.read(`${dir}/run.json`)) || '', null)
    if (!isRecord(current) || current.id !== runId) throw new LibraryError('run-not-found', '工作台运行记录不存在。')
    if (current.updatedAt !== run.updatedAt) throw new LibraryError('workbench-run-changed', '工作台状态在模型运行期间已变化，请刷新后重试；本次输出未保存。')
    const modelMeta = {
      at: now, action, role, provider: modelResult.provider || '', model: modelResult.model || '',
      temperature: config.temperature, reasoningMode: config.reasoning, durationMs: modelResult.durationMs,
      usage: modelResult.usage || null, promptChars: user.length, outputChars: text.length,
    }
    current.updatedAt = now
    current.modelCalls = [...(current.modelCalls || []), modelMeta].slice(-30)
    const pushArtifact = (type, file) => { current.artifacts = [...(current.artifacts || []), { type, file, at: now }] }
    let reviewParsed = null
    let gate = null
    let savedText = text
    if (action === 'write' || action === 'revise') {
      const round = action === 'revise' ? (current.revisionRound || 0) + 1 : 0
      const file = `draft-v${round + 1}.md`
      await session.write(`${dir}/${file}`, `${text}\n`)
      current.currentDraftFile = file
      current.revisionRound = round
      current.stage = action === 'revise' ? 'revised' : 'draft_ready'
      current.latestReviewFile = ''
      current.reviewDraftFile = ''
      current.proofreadFile = ''
      current.gate = null
      pushArtifact('draft', file)
      savedText = text
    } else if (action === 'review') {
      reviewParsed = parseReviewerOutput(text)
      gate = computeQualityGate({ text: draft, review: reviewParsed, chapterPlan: reviewChapterPlan || {}, memory: reviewMemory || { foreshadowing: [] }, styleGuide })
      const n = (current.reviews?.length || 0) + 1
      const file = `review-${n}.json`
      const report = { formatVersion: 1, id: `rv_${n}`, chapterId: run.chapterId, draftFile: run.currentDraftFile, createdAt: now, review: reviewParsed, gate, model: modelMeta }
      await session.write(`${dir}/${file}`, JSON.stringify(report, null, 2) + '\n')
      await session.write(`${dir}/review-${n}.md`, renderReviewMarkdown(reviewParsed, gate))
      current.latestReviewFile = file
      current.reviewDraftFile = current.currentDraftFile
      current.gate = { ...gate, valid: gate.valid }
      current.stage = reviewParsed.valid ? 'reviewed' : 'review_invalid'
      current.proofreadFile = ''
      current.reviews = [...(current.reviews || []), { file, reportFile: `review-${n}.md`, draftFile: current.currentDraftFile, createdAt: now, valid: reviewParsed.valid, verdict: gate.verdict, score: gate.score }]
      pushArtifact('review', file)
      savedText = reviewParsed.raw
      reviewParsed = reviewParsed
    } else if (action === 'proofread') {
      await session.write(`${dir}/proofread.md`, `${text}\n`)
      current.proofreadFile = 'proofread.md'
      current.proofreadDraftFile = current.currentDraftFile
      current.stage = 'proofread_ready'
      pushArtifact('proofread', 'proofread.md')
      savedText = text
    }
    await session.write(`${dir}/run.json`, JSON.stringify(current, null, 2) + '\n')
    return { run: current, review: reviewParsed, gate, file: current.currentDraftFile, text: savedText, proofread: action === 'proofread' ? text : undefined }
  }, { kind: `workbench-${action === 'write' ? 'write' : action === 'revise' ? 'revise' : action}` })
  return { ...saved, model: modelResult.meta || {} }
}

/** 策划 role: save a structured planning suggestion as a proposal only. */
export async function runPlanner(workspace, projectRef, input = {}) {
  const project = await getProject(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef)
  const type = ['premise', 'book', 'volume', 'chapter'].includes(input.type) ? input.type : 'chapter'
  const role = ROLE_CONFIGS.planner
  const user = [
    `# 策划任务：为《${project.title}》生成${type === 'premise' ? '故事内核' : type === 'book' ? '全书大纲' : type === 'volume' ? '分卷大纲' : '章节规划'}建议`,
    '',
    '只输出结构化 Markdown 方案，不写正文，不修改任何正典。方案只是给作者的提案，需作者在界面审阅确认后再写入正式文件。',
    '必须遵守世界观硬性规则和默认创作偏好；若有冲突先明确列出取舍。',
    '',
    '## 作者要求',
    String(input.instructions || '按当前作品内核与已有大纲续排下一阶段规划，给出目标、冲突升级、关键转折、人物变化、章末钩子与伏笔安排。'),
    '',
    '## 作品内核', project.documents.premise,
    '', '## 世界观', project.documents.world,
    '', '## 已有全书大纲', outline.book.sections.map(section => `### ${section.title}\n${section.content}`).join('\n\n'),
    '', '## 已有卷纲', outline.volumes.map(volume => `### ${volume.id} ${volume.title}\n${volume.goal}\n${volume.conflictEscalation}\n${volume.volumeEnd}`).join('\n\n') || '（无）',
    '', '## 已有章节', outline.chapters.map(ch => `${ch.id} ${ch.title} [${ch.status}] 目标：${ch.plan?.goal || ''}`).join('\n') || '（无）',
    '', '## 未收伏笔', (memory.foreshadowing || []).filter(row => row['状态'] !== '已回收' && row['状态'] !== '已废弃').map(row => `${row.id} ${row['标题']} ${row['状态']}`).join('\n') || '（无）',
  ].join('\n')
  const modelResult = await invokeModel(input.invoke, role, { role: 'planner', user, signal: input.signal })
  const text = cleanOutput(modelResult.text)
  if (!text) throw new LibraryError('model-empty-output', '策划模型未返回可用方案。')
  const now = new Date().toISOString()
  const id = `plan_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`
  const rel = `.novel/proposals/${id}.md`
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(rel, `<!-- novel:planner-proposal:${id} -->\n\n# 策划建议（${type}）· 未确认提案\n\n> 由策划角色生成于 ${now}。本文件不是正典；请作者审阅后自行写入正式大纲。\n\n${text}\n`)
  }, { kind: 'workbench-planner' })
  return { id, type, path: rel, text, model: modelResult.meta || {}, createdAt: now, note: '仅为策划提案，未修改任何正式大纲或设定。' }
}

export async function getWorkbenchState(workspace, projectRef, input = {}) {
  const chapterId = String(input.chapterId || '')
  return withProjectRead(workspace, projectRef, async (session, project) => {
    const runs = []
    for (const entry of await session.list('.novel/workbench')) {
      if (!entry.isDirectory) continue
      const run = parseJson((await session.read(`.novel/workbench/${entry.name}/run.json`)) || '', null)
      if (!isRecord(run) || run.projectId !== project.id) continue
      if (chapterId && run.chapterId !== chapterId) continue
      runs.push({
        id: run.id, chapterId: run.chapterId, chapterTitle: run.chapterTitle, stage: run.stage,
        createdAt: run.createdAt, updatedAt: run.updatedAt, revisionRound: run.revisionRound || 0,
        verdict: run.gate?.verdict || '', score: run.gate?.score ?? null, currentDraftFile: run.currentDraftFile || '',
        acceptedVersion: run.acceptedVersion || '',
      })
    }
    runs.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    let run = null
    let contextText = ''
    let draft = ''
    let review = null
    let proofread = ''
    let finalText = ''
    if (runs.length > 0) {
      const chosenId = input.runId && runs.some(item => item.id === input.runId) ? input.runId : runs[0].id
      run = parseJson((await session.read(`.novel/workbench/${chosenId}/run.json`)) || '', null)
      contextText = (await session.read(`.novel/workbench/${chosenId}/context.md`)) || ''
      if (run.currentDraftFile) draft = (await session.read(`.novel/workbench/${chosenId}/${run.currentDraftFile}`) || '').replace(/\n$/, '')
      if (run.latestReviewFile) review = parseJson((await session.read(`.novel/workbench/${chosenId}/${run.latestReviewFile}`)) || '', null)
      if (run.proofreadFile) proofread = (await session.read(`.novel/workbench/${chosenId}/${run.proofreadFile}`) || '').replace(/\n$/, '')
      if (run.acceptedFile) finalText = (await session.read(`.novel/workbench/${chosenId}/${run.acceptedFile}`) || '')
    }
    return { projectId: project.id, runs, run, contextText, draft, review, proofread, finalText }
  })
}

/**
 * Author accepts the workbench output: the final text is saved atomically as
 * an immutable draft version + finalized/accepted progress. Only after that
 * succeeds are the run's chosen material cards recorded as formal uses.
 */
export async function acceptWorkbench(workspace, projectRef, input = {}) {
  if (input.confirmed !== true) throw new LibraryError('confirmation-required', '作者验收必须明确确认。')
  const runId = String(input.runId || '')
  const dir = runDirectory(runId)
  const outline = await getOutline(workspace, projectRef)
  const snapshot = await withProjectRead(workspace, projectRef, async (session, project) => {
    const run = parseJson((await session.read(`${dir}/run.json`)) || '', null)
    if (!isRecord(run) || run.id !== runId) throw new LibraryError('run-not-found', '找不到创作工作台运行记录。')
    if (run.stage === 'accepted') throw new LibraryError('run-accepted', '本次运行已经验收，不会重复记录使用或覆盖定稿。')
    let text = typeof input.finalText === 'string' ? input.finalText : ''
    if (text.trim() === '') {
      if (run.proofreadFile) text = (await session.read(`${dir}/${run.proofreadFile}`)) || ''
      else if (run.currentDraftFile) text = (await session.read(`${dir}/${run.currentDraftFile}`)) || ''
    }
    if (text.trim() === '') throw new LibraryError('draft-required', '没有可验收的候选正文，请先生成/修改正文。')
    return { run, project, text: text.replace(/\r\n?/g, '\n').trim() }
  })
  const { run, project, text } = snapshot
  const chapter = outline.chapters.find(item => item.id === run.chapterId)
  const accepted = await acceptChapterDraft(workspace, projectRef, { chapter: run.chapterId, content: text, confirmed: true, note: `工作台运行 ${runId} 作者验收` })
  const usage = { recorded: [], duplicates: [], failed: [] }
  if (run.usedCardIds?.length) {
    try {
      const result = await withStoreTransaction(workspace, ({ library, sources }) => {
        const label = `第${chapterNumber(run.chapterId)}章`
        for (const id of run.usedCardIds) {
          const index = library.cards.findIndex(card => card.id === id)
          if (index === -1) { usage.failed.push({ id, reason: '素材卡不存在' }); continue }
          const res = bumpUsage(library.cards[index], {
            delta: 1, label, note: `作品《${project.title}》作者验收采用（${run.chapterId}）`.slice(0, 280), markUsed: true,
            dedupeLabel: true, projectId: project.id, chapterId: run.chapterId, volumeId: run.volumeId || chapter?.volume || '',
          })
          if (res.duplicate) usage.duplicates.push(id)
          else if (res.changed) {
            library.cards[index] = { ...res.card, revision: (res.card.revision || 0) + 1 }
            usage.recorded.push(id)
          }
        }
        return { library, sources }
      }, { kind: 'chapter-accepted-material-usage', autoBackup: false, purpose: 'record accepted chapter material usage' })
      try { await syncDoc(workspace, result.library.cards, result.sources.sources) } catch {}
    } catch (error) {
      usage.failed.push({ id: '*', reason: String(error?.message || error) })
    }
  }
  const now = new Date().toISOString()
  const updated = await withProjectTransaction(workspace, projectRef, async session => {
    const current = parseJson((await session.read(`${dir}/run.json`)) || '', null)
    if (!isRecord(current)) throw new LibraryError('run-not-found', '工作台运行记录不存在。')
    await session.write(`${dir}/final.md`, `${text}\n`)
    current.stage = 'accepted'
    current.acceptedAt = now
    current.acceptedVersion = accepted.version
    current.acceptedFile = 'final.md'
    current.updatedAt = now
    current.acceptance = { confirmed: true, version: accepted.version, words: accepted.words, createdAt: accepted.created, acceptedAt: now, usage }
    current.artifacts = [...(current.artifacts || []), { type: 'final', file: 'final.md', at: now }]
    await session.write(`${dir}/run.json`, JSON.stringify(current, null, 2) + '\n')
    return current
  }, { kind: 'workbench-accepted' })
  return { run: updated, accepted, usage }
}
