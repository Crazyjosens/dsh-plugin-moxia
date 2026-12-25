/**
 * Local material recommendation and writing-context assembly for a project.
 * No model call is made here. Recommendations combine genre/scope, chapter
 * outline terms, tag/field overlap, rating, use count, per-project cooldown
 * and prior-use repetition. Context assembly records every consulted source.
 */
import { LibraryError, isRecord, readSources, sourcesPath } from './core.js'
import { tokenizeChinese } from './search-core.js'
import { readStoreSnapshot } from './transaction-store.js'
import { getProject, withProjectRead } from './project-store.js'
import { acceptedVersionOf, getOutline, getChapterDraft } from './project-outline.js'
import { getMemory } from './project-memory.js'
import { getActiveSkillsForProject } from './skill-store.js'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { parseMarkdownSections, sha1 } from './project-format.js'
import { CHAPTER_SECTION_DEFS } from './project-outline.js'
import { commitFileChangesLocked, recoverTransactionsLocked } from './transaction-store.js'
import { withWorkspaceLock } from './workspace-lock.js'
import { getSharedContextBundle, readCachedProjectText } from './context-cache.js'
import { getStyleProfile, listAuthorPreferences } from './style-core.js'
import { analyzeText } from './analytics-core.js'
import { formatGenreExamplesForWriting } from './genre-examples-core.js'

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
  if (/(角色|动机|关系|情绪|心理|性格|感情)/.test(hay)) return `角色互动或关系变化段落（${chapter?.title || '当前章'}）`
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
    if (card.excerpt) risks.push('含来源摘句：只借鉴结构，不要把原句或具体角色情节搬进正文')
    if (scoped && genre) reasons.push(`本作题材：${genre}`)
    const method = card.breakdown?.technique || card.breakdown?.goal || card.variation || '借鉴其“目标—阻碍—代价”结构，不照搬具体桥段'
    const pov = chapterPlan?.pov || '本章主视角'
    const goal = (chapterPlan?.goal || '本章目标').replace(/\s+/g, ' ').slice(0, 80)
    const variationSuggestion = `把「${card.title}」的写法迁移到本作${genre ? `「${genre}」` : ''}：围绕「${chapter?.title || project.title}」的目标“${goal}”，换成${pov}的处境重新设计阻碍与代价，保留${card.breakdown?.technique ? '技法结构' : '节奏思路'}，不使用来源作品的角色、专名或原情节；可在你的变体“${(card.variation || '待补充').slice(0, 60)}”基础上再改写。`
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

function pushSection(sections, priority, title, textValue, source, mandatory = false, tier = 'dynamic') {
  const value = String(textValue ?? '').trim()
  if (!value) return
  sections.push({ priority, title, text: value, source, truncated: false, includedChars: 0, mandatory, tier })
}

async function getWorldRelevant(workspace, project) {
  const raw = (await readCachedProjectText(workspace, project.directory, '01_world.md')).text
  const parsed = parseMarkdownSections(raw)
  return parsed.sections.map(section => {
    const locked = section.content.startsWith('<!-- novel:locked -->')
    return { title: section.title, content: locked ? section.content.replace(/^<!-- novel:locked -->\n?/, '').trim() : section.content, locked }
  }).filter(section => section.content)
}

async function getCharactersRelevant(workspace, project) {
  const dirAbs = join(workspace, project.directory, '02_characters')
  let entries
  try { entries = await readdir(dirAbs, { withFileTypes: true }) } catch (error) { if (error?.code === 'ENOENT') return []; throw error }
  const out = []
  for (const entry of entries.filter(item => item.isFile() && /\.md$/i.test(item.name)).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
    const file = `02_characters/${entry.name}`
    const content = (await readCachedProjectText(workspace, project.directory, file)).text
    out.push({ id: entry.name.replace(/\.md$/i, ''), file, content: content || '' })
  }
  return out
}

const preferenceItems = value => Array.isArray(value) ? value : (isRecord(value) && Array.isArray(value.items) ? value.items : [])

function styleRuleText(rules) {
  const active = (rules || []).filter(item => item && item.status === 'active' && typeof item.text === 'string' && item.text.trim())
  const seen = new Set()
  const lines = []
  for (const item of active) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    lines.push(`- [${item.category || '其他'}/${item.scope || 'project'}] ${item.text.trim().slice(0, 500)}`)
  }
  return lines.join('\n')
}

