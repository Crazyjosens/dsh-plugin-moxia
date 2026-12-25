/**
 * Intelligent review center & housekeeping reports:
 * - review any immutable draft version with the Chuangzuo rubric + quality gate
 * - every-10-chapters continuity audit (accepted versions + state/timeline/foreshadowing)
 * - volume-end reconciliation (planned outline vs accepted actuals)
 * - pre-ending foreshadowing check (deterministic checklist + optional AI plan)
 * Reports are saved under 06_review/ as review artifacts; canonical story files
 * are never modified.
 */
import { createHash, randomUUID } from 'node:crypto'
import { LibraryError, isRecord } from './core.js'
import { chapterNumber, ensureCsvColumns, getSection, parseMarkdownSections, parseMarkdownTable } from './project-format.js'
import { CHARACTER_STATE_HEADERS, ITEM_HEADERS, getProject, listCharacters, parseWorld, withProjectRead, withProjectTransaction } from './project-store.js'
import { acceptedVersionOf, getChapterDraft, getOutline } from './project-outline.js'
import { foreshadowWarnings, getMemory } from './project-memory.js'
import { getActiveSkillsForProject } from './skill-store.js'
import { ROLE_CONFIGS, invokeRoleModel } from './workbench-core.js'
import { invokeStructuredModel } from './model-bridge.js'
import {
  REVIEWER_SYSTEM_PROMPT,
  buildReviewerUserPrompt,
  computeQualityGate,
  parseReviewerOutput,
  renderReviewMarkdown,
  annotateReviewAnchors,
  analyzeTextBlocks,
  STRICT_CHAPTER_CHECK_SYSTEM_PROMPT,
  buildStrictChapterCheckPrompt,
  createChapterRevisionRef,
  normalizeStrictChapterCheckInput,
  normalizeStrictChapterCheckTarget,
  parseStrictChapterCheckOutput,
} from './review-core.js'
import { parseCsv } from './project-format.js'
import { detectAiTone } from './analytics-core.js'
import { getDetectorSettings } from './style-core.js'

function cleanOutput(textValue) {
  return String(textValue ?? '').replace(/^\s*```(?:json|markdown|md|text)?\s*\n?/i, '').replace(/\n?\s*```\s*$/i, '').trim()
}

function extractJson(textValue) {
  const raw = String(textValue ?? '').trim()
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  try { return JSON.parse(stripped) } catch {}
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) { try { return JSON.parse(raw.slice(start, end + 1)) } catch {} }
  return null
}

function timestampId(prefix) {
  return `${prefix}_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomUUID().slice(0, 6)}`
}

async function preferencesText(workspace, projectRef) {
  try {
    const active = await getActiveSkillsForProject(workspace, projectRef)
    const parts = []
    if (active.defaultSkill) parts.push(`# 默认创作偏好\n${active.defaultSkill.content}`)
    for (const skill of active.specialSkills) parts.push(`# 作品专项 Skill ${skill.name}\n${skill.content}`)
    return parts.join('\n\n')
  } catch { return '' }
}

async function getStyleGuideText(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => (await session.read('04_state/style_guide.md')) || '')
}

// ---------------------------------------------------------------------------
// P2-5 strict chapter check: fixed immutable revision + author-selected entity.

const STRICT_TABLE_START = '<!-- novel:managed-table:start -->'
const STRICT_TABLE_END = '<!-- novel:managed-table:end -->'

function hashStrictText(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex')
}

function managedStrictTable(textValue) {
  const text = String(textValue ?? '')
  const start = text.indexOf(STRICT_TABLE_START)
  if (start < 0) return text
  const end = text.indexOf(STRICT_TABLE_END, start + STRICT_TABLE_START.length)
  if (end < 0) return text
  return text.slice(start + STRICT_TABLE_START.length, end)
}

function parseStrictStates(textValue) {
  const parsed = parseMarkdownTable(managedStrictTable(textValue))
  if (!parsed.headers.includes('character')) return []
  return parsed.rows
    .map(row => Object.fromEntries(CHARACTER_STATE_HEADERS.map(header => [header, row[header] || ''])))
    .filter(row => row.character || row['姓名'])
}

function strictTargetIdentity(target) {
  if (target.kind === 'character_state' || target.kind === 'relationship') return target.character_id
  if (target.kind === 'item_owner') return target.item_id
  return target.rules.map(rule => rule.section).join(',')
}

