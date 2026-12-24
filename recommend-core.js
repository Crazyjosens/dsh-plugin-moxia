/**
 * Local material recommendation and writing-context assembly for a project.
 * No model call is made here. Recommendations combine genre/scope, chapter
 * outline terms, tag/field overlap, rating, use count, per-project cooldown
 * and prior-use repetition. Context assembly records every consulted source.
 */
import { LibraryError, isRecord } from './core.js'
import { tokenizeChinese } from './search-core.js'
import { readStoreSnapshot } from './transaction-store.js'
import { getProject, withProjectRead } from './project-store.js'
import { acceptedVersionOf, getOutline, getChapterDraft } from './project-outline.js'
import { getMemory } from './project-memory.js'
import { getActiveSkillsForProject } from './skill-store.js'
import { parseMarkdownSections } from './project-format.js'
import { CHAPTER_SECTION_DEFS } from './project-outline.js'
import { commitFileChangesLocked, recoverTransactionsLocked } from './transaction-store.js'
import { withWorkspaceLock } from './workspace-lock.js'

function chapterNo(value) {
  const match = String(value ?? '').match(/\d+/)
  return match ? Number(match[0]) : 0
}

function includesGenre(scope, genre) {
  const a = String(scope || '').trim().toLowerCase()
  const b = String(genre || '').trim().toLowerCase()
  if (!a || a === '通用' || !b) return false
  return a === b || a.includes(b) || b.includes(a)
}

function tokens(textValue) {
  return new Set(tokenizeChinese(textValue).filter(token => token.length >= 1))
}

function overlapCount(fieldText, queryTokens) {
  let count = 0
  for (const token of tokens(fieldText)) if (queryTokens.has(token)) count += token.length >= 2 ? 2 : 0.25
  return count
}

function cardFieldText(card) {
  return [
    card.title, (card.tags || []).join(' '), card.type, card.scope,
    card.breakdown?.goal, card.breakdown?.obstacle, card.breakdown?.cost,
    card.breakdown?.informationGap, card.breakdown?.emotionalBeat, card.breakdown?.technique,
    card.variation, card.excerpt, card.source?.title, card.source?.location,
  ].filter(Boolean).join('\n')
}

function buildQueryText(project, chapter, chapterPlan, memory, input) {
  const parts = [input.query || '', input.emotion || '', project.genre || '', project.title || '', project.intro || '']
  if (chapterPlan) {
    for (const def of CHAPTER_SECTION_DEFS) parts.push(chapterPlan[def.key] || '')
    parts.push(chapterPlan.title || '', chapterPlan.volume || '')
  }
  if (input.characters) parts.push(Array.isArray(input.characters) ? input.characters.join(' ') : String(input.characters))
  for (const summary of memory.chapterSummaries || []) {
    if (summary.chapter === input.chapter || summary.chapter === chapter?.id) parts.push(summary.summary || '', summary.events || '', summary.open_conflicts || '')
  }
  return parts.filter(Boolean).join('\n')
}

function cardPosition(card, chapter, project) {
  const hay = `${card.title || ''} ${card.type || ''} ${(card.tags || []).join(' ')}`
  if (/(钩子|悬念|章末|结尾|转折)/.test(hay)) return `章末钩子 / 转折（${chapter?.title || '当前章'}）`
  if (/(人物|动机|关系|情绪|心理|性格|感情)/.test(hay)) return `人物互动或关系变化段落（${chapter?.title || '当前章'}）`
  if (/(伏笔|铺垫|信息差|揭示)/.test(hay)) return `信息揭示或伏笔安排（${chapter?.title || '当前章'}）`
  return `本章核心冲突或场景推进（${chapter?.title || project.title}）`
}

/**
 * Deterministic local recommendations with human-readable reasons, risks,
 * transferable method and an originality suggestion.
 */