function buildStyleProfileContext(profile, activeRules) {
  const lines = []
  if (isRecord(profile) && (isRecord(profile.objective) || isRecord(profile.quantitative))) {
    lines.push('# 已保存的文风档案（作者验收样本的统计基线与作者偏好；只作参考，不是硬性模板）')
    if (isRecord(profile.objective)) {
      const o = profile.objective
      lines.push(`- 档案修订：${profile.revision ?? profile.updatedAt ?? '未知'}；分析样本 ${o.sampleCount ?? o.samples ?? '—'} 篇，共 ${o.totalChars ?? '—'} 字。`)
      if (o.narrativePerson) lines.push(`- 叙述人称观测：${JSON.stringify(o.narrativePerson).slice(0, 400)}（以作者确认的视角规则为准）`)
      if (o.sentenceLength) lines.push(`- 句长分布：${JSON.stringify({ p10: o.sentenceLength.p10, p25: o.sentenceLength.p25, median: o.sentenceLength.median, p75: o.sentenceLength.p75, p90: o.sentenceLength.p90 }).slice(0, 300)}；战斗、对白、高潮允许合理变化。`)
      if (o.paragraphLength) lines.push(`- 段长分布：${JSON.stringify({ p10: o.paragraphLength.p10, median: o.paragraphLength.median, p90: o.paragraphLength.p90 }).slice(0, 300)}；不要为贴合统计切断自然段落。`)
      if (o.dialogue) lines.push(`- 对白占比（观测）：${JSON.stringify(o.dialogue).slice(0, 240)}`)
      if (o.rhythm) lines.push(`- 节奏/信息密度（启发式）：${JSON.stringify(o.rhythm).slice(0, 320)}`)
      const styleNotes = {}
      for (const key of ['psychology', 'action', 'environment', 'humorIrony', 'sceneTransitions', 'openings', 'endings']) {
        if (o[key]) styleNotes[key] = o[key]
      }
      if (Object.keys(styleNotes).length) lines.push(`- 写法线索（启发式，仅辅助）：${JSON.stringify(styleNotes).slice(0, 900)}`)
    }
    const q = isRecord(profile.quantitative) ? profile.quantitative : null
    const qm = q && isRecord(q.metrics) ? q.metrics : null
    if (qm) {
      const parts = []
      if (isRecord(qm.sentenceLength)) parts.push(`句长均值 ${qm.sentenceLength.mean} / 中位 ${qm.sentenceLength.median} / 变异系数 ${qm.sentenceLength.cv}`)
      if (typeof qm.dialogueRatio === 'number') parts.push(`对话占比 ${Math.round(qm.dialogueRatio * 100)}%`)
      if (typeof qm.adjectiveDensityPer1000 === 'number') parts.push(`形容词密度 ${qm.adjectiveDensityPer1000}/千字`)
      if (isRecord(qm.paragraphLengthVariance)) parts.push(`段长方差 ${qm.paragraphLengthVariance.variance}`)
      if (typeof qm.leDensityPer1000 === 'number') parts.push(`「了」密度 ${qm.leDensityPer1000}/千字`)
      if (typeof qm.synonymCycleRate === 'number') parts.push(`同义词循环率 ${qm.synonymCycleRate}`)
      if (typeof qm.subjectOmissionRate === 'number') parts.push(`主语省略率 ${qm.subjectOmissionRate}`)
      if (parts.length) lines.push(`- 量化风格层（作者已验收样本 ${q.totalChars ?? '—'} 字，观察值非硬模板）：${parts.join('；')}。`)
    }
    const sub = isRecord(profile.subjective) ? profile.subjective : {}
    const likes = Array.isArray(sub.likes) ? sub.likes : (typeof sub.likes === 'string' && sub.likes ? [sub.likes] : [])
    const dislikes = Array.isArray(sub.dislikes) ? sub.dislikes : (typeof sub.dislikes === 'string' && sub.dislikes ? [sub.dislikes] : [])
    if (likes.length) lines.push(`- 作者认可的写法：${likes.slice(0, 12).join('；').slice(0, 900)}`)
    if (dislikes.length) lines.push(`- 作者不喜欢的写法：${dislikes.slice(0, 12).join('；').slice(0, 900)}`)
    if (sub.perspective) lines.push(`- 作者确认的视角偏好：${String(sub.perspective).slice(0, 500)}`)
    if (sub.notes) lines.push(`- 作者补充：${String(sub.notes).slice(0, 600)}`)
    lines.push('- 使用边界：只迁移抽象技法；不照搬参考作品的角色、剧情、专名或独特表达；不要机械复制长度统计。')
  }
  const rulesText = styleRuleText(activeRules)
  if (rulesText) lines.push('', '# 作者已确认的文风规则（仅 active；冲突按工作区规则交作者裁决）', rulesText)
  return lines.join('\n')
}

/**
 * Keep special-skill style method compact so a long SKILL.md does not crowd
 * out style anchors, original baseline and character voice under 12000–16000
 * char budgets. Invocation/workflow boilerplate is already handled by the UI.
 */