async function readStrictCheckTarget(session, targetInput) {
  const target = normalizeStrictChapterCheckTarget(targetInput)
  if (target.kind === 'character_state' || target.kind === 'relationship') {
    const states = parseStrictStates((await session.read('04_state/characters_state.md')) || '')
    const row = states.find(item => item.character === target.character_id)
    if (!row) throw new LibraryError('target-not-found', `找不到角色状态：${target.character_id}`)
    if (target.kind === 'character_state') {
      const value = row[target.field_header] || ''
      const snapshot = {
        kind: target.kind, character_id: target.character_id, character_name: row['姓名'] || '',
        field: target.field, field_header: target.field_header, value,
      }
      return { target, snapshot, version: hashStrictText(JSON.stringify(snapshot)) }
    }
    let otherName = ''
    if (target.other_character_id) {
      const other = (await listCharacters(session)).find(item => item.id === target.other_character_id)
      if (!other) throw new LibraryError('target-not-found', `找不到关系对象角色：${target.other_character_id}`)
      otherName = other.name
    }
    const snapshot = {
      kind: target.kind, character_id: target.character_id, character_name: row['姓名'] || '',
      other_character_id: target.other_character_id || '', other_character_name: otherName,
      field: target.field, field_header: target.field_header, value: row[target.field_header] || '',
    }
    return { target, snapshot, version: hashStrictText(JSON.stringify(snapshot)) }
  }
  if (target.kind === 'item_owner') {
    const csv = ensureCsvColumns((await session.read('04_state/memory/items.csv')) || '', ITEM_HEADERS)
    const row = csv.rows.find(item => item.id === target.item_id)
    if (!row) throw new LibraryError('target-not-found', `找不到重要物品：${target.item_id}`)
    const characters = await listCharacters(session)
    const from = characters.find(item => item.id === target.from_character_id)
    const to = characters.find(item => item.id === target.to_character_id)
    if (!from || !to) throw new LibraryError('target-not-found', '找不到物品转交的起始或目标角色。')
    const owner = String(row.owner || '')
    if (owner !== from.id && owner !== from.name) {
      throw new LibraryError('item-owner-mismatch', `物品当前持有人“${owner || '空'}”与固定转交起点“${from.name}”不一致。`)
    }
    const snapshot = {
      kind: target.kind, item_id: target.item_id, item: row.item || '',
      from_character_id: from.id, from_character_name: from.name,
      to_character_id: to.id, to_character_name: to.name,
      current_owner: owner, location: row.location || '', status: row.status || '',
    }
    return { target, snapshot, version: hashStrictText(JSON.stringify(snapshot)) }
  }
  const world = parseWorld((await session.read('01_world.md')) || '')
  const versions = {}
  const rules = target.rules.map(rule => {
    const section = world.sections.find(item => item.title === rule.section)
    if (!section) throw new LibraryError('target-not-found', `找不到世界规则：${rule.section}`)
    const snapshot = { section: section.title, content: section.content || '', locked: section.locked === true }
    versions[rule.section] = hashStrictText(JSON.stringify(snapshot))
    return snapshot
  })
  return { target, snapshot: { kind: 'world_rules', rules }, version: hashStrictText(JSON.stringify(rules)), versions }
}

/** Read the current snapshot/version of an author-selected strict-check target. */
export async function getStrictChapterCheckTarget(workspace, projectRef, targetInput = {}) {
  return withProjectRead(workspace, projectRef, async session => readStrictCheckTarget(session, targetInput))
}

function strictCheckToMarkdown(report) {
  const lines = [
    `# 严格章节检查：${report.chapterId} · ${report.source.version}`,
    '',
    `- 生成：${report.createdAt}`,
    `- 修订：${report.source.revision_id}（sha256 ${report.source.content_hash}）`,
    `- 目标：${report.target.kind}｜${strictTargetIdentity(report.target)}`,
    `- 结论：${report.valid ? '契约有效' : '模型输出未通过契约校验，未采纳任何建议'}`,
    '',
    '## 问题',
  ]
  if (report.issues.length === 0) lines.push('- 无')
  else for (const issue of report.issues) lines.push(`- ${issue}`)
  lines.push('', '## 建议')
  if (!report.suggestion) {
    lines.push('- 无可靠建议（null）')
  } else {
    lines.push(`- 状态值：${report.suggestion.value}`)
    lines.push(`- Unicode 码点位置：${report.suggestion.start}`)
    lines.push(`- 原样引文：“${report.suggestion.quote}”`)
    lines.push(`- 系统填写：${report.suggestion.chapter_id} / ${report.suggestion.revision_id} / ${report.suggestion.version} / ${report.suggestion.target_kind}:${report.suggestion.target_id}`)
  }
  if (report.errors?.length) lines.push('', '## 校验错误', ...report.errors.map(error => `- ${error}`))
  return `${lines.join('\n')}\n`
}