export async function recommendCards(workspace, projectRef, input = {}) {
  const project = await getProject(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  if (input.chapter && !outline.chapters.some(chapter => chapter.id === input.chapter)) throw new LibraryError('chapter-not-found', `找不到章节：${input.chapter}`)
  const chapter = input.chapter ? outline.chapters.find(item => item.id === input.chapter) : outline.chapters[outline.chapters.length - 1] || null
  const chapterPlan = chapter ? chapter.plan : null
  const memory = await getMemory(workspace, projectRef)
  const snapshot = await readStoreSnapshot(workspace)
  const cards = snapshot.library.cards.filter(card => !card.deletedAt && !card.archivedAt)
  const cooldown = Number.isInteger(input.cooldown) ? Math.max(0, Math.min(50, input.cooldown)) : 5
  const includeRecent = input.includeRecent === true
  const allowOtherGenre = input.allowOtherGenre === true
  const currentNo = chapterNo(chapter?.id || '')
  const queryText = buildQueryText(project, chapter, chapterPlan, memory, input)
  const queryTokens = tokens(queryText)
  const genre = project.genre || ''
  const recommendations = []
  let excludedRecent = 0
  let excludedGenre = 0
  let skippedByProject = 0
  for (const card of cards) {
    const reasons = []
    const risks = []
    const scoped = includesGenre(card.scope, genre)
    let score = 0
    if (!card.scope || card.scope === '通用') { score += 5; reasons.push('通用素材，不限题材') }
    else if (scoped) { score += 12; reasons.push(`适用题材匹配：${card.scope}`) }
    else if (genre && allowOtherGenre) { score -= 12; risks.push(`适用题材（${card.scope}）与本作（${genre}）不同，已明确允许跨题材参考`) }
    else { excludedGenre += 1; continue }

    // Per-project cooldown and repetition. Legacy entries without projectId are
    // treated as this project's chapter-numbered history for compatibility.
    const logs = Array.isArray(card.usageLog) ? card.usageLog : []
    const projectLogs = logs.filter(entry => !entry.projectId || entry.projectId === project.id)
    let recent = false
    let usedHere = 0
    for (const entry of projectLogs) {
      const entryProject = entry.projectId
      if (entryProject && entryProject !== project.id) continue
      usedHere += 1
      if (entry.chapterId && chapter && entry.chapterId === chapter.id) recent = true
      const n = chapterNo(entry.chapterId || entry.label)
      if (cooldown > 0 && currentNo > 0 && n > 0 && currentNo - n >= 0 && currentNo - n < cooldown) recent = true
      if (entry.label === `第${currentNo}章`) recent = true
    }
    if (recent && !includeRecent) { excludedRecent += 1; continue }
    if (recent) { score -= 20; risks.push(`最近 ${cooldown} 章内（或本章）已使用过，重复风险较高`) }
    if (usedHere > 0) { score -= Math.min(6, usedHere * 1.5); risks.push(`在本作已有 ${usedHere} 次使用记录，需避免重复桥段`) }

    const titleHits = overlapCount(card.title, queryTokens)
    const tagHits = overlapCount((card.tags || []).join(' '), queryTokens)
    const bodyHits = overlapCount(cardFieldText(card), queryTokens)
    const lexical = Math.min(14, titleHits * 1.8 + tagHits * 1.3 + Math.min(8, bodyHits * 0.45))
    if (lexical > 0) {
      score += lexical
      const shown = [...queryTokens].filter(token => token.length >= 2 && cardFieldText(card).toLowerCase().includes(token)).slice(0, 4)
      reasons.push(`章纲/任务关键词相关${shown.length ? `：${shown.join('、')}` : ''}`)
    }
    const rating = Number(card.rating) || 0
    if (rating > 0) { score += rating * 1.5; reasons.push(`用户评分 ${rating} 星`) }
    if (rating === 1) { score -= 3; risks.push('用户曾给 1 星低评价，优先度已降低') }
    score -= Math.min(4, Math.max(0, Number(card.useCount) || 0) * 0.6)
    if ((card.useCount || 0) === 0) reasons.push('尚未使用，新鲜度较高')
    else if ((card.useCount || 0) >= 5) risks.push('累计使用较多，需警惕套路化')
    if (card.status === 'ready') score += 2
    else if (card.status === 'draft') { score += 0.4; risks.push('素材卡仍为待整理状态，使用前建议人工核对') }
    else if (card.status === 'used') score -= 1
    if (card.variation) score += 1
    if (card.breakdown?.technique) score += 1
    if (card.breakdown?.goal) score += 0.5
    if (!chapterPlan || !chapterPlan.goal) risks.push('当前章纲尚未填写章节目标，推荐依据较弱')
    if (card.excerpt) risks.push('含来源摘句：只借鉴结构，不要把原句或具体人物情节搬进正文')
    if (scoped && genre) reasons.push(`本作题材：${genre}`)
    const method = card.breakdown?.technique || card.breakdown?.goal || card.variation || '借鉴其“目标—阻碍—代价”结构，不照搬具体桥段'
    const pov = chapterPlan?.pov || '本章主视角'
    const goal = (chapterPlan?.goal || '本章目标').replace(/\s+/g, ' ').slice(0, 80)
    const variationSuggestion = `把「${card.title}」的写法迁移到本作${genre ? `「${genre}」` : ''}：围绕「${chapter?.title || project.title}」的目标“${goal}”，换成${pov}的处境重新设计阻碍与代价，保留${card.breakdown?.technique ? '技法结构' : '节奏思路'}，不使用来源作品的人物、专名或原情节；可在你的变体“${(card.variation || '待补充').slice(0, 60)}”基础上再改写。`
    recommendations.push({
      cardId: card.id,
      title: card.title,
      level: card.level,
      type: card.type,
      tags: card.tags,
      scope: card.scope || '通用',
      status: card.status,
      rating,
      useCount: card.useCount || 0,
      score: Math.round(score * 100) / 100,
      reasons: reasons.slice(0, 5),
      position: cardPosition(card, chapter, project),
      method,
      risks: risks.slice(0, 5),
      variationSuggestion,
      breakdown: card.breakdown,
      variation: card.variation,
      excerpt: card.excerpt,
      source: card.source,
    })
  }
  recommendations.sort((a, b) => b.score - a.score || (b.rating - a.rating) || (a.useCount - b.useCount) || a.title.localeCompare(b.title, 'zh-CN'))
  // Chuangzuo.md recommends 1–2 material cards per chapter; callers may
  // explicitly request more, but the default never floods the context.
  const limit = Number.isInteger(input.limit) ? Math.max(1, Math.min(20, input.limit)) : 2
  return {
    projectId: project.id,
    projectTitle: project.title,
    genre: project.genre,
    chapterId: chapter?.id || '',
    chapterTitle: chapter?.title || '',
    query: String(input.query || ''),
    generatedAt: new Date().toISOString(),
    method: 'local-rule-scoring-v1',
    cooldown,
    includeRecent,
    allowOtherGenre,
    counts: { activeCards: cards.length, excludedRecent, excludedGenre, returned: Math.min(limit, recommendations.length) },
    recommendations: recommendations.slice(0, limit),
  }
}

// ---------------------------------------------------------------------------
// Context assembly with provenance

function pushSection(sections, priority, title, textValue, source, mandatory = false) {
  const value = String(textValue ?? '').trim()
  if (!value) return
  sections.push({ priority, title, text: value, source, truncated: false, includedChars: 0, mandatory })
}

async function getWorldRelevant(workspace, projectRef) {
  // Read via withProjectRead to avoid exposing world write functions here.
  return withProjectRead(workspace, projectRef, async session => {
    const raw = (await session.read('01_world.md')) || ''
    const parsed = parseMarkdownSections(raw)
    return parsed.sections.map(section => {
      const locked = section.content.startsWith('<!-- novel:locked -->')
      return { title: section.title, content: locked ? section.content.replace(/^<!-- novel:locked -->\n?/, '').trim() : section.content, locked }
    }).filter(section => section.content)
  })
}

async function getCharactersRelevant(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const out = []
    for (const entry of await session.list('02_characters')) {
      if (!entry.isFile || !/\.md$/i.test(entry.name)) continue
      const content = await session.read(`02_characters/${entry.name}`)
      out.push({ id: entry.name.replace(/\.md$/i, ''), file: `02_characters/${entry.name}`, content: content || '' })
    }
    return out
  })
}