export function compactSpecialSkillContent(content, maxChars = 2000) {
  const text = String(content || '').trim()
  if (!text) return text
  const parts = text.split(/(?=^##\s+)/m).map(part => part.trim()).filter(Boolean)
  const scorePart = part => {
    const head = part.split('\n')[0] || ''
    if (/^##\s+(0\.|9\.)\s*/.test(head) || /如何调用|参考文件/.test(head)) return 0
    if (/一句话配方|支柱|视角与段落|章节引擎|语言工具箱|段落与节奏|对白|幽默/.test(part.slice(0, 80))) return 3
    if (/^##\s+[1-8]\./.test(head)) return 2
    return part.startsWith('#') ? 1 : 2
  }
  const cleaned = parts
    .filter(part => scorePart(part) > 0)
    .map(part => part.split('\n').filter(line => !/^>\s*\*?\*?工作流边界|^>\s*$/.test(line.trim())).join('\n').trim())
    .filter(Boolean)
  const chosen = []
  let used = 0
  for (const rank of [3, 2, 1]) {
    for (const part of cleaned.filter(item => scorePart(item) === rank)) {
      if (used + part.length + 2 > maxChars) continue
      chosen.push(part)
      used += part.length + 2
    }
  }
  const out = (chosen.length ? chosen.join('\n\n') : text.slice(0, maxChars)).trim()
  return out.length > maxChars ? `${out.slice(0, maxChars - 1)}…` : out
}

const originalBaselineCache = new Map()
const originalParagraphQuoteChars = value => (String(value).match(/[“「][^”」]*[”」]/g) || []).join('').length

function splitOriginalParagraphs(text) {
  return String(text || '').split(/\r?\n+/).map(line => line.trim()).filter(line =>
    line.length >= 8 &&
    !/^第[零〇一二三四五六七八九十百千0-9]+[章节回]\S{0,40}$/.test(line) &&
    !/^(作者有话要说|ps[:：])/i.test(line),
  )
}

/**
 * Read the rights-confirmed imported TXT that this project continues and
 * derive deterministic narrative baselines + short verbatim style anchors.
 * Read-only; never writes project canon. Cached by source fileHash/path.
 */
export async function buildOriginalNarrativeBaseline(workspace, project, skills) {
  const wantsContinuation = /续写|原作/.test(String(project.preferences || ''))
  if (!wantsContinuation) return null
  let sources = []
  try { sources = await readSources(sourcesPath(workspace)) } catch { return null }
  const confirmed = sources.filter(item => item?.rights?.confirmed === true && typeof item.textPath === 'string' && item.textPath.trim())
  if (confirmed.length === 0) return null
  const skillNames = new Set([...(project.skills || []), ...(skills?.specialSkills || []).map(skill => skill.name)])
  const source = confirmed.find(item => item.skillSlug && skillNames.has(item.skillSlug)) ||
    confirmed.find(item => item.title && item.title === project.title) ||
    (confirmed.length === 1 ? confirmed[0] : null)
  if (!source) return null
  const cacheKey = `${source.id}:${source.fileHash || ''}:${source.textPath}`
  if (originalBaselineCache.has(cacheKey)) return originalBaselineCache.get(cacheKey)
  const rootAbs = resolve(workspace)
  const textAbs = resolve(workspace, source.textPath)
  if (textAbs !== rootAbs && !textAbs.startsWith(rootAbs + sep)) return null
  try {
    const full = await readFile(textAbs, 'utf8')
    if (full.trim().length < 2000) return null
    const tail = full.slice(-120000)
    const stats = analyzeText(tail)
    const ratio = Number(stats.dialogueRatio) || 0
    const paragraphs = splitOriginalParagraphs(tail.slice(-65000))
    const avgPara = Math.round(stats.paragraphLengthMean || 0)
    const nonEmpty = paragraphs.length || 1
    const quoteParaShare = paragraphs.filter(line => /[“「]/.test(line)).length / nonEmpty
    const targetLow = Math.round(Math.max(0.05, ratio - 0.02) * 100)
    const targetHigh = Math.round((ratio + 0.08) * 100)
    const warnUpper = Math.round((ratio + 0.13) * 100)

    // Pick 2 narrative-led windows + 1 dialogue/narration interleaved window
    // from different scenes (>=50 paragraphs apart) in recent chapters.
    const picked = []
    const windowAt = (start, size) => paragraphs.slice(start, start + size).join('\n\n')
    const farFromPicked = start => picked.every(prev => Math.abs(prev - start) >= 50)
    const narrativeCandidates = []
    for (let i = 0; i + 4 <= paragraphs.length; i += 2) {
      const slice = paragraphs.slice(i, i + 4)
      const len = slice.join('').length
      const q = slice.reduce((sum, line) => sum + originalParagraphQuoteChars(line), 0) / Math.max(1, len)
      if (len >= 200 && len <= 460 && q <= 0.12) narrativeCandidates.push(i)
    }
    for (const idx of narrativeCandidates) {
      if (picked.length >= 2) break
      if (farFromPicked(idx)) picked.push(idx)
    }
    const mixedCandidates = []
    for (let i = 0; i + 8 <= paragraphs.length; i += 2) {
      const slice = paragraphs.slice(i, i + 8)
      const len = slice.join('').length
      const q = slice.reduce((sum, line) => sum + originalParagraphQuoteChars(line), 0) / Math.max(1, len)
      if (len >= 300 && len <= 560 && q >= 0.18 && q <= 0.40) mixedCandidates.push(i)
    }
    let mixedIdx = mixedCandidates.find(idx => farFromPicked(idx) && idx > picked[picked.length - 1])
    if (mixedIdx === undefined) mixedIdx = mixedCandidates.find(idx => farFromPicked(idx))
    const samples = []
    picked.forEach((idx, order) => samples.push({ label: `原文样本${order === 0 ? '一' : '二'}：叙述/心理/动作段（对白极少）`, text: windowAt(idx, 4) }))
    if (mixedIdx !== undefined) samples.push({ label: '原文样本三：对白与动作/叙述交错段（注意每几句对白之间插了什么）', text: windowAt(mixedIdx, 8) })

    const lines = [
      `原作：${source.title}（来源 ${source.id}，已确认使用权；按原作最近约 12 万字符实测）。`,
      `- **对话字数占比**：原作实测约 ${(ratio * 100).toFixed(1)}%（占非空白字符）；续写目标区间 **${targetLow}%–${targetHigh}%**，超过 **${warnUpper}%** 即视为对话偏胀。`,
      `- **段落与对白段口径**：原作非空行平均段长约 ${avgPara || Math.round(stats.paragraphLengthMedian || 0)} 字，含引号段落约占 ${Math.round(quoteParaShare * 100)}%。注意：含引号段落比例**不等于**对话字数占比，绝不能把“四成段落带引号”写成“四成以上字数是对话”。`,
      '- **优先级裁决（作者已确认）**：本原作基线优先于项目偏好、文风锚点或默认口味里残留的“短段短句、对话交锋优先、段落 20–26 字、不照搬原文独特长段”等旧表述。要保留原作的内心吐槽/算账、旁人脑补短切、动作与场面叙述。',
      '- **写法分工**：背景、因果、心理和场面过渡优先用叙述、内心 OS 与动作细节交代；对白集中承担交锋与关键信息。连续 4–5 个对白回合后检查是否已插入动作/环境/心理；连续 5 段以上纯对白视为风险。章纲“情节推进/笑点”中的引号句子只是交锋意图示例，除章末关键钩子外不要逐句照搬扩成对白。',
      '- **样本使用边界**：以下片段只用于对齐原作的句式长短、叙述密度和视角距离；不逐字复制原句、不复用旧比喻与桥段，本章写全新内容。',
      ...samples.map(item => `\n【${item.label}】\n${item.text}`),
    ]
    const result = { sourceId: source.id, sourceTitle: source.title, fileHash: source.fileHash || '', ratio, targetLow, targetHigh, warnUpper, text: lines.join('\n') }
    if (originalBaselineCache.size >= 8) originalBaselineCache.clear()
    originalBaselineCache.set(cacheKey, result)
    return result
  } catch {
    return null
  }
}

const SCENE_CONTEXT_ALIASES = Object.freeze({
  '对话': 'dialogue', '对白': 'dialogue', dialogue: 'dialogue',
  '打斗': 'fight', '战斗': 'fight', fight: 'fight', action: 'fight',
  '群像': 'ensemble', ensemble: 'ensemble', '群戏': 'ensemble',
})

function normalizeSceneContextKey(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  return SCENE_CONTEXT_ALIASES[raw] || SCENE_CONTEXT_ALIASES[raw.toLowerCase()] || ''
}

async function writeContextLog(workspace, project, record) {
  const rel = `${project.directory}/.novel/context-logs/${record.generatedAt.replace(/[:.]/g, '-')}-${record.chapterId || 'book'}-${Math.random().toString(36).slice(2, 8)}.json`
  await withWorkspaceLock(workspace, { purpose: 'write context provenance' }, async lock => {
    await recoverTransactionsLocked(workspace)
    await commitFileChangesLocked(workspace, [{ path: rel, data: JSON.stringify(record, null, 2) + '\n', kind: 'context-log' }], { kind: 'context-log', lock })
  })
  return rel
}

function cloneContextSections(sections) {
  return sections.map(section => ({
    ...section, includedChars: 0, includedText: undefined, truncated: false,
    excludedByBudget: false,
  }))
}

// ---------------------------------------------------------------------------
// P1-2: lightweight token budget, protected/compressible sections and
// validated compression results (no model call is made here).

/**
 * Deterministic, transparent token estimate for a light local budget:
 * every CJK/full-width character counts as 1 token, other non-whitespace
 * characters count 4-per-token (rounded up), whitespace is free. It is a
 * conservative budget unit, not a provider tokenizer.
 */
export function estimateContextTokens(textValue) {
  const text = String(textValue ?? '')
  let wide = 0
  let other = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code === 9 || code === 10 || code === 13 || code === 32) continue
    if ((code >= 0x2E80 && code <= 0x9FFF) || (code >= 0xF900 && code <= 0xFAFF)
      || (code >= 0xFF00 && code <= 0xFFEF) || (code >= 0x3000 && code <= 0x303F)) {
      wide += 1
    } else {
      other += 1
    }
  }
  return wide + Math.ceil(other / 4)
}

function contextError(code, message, details) {
  const error = new LibraryError(code, message)
  error.details = details
  return error
}

function truncateTextToTokenBudget(text, maxTokens, suffix) {
  const source = String(text ?? '')
  if (maxTokens <= 0) return ''
  if (estimateContextTokens(source) <= maxTokens) return source
  if (maxTokens <= estimateContextTokens(suffix) + 40) return ''
  let low = 0
  let high = source.length
  let best = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    // Never cut a surrogate pair in half.
    let safeMid = mid
    if (safeMid > 0) {
      const code = source.charCodeAt(safeMid - 1)
      if (code >= 0xD800 && code <= 0xDBFF) safeMid -= 1
    }
    const candidate = `${source.slice(0, safeMid).trimEnd()}${suffix}`
    if (estimateContextTokens(candidate) <= maxTokens) { best = safeMid; low = mid + 1 }
    else high = mid - 1
  }
  if (best < 60) return ''
  return `${source.slice(0, best).trimEnd()}${suffix}`
}

/**
 * Validate pre-computed (e.g. future model-assisted) compression candidates:
 * each candidate may only reference an allowed source ID that already exists
 * in this context, must be uniquely addressable by source+title, and may
 * never rewrite a protected section. Unknown source IDs are rejected.
 */
function applyValidatedContextCompression(allSections, compression) {
  if (compression === undefined || compression === null) return
  const entries = Array.isArray(compression)
    ? compression
    : (isRecord(compression) && Array.isArray(compression.sections) ? compression.sections : null)
  if (!entries) {
    throw contextError('invalid-context-compression', '压缩结果必须提供 sections 数组。', {})
  }
  const allowedSources = [...new Set(allSections.map(section => section.source))]
  for (const [index, entry] of entries.entries()) {
    if (!isRecord(entry) || typeof entry.source !== 'string' || typeof entry.text !== 'string' || !entry.text.trim()) {
      throw contextError('invalid-context-compression', `compression.sections[${index}] 必须是 { source, text, title? }。`, { index })
    }
    const source = entry.source.trim()
    if (!allowedSources.includes(source)) {
      throw contextError('unknown-context-source', `压缩结果引用了不在允许集合中的来源：${source}`, {
        source, allowedSources,
      })
    }
    let matches = allSections.filter(section => section.source === source)
    if (typeof entry.title === 'string' && entry.title.trim()) {
      matches = matches.filter(section => section.title === entry.title.trim())
    }
    if (matches.length !== 1) {
      throw contextError('ambiguous-context-source', `压缩结果的来源 ${source} 匹配到 ${matches.length} 个片段，请同时提供唯一 title。`, {
        source, titles: matches.map(section => section.title), allowedSources,
      })
    }
    const section = matches[0]
    if (section.budgetClass === 'protected') {
      throw contextError('protected-section-immutable', `受保护片段不可压缩：${section.title}`, {
        title: section.title, source, budgetClass: section.budgetClass,
      })
    }
    section.text = entry.text.trim()
    section.compressed = true
  }
}

/**
 * Assemble only task-relevant project context under a token budget
 * (`maxTokens`, preferred) or the legacy character budget (`maxChars`).
 * Formal data is read, never modified. A provenance record lists what was
 * included or truncated so a wrong suggestion can be traced to its sources.
 */
export async function assembleWritingContext(workspace, projectRef, input = {}) {
  const tokenMode = input.maxTokens !== undefined && input.maxTokens !== null && Number.isFinite(Number(input.maxTokens))
  const budgetMode = tokenMode ? 'tokens' : 'chars'
  const maxTokens = tokenMode ? Math.max(64, Math.min(200000, Math.round(Number(input.maxTokens)))) : null
  const maxChars = tokenMode
    ? null
    : (Number.isFinite(Number(input.maxChars)) ? Math.max(2000, Math.min(60000, Math.round(Number(input.maxChars)))) : 36000)
  const project = await getProject(workspace, projectRef)
  const outline = await getOutline(workspace, projectRef)
  const memory = await getMemory(workspace, projectRef, { contextOnly: true })
  if (input.chapter && !outline.chapters.some(chapter => chapter.id === input.chapter)) throw new LibraryError('chapter-not-found', `找不到章节：${input.chapter}`)
  const chapterIndex = input.chapter ? outline.chapters.findIndex(chapter => chapter.id === input.chapter) : outline.chapters.length - 1
  const chapter = chapterIndex >= 0 ? outline.chapters[chapterIndex] : null
  const previous = chapterIndex > 0 ? outline.chapters[chapterIndex - 1] : null
  const plan = chapter?.plan || null
  const skills = await getActiveSkillsForProject(workspace, projectRef)
  const world = await getWorldRelevant(workspace, project)
  const characters = await getCharactersRelevant(workspace, project)
  let styleProfile = null
  try {
    const rawProfile = await getStyleProfile(workspace, projectRef)
    styleProfile = isRecord(rawProfile) && isRecord(rawProfile.profile) ? rawProfile.profile : rawProfile
  } catch {}
  const originalBaseline = await buildOriginalNarrativeBaseline(workspace, project, skills)
  const activeRules = await (async () => {
    try {
      const state = await listAuthorPreferences(workspace, projectRef)
      return [...preferenceItems(state?.global), ...preferenceItems(state?.project)]
        .filter(item => item && item.status === 'active' && typeof item.text === 'string' && item.text.trim())
    } catch { return [] }
  })()
  const activeRulesText = styleRuleText(activeRules)
  const sceneKey = normalizeSceneContextKey(input.scene)
  const quantitativeScenes = styleProfile && isRecord(styleProfile.quantitative) && isRecord(styleProfile.quantitative.scenes) ? styleProfile.quantitative.scenes : null
  const sceneCard = sceneKey && quantitativeScenes && isRecord(quantitativeScenes[sceneKey]) ? quantitativeScenes[sceneKey] : null
  const recommended = await recommendCards(workspace, projectRef, { chapter: chapter?.id || '', query: input.query || '', emotion: input.emotion || '', limit: input.materialLimit || 2 })

  // Reuse the project-wide part across chapters. The cache key is based on
  // content hashes/revisions of the actual inputs, so edits to world rules,
  // skills, style archives or author preferences invalidate it immediately.
  const lockedWorld = world.filter(section => section.locked)
  const otherWorld = world.filter(section => !section.locked)
  const lockedWorldText = lockedWorld.map(section => `### ${section.title}\n${section.content}`).join('\n\n')
  const otherWorldText = otherWorld.map(section => `### ${section.title}\n${section.content}`).join('\n\n')
  const sharedKey = sha1(JSON.stringify({
    projectId: project.id, title: project.title, genre: project.genre || '', intro: project.intro || '', preferences: project.preferences || '',
    premise: project.documents.premise || '', styleGuide: project.documents.styleGuide || '', lockedWorldText, otherWorldText,
    defaultSkill: skills.defaultSkill ? [skills.defaultSkill.name, skills.defaultSkill.version] : null,
    originalBaseline: originalBaseline ? [originalBaseline.sourceId, originalBaseline.fileHash] : null,
    styleProfile: styleProfile ? [styleProfile.id || '', styleProfile.revision ?? '', styleProfile.updatedAt || '', styleProfile.sourceFingerprint || ''] : null,
    activeRulesText,
  }))
  // Static tier (P1-2): default preferences -> core settings -> style profile
  // -> character voice files. Special skills are appended to the message tail
  // later so the stable prefix never moves when they change.
  const sharedBundle = getSharedContextBundle(sharedKey, () => {
    const sharedSections = []
    if (skills.defaultSkill) pushSection(sharedSections, 1, '默认创作偏好（novel-creation-preferences，始终生效）', skills.defaultSkill.content, `.dsh/skills/${skills.defaultSkill.directory}/SKILL.md`, true, 'prefix')
    pushSection(sharedSections, 1, '作品元数据与创作偏好', `书名：${project.title}\n题材：${project.genre || '未设置'}\n简介：${project.intro || '未填写'}\n创作偏好：${project.preferences || '未另行设置（沿用默认偏好）'}`, `${project.directory}/.novel/project.json`, false, 'prefix')
    pushSection(sharedSections, 3, '故事内核（00_premise.md）', project.documents.premise, `${project.directory}/00_premise.md`, false, 'prefix')
    pushSection(sharedSections, 1, '世界观硬性规则（不得擅自变更）', lockedWorldText, `${project.directory}/01_world.md`, true, 'prefix')
    if (otherWorldText) pushSection(sharedSections, 5, '相关世界观设定', otherWorldText, `${project.directory}/01_world.md`, false, 'prefix')
    if (originalBaseline) pushSection(sharedSections, 2, '原作叙事基线与正文样本（续写优先对齐）', originalBaseline.text, `.dsh/novel-materials/texts/${originalBaseline.sourceId}.txt`, false, 'prefix')
    const savedStyle = styleProfile ? buildStyleProfileContext(styleProfile, []) : ''
    pushSection(sharedSections, 3, '文风档案（作者验收样本统计与已确认审美；不是硬模板）', savedStyle, `${project.directory}/.novel/style/profile.json`, false, 'prefix')
    if (activeRulesText) pushSection(sharedSections, 1, '作者已确认的文风规则（仅 active；与默认偏好冲突交作者裁决）', activeRulesText, `${project.directory}/.novel/style/preferences.json / .dsh/novel-materials/author-style-preferences.json`, true, 'prefix')
    pushSection(sharedSections, 2, '文风锚点', project.documents.styleGuide, `${project.directory}/04_state/style_guide.md`, false, 'prefix')
    return { sections: sharedSections }
  })
  const sharedHit = sharedBundle.hit
  const prefixSections = cloneContextSections(sharedBundle.bundle.sections)

  // Characters involved in this chapter plan / explicit list, or all if small.
  // Sorted by chapter relevance; core voice/persona fields get their own high
  // priority section per character so later characters are never half-cut.
  const planText = plan ? CHAPTER_SECTION_DEFS.map(def => plan[def.key] || '').join('\n') : ''
  const wantedNames = new Set((Array.isArray(input.characters) ? input.characters : []).map(String))
  const involved = characters.filter(character => {
    const parsed = parseMarkdownSections(character.content)
    const name = parsed.title || character.id
    return wantedNames.has(character.id) || wantedNames.has(name) || planText.includes(name) || (characters.length <= 4)
  })
  const charRelevance = character => {
    const parsed = parseMarkdownSections(character.content)
    const name = parsed.title || character.id
    if (wantedNames.has(character.id) || wantedNames.has(name)) return 0
    const mentions = name && planText ? planText.split(name).length - 1 : 0
    if (mentions > 0) return 1 / (1 + mentions)
    if (plan && (plan.pov || '').includes(name)) return 0.5
    return 2
  }
  const charOrder = new Map(characters.map((item, index) => [item.id, index]))
  involved.sort((a, b) => (charRelevance(a) - charRelevance(b)) || ((charOrder.get(a.id) || 0) - (charOrder.get(b.id) || 0)))
  const states = memory.characterStates.filter(state => involved.some(character => character.id === state.character))
  const coreBlocks = []
  const detailBlocks = []
  const CORE_CHAR_TITLES = new Set([
    '身份', '性格', '行为动机', '动机', '核心欲望',
    '语言习惯', '常用词汇与句式倾向', '说话长短、语气与称呼', '绝不会做的事', '当前状态',
  ])
  for (const character of involved) {
    const parsed = parseMarkdownSections(character.content)
    const state = states.find(item => item.character === character.id)
    const stateFields = state ? [
      ['位置', state['位置']], ['状态', state['状态']], ['已知', state['已知信息']],
      ['未知', state['未知信息']], ['关系', state['关系']], ['持有物', state['持有物']], ['更新章节', state['更新章节']],
    ].filter(([, value]) => typeof value === 'string' && value.trim()).map(([key, value]) => `${key}：${value}`) : []
    const stateText = stateFields.length ? `\n\n### 04_state 当前状态（权威账本）\n${stateFields.join('；')}` : ''
    const coreParts = parsed.sections.filter(section => CORE_CHAR_TITLES.has(section.title) && section.content).map(section => `### ${section.title}\n${section.content}`)
    const detailParts = parsed.sections.filter(section => !CORE_CHAR_TITLES.has(section.title) && section.content).map(section => `### ${section.title}\n${section.content}`)
    const coreBody = coreParts.length > 0 ? coreParts.join('\n\n') : character.content.trim().slice(0, 1500)
    coreBlocks.push(`# ${parsed.title || character.id}\n\n${coreBody}${stateText}`)
    // Push each character separately so a tight budget never slices a section
    // mid-character and leaves 7 half-listed cards.
    pushSection(prefixSections, 2, `角色核心档案：${parsed.title || character.id}（含声线与当前状态）`, coreBlocks[coreBlocks.length - 1], `${project.directory}/${character.file}`, false, 'prefix')
    prefixSections[prefixSections.length - 1].keepWhole = true
    if (detailParts.length > 0) detailBlocks.push(`# ${parsed.title || character.id}（补充档案）\n\n${detailParts.join('\n\n')}`)
  }
  if (detailBlocks.length > 0) pushSection(prefixSections, 5, '本章涉及角色补充细节（外貌、背景与关系等，预算宽裕时载入）', detailBlocks.join('\n\n---\n\n'), `${project.directory}/02_characters/`, false, 'prefix')

  // Semi-static tier: book outline and the current volume outline. Cached by
  // their own content hashes so adjacent chapters of one volume share the
  // exact same prefix bytes.
  const volume = chapter?.volume ? outline.volumes.find(item => item.id === chapter.volume) : null
  const bookOutlineText = outline.book.sections.map(section => `### ${section.title}\n${section.content}`).join('\n\n')
  const volumeOutlineText = volume ? [volume.goal, volume.conflictEscalation, volume.turningPoints, volume.newForeshadowing, volume.emotionalCurve, volume.volumeEnd].filter(Boolean).join('\n') : ''
  const semiKey = sha1(JSON.stringify({
    book: outline.book.sections.map(section => [section.title, section.content]),
    volume: volume ? [volume.id, volume.title, volumeOutlineText] : null,
  }))
  const semiBundle = getSharedContextBundle(`semi:${semiKey}`, () => {
    const semiSections = []
    pushSection(semiSections, 4, '全书大纲', bookOutlineText, `${project.directory}/03_outline/book.md`, false, 'prefix')
    if (volume) pushSection(semiSections, 3, `当前卷大纲：${volume.title}`, volumeOutlineText, `${project.directory}/03_outline/${volume.id}.md`, false, 'prefix')
    return { sections: semiSections }
  })
  prefixSections.push(...cloneContextSections(semiBundle.bundle.sections))

  // Dynamic tier: previous-chapter facts, current chapter plan, task input and
  // retrieved material cards. Everything below may change between chapters.
  const sections = []
  if (plan) pushSection(sections, 1, `本章详细章纲（${chapter.id} ${chapter.title}）`, CHAPTER_SECTION_DEFS.map(def => `### ${def.title}\n${plan[def.key] || '（未填写）'}`).join('\n\n'), `${project.directory}/03_outline/${chapter.id}.md`, true)
  else pushSection(sections, 2, '章节规划', '尚未创建章节大纲；当前为全书/卷级规划阶段。', `${project.directory}/03_outline/`)
  const genreExamplesText = formatGenreExamplesForWriting({ genre: project.genre || '', contextText: `${input.query || ''}\n${planText}`, maxPairs: 3 })
  if (genreExamplesText) pushSection(sections, 3, '题材正反例参照（同场景同情绪对照，学方法不照搬）', genreExamplesText, 'plugin:genre-examples.json')

  if (previous) {
    const summary = (memory.chapterSummaries || []).find(row => row.chapter === previous.id)
    pushSection(sections, 2, `上一章摘要（${previous.id} ${previous.title}）`, summary?.summary || '上一章尚无正式摘要。', `${project.directory}/04_state/memory/chapter_summaries.csv`)
    const previousAccepted = acceptedVersionOf(previous)
    if (previousAccepted) {
      try {
        const draft = await getChapterDraft(workspace, projectRef, previous.id, previousAccepted)
        pushSection(sections, 1, `上一章定稿结尾 2500 字（${previous.id} ${previousAccepted}）`, draft.content.slice(-2500), `${project.directory}/05_drafts/${previous.id}/${previousAccepted}.md`)
      } catch {}
    }
    if (!previousAccepted) {
      let loadedDraft = false
      if (input.includePreviousDraft === true && previous.current_version) {
        try {
          const draft = await getChapterDraft(workspace, projectRef, previous.id, previous.current_version)
          if (draft.content.trim()) {
            pushSection(sections, 2, `上一章未定稿草稿全文（${previous.id} ${draft.version}，仅供参考，不当正典）`, `> 注意：以下正文未经作者验收定稿，仅供本次连写语气与动作衔接参考，不属于正典；与已定稿内容、本章章纲或世界观规则冲突时，以后者为准。\n\n${draft.content}`, `${project.directory}/05_drafts/${previous.id}/${draft.version}.md`)
            loadedDraft = true
          }
        } catch {}
      }
      pushSection(sections, 4, '上一章正文状态', loadedDraft
        ? `上一章 ${previous.id} 尚无作者验收的定稿版本；作者本次已明确勾选载入未定稿草稿全文（仅供参考，不当正典）。`
        : `上一章 ${previous.id} 尚无作者验收的定稿版本；为避免把未经确认的草稿当成正典，本上下文不加载其最新草稿正文。`, `${project.directory}/04_state/chapter_progress.csv`)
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
  const constraints = [chapter ? `- 本章计划字数：${chapter.planned_words || '未设置'}` : '', input.goals ? `- 写作目标：${input.goals}` : '', input.constraints ? `- 限制：${input.constraints}` : '', '- 正式剧情、设定、正文定稿及记忆更新须经作者确认。']
    .filter(Boolean).join('\n')
  pushSection(sections, 1, '本章写作目标与限制', constraints, '用户输入 / 章纲', true)
  if (recommended.recommendations.length > 0) {
    const textValue = recommended.recommendations.map((item, index) => `${index + 1}. 《${item.title}》（id=${item.cardId}，匹配分 ${item.score}）\n   - 推荐理由：${item.reasons.join('；')}\n   - 适用位置：${item.position}\n   - 可迁移方法：${item.method}\n   - 风险：${item.risks.join('；') || '无明显风险，仍需原创化'}\n   - 原创化变体建议：${item.variationSuggestion}`).join('\n')
    pushSection(sections, 7, '智能检索出的素材参考（只借鉴方法）', textValue, '.dsh/novel-materials/library.json')
  }
  // P3-2: scene overrides stay in the dynamic tier so the stable prefix bytes
  // never move when the author switches scene; only differing metrics enter.
  if (sceneCard && isRecord(sceneCard.override) && Object.keys(sceneCard.override).length > 0) {
    const overrideLines = Object.entries(sceneCard.override).slice(0, 12).map(([metric, diff]) => {
      const delta = Number(diff?.delta)
      return `- ${metric}：${diff?.value}（总体基线 ${diff?.baseline}，差值 ${Number.isFinite(delta) && delta > 0 ? '+' : ''}${diff?.delta}）`
    })
    pushSection(sections, 6, `场景风格差异（${sceneCard.scene || sceneKey}，仅本次场景参考）`, `以下是作者已验收样本在该场景相对总体基线的差异，只作稀疏参考，不是硬性模板；与作者设定、章纲冲突时以后者为准。\n${overrideLines.join('\n')}`, `${project.directory}/.novel/style/profile.json`)
  }

  // Special skills are appended at the very tail of the message so toggling or
  // editing them never shifts the stable prefix. Priority stays 2 so the
  // budget allocator still reserves room for them before optional lore.
  const tailSections = []
  for (const skill of skills.specialSkills) pushSection(tailSections, 2, `作品专项 Skill：${skill.title}（仅本作绑定）`, skill.content, `.dsh/skills/${skill.directory}/SKILL.md`, false, 'tail')
  const allSections = [...prefixSections, ...sections, ...tailSections]

  // Budget allocation. Mandatory sections (default preference, locked core
  // settings, current chapter plan and writing constraints) are never dropped
  // or silently truncated. In token mode every stable-prefix section is also
  // protected, which guarantees the prefix stays byte-identical across
  // adjacent chapters instead of depending on this chapter's dynamic length.
  for (const section of allSections) {
    section.budgetClass = section.mandatory || (tokenMode && section.tier === 'prefix') ? 'protected' : 'compressible'
    section.compressed = false
  }
  applyValidatedContextCompression(allSections, input.compression)

  const sectionHeader = section => `\n\n## ${section.title}\n（来源：${section.source}）\n`
  const renderSection = section => `${sectionHeader(section)}${section.includedText}\n`
  // Stable prefix first (static -> semi-static), then the dynamic chapter
  // block, then special skills. The prefix header intentionally carries no
  // timestamp/chapter id so adjacent chapters share it byte-for-byte.
  const prefixHeader = `# 写作上下文：${project.title}\n\n> 稳定前缀：默认偏好、核心设定、文风档案、角色语言档案与全书/卷纲。同一作品相邻章节的这部分保持一致；变化只出现在动态部分。\n`
  const dynamicHeader = `\n\n# 本章任务上下文（动态部分）\n\n> 自动组装时间：${new Date().toISOString()}；${tokenMode ? `token 预算：${maxTokens}` : `字符预算：${maxChars}`}${chapter ? `；章节：${chapter.id} ${chapter.title}` : ''}。\n> 本上下文只供本次写作参考。文件是权威来源；正式剧情、设定与定稿仍须作者确认。\n`
  const mandatorySections = allSections.filter(section => section.mandatory)
  if (!tokenMode) {
    // Legacy character budget: kept for existing callers and saved logs.
    const effectiveBudget = Math.max(0, maxChars - 480)
    const requiredChars = mandatorySections.reduce((sum, section) => sum + sectionHeader(section).length + section.text.length, 0)
    if (requiredChars > effectiveBudget) {
      const titles = mandatorySections.map(section => section.title).join('、')
      const protectedDetails = mandatorySections.map(section => ({
        title: section.title, source: section.source, tier: section.tier, mandatory: true,
        budgetClass: 'protected', chars: section.text.length,
        tokens: estimateContextTokens(sectionHeader(section) + section.text),
      }))
      throw contextError(
        'context-budget-insufficient',
        `当前字符预算 ${maxChars} 不足以容纳必要的核心设定与创作约束（至少需要 ${requiredChars + 480} 字符，包含：${titles}）。系统不会静默丢弃它们；请提高 maxChars 或由作者精简这些内容。`,
        {
          budgetMode: 'chars', budgetChars: maxChars, requiredChars: requiredChars + 480,
          requiredTokens: estimateContextTokens(prefixHeader) + estimateContextTokens(dynamicHeader)
            + protectedDetails.reduce((sum, item) => sum + item.tokens, 0),
          protectedSections: protectedDetails,
        },
      )
    }
    let remaining = effectiveBudget - requiredChars
    for (const section of mandatorySections) {
      section.includedText = section.text
      section.includedChars = section.text.length
      section.truncated = false
    }
    const optional = allSections
      .map((section, index) => ({ section, index }))
      .filter(entry => !entry.section.mandatory)
      .sort((a, b) => a.section.priority - b.section.priority || a.index - b.index)
    for (const { section } of optional) {
      const header = sectionHeader(section)
      const available = remaining - header.length
      if (available <= 80) { section.includedChars = 0; section.excludedByBudget = true; continue }
      let body = section.text
      if (body.length > available && section.keepWhole) {
        section.includedChars = 0
        section.excludedByBudget = true
        continue
      }
      if (body.length > available) {
        body = `${body.slice(0, Math.max(0, available - 28))}\n…[本节因上下文预算截断]`
        section.truncated = true
      }
      section.includedText = body
      section.includedChars = body.length
      remaining -= header.length + body.length
    }
  } else {
    const fixedTokens = estimateContextTokens(prefixHeader) + estimateContextTokens(dynamicHeader) + 8
    const sectionBudget = maxTokens - fixedTokens
    const protectedSections = allSections.filter(section => section.budgetClass === 'protected')
    const protectedDetails = protectedSections.map(section => ({
      title: section.title, source: section.source, tier: section.tier, mandatory: section.mandatory === true,
      budgetClass: 'protected', chars: section.text.length,
      tokens: estimateContextTokens(sectionHeader(section)) + estimateContextTokens(section.text),
    }))
    const requiredSectionTokens = protectedDetails.reduce((sum, item) => sum + item.tokens, 0)
    if (requiredSectionTokens > sectionBudget) {
      const requiredTokens = fixedTokens + requiredSectionTokens
      const titles = protectedDetails.map(item => `${item.title}（${item.tokens} tokens）`).join('、')
      throw contextError(
        'context-budget-insufficient',
        `当前 token 预算 ${maxTokens} 不足以容纳受保护内容（至少需要 ${requiredTokens} tokens，包含：${titles}）。系统不会静默丢弃或截断必选内容与稳定前缀；请提高 maxTokens 或由作者精简这些内容。`,
        {
          budgetMode: 'tokens', budgetTokens: maxTokens, requiredTokens,
          fixedOverheadTokens: fixedTokens, protectedSections: protectedDetails,
          sections: allSections.map(section => ({
            title: section.title, source: section.source, tier: section.tier, mandatory: section.mandatory === true,
            budgetClass: section.budgetClass, chars: section.text.length, tokens: estimateContextTokens(section.text),
          })),
        },
      )
    }
    let remaining = sectionBudget - requiredSectionTokens
    for (const section of protectedSections) {
      section.includedText = section.text
      section.includedChars = section.text.length
      section.truncated = false
    }
    const optional = allSections
      .map((section, index) => ({ section, index }))
      .filter(entry => entry.section.budgetClass !== 'protected')
      .sort((a, b) => a.section.priority - b.section.priority || a.index - b.index)
    for (const { section } of optional) {
      const headerTokens = estimateContextTokens(sectionHeader(section))
      const available = remaining - headerTokens
      if (available < 120) { section.includedChars = 0; section.excludedByBudget = true; continue }
      let body = section.text
      if (estimateContextTokens(body) > available) {
        if (section.keepWhole) { section.includedChars = 0; section.excludedByBudget = true; continue }
        body = truncateTextToTokenBudget(body, available, '\n…[本节因上下文预算截断]')
        if (!body) { section.includedChars = 0; section.excludedByBudget = true; continue }
        section.truncated = true
      }
      section.includedText = body
      section.includedChars = body.length
      remaining -= headerTokens + estimateContextTokens(body)
    }
  }
  for (const section of allSections) {
    section.includedTokens = section.includedChars > 0 ? estimateContextTokens(section.includedText) : 0
  }
  const included = allSections.filter(section => section.includedChars > 0)
  const prefixText = prefixHeader + prefixSections.filter(section => section.includedChars > 0).map(renderSection).join('')
  const dynamicText = dynamicHeader + sections.filter(section => section.includedChars > 0).map(renderSection).join('')
  const tailText = tailSections.filter(section => section.includedChars > 0).map(renderSection).join('')
  const textValue = prefixText + dynamicText + tailText
  const estimatedTokens = estimateContextTokens(textValue)
  const prefixHash = sha1(prefixText)
  const record = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    projectId: project.id,
    projectTitle: project.title,
    chapterId: chapter?.id || '',
    chapterTitle: chapter?.title || '',
    maxChars,
    maxTokens,
    budgetMode,
    actualChars: textValue.length,
    estimatedTokens,
    defaultSkill: skills.defaultSkill ? skills.defaultSkill.name : null,
    specialSkills: skills.specialSkills.map(skill => skill.name),
    skillConflicts: skills.conflicts,
    cache: {
      sharedHit, sharedKey, styleProfileRevision: styleProfile?.revision ?? null,
      activeStyleRuleCount: activeRules.length, voiceCharacterCount: involved.length,
      prefixHash, prefixChars: prefixText.length,
    },
    cardIds: recommended.recommendations.map(item => item.cardId),
    sections: allSections.map(section => ({
      title: section.title, source: section.source, tier: section.tier, priority: section.priority,
      mandatory: section.mandatory === true, budgetClass: section.budgetClass,
      includedChars: section.includedChars, tokens: section.includedTokens,
      truncated: section.truncated === true, excludedByBudget: section.excludedByBudget === true,
      compressed: section.compressed === true,
    })),
    inputs: { query: input.query || '', emotion: input.emotion || '', goals: input.goals || '', constraints: input.constraints || '', scene: input.scene || '' },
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
    tokens: estimatedTokens,
    budget: tokenMode ? null : maxChars,
    budgetTokens: tokenMode ? maxTokens : null,
    maxTokens,
    budgetMode,
    included: included.map(section => ({
      title: section.title, source: section.source, mandatory: section.mandatory === true,
      budgetClass: section.budgetClass, includedChars: section.includedChars, tokens: section.includedTokens,
      truncated: section.truncated === true, compressed: section.compressed === true,
    })),
    excluded: allSections.filter(section => section.includedChars === 0).map(section => ({ title: section.title, source: section.source })),
    cards: recommended.recommendations,
    skillConflicts: skills.conflicts,
    cache: record.cache,
    provenancePath,
  }
}