/**
 * Strict chapter check: immutable revision + author-selected entity snapshot.
 * Model output is limited to issues + suggestion; identity/version fields are
 * filled by this server function. Reports are stored under 06_review/ only.
 */
export async function runStrictChapterCheck(workspace, projectRef, input = {}) {
  const normalized = normalizeStrictChapterCheckInput(input)
  const chapterId = normalized.source.chapter_id
  const draft = await getChapterDraft(workspace, projectRef, chapterId, normalized.source.version)
  const actualSource = createChapterRevisionRef({ chapterId, version: draft.version, content: draft.content })
  if (normalized.source.content_hash !== actualSource.content_hash) {
    throw new LibraryError('stale-revision', `章修订内容哈希不一致：输入 ${normalized.source.content_hash}，当前 ${actualSource.content_hash}`)
  }
  if (normalized.source.revision_id !== actualSource.revision_id) {
    throw new LibraryError('stale-revision', `章修订 ID 不一致：输入 ${normalized.source.revision_id}，当前 ${actualSource.revision_id}`)
  }
  const targetInfo = await getStrictChapterCheckTarget(workspace, projectRef, normalized.target)
  if (normalized.target.kind === 'world_rules') {
    for (const rule of normalized.target.rules) {
      const current = targetInfo.versions?.[rule.section]
      if (rule.expected_version !== current) {
        const error = new LibraryError('expected-version-mismatch', `世界规则“${rule.section}”版本已变化：输入 ${rule.expected_version}，当前 ${current}`)
        error.details = { section: rule.section, expected_version: rule.expected_version, current_version: current }
        throw error
      }
    }
  } else if (normalized.expected_version !== targetInfo.version) {
    const error = new LibraryError('expected-version-mismatch', `目标实体版本已变化：输入 ${normalized.expected_version}，当前 ${targetInfo.version}`)
    error.details = { expected_version: normalized.expected_version, current_version: targetInfo.version }
    throw error
  }
  const user = buildStrictChapterCheckPrompt({
    source: actualSource, target: normalized.target, snapshot: targetInfo.snapshot, content: draft.content,
  })
  const config = { ...ROLE_CONFIGS.reviewer, system: STRICT_CHAPTER_CHECK_SYSTEM_PROMPT, maxTokens: 3000 }
  const result = await invokeStructuredModel(input.invoke, {
    role: 'reviewer', system: config.system, user, temperature: config.temperature,
    reasoning: config.reasoning, reasoningEffort: config.reasoningEffort, maxTokens: config.maxTokens,
    signal: input.signal,
  }, {
    parse: text => parseStrictChapterCheckOutput(text, { content: draft.content }),
  })
  const parsed = isRecord(result.parsed) ? result.parsed : { valid: false, errors: ['模型输出缺少结构化校验结果。'], issues: [], suggestion: null }
  const valid = result.valid === true && parsed.valid === true
  const project = await getProject(workspace, projectRef)
  const id = timestampId('strict')
  const createdAt = new Date().toISOString()
  const targetVersion = normalized.target.kind === 'world_rules' ? targetInfo.versions : targetInfo.version
  const suggestion = valid && parsed.suggestion ? {
    ...parsed.suggestion,
    chapter_id: actualSource.chapter_id,
    revision_id: actualSource.revision_id,
    version: actualSource.version,
    content_hash: actualSource.content_hash,
    target_kind: normalized.target.kind,
    target_id: strictTargetIdentity(normalized.target),
    field: normalized.target.field || '',
    target_version: targetVersion,
  } : null
  const report = {
    formatVersion: 1, id, type: 'strict-chapter-check', projectId: project.id,
    chapterId, createdAt, source: actualSource, target: normalized.target,
    expected_version: normalized.target.kind === 'world_rules'
      ? Object.fromEntries(normalized.target.rules.map(rule => [rule.section, rule.expected_version]))
      : normalized.expected_version,
    current_version: targetVersion, valid, errors: valid ? [] : (parsed.errors || []),
    issues: valid ? parsed.issues : [], suggestion,
    attempts: result.attempts || [], model: result.meta || {}, status: 'report-only',
  }
  const rel = `06_review/${chapterId}/strict-${id}.json`
  const mdRel = `06_review/${chapterId}/strict-${id}.md`
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(rel, JSON.stringify(report, null, 2) + '\n')
    await session.write(mdRel, strictCheckToMarkdown(report))
  }, { kind: 'strict-chapter-check-report' })
  return { ...report, reportPath: rel, markdownPath: mdRel }
}