async function writeContextLog(workspace, project, record) {
  const rel = `${project.directory}/.novel/context-logs/${record.generatedAt.replace(/[:.]/g, '-')}-${record.chapterId || 'book'}-${Math.random().toString(36).slice(2, 8)}.json`
  await withWorkspaceLock(workspace, { purpose: 'write context provenance' }, async lock => {
    await recoverTransactionsLocked(workspace)
    await commitFileChangesLocked(workspace, [{ path: rel, data: JSON.stringify(record, null, 2) + '\n', kind: 'context-log' }], { kind: 'context-log', lock })
  })
  return rel
}

/**
 * Assemble only task-relevant project context under a character budget.
 * Formal data is read, never modified. A provenance record lists what was
 * included or truncated so a wrong suggestion can be traced to its sources.
 */
export async function assembleWritingContext(workspace, projectRef, input = {}) {
  const maxChars = Number.isFinite(Number(input.maxChars)) ? Math.max(2000, Math.min(60000, Math.round(Number(input.maxChars)))) : 12000
  const project = await getProject(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef)
  if (input.chapter && !outline.chapters.some(chapter => chapter.id === input.chapter)) throw new LibraryError('chapter-not-found', `找不到章节：${input.chapter}`)
  const chapterIndex = input.chapter ? outline.chapters.findIndex(chapter => chapter.id === input.chapter) : outline.chapters.length - 1
  const chapter = chapterIndex >= 0 ? outline.chapters[chapterIndex] : null
  const previous = chapterIndex > 0 ? outline.chapters[chapterIndex - 1] : null
  const plan = chapter?.plan || null
  const skills = await getActiveSkillsForProject(workspace, projectRef)
  const world = await getWorldRelevant(workspace, projectRef)
  const characters = await getCharactersRelevant(workspace, projectRef)
  const recommended = await recommendCards(workspace, projectRef, { chapter: chapter?.id || '', query: input.query || '', emotion: input.emotion || '', limit: input.materialLimit || 2 })

  const sections = []
  if (skills.defaultSkill) pushSection(sections, 1, '默认创作偏好（novel-creation-preferences，始终生效）', skills.defaultSkill.content, `.dsh/skills/${skills.defaultSkill.directory}/SKILL.md`, true)
  for (const skill of skills.specialSkills) pushSection(sections, 8, `作品专项 Skill：${skill.title}（仅本作绑定）`, skill.content, `.dsh/skills/${skill.directory}/SKILL.md`)
  pushSection(sections, 1, '作品元数据与创作偏好', `书名：${project.title}\n题材：${project.genre || '未设置'}\n简介：${project.intro || '未填写'}\n创作偏好：${project.preferences || '未另行设置（沿用默认偏好）'}`, `${project.directory}/.novel/project.json`)
  pushSection(sections, 3, '故事内核（00_premise.md）', project.documents.premise, `${project.directory}/00_premise.md`)
  const lockedWorld = world.filter(section => section.locked)
  const otherWorld = world.filter(section => !section.locked)
  pushSection(sections, 1, '世界观硬性规则（不得擅自变更）', lockedWorld.map(section => `### ${section.title}\n${section.content}`).join('\n\n'), `${project.directory}/01_world.md`, true)
  if (otherWorld.length > 0) pushSection(sections, 5, '相关世界观设定', otherWorld.map(section => `### ${section.title}\n${section.content}`).join('\n\n'), `${project.directory}/01_world.md`)

  // Characters involved in this chapter plan / explicit list, or all if small.
  const planText = plan ? CHAPTER_SECTION_DEFS.map(def => plan[def.key] || '').join('\n') : ''
  const wantedNames = new Set((Array.isArray(input.characters) ? input.characters : []).map(String))
  const involved = characters.filter(character => {
    const parsed = parseMarkdownSections(character.content)
    const name = parsed.title || character.id
    return wantedNames.has(character.id) || wantedNames.has(name) || planText.includes(name) || (characters.length <= 4)
  })
  const states = memory.characterStates.filter(state => involved.some(character => character.id === state.character))
  const charBlocks = []
  for (const character of involved) {
    const state = states.find(item => item.character === character.id)
    charBlocks.push(`${character.content.trim()}${state ? `\n\n### 04_state 当前状态（权威账本）\n位置：${state['位置']}；状态：${state['状态']}；已知：${state['已知信息']}；未知：${state['未知信息']}；关系：${state['关系']}；持有物：${state['持有物']}；更新章节：${state['更新章节']}；原因：${state['更新原因']}` : ''}`)
  }
  if (charBlocks.length > 0) pushSection(sections, 2, `本章涉及人物档案及当前状态（${involved.length} 人）`, charBlocks.join('\n\n---\n\n'), `${project.directory}/02_characters/, ${project.directory}/04_state/characters_state.md`)

  pushSection(sections, 4, '全书大纲', outline.book.sections.map(section => `### ${section.title}\n${section.content}`).join('\n\n'), `${project.directory}/03_outline/book.md`)
  const volume = chapter?.volume ? outline.volumes.find(item => item.id === chapter.volume) : null
  if (volume) pushSection(sections, 3, `当前卷大纲：${volume.title}`, [volume.goal, volume.conflictEscalation, volume.turningPoints, volume.newForeshadowing, volume.emotionalCurve, volume.volumeEnd].filter(Boolean).join('\n'), `${project.directory}/03_outline/${volume.id}.md`)
  if (plan) pushSection(sections, 1, `本章详细章纲（${chapter.id} ${chapter.title}）`, CHAPTER_SECTION_DEFS.map(def => `### ${def.title}\n${plan[def.key] || '（未填写）'}`).join('\n\n'), `${project.directory}/03_outline/${chapter.id}.md`, true)
  else pushSection(sections, 2, '章节规划', '尚未创建章节大纲；当前为全书/卷级规划阶段。', `${project.directory}/03_outline/`)

  if (previous) {
    const summary = (memory.chapterSummaries || []).find(row => row.chapter === previous.id)
    pushSection(sections, 2, `上一章摘要（${previous.id} ${previous.title}）`, summary?.summary || '上一章尚无正式摘要。', `${project.directory}/04_state/memory/chapter_summaries.csv`)
    const previousAccepted = acceptedVersionOf(previous)
    if (previousAccepted) {
      try {
        const draft = await getChapterDraft(workspace, projectRef, previous.id, previousAccepted)
        pushSection(sections, 1, `上一章定稿结尾 500 字（${previous.id} ${previousAccepted}）`, draft.content.slice(-500), `${project.directory}/05_drafts/${previous.id}/${previousAccepted}.md`)
      } catch {}
    }
    if (!previousAccepted) {
      pushSection(sections, 4, '上一章正文状态', `上一章 ${previous.id} 尚无作者验收的定稿版本；为避免把未经确认的草稿当成正典，本上下文不加载其最新草稿正文。`, `${project.directory}/04_state/chapter_progress.csv`)
    } else if (previous.current_version && previous.current_version !== previousAccepted) {
      pushSection(sections, 4, '上一章版本说明', `上一章最新草稿为 ${previous.current_version}，但正式写作上下文只读取已验收版本 ${previousAccepted}；新草稿未被采用。`, `${project.directory}/04_state/chapter_progress.csv`)
    }
  }
  const activeForeshadowing = (memory.foreshadowing || []).filter(row => !['已回收', '已废弃'].includes(row['状态']))
  if (activeForeshadowing.length > 0) {
    const rows = activeForeshadowing.slice(0, 12).map(row => `- ${row.id}｜${row['标题']}｜埋设：${row['埋设章'] || '未定'}｜计划回收：${row['计划回收章'] || '未定'}｜状态：${row['状态']}｜${row['内容']}`)
    pushSection(sections, 3, '相关未收伏笔', rows.join('\n'), `${project.directory}/04_state/foreshadowing.csv`)
  }
  const recentTimeline = [...(memory.timeline || [])].sort((a, b) => (chapterNo(b['章节']) - chapterNo(a['章节'])) || String(b['叙述顺序']).localeCompare(String(a['叙述顺序']))).slice(0, 8)
  if (recentTimeline.length > 0) pushSection(sections, 4, '近期时间线事件', recentTimeline.map(row => `- ${row.id}｜${row['章节']}｜故事时间 ${row['故事时间']}｜叙述顺序 ${row['叙述顺序']}｜${row['故事线']}｜${row['标题']}：${row['描述']}`).join('\n'), `${project.directory}/04_state/timeline.md`)
  if ((memory.items || []).length > 0) pushSection(sections, 6, '重要物品与归属', memory.items.slice(0, 12).map(row => `- ${row.item}｜持有：${row.owner}｜位置：${row.location}｜状态：${row.status}｜更新：${row.chapter}`).join('\n'), `${project.directory}/04_state/memory/items.csv`)
  if ((memory.volumeSummaries || []).length > 0) pushSection(sections, 6, '卷摘要', memory.volumeSummaries.map(row => `- ${row.volume} ${row.title}：${row.summary}`).join('\n'), `${project.directory}/04_state/memory/volume_summaries.csv`)
  pushSection(sections, 9, '文风锚点', project.documents.styleGuide, `${project.directory}/04_state/style_guide.md`)
  const constraints = [chapter ? `- 本章计划字数：${chapter.planned_words || '未设置'}` : '', input.goals ? `- 写作目标：${input.goals}` : '', input.constraints ? `- 限制：${input.constraints}` : '', '- 正式剧情、设定、正文定稿及记忆更新须经作者确认。']
    .filter(Boolean).join('\n')
  pushSection(sections, 1, '本章写作目标与限制', constraints, '用户输入 / 章纲', true)
  if (recommended.recommendations.length > 0) {
    const textValue = recommended.recommendations.map((item, index) => `${index + 1}. 《${item.title}》（id=${item.cardId}，匹配分 ${item.score}）\n   - 推荐理由：${item.reasons.join('；')}\n   - 适用位置：${item.position}\n   - 可迁移方法：${item.method}\n   - 风险：${item.risks.join('；') || '无明显风险，仍需原创化'}\n   - 原创化变体建议：${item.variationSuggestion}`).join('\n')
    pushSection(sections, 7, '智能检索出的素材参考（只借鉴方法）', textValue, '.dsh/novel-materials/library.json')
  }

  // Budget allocation. Mandatory sections (default preference, locked core
  // settings, current chapter plan and writing constraints) are never dropped
  // or silently truncated: if they do not fit we fail explicitly and ask for a
  // larger budget or a deliberate reduction by the author.
  const sectionHeader = section => `\n\n## ${section.title}\n（来源：${section.source}）\n`
  const effectiveBudget = Math.max(0, maxChars - 480)
  const mandatorySections = sections.filter(section => section.mandatory)
  const requiredChars = mandatorySections.reduce((sum, section) => sum + sectionHeader(section).length + section.text.length, 0)
  if (requiredChars > effectiveBudget) {
    const titles = mandatorySections.map(section => section.title).join('、')
    throw new LibraryError('context-budget-insufficient', `当前字符预算 ${maxChars} 不足以容纳必要的核心设定与创作约束（至少需要 ${requiredChars + 480} 字符，包含：${titles}）。系统不会静默丢弃它们；请提高 maxChars 或由作者精简这些内容。`)
  }
  let remaining = effectiveBudget - requiredChars
  for (const section of mandatorySections) {
    section.includedText = section.text
    section.includedChars = section.text.length
    section.truncated = false
  }
  const optional = sections
    .map((section, index) => ({ section, index }))
    .filter(entry => !entry.section.mandatory)
    .sort((a, b) => a.section.priority - b.section.priority || a.index - b.index)
  for (const { section } of optional) {
    const header = sectionHeader(section)
    const available = remaining - header.length
    if (available <= 80) { section.includedChars = 0; section.excludedByBudget = true; continue }
    let body = section.text
    if (body.length > available) {
      body = `${body.slice(0, Math.max(0, available - 28))}\n…[本节因上下文预算截断]`
      section.truncated = true
    }
    section.includedText = body
    section.includedChars = body.length
    remaining -= header.length + body.length
  }
  const included = sections.filter(section => section.includedChars > 0)
  const header = `# 写作上下文：${project.title}${chapter ? ` · ${chapter.id} ${chapter.title}` : ''}\n\n> 自动组装时间：${new Date().toISOString()}；字符预算：${maxChars}。\n> 本上下文只供本次写作参考。文件是权威来源；正式剧情、设定与定稿仍须作者确认。\n`
  const textValue = header + included.map(section => `\n## ${section.title}\n（来源：${section.source}）\n${section.includedText}\n`).join('')
  const record = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    projectId: project.id,
    projectTitle: project.title,
    chapterId: chapter?.id || '',
    chapterTitle: chapter?.title || '',
    maxChars,
    actualChars: textValue.length,
    defaultSkill: skills.defaultSkill ? skills.defaultSkill.name : null,
    specialSkills: skills.specialSkills.map(skill => skill.name),
    skillConflicts: skills.conflicts,
    cardIds: recommended.recommendations.map(item => item.cardId),
    sections: sections.map(section => ({ title: section.title, source: section.source, priority: section.priority, mandatory: section.mandatory === true, includedChars: section.includedChars, truncated: section.truncated === true, excludedByBudget: section.excludedByBudget === true })),
    inputs: { query: input.query || '', emotion: input.emotion || '', goals: input.goals || '', constraints: input.constraints || '' },
  }
  let provenancePath = ''
  if (input.writeLog !== false) {
    try { provenancePath = await writeContextLog(workspace, project, record) } catch (error) { record.logError = String(error?.message || error) }
  }
  return {
    projectId: project.id,
    chapterId: chapter?.id || '',
    text: textValue,
    chars: textValue.length,
    budget: maxChars,
    included: included.map(section => ({ title: section.title, source: section.source, mandatory: section.mandatory === true, includedChars: section.includedChars, truncated: section.truncated === true })),
    excluded: sections.filter(section => section.includedChars === 0).map(section => ({ title: section.title, source: section.source })),
    cards: recommended.recommendations,
    skillConflicts: skills.conflicts,
    provenancePath,
  }
}