/**
 * Intelligent review center: review one saved immutable version, store report
 * under 06_review/ch_NNN/. Does not change chapter status or drafts.
 */
export async function runChapterReview(workspace, projectRef, input = {}) {
  const chapterId = String(input.chapter || '')
  if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', '章节 ID 无效。')
  const outline = await getOutline(workspace, projectRef)
  const chapter = outline.chapters.find(item => item.id === chapterId)
  if (!chapter) throw new LibraryError('chapter-not-found', `找不到章节：${chapterId}`)
  const draft = await getChapterDraft(workspace, projectRef, chapterId, input.version || '')
  const memory = await getMemory(workspace, projectRef)
  const prefs = await preferencesText(workspace, projectRef)
  const styleGuide = await getStyleGuideText(workspace, projectRef)
  const project = await getProject(workspace, projectRef)
  const detectorSettings = await getDetectorSettings(workspace, projectRef).catch(() => ({}))
  const detectorOptions = { ...detectorSettings, genre: project.genre || detectorSettings.genre || '' }
  const localDetection = detectAiTone(draft.content, detectorOptions)
  const summaries = (memory.chapterSummaries || []).slice(-2).map(row => `${row.chapter}：${row.summary}`).join('\n')
  const baseUser = buildReviewerUserPrompt({
    draft: draft.content, chapterPlan: chapter.plan || {}, preferences: prefs, memorySummary: summaries,
    localDetection, mode: input.mode === 'refined' ? 'refined' : 'standard', genre: project.genre || '',
  })
  let user = baseUser
  let modelResult = null
  let review = null
  const attempts = []
  // Invalid structured output gets one corrective retry. Transport-level empty
  // and truncation retry is handled by model-bridge; cancellation never retries.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    modelResult = await invokeRoleModel(input.invoke, 'reviewer', user, input.signal)
    const text = cleanOutput(modelResult.text)
    review = parseReviewerOutput(text, { chapterId, draft: draft.content })
    attempts.push({ attempt, valid: review.valid, errors: review.errors })
    if (review.valid || attempt >= 2 || input.signal?.aborted) break
    user = `${baseUser}\n\n## 系统校验反馈（上一次审稿 JSON 无效，最多再试一次）\n${review.errors.join('；')}\n请重新输出完整合法的 JSON，保留六项 rubric 与 evidence，不要 Markdown 围栏。`
  }
  review = annotateReviewAnchors(review, { text: draft.content, chapterId })
  const gate = computeQualityGate({ text: draft.content, review, chapterPlan: chapter.plan || {}, memory, styleGuide, characters: [], detectorOptions })
  const id = timestampId('review')
  const createdAt = new Date().toISOString()
  const report = {
    formatVersion: 3, id, type: 'chapter-review', projectId: project.id,
    contentRev: analyzeTextBlocks(draft.content).content_rev,
    chapterId, chapterTitle: chapter.title, version: draft.version, draftFile: `05_drafts/${chapterId}/${draft.version}.md`,
    createdAt, review, gate, localDetection: gate.localDetection || localDetection, reviewAttempts: attempts,
    model: modelResult.meta || {}, status: 'report-only',
  }
  const rel = `06_review/${chapterId}/${id}.json`
  const mdRel = `06_review/${chapterId}/${id}.md`
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(rel, JSON.stringify(report, null, 2) + '\n')
    await session.write(mdRel, `# 审稿报告：${chapterId} ${chapter.title} · ${draft.version}\n\n> 生成于 ${createdAt}；仅报告，不修改正文或状态。\n\n${renderReviewMarkdown(review, gate)}`)
  }, { kind: 'chapter-review-report' })
  return { id, chapterId, version: draft.version, review, gate, reportPath: rel, markdownPath: mdRel, createdAt, model: modelResult.meta || {} }
}

function validateAudit(parsed) {
  if (!isRecord(parsed) || !Array.isArray(parsed.issues)) return false
  return parsed.issues.every(issue => isRecord(issue) && typeof issue.quote === 'string' && issue.quote.trim() !== '' && typeof issue.why === 'string' && issue.why.trim() !== '' && ['blocker', 'high', 'medium', 'low'].includes(issue.severity))
}

function auditToMarkdown(report) {
  const lines = ['# 连续性审计报告', '', `- 范围：${report.range.from}–${report.range.to}（${report.range.chapterIds.join(', ')}）`, `- 生成：${report.createdAt}`, `- 结论：${report.valid ? '有效报告' : '模型输出格式无效，仅保留原文供人工检查'}`, '']
  if (report.summary) lines.push('## 总览', report.summary, '')
  lines.push('## 矛盾与遗漏（按严重度）')
  for (const issue of report.issues || []) lines.push(`- [${issue.severity}] ${issue.chapter || ''}｜${issue.type || issue.dimension || ''}：${issue.why}${issue.quote ? `\n  - 原文：“${issue.quote}”` : ''}${issue.conflictWith ? `\n  - 冲突对象：${issue.conflictWith}` : ''}${issue.suggestion ? `\n  - 建议：${issue.suggestion}` : ''}`)
  for (const omission of report.omissions || []) lines.push(`- [遗漏] ${omission.item || ''}：${omission.expected || ''} / 实际：${omission.actual || ''}${omission.suggestion ? ` → ${omission.suggestion}` : ''}`)
  if (report.deterministic?.foreshadowingWarnings?.length) lines.push('', '## 脚本伏笔提醒', ...report.deterministic.foreshadowingWarnings.map(warning => `- ${warning.message}`))
  if (!report.valid && report.raw) lines.push('', '## 原始输出', report.raw)
  return `${lines.join('\n')}\n`
}

/**
 * Every-10-chapters continuity audit over accepted versions ending at the
 * requested accepted chapter (default: latest accepted). Uses accepted text
 * only, so unaccepted drafts can never become continuity canon.
 */
export async function runContinuityAudit(workspace, projectRef, input = {}) {
  const outline = await getOutline(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef)
  const project = await getProject(workspace, projectRef)
  const accepted = outline.chapters.filter(ch => acceptedVersionOf(ch)).sort((a, b) => chapterNumber(a.id) - chapterNumber(b.id))
  if (accepted.length === 0) throw new LibraryError('no-accepted-chapters', '还没有作者验收的定稿章节，不能进行连续性审计。')
  let endIndex = accepted.length - 1
  if (input.upToChapter) {
    endIndex = accepted.findIndex(ch => ch.id === input.upToChapter)
    if (endIndex < 0) throw new LibraryError('accepted-chapter-required', `指定章节 ${input.upToChapter} 尚未验收定稿。`)
  }
  const windowChapters = accepted.slice(Math.max(0, endIndex - 9), endIndex + 1)
  const prepared = []
  for (const chapter of windowChapters) {
    const version = acceptedVersionOf(chapter)
    const draft = await getChapterDraft(workspace, projectRef, chapter.id, version)
    prepared.push({ id: chapter.id, title: chapter.title, status: chapter.status, acceptedVersion: version, text: draft.content })
  }
  const stateText = await withProjectRead(workspace, projectRef, async session => {
    const states = (await session.read('04_state/characters_state.md')) || ''
    const timeline = (await session.read('04_state/timeline.md')) || ''
    return { states, timeline }
  })
  const world = await withProjectRead(workspace, projectRef, async session => (await session.read('01_world.md')) || '')
  const foreshadowText = `| id | 标题 | 内容 | 埋设章 | 计划回收章 | 实际回收章 | 状态 | 重要程度 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${(memory.foreshadowing || []).map(row => `| ${row.id} | ${row['标题']} | ${row['内容']} | ${row['埋设章']} | ${row['计划回收章']} | ${row['实际回收章']} | ${row['状态']} | ${row['重要程度']} |`).join('\n')}`
  const range = { from: windowChapters[0].id, to: windowChapters[windowChapters.length - 1].id, chapterIds: windowChapters.map(ch => ch.id) }
  const user = [
    '# 连续性审计任务', '',
    '输入是最近至多 10 章的已验收正文、人物当前状态账本、时间线、伏笔台账和世界观设定。',
    '只报告矛盾与遗漏，不评价文笔，不提润色建议。每条问题必须引用原文（quote），并指出与哪一章、哪条设定、哪条时间线或哪条伏笔冲突（conflictWith）。不得编造原文。',
    '输出一个 JSON 对象：',
    '{"issues":[{"severity":"high","type":"时间/地点/伤势/知情/物品/关系/伏笔/硬性设定","chapter":"ch_004","quote":"原文引用","conflictWith":"ch_002 或 角色伤势记录","why":"具体矛盾","suggestion":"建议核对/修改方向"}],"omissions":[{"item":"遗漏项","expected":"应有内容","actual":"实际情况","suggestion":"建议"}],"summary":"范围总览"}',
    '', '## 世界观硬性规则与设定', world,
    '', '## 人物当前状态账本（04_state/characters_state.md）', stateText.states,
    '', '## 时间线（04_state/timeline.md）', stateText.timeline,
    '', '## 伏笔台账（04_state/foreshadowing.csv）', foreshadowText,
    '', '## 最近已验收章节正文',
    ...prepared.flatMap(ch => [`\n### ${ch.id} ${ch.title}（验收版本 ${ch.acceptedVersion}）\n`, ch.text]),
  ].join('\n')
  const modelResult = await invokeRoleModel(input.invoke, 'continuity', user, input.signal)
  const raw = cleanOutput(modelResult.text)
  const parsed = extractJson(raw)
  const valid = validateAudit(parsed)
  const createdAt = new Date().toISOString()
  const id = timestampId('audit')
  const deterministicWarnings = foreshadowWarnings(memory.foreshadowing || [], memory.currentChapter || chapterNumber(range.to))
  const report = {
    formatVersion: 1, id, type: 'continuity-audit', projectId: project.id, createdAt, range,
    valid, issues: valid ? parsed.issues : [], omissions: valid ? (Array.isArray(parsed.omissions) ? parsed.omissions : []) : [],
    summary: valid && typeof parsed.summary === 'string' ? parsed.summary : '', raw: valid ? undefined : raw,
    deterministic: { foreshadowingWarnings: deterministicWarnings }, model: modelResult.meta || {},
  }
  const base = `06_review/audits/continuity-${range.from}-${range.to}-${id}`
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(`${base}.json`, JSON.stringify(report, null, 2) + '\n')
    await session.write(`${base}.md`, auditToMarkdown(report))
  }, { kind: 'continuity-audit-report' })
  return { ...report, reportPath: `${base}.json`, markdownPath: `${base}.md` }
}

/** Compute whether a ten-chapter audit is due and list existing reports. */
export async function getAuditStatus(workspace, projectRef) {
  const outline = await getOutline(workspace, projectRef)
  const accepted = outline.chapters.filter(ch => acceptedVersionOf(ch)).map(ch => chapterNumber(ch.id)).sort((a, b) => a - b)
  const latest = accepted[accepted.length - 1] || 0
  const reports = await listReviewReports(workspace, projectRef)
  const audits = reports.filter(report => report.type === 'continuity-audit')
  const maxAudited = audits.reduce((max, report) => {
    const value = chapterNumber(report.range?.to || '')
    return Math.max(max, value)
  }, 0)
  const nextDue = latest > 0 ? Math.floor(maxAudited / 10) * 10 + 10 : 0
  return {
    acceptedCount: accepted.length, latestAccepted: latest, lastAuditedTo: maxAudited, nextDueAt: nextDue,
    due: latest >= nextDue && nextDue > 0 && latest > maxAudited,
    note: '长期连载每 10 章验收后进行连续性审计；可随时对最近至多 10 个已验收章节手动补跑。',
  }
}

/**
 * Volume-end reconciliation: compare the approved volume outline to accepted
 * chapter actuals + formal summaries. Output is a report, never canon.
 */
export async function runVolumeReconciliation(workspace, projectRef, input = {}) {
  const outline = await getOutline(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef)
  const project = await getProject(workspace, projectRef)
  let volume = outline.volumes.find(item => item.id === input.volumeId)
  if (!volume) {
    if (input.volumeId) throw new LibraryError('volume-not-found', `找不到卷：${input.volumeId}`)
    volume = outline.volumes[outline.volumes.length - 1]
  }
  if (!volume) throw new LibraryError('volume-required', '还没有分卷大纲，无法进行卷末对账。')
  const chapters = outline.chapters.filter(chapter => {
    if (chapter.volume) return chapter.volume === volume.id
    const n = chapterNumber(chapter.id)
    return n >= volume.start_chapter && n <= volume.end_chapter
  })
  const accepted = []
  for (const chapter of chapters) {
    const version = acceptedVersionOf(chapter)
    if (!version) continue
    const draft = await getChapterDraft(workspace, projectRef, chapter.id, version)
    const summary = (memory.chapterSummaries || []).find(row => row.chapter === chapter.id)
    accepted.push({ id: chapter.id, title: chapter.title, version, actualWords: draft.words, summary: summary?.summary || '', events: summary?.events || '', openConflicts: summary?.open_conflicts || '', endingExcerpt: draft.content.slice(-400) })
  }
  if (accepted.length === 0) throw new LibraryError('no-accepted-chapters', '本卷还没有已验收章节，无法对账。')
  const unresolved = (memory.foreshadowing || []).filter(row => row['状态'] !== '已回收' && row['状态'] !== '已废弃')
  const user = [
    '# 卷末对账任务', '',
    '请对照作者确认的卷纲与实际已验收章节，输出结构化 Markdown《卷末对账表》。不写新正文，不改正式文件。',
    '必须包括：1) 计划 vs 实际对照表（本卷目标、阻力升级、关键转折、卷末钩子、情绪曲线，逐项列出计划/实际/偏差）；2) 已发生的重要事件与人物变化；3) 未解决冲突与未收伏笔（标注编号与计划回收章）；4) 偏离卷纲的事项及处理建议；5) 下一卷衔接风险。每条判断尽量引用章节摘要或结尾原文。',
    '', `## 作品：《${project.title}》`, '', '## 卷纲', `### ${volume.id} ${volume.title}`, JSON.stringify({ start_chapter: volume.start_chapter, end_chapter: volume.end_chapter, goal: volume.goal, conflictEscalation: volume.conflictEscalation, turningPoints: volume.turningPoints, newForeshadowing: volume.newForeshadowing, emotionalCurve: volume.emotionalCurve, volumeEnd: volume.volumeEnd }, null, 2),
    '', '## 实际已验收章节（含正式摘要与结尾摘录）', ...accepted.flatMap(ch => [`\n### ${ch.id} ${ch.title}（验收版本 ${ch.version}，${ch.actualWords} 字）`, `摘要：${ch.summary || '（无正式摘要）'}`, `事件：${ch.events || '（未记录）'}`, `未解决冲突：${ch.openConflicts || '（未记录）'}`, `结尾摘录：${ch.endingExcerpt}`]),
    '', '## 当前未收伏笔', ...(unresolved.length ? unresolved.map(row => `- ${row.id} ${row['标题']}｜状态 ${row['状态']}｜计划 ${row['计划回收章']}｜${row['内容']}`) : ['（无）']),
  ].join('\n')
  const modelResult = await invokeRoleModel(input.invoke, 'planner', user, input.signal)
  const markdown = cleanOutput(modelResult.text)
  const createdAt = new Date().toISOString()
  const id = timestampId('recon')
  const base = `06_review/reconciliations/volume-${volume.id}-${id}`
  const report = { formatVersion: 1, id, type: 'volume-reconciliation', projectId: project.id, volumeId: volume.id, volumeTitle: volume.title, range: { chapterIds: accepted.map(ch => ch.id) }, createdAt, markdown, model: modelResult.meta || {}, status: 'report-only' }
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(`${base}.json`, JSON.stringify(report, null, 2) + '\n')
    await session.write(`${base}.md`, `# 卷末对账：${volume.id} ${volume.title}\n\n> 生成于 ${createdAt}；仅报告，不修改正文或卷纲。\n\n${markdown}\n`)
  }, { kind: 'volume-reconciliation-report' })
  return { ...report, reportPath: `${base}.json`, markdownPath: `${base}.md` }
}

/**
 * Pre-ending foreshadowing check. Deterministic checklist always works;
 * optional AI recovery plan only suggests, never edits canon.
 */
export async function runEndingForeshadowCheck(workspace, projectRef, input = {}) {
  const project = await getProject(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  const rows = memory.foreshadowing || []
  const warnings = foreshadowWarnings(rows, memory.currentChapter || 0)
  const active = rows.filter(row => !['已回收', '已废弃'].includes(row['状态'])).map(row => ({
    ...row, warnings: warnings.filter(warning => warning.id === row.id),
    overdue: warnings.some(warning => warning.id === row.id && warning.code === 'overdue'),
  })).sort((a, b) => Number(b.overdue) - Number(a.overdue) || String(b['重要程度'] || '').localeCompare(String(a['重要程度'] || '')))
  const recovered = rows.filter(row => row['状态'] === '已回收').length
  const abandoned = rows.filter(row => row['状态'] === '已废弃').length
  let aiPlan = ''
  let model = {}
  let invoked = false
  if (input.withAi === true) {
    const chapterTexts = []
    for (const chapter of outline.chapters) {
      const version = acceptedVersionOf(chapter)
      if (!version) continue
      const summary = (memory.chapterSummaries || []).find(row => row.chapter === chapter.id)
      chapterTexts.push(`${chapter.id} ${chapter.title}（${version}）：${summary?.summary || ''}；未解：${summary?.open_conflicts || ''}`)
    }
    const user = [
      '# 结局前伏笔检查与回收建议', '',
      '请只为未收伏笔提出可执行的回收安排建议（在哪类章节/场景回收、由谁完成、需要什么铺垫、可能风险、若决定废弃需作者确认什么）。这是提案，不得改写正式剧情或直接把伏笔标为已回收。',
      '', `## 作品：《${project.title}》`, '', '## 当前已验收章节摘要', chapterTexts.join('\n') || '（尚无已验收摘要）',
      '', '## 未收伏笔（脚本统计）', ...active.map(row => `- ${row.id} ${row['标题'] || ''}｜状态 ${row['状态']}｜埋设 ${row['埋设章']}｜计划 ${row['计划回收章']}｜重要度 ${row['重要程度']}｜${row['内容']}${row.overdue ? '｜已过期' : ''}`),
      '', '## 脚本警告', ...warnings.map(warning => `- ${warning.message}`),
    ].join('\n')
    const modelResult = await invokeRoleModel(input.invoke, 'planner', user, input.signal)
    aiPlan = cleanOutput(modelResult.text)
    model = modelResult.meta || {}
    invoked = true
  }
  const createdAt = new Date().toISOString()
  const id = timestampId('ending')
  const report = {
    formatVersion: 1, id, type: 'ending-foreshadow-check', projectId: project.id, createdAt,
    counts: { total: rows.length, active: active.length, recovered, abandoned, overdue: active.filter(row => row.overdue).length },
    active, warnings, aiPlan, aiRequested: invoked, model, status: 'report-only',
  }
  const base = `06_review/ending/foreshadow-check-${id}`
  const md = [
    '# 结局前伏笔检查报告', '', `- 生成于 ${createdAt}`, `- 总数 ${rows.length}｜未收 ${active.length}｜已回收 ${recovered}｜已废弃 ${abandoned}｜过期 ${report.counts.overdue}`, '',
    '## 未收伏笔（按紧急程度）', ...active.map(row => `- ${row.overdue ? '⚠ ' : ''}${row.id} ${row['标题'] || ''}｜${row['状态']}｜计划回收 ${row['计划回收章'] || '未定'}｜${row['内容']}${row.warnings.length ? `\n  - ${row.warnings.map(w => w.message).join('\n  - ')}` : ''}`),
    '', '## 脚本警告', ...(warnings.length ? warnings.map(warning => `- ${warning.message}`) : ['（无）']),
    ...(aiPlan ? ['', '## AI 回收建议（作者审阅前不是正典）', aiPlan] : []),
  ].join('\n') + '\n'
  await withProjectTransaction(workspace, projectRef, async session => {
    await session.write(`${base}.json`, JSON.stringify(report, null, 2) + '\n')
    await session.write(`${base}.md`, md)
  }, { kind: 'ending-foreshadow-report' })
  return { ...report, reportPath: `${base}.json`, markdownPath: `${base}.md` }
}

async function walkReviewFiles(session, rel = '06_review', depth = 0) {
  if (depth > 3) return []
  const out = []
  for (const entry of await session.list(rel)) {
    const child = `${rel}/${entry.name}`
    if (entry.isDirectory) out.push(...await walkReviewFiles(session, child, depth + 1))
    else if (entry.isFile && entry.name.endsWith('.json')) out.push(child)
  }
  return out
}

export async function listReviewReports(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const out = []
    for (const file of await walkReviewFiles(session, '06_review')) {
      try {
        const report = JSON.parse((await session.read(file)) || '')
        if (!isRecord(report)) continue
        out.push({
          id: report.id || file, type: report.type || 'report', path: file, createdAt: report.createdAt || report.generatedAt || '',
          chapterId: report.chapterId || '', version: report.version || '', volumeId: report.volumeId || '',
          range: report.range || null, valid: report.valid !== false, verdict: report.gate?.verdict || '',
          score: report.gate?.score ?? null, summary: report.summary || (typeof report.markdown === 'string' ? report.markdown.split('\n').find(line => line.trim() !== '') || '' : ''),
          counts: report.counts || null, markdownPath: file.replace(/\.json$/, '.md'),
        })
      } catch {}
    }
    return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  })
}
