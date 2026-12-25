/**
 * Style learning centre for the novel-materials plugin.
 *
 * Deterministic, offline, model-free. Objective metrics are computed by
 * analytics-core.analyzeText plus transparent word-list / punctuation
 * heuristics. Subjective preferences come only from the author (manual input
 * or author-confirmed edit provenance). Nothing here auto-edits manuscripts or
 * gates chapters.
 *
 * Persisted files (all writes share the project workspace lock / journaled
 * project transaction; the workspace-global preferences file is written with
 * the atomic writer while that same lock is held):
 *   <project>/.novel/style/profile.json
 *   <project>/.novel/style/preferences.json
 *   <project>/.novel/style/detector-settings.json
 *   <workspace>/.dsh/novel-materials/author-style-preferences.json
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LibraryError, isRecord } from './core.js'
import {
  analyzeText, normalizeDetectorOptions, normalizeToneWhitelist, stripDialogueQuotes,
} from './analytics-core.js'
import { writeJsonAtomic } from './atomic-write.js'
import {
  CHARACTER_FIELDS,
  getCharacters,
  getProject,
  withProjectRead,
  withProjectTransaction,
} from './project-store.js'
import { acceptedVersionOf, getChapterDraft, getOutline } from './project-outline.js'
import { runRenweiFingerprint } from './renwei-adapter.js'
import {
  sanitizePreferenceText, preferenceSceneFor, planCandidatePreferenceMerges,
  planPreferenceLifecycle, applyPreferenceUsage,
} from './preference-diff-core.js'

export { planPreferenceLifecycle, applyPreferenceUsage } from './preference-diff-core.js'
export { sanitizePreferenceText } from './preference-diff-core.js'

export const STYLE_PROFILE_REL = '.novel/style/profile.json'
export const STYLE_PREFERENCES_REL = '.novel/style/preferences.json'
export const STYLE_DETECTOR_SETTINGS_REL = '.novel/style/detector-settings.json'
export const GLOBAL_STYLE_PREFERENCES_REL = '.dsh/novel-materials/author-style-preferences.json'
export const STYLE_FORMAT_VERSION = 1
export const STYLE_METHOD = 'local-deterministic-style-v1'
export const STYLE_DISCLAIMER = '本档案由本地确定性统计与透明启发式生成，不调用模型，不判断作者身份；objective 是对作者样本的观察值而非硬性模板，主观偏好只来自作者明确确认。'
export const STYLE_DRIFT_DISCLAIMER = '文风漂移检查只比较持久化档案中的基线统计与本章的确定性启发式指标，阈值宽松；题材、场景（战斗、对话、高潮、回忆、视角切换）都会造成合理差异。结果只作为审稿证据，不自动修改正文，也不作为门禁；人物对白归属与声线变化均为低置信启发式提示。'

export const STYLE_LIMITS = Object.freeze({
  maxSamples: 60,
  maxSampleChars: 50000,
  maxTotalChars: 500000,
  largeRewriteSimilarity: 0.55,
  maxEvidencePerPreference: 5,
  maxEvidenceSnippetChars: 80,
  maxPreferenceTextChars: 500,
  maxPreferenceHistory: 20,
  maxListedItems: 20,
  maxConfirmedRules: 200,
})

export const PREFERENCE_STATUSES = Object.freeze(['pending', 'active', 'disabled', 'revoked', 'forgotten', 'superseded'])
export const PREFERENCE_SOURCES = Object.freeze(['author-edit', 'manual', 'author-confirmed'])
export const PREFERENCE_CONFIDENCES = Object.freeze(['low', 'medium', 'high'])

// ---------------------------------------------------------------------------
// Generic helpers

function nowIso() {
  return new Date().toISOString()
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}

/** Canonical text used for source fingerprints and author-edit hashes. */
export function canonicalStyleText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

/** sha256 of canonicalStyleText; exported so acceptance provenance can reuse it. */
export function hashStyleText(value) {
  return sha256Hex(canonicalStyleText(value))
}

/** Accepts sha256/sha1 digests of raw, LF-normalized or trimmed text. */
function textMatchesHash(value, expected) {
  if (typeof expected !== 'string' || expected.trim() === '') return false
  const wanted = expected.trim().toLowerCase()
  if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(wanted)) return false
  const raw = String(value ?? '')
  const lf = raw.replace(/\r\n?/g, '\n')
  const variants = [raw, lf, raw.trim(), lf.trim(), `${lf.trim()}\n`]
  for (const variant of variants) {
    if (sha256Hex(variant) === wanted) return true
    if (createHash('sha1').update(variant).digest('hex') === wanted) return true
  }
  return false
}

function nonSpaceLen(value) {
  return Array.from(String(value ?? '').replace(/\s+/gu, '')).length
}

function round4(value) {
  return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : 0
}

function share(part, total) {
  return total > 0 ? round4(part / total) : 0
}

function per1000(count, denominator) {
  return denominator > 0 ? round4((count / denominator) * 1000) : 0
}

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function clipText(value, max = STYLE_LIMITS.maxEvidenceSnippetChars) {
  const clean = String(value ?? '').replace(/\s+/gu, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, Math.max(1, max - 1))}…`
}

function normalizePhraseList(list) {
  const cleaned = [...new Set((Array.isArray(list) ? list : []).map(item => String(item ?? '').trim()).filter(Boolean))]
  return cleaned.filter(phrase => !cleaned.some(other => other !== phrase && other.length > phrase.length && other.includes(phrase)))
}

function countPhraseHits(text, phrases) {
  let count = 0
  for (const phrase of phrases) {
    if (!phrase) continue
    let cursor = 0
    while (cursor <= text.length - phrase.length) {
      const found = text.indexOf(phrase, cursor)
      if (found === -1) break
      count += 1
      cursor = found + phrase.length
    }
  }
  return count
}

function countRegexHits(text, regexes) {
  const spans = []
  for (const regex of regexes) {
    regex.lastIndex = 0
    let match
    let guard = 0
    while ((match = regex.exec(text)) !== null && guard < 1000) {
      guard += 1
      if (match[0].length === 0) { regex.lastIndex += 1; continue }
      spans.push({ start: match.index, end: match.index + match[0].length })
    }
    regex.lastIndex = 0
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  let count = 0
  let lastEnd = -1
  for (const span of spans) {
    if (span.start < lastEnd) continue
    count += 1
    lastEnd = span.end
  }
  return count
}

function splitStyleParagraphs(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(line => line !== '')
}

function normalizeSampleText(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : ''
}

function stringList(value, maxItems = 20, maxLen = 240) {
  if (typeof value === 'string') value = value.split(/\r?\n/u)
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const clean = item.trim().slice(0, maxLen)
    if (clean && !out.includes(clean)) out.push(clean)
    if (out.length >= maxItems) break
  }
  return out
}

// ---------------------------------------------------------------------------
// Transparent heuristic vocabularies (not hard rules; always reported as hints)

const DIALOGUE_CLOSERS = new Map([['“', '”'], ['「', '」'], ['『', '』']])

const PSYCHOLOGY_MARKERS = normalizePhraseList([
  '心想', '心里想', '心中暗道', '暗想', '想道', '只觉得', '意识到', '明白了', '回忆起', '记得', '内心',
  '心里', '思绪', '念头', '心思', '心底', '暗暗', '琢磨', '盘算', '思忖', '寻思', '料想', '猜不透', '回想起', '记忆',
])

const ACTION_MARKERS = normalizePhraseList([
  '冲上去', '冲过去', '冲了', '跑过', '跑去', '跑向', '跳起', '跳了', '扑向', '扑了', '扑来', '抓住', '抓起',
  '攥紧', '攥住', '拔出', '拔剑', '挥剑', '挥拳', '挥刀', '劈下', '劈向', '踢向', '踢开', '推开', '拽住', '拉住',
  '转身', '抬手', '抬头', '低头', '起身', '退后', '后退', '闪身', '躲开', '躲过', '拦住', '握住', '撞上', '撞向',
  '踹开', '跃起', '踏前', '踏上', '翻滚', '甩开', '拍案', '喝道', '吼道', '厉声', '冷笑',
])

const ENVIRONMENT_TERMS = normalizePhraseList([
  '雨', '雪', '风', '月', '阳光', '日光', '夜色', '暮色', '晨光', '雾', '云', '雷', '星光', '灯火', '烛火',
  '山', '河', '湖', '海', '树', '林', '花', '草', '石', '街', '巷', '屋', '窗', '门', '院', '墙', '天空', '空气',
])

const HUMOR_IRONY_MARKERS = normalizePhraseList([
  '笑了笑', '笑出声', '笑了一下', '冷笑', '嗤笑', '噗嗤', '忍不住笑', '调侃', '打趣', '揶揄', '讽刺', '讥讽',
  '嘲弄', '反讽', '白了一眼', '翻了个白眼', '撇嘴', '挑眉', '无语', '哭笑不得', '啼笑皆非', '哼了一声', '呵呵',
  '有意思', '真有意思', '倒是', '偏偏', '居然', '竟然',
])

const TRANSITION_MARKERS = normalizePhraseList([
  '与此同时', '另一边', '而在另一边', '画面一转', '镜头一转', '次日', '第二天', '翌日', '清晨', '傍晚', '入夜',
  '夜里', '深夜', '片刻后', '片刻之后', '过了一会儿', '不久后', '不久之后', '不多时', '须臾', '半晌', '随后',
  '之后', '三天后', '几日后', '转眼间', '眨眼间', '等到', '当夜', '当晚',
])

const OPENING_TIME_PLACE_PHRASES = normalizePhraseList([
  '清晨', '黄昏', '傍晚', '夜里', '深夜', '入夜', '天亮', '午夜', '雨', '雪', '风', '阳光', '月光', '夜色',
  '暮色', '晨光', '山', '街', '巷', '屋', '院', '城', '村', '天空', '空气',
])

const SUMMARY_END_MARKERS = [
  '这一刻', '终于明白', '终于懂得', '或许这就是', '也许这就是', '原来如此', '这就是人生', '这就是成长',
  '一切都会', '未来还很长', '才刚刚开始', '只是一个开始', '这大概就是',
]

const FUNCTION_HAN = new Set(Array.from('的了着过地得是在有和与就都也又还才只很太更最不没别未无之其此该每各某等'))

function stripDialogue(value) {
  return stripDialogueQuotes(value)
}

function topTerms(text, terms, limit = 8) {
  return terms.map(term => ({ term, count: countPhraseHits(text, [term]) }))
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count || b.term.length - a.term.length || (a.term < b.term ? -1 : 1))
    .slice(0, limit)
}

function countMarkersInParagraphs(paragraphs, phrases, regexes) {
  let total = 0
  let paragraphsHit = 0
  for (const paragraph of paragraphs) {
    const count = phrases ? countPhraseHits(paragraph, phrases) : countRegexHits(paragraph, regexes)
    if (count > 0) { total += count; paragraphsHit += 1 }
  }
  return { total, paragraphsHit }
}

function pickLengthStats(stats) {
  const source = isRecord(stats) ? stats : {}
  return {
    count: source.count || 0,
    min: source.min || 0,
    p10: source.p10 || 0,
    p25: source.p25 || 0,
    median: source.median || 0,
    p75: source.p75 || 0,
    p90: source.p90 || 0,
    mean: source.mean || 0,
    max: source.max || 0,
  }
}

function firstSentenceOf(paragraph) {
  const match = String(paragraph ?? '').match(/^[^。！？!?…]*[。！？!?…]+[”’」』）】》]?/u)
  return (match ? match[0] : String(paragraph ?? '')).trim()
}

function computeCoreMetrics(text, characters = []) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  const analysis = analyzeText(normalized)
  const nonSpace = analysis.nonSpaceChars || 0
  const paragraphs = splitStyleParagraphs(normalized)
  const paragraphCount = paragraphs.length

  const narration = stripDialogue(normalized)
  const narrationNonSpace = nonSpaceLen(narration)
  const pronounSource = narration.replace(/其他/gu, '')
  const firstCount = (pronounSource.match(/我们|我/gu) || []).length
  const thirdCount = (pronounSource.match(/他们|她们|它们|他|她|它/gu) || []).length
  const secondCount = (pronounSource.match(/你们|你|您/gu) || []).length
  const totalPronouns = firstCount + thirdCount + secondCount
  let dominant = 'unknown'
  if (totalPronouns >= 4) {
    const firstShare = firstCount / totalPronouns
    const thirdShare = thirdCount / totalPronouns
    const secondShare = secondCount / totalPronouns
    if (firstShare >= 0.6) dominant = 'first'
    else if (thirdShare >= 0.6) dominant = 'third'
    else if (secondShare >= 0.6) dominant = 'second'
    else dominant = 'mixed'
  }
  const narrativePerson = {
    dominant,
    firstPersonPer1000: per1000(firstCount, narrationNonSpace),
    thirdPersonPer1000: per1000(thirdCount, narrationNonSpace),
    secondPersonPer1000: per1000(secondCount, narrationNonSpace),
    firstShare: share(firstCount, totalPronouns),
    thirdShare: share(thirdCount, totalPronouns),
    secondShare: share(secondCount, totalPronouns),
    pronounCount: totalPronouns,
    narrationChars: narrationNonSpace,
    dialogueStripped: true,
    method: 'heuristic-pronoun-count-on-narration',
  }

  const dialogueParagraphs = paragraphs.filter(paragraph => /[“「『]/u.test(paragraph)).length
  const dialogue = {
    ratio: analysis.dialogueRatio,
    segmentsPer1000: per1000(analysis.dialogueSegments, nonSpace),
    paragraphRatio: share(dialogueParagraphs, paragraphCount),
    segments: analysis.dialogueSegments,
    dialogueChars: analysis.dialogueChars,
    method: 'quoted-chars-and-paragraphs',
  }

  const hanChars = normalized.match(/\p{Script=Han}/gu) || []
  let functionChars = 0
  for (const ch of hanChars) if (FUNCTION_HAN.has(ch)) functionChars += 1
  const infoDensity = hanChars.length > 0 ? round4(1 - functionChars / hanChars.length) : 0
  const rhythm = {
    sentencesPerParagraph: paragraphCount > 0 ? round4(analysis.sentenceCount / paragraphCount) : 0,
    sentencesPer1000Chars: per1000(analysis.sentenceCount, nonSpace),
    overlongSentenceRatio: share(analysis.overlongSentenceCount, analysis.sentenceCount),
    infoDensity,
    infoDensityBasis: '1 - 常见虚词汉字数 / 汉字总数（词表启发式）',
    paragraphCount,
    sentenceCount: analysis.sentenceCount,
  }

  const psychologyCount = countMarkersInParagraphs(paragraphs, PSYCHOLOGY_MARKERS)
  const actionCount = countMarkersInParagraphs(paragraphs, ACTION_MARKERS)
  const environmentCount = countMarkersInParagraphs(paragraphs, ENVIRONMENT_TERMS)
  const humorCount = countMarkersInParagraphs(paragraphs, HUMOR_IRONY_MARKERS)
  const transitionCount = countMarkersInParagraphs(paragraphs, TRANSITION_MARKERS)

  const phraseHits = analysis.repeatedPhrases.reduce((sum, item) => sum + item.count, 0)
  const sentenceHits = analysis.repeatedSentences.reduce((sum, item) => sum + item.count, 0)
  const repetition = {
    repeatedSentenceCount: analysis.repeatedSentences.length,
    repeatedPhraseCount: analysis.repeatedPhrases.length,
    repeatedParagraphStartCount: analysis.repeatedParagraphStarts.length,
    phraseHits,
    sentenceHits,
    phraseHitsPer1000: per1000(phraseHits, nonSpace),
    sentenceHitsPer1000: per1000(sentenceHits, nonSpace),
    topRepeatedPhrases: analysis.repeatedPhrases.slice(0, 8).map(item => ({ phrase: item.phrase, count: item.count })),
  }

  return {
    nonSpaceChars: nonSpace,
    analysis,
    narrativePerson,
    sentenceLength: pickLengthStats(analysis.sentenceStats),
    paragraphLength: pickLengthStats(analysis.paragraphStats),
    dialogue,
    rhythm,
    psychology: {
      markers: psychologyCount.total,
      per1000Chars: per1000(psychologyCount.total, nonSpace),
      paragraphShare: share(psychologyCount.paragraphsHit, paragraphCount),
      method: '词表启发式（内心/思考动词），仅作线索',
    },
    action: {
      markers: actionCount.total,
      per1000Chars: per1000(actionCount.total, nonSpace),
      paragraphShare: share(actionCount.paragraphsHit, paragraphCount),
      method: '动作词表启发式，仅作线索',
    },
    environment: {
      markers: environmentCount.total,
      per1000Chars: per1000(environmentCount.total, nonSpace),
      topTerms: topTerms(normalized, ENVIRONMENT_TERMS),
      method: '环境词表启发式（含单字，噪声较高），仅作线索',
    },
    humorIrony: {
      markers: humorCount.total,
      per1000Chars: per1000(humorCount.total, nonSpace),
      paragraphShare: share(humorCount.paragraphsHit, paragraphCount),
      method: '幽默/反讽词表启发式，低置信，仅作线索',
    },
    sceneTransitions: {
      markers: transitionCount.total,
      per1000Chars: per1000(transitionCount.total, nonSpace),
      topTerms: topTerms(normalized, TRANSITION_MARKERS),
      method: '场景转换词表启发式，仅作线索',
    },
    repetition,
    patterns: {
      topWords: analysis.topWords.slice(0, 15),
      topParagraphStarts: analysis.repeatedParagraphStarts.slice(0, 10).map(item => ({ text: item.text, count: item.count })),
    },
    characterVoices: analyzeCharacterVoices(normalized, characters),
  }
}

function computeOpenings(samples) {
  const rows = samples.map(sample => splitStyleParagraphs(sample.text)[0] || '').filter(Boolean)
  if (rows.length === 0) {
    return { sampled: 0, firstSentenceLengthMean: 0, dialogueOpeningRatio: 0, timeOrPlaceOpeningRatio: 0, questionRatio: 0, note: '无样本可统计首段特征。' }
  }
  let lengthSum = 0
  let dialogue = 0
  let timePlace = 0
  let question = 0
  for (const paragraph of rows) {
    const first = firstSentenceOf(paragraph)
    lengthSum += analyzeText(first).sentenceStats.mean || 0
    if (/^[“「『]/u.test(paragraph)) dialogue += 1
    if (OPENING_TIME_PLACE_PHRASES.some(term => paragraph.slice(0, 24).includes(term))) timePlace += 1
    if (/[？?]/u.test(first)) question += 1
  }
  return {
    sampled: rows.length,
    firstSentenceLengthMean: round4(lengthSum / rows.length),
    dialogueOpeningRatio: share(dialogue, rows.length),
    timeOrPlaceOpeningRatio: share(timePlace, rows.length),
    questionRatio: share(question, rows.length),
    note: '首段特征仅为标点/词表启发式线索，不代表完整叙事结构。',
  }
}

function computeEndings(samples) {
  const rows = samples.map(sample => splitStyleParagraphs(sample.text).slice(-1)[0] || '').filter(Boolean)
  if (rows.length === 0) {
    return { sampled: 0, dialogueEndingRatio: 0, strongEndingRatio: 0, summaryElevationRatio: 0, ellipsisEndingRatio: 0, note: '无样本可统计结尾特征。' }
  }
  let dialogue = 0
  let strong = 0
  let summary = 0
  let ellipsis = 0
  for (const last of rows) {
    if (/[”’」』）】》]$/u.test(last)) dialogue += 1
    if (/[！？!?][”’」』]?$/u.test(last)) strong += 1
    if (SUMMARY_END_MARKERS.some(marker => last.includes(marker))) summary += 1
    if (/[…][”’」』]?$/u.test(last)) ellipsis += 1
  }
  return {
    sampled: rows.length,
    dialogueEndingRatio: share(dialogue, rows.length),
    strongEndingRatio: share(strong, rows.length),
    summaryElevationRatio: share(summary, rows.length),
    ellipsisEndingRatio: share(ellipsis, rows.length),
    note: '结尾特征仅为标点/词表启发式线索，不代表完整收束方式。',
  }
}

// ---------------------------------------------------------------------------
// Voice profile helpers (character-card fields; never calls a model)

const DEFAULT_VOICE_FIELD_TITLES = Object.freeze({
  speechHabits: '语言习惯',
  speechVocabulary: '常用词汇',
  speechLength: '说话长短',
  speechUnderPressure: '压力下的表达',
  speechByRelationship: '对不同关系的说话方式',
  speechFormality: '称呼与正式度',
  speechForbidden: '禁用语/不会说的话',
  subtext: '潜台词习惯',
})
export const VOICE_FIELD_KEYS = Object.freeze(Object.keys(DEFAULT_VOICE_FIELD_TITLES))

function voiceFieldTitle(key) {
  return CHARACTER_FIELDS.find(field => field.key === key)?.title || DEFAULT_VOICE_FIELD_TITLES[key] || key
}

function readVoiceField(character, key) {
  if (!isRecord(character)) return ''
  const fromFields = isRecord(character.fields) ? character.fields[key] : undefined
  const value = fromFields !== undefined ? fromFields : character[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** Missing-data report for the character's voice sections. Never calls a model. */
export function voiceCompleteness(character) {
  const fields = VOICE_FIELD_KEYS.map(key => {
    const content = readVoiceField(character, key)
    return {
      key,
      title: voiceFieldTitle(key),
      present: content !== '',
      ...(content !== '' ? { preview: clipText(content, 60) } : {}),
    }
  })
  const presentCount = fields.filter(field => field.present).length
  const ratio = fields.length > 0 ? round4(presentCount / fields.length) : 0
  return {
    name: isRecord(character) && typeof character.name === 'string' ? character.name : '',
    present: presentCount,
    total: fields.length,
    ratio,
    complete: presentCount === fields.length,
    missing: fields.filter(field => !field.present).map(field => field.key),
    missingTitles: fields.filter(field => !field.present).map(field => field.title),
    fields,
  }
}

/** Voice sections that the context builder can show or flag as missing. */
export function describeVoiceProfile(character) {
  const completeness = voiceCompleteness(character)
  const present = completeness.fields.filter(field => field.present)
    .map(field => ({ key: field.key, title: field.title, content: readVoiceField(character, field.key) }))
  const missing = completeness.fields.filter(field => !field.present).map(field => ({ key: field.key, title: field.title }))
  return {
    name: completeness.name,
    present,
    missing,
    complete: completeness.complete,
    completeness: completeness.ratio,
    ratio: completeness.ratio,
    summary: completeness.complete
      ? '声线字段完整，可用于上下文提示和漂移检查。'
      : `声线字段仅填写 ${completeness.present}/${completeness.total} 项，缺少：${completeness.missingTitles.join('、')}。`,
    note: '这些字段是给写作/审稿的人物声线线索，不是硬性模板；缺失项应由作者补充，AI 不自动代填。',
  }
}

function collectSpeechSegments(text) {
  const segments = []
  const lineRe = /[^\r\n]+/g
  let match
  while ((match = lineRe.exec(text)) !== null) {
    const base = match.index
    const paragraph = match[0]
    const stack = []
    for (let index = 0; index < paragraph.length; index += 1) {
      const ch = paragraph[index]
      const closer = DIALOGUE_CLOSERS.get(ch)
      if (closer) { stack.push({ start: index, close: closer }); continue }
      const top = stack[stack.length - 1]
      if (!top || ch !== top.close) continue
      stack.pop()
      if (stack.length > 0) continue
      segments.push({
        start: base + top.start,
        end: base + index + 1,
        inner: paragraph.slice(top.start + 1, index),
      })
    }
  }
  return segments
}

function findSpeaker(segment, text, nameEntries) {
  const before = text.slice(Math.max(0, segment.start - 28), segment.start)
  const after = text.slice(segment.end, Math.min(text.length, segment.end + 28))
  let best = null
  for (const entry of nameEntries) {
    const beforeIndex = before.lastIndexOf(entry.name)
    if (beforeIndex !== -1) {
      const distance = before.length - (beforeIndex + entry.name.length) + 1
      if (!best || distance < best.distance) best = { entry, distance }
    }
    const afterIndex = after.indexOf(entry.name)
    if (afterIndex !== -1) {
      const distance = afterIndex + 1
      if (!best || distance < best.distance) best = { entry, distance }
    }
  }
  return best ? best.entry : null
}

function analyzeCharacterVoices(text, characters) {
  const nameEntries = (Array.isArray(characters) ? characters : [])
    .filter(character => isRecord(character) && typeof character.name === 'string' && character.name.trim() !== '')
    .map(character => ({ id: String(character.id || character.name), name: character.name.trim() }))
    .sort((a, b) => b.name.length - a.name.length)
  if (nameEntries.length === 0) return []
  const segments = collectSpeechSegments(text)
  const byCharacter = new Map()
  for (const segment of segments) {
    const speaker = findSpeaker(segment, text, nameEntries)
    if (!speaker) continue
    const length = nonSpaceLen(segment.inner)
    if (length === 0) continue
    if (!byCharacter.has(speaker.id)) byCharacter.set(speaker.id, { characterId: speaker.id, name: speaker.name, lengths: [], quotes: [] })
    const entry = byCharacter.get(speaker.id)
    entry.lengths.push(length)
    if (entry.quotes.length < 2) entry.quotes.push(clipText(segment.inner, 60))
  }
  return [...byCharacter.values()].map(entry => ({
    characterId: entry.characterId,
    name: entry.name,
    segments: entry.lengths.length,
    totalDialogueChars: entry.lengths.reduce((sum, value) => sum + value, 0),
    avgDialogueChars: round4(entry.lengths.reduce((sum, value) => sum + value, 0) / entry.lengths.length),
    quotes: entry.quotes,
  })).sort((a, b) => b.segments - a.segments || a.name.localeCompare(b.name, 'zh-CN'))
}

// ---------------------------------------------------------------------------
// Style profile persistence helpers

function emptySubjective() {
  return {
    likes: [],
    dislikes: [],
    perspective: '',
    humor: '',
    notes: '',
    confirmedPreferenceIds: [],
    confirmedRules: [],
    confirmedAt: '',
  }
}

function normalizeSubjectiveRecord(raw) {
  const source = isRecord(raw) ? raw : {}
  const confirmedRules = Array.isArray(source.confirmedRules)
    ? source.confirmedRules.filter(isRecord).map(rule => ({
      id: String(rule.id ?? ''),
      text: clipText(rule.text ?? '', 500),
      category: String(rule.category ?? ''),
      scope: rule.scope === 'global' ? 'global' : 'project',
    })).filter(rule => rule.id !== '' && rule.text !== '').slice(0, STYLE_LIMITS.maxConfirmedRules)
    : []
  return {
    likes: stringList(source.likes, STYLE_LIMITS.maxListedItems, 240),
    dislikes: stringList(source.dislikes, STYLE_LIMITS.maxListedItems, 240),
    perspective: typeof source.perspective === 'string' ? source.perspective.trim().slice(0, 80) : '',
    humor: typeof source.humor === 'string' ? source.humor.trim().slice(0, 500) : '',
    notes: typeof source.notes === 'string' ? source.notes.trim().slice(0, 2000) : '',
    confirmedPreferenceIds: stringList(source.confirmedPreferenceIds, STYLE_LIMITS.maxConfirmedRules, 80),
    confirmedRules,
    confirmedAt: typeof source.confirmedAt === 'string' ? source.confirmedAt : '',
  }
}

function applySubjectivePatch(existing, patch) {
  const base = normalizeSubjectiveRecord(existing)
  const source = isRecord(patch) ? (isRecord(patch.subjective) ? { ...patch.subjective, ...patch } : patch) : {}
  const next = { ...base }
  if (source.likes !== undefined) next.likes = source.likes === null ? [] : stringList(source.likes, STYLE_LIMITS.maxListedItems, 240)
  if (source.dislikes !== undefined) next.dislikes = source.dislikes === null ? [] : stringList(source.dislikes, STYLE_LIMITS.maxListedItems, 240)
  if (source.perspective !== undefined) next.perspective = source.perspective === null ? '' : String(source.perspective).trim().slice(0, 80)
  if (source.humor !== undefined) next.humor = source.humor === null ? '' : String(source.humor).trim().slice(0, 500)
  if (source.notes !== undefined) next.notes = source.notes === null ? '' : String(source.notes).trim().slice(0, 2000)
  return next
}

function createMinimalProfile(projectId, existing, now) {
  return {
    formatVersion: STYLE_FORMAT_VERSION,
    id: existing && typeof existing.id === 'string' && existing.id !== '' ? existing.id : `style_${randomUUID().slice(0, 12)}`,
    projectId,
    createdAt: existing && typeof existing.createdAt === 'string' && existing.createdAt !== '' ? existing.createdAt : now,
    updatedAt: now,
    revision: existing && Number.isFinite(existing.revision) ? existing.revision : 0,
    sourceFingerprint: '',
    sources: [],
    objective: null,
    subjective: normalizeSubjectiveRecord(existing?.subjective),
    warnings: ['尚未生成客观文风档案（objective 为 null）；当前只保存作者主观偏好与已确认规则。'],
    disclaimer: STYLE_DISCLAIMER,
  }
}

async function readJsonSession(session, rel, code, label) {
  const raw = await session.read(rel)
  if (raw === null) return null
  let parsed
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch {
    throw new LibraryError(code, `${label}不是合法 JSON，未修改原文件。`)
  }
  if (!isRecord(parsed)) throw new LibraryError(code, `${label}格式无效，未修改原文件。`)
  return parsed
}

// ---------------------------------------------------------------------------
// Sample collection

/**
 * Read the author's accepted chapter versions (getOutline/getChapterDraft) and
 * optional caller-supplied samples. Reference samples without
 * rightsConfirmed === true are rejected with LibraryError('rights-not-confirmed').
 * Returned `samples[].text` is transient and never persisted into profile.json.
 */
export async function collectStyleSamples(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const warnings = []
  const samples = []
  const seen = new Set()
  const maxSamples = clampInt(opts.maxSamples, STYLE_LIMITS.maxSamples, 1, STYLE_LIMITS.maxSamples)
  const maxSampleChars = clampInt(opts.maxSampleChars, STYLE_LIMITS.maxSampleChars, 200, STYLE_LIMITS.maxSampleChars)
  const maxTotalChars = clampInt(opts.maxTotalChars, STYLE_LIMITS.maxTotalChars, 200, STYLE_LIMITS.maxTotalChars)
  const limits = { maxSamples, maxSampleChars, maxTotalChars }
  let totalChars = 0

  const pushSample = (meta, rawText) => {
    let body = normalizeSampleText(rawText)
    if (body === '') return false
    if (samples.length >= maxSamples) {
      if (!warnings.some(item => item.includes(`样本数量`))) warnings.push(`样本数量达到上限 ${maxSamples}，其余样本未纳入。`)
      return false
    }
    let chars = Array.from(body)
    if (chars.length > maxSampleChars) {
      body = chars.slice(0, maxSampleChars).join('')
      chars = Array.from(body)
      warnings.push(`样本“${meta.title}”超过 ${maxSampleChars} 字符，已截断后用于统计。`)
    }
    const remaining = maxTotalChars - totalChars
    if (remaining <= 0) {
      if (!warnings.some(item => item.includes(`总字数`))) warnings.push(`样本总字数达到上限 ${maxTotalChars}，其余样本未纳入。`)
      return false
    }
    const nonSpace = nonSpaceLen(body)
    if (nonSpace > remaining) {
      body = Array.from(body.replace(/\s+/gu, '')).slice(0, remaining).join('')
      warnings.push(`样本总字数达到上限 ${maxTotalChars}，样本“${meta.title}”已截断。`)
    }
    const hash = sha256Hex(canonicalStyleText(body))
    const dedupeKey = `${meta.origin}:${hash}`
    if (seen.has(dedupeKey)) return false
    seen.add(dedupeKey)
    const sample = {
      title: meta.title,
      origin: meta.origin,
      ...(meta.chapterId ? { chapterId: meta.chapterId } : {}),
      ...(meta.version ? { version: meta.version } : {}),
      hash,
      rightsConfirmed: meta.rightsConfirmed === true,
      chars: nonSpaceLen(body),
      text: body,
    }
    samples.push(sample)
    totalChars += sample.chars
    return true
  }

  const requestedIds = []
  for (const rawId of [opts.chapter, opts.chapterId, ...(Array.isArray(opts.chapters) ? opts.chapters : [])]) {
    if (typeof rawId === 'string' && rawId.trim() !== '') requestedIds.push(rawId.trim())
  }
  const wantedIds = [...new Set(requestedIds)]
  const explicitRequest = wantedIds.length > 0
  if (opts.includeAccepted !== false) {
    const outline = await getOutline(workspace, projectRef)
    const byId = new Map(outline.chapters.map(chapter => [chapter.id, chapter]))
    let selected
    if (explicitRequest) {
      selected = wantedIds.map(id => {
        const chapter = byId.get(id)
        if (!chapter) throw new LibraryError('chapter-not-found', `找不到章节：${id}`)
        return chapter
      })
    } else {
      selected = outline.chapters
    }
    for (const chapter of selected) {
      if (samples.length >= maxSamples) break
      const version = acceptedVersionOf(chapter) || (chapter.status === '已定稿' ? (chapter.accepted_version || '') : '')
      if (!version) {
        if (explicitRequest) throw new LibraryError('chapter-not-accepted', `章节 ${chapter.id} 尚未有作者已验收版本，不能作为文风样本。`)
        continue
      }
      let draft
      try {
        draft = await getChapterDraft(workspace, projectRef, chapter.id, version)
      } catch (error) {
        if (explicitRequest) throw error
        warnings.push(`章节 ${chapter.id} 的验收版本 ${version} 读取失败，已跳过。`)
        continue
      }
      const body = normalizeSampleText(draft.content)
      if (body === '') {
        if (explicitRequest) throw new LibraryError('draft-empty', `章节 ${chapter.id} 的验收版本为空。`)
        continue
      }
      pushSample({
        title: String(chapter.title || chapter.id).trim().slice(0, 120) || chapter.id,
        origin: 'author',
        chapterId: chapter.id,
        version: draft.version || version,
        rightsConfirmed: true,
      }, body)
    }
  }

  if (Array.isArray(opts.samples)) {
    for (const [index, raw] of opts.samples.entries()) {
      if (!isRecord(raw)) throw new LibraryError('invalid-sample', `第 ${index + 1} 个样本格式无效。`)
      const origin = raw.origin === undefined ? 'author' : raw.origin
      if (origin !== 'author' && origin !== 'reference') throw new LibraryError('invalid-sample-origin', `第 ${index + 1} 个样本的 origin 只能是 author 或 reference。`)
      if (origin === 'reference' && raw.rightsConfirmed !== true) {
        throw new LibraryError('rights-not-confirmed', `参考样本“${String(raw.title ?? index + 1).slice(0, 60)}”未确认有权使用（rightsConfirmed 必须为 true），已拒绝收集。`)
      }
      if (typeof raw.text !== 'string' || raw.text.trim() === '') throw new LibraryError('invalid-sample', `第 ${index + 1} 个样本缺少正文。`)
      const title = String(raw.title ?? '').trim().slice(0, 120) || `样本 ${index + 1}`
      const chapterId = typeof raw.chapterId === 'string' && /^ch_\d+$/.test(raw.chapterId.trim()) ? raw.chapterId.trim() : ''
      const version = typeof raw.version === 'string' && /^v\d+$/.test(raw.version.trim()) ? raw.version.trim() : ''
      pushSample({
        title,
        origin,
        ...(chapterId ? { chapterId } : {}),
        ...(version ? { version } : {}),
        rightsConfirmed: origin === 'author' ? true : raw.rightsConfirmed === true,
      }, raw.text)
    }
  }

  return { samples, totalChars, warnings, limits }
}

// ---------------------------------------------------------------------------
// Objective profile

const BASE_OBJECTIVE_WARNINGS = [
  '客观统计（人称、句长、段长、对话比例、节奏、词频等）只是对作者样本的观察值，不是必须复刻的硬性模板。',
  '心理、动作、环境、幽默反讽、场景转换、开篇、结尾与人物声线均由词表/标点启发式估计，只能作为线索，不代表精确测量；误判时请以作者判断为准。',
  '人物对白归属依据人物名与引号/提示语的邻近关系启发式估计，旁白、无提示语对白、多人同段或代称可能误归。',
]

function buildStyleObjective(samples, characters = []) {
  const joined = samples.map(sample => sample.text).join('\n\n')
  const core = computeCoreMetrics(joined, characters)
  return {
    sampleCount: samples.length,
    totalChars: core.nonSpaceChars,
    narrativePerson: core.narrativePerson,
    sentenceLength: core.sentenceLength,
    paragraphLength: core.paragraphLength,
    dialogue: core.dialogue,
    rhythm: core.rhythm,
    psychology: core.psychology,
    action: core.action,
    environment: core.environment,
    humorIrony: core.humorIrony,
    sceneTransitions: core.sceneTransitions,
    openings: computeOpenings(samples),
    endings: computeEndings(samples),
    repetition: core.repetition,
    patterns: core.patterns,
    characterVoices: core.characterVoices.map(voice => ({
      characterId: voice.characterId,
      name: voice.name,
      segments: voice.segments,
      avgDialogueChars: voice.avgDialogueChars,
    })),
    heuristicsNote: '心理/动作/环境/幽默/场景转换/开篇结尾/人物对白归属均为透明词表或标点启发式，只作线索。',
  }
}

function sourceMetadata(sample) {
  return {
    title: sample.title,
    origin: sample.origin,
    ...(sample.chapterId ? { chapterId: sample.chapterId } : {}),
    ...(sample.version ? { version: sample.version } : {}),
    hash: sample.hash,
    rightsConfirmed: sample.rightsConfirmed,
    chars: sample.chars,
  }
}

/**
 * Collect samples, compute deterministic objective statistics and persist
 * .novel/style/profile.json. If the persisted profile already has the same
 * source fingerprint and force !== true, analysis is skipped and the existing
 * profile is returned with reused:true.
 */
export async function generateStyleProfile(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  // Read project first so a bad projectRef fails before any sampling work.
  await getProject(workspace, projectRef)
  const collected = await collectStyleSamples(workspace, projectRef, opts)
  if (collected.samples.length === 0) {
    throw new LibraryError('no-style-samples', '没有可用于提炼文风的作者已验收章节或授权参考样本。')
  }
  let characters = []
  try { characters = (await getCharacters(workspace, projectRef)).characters || [] } catch { characters = [] }
  const sources = collected.samples.map(sourceMetadata)
  const sourceFingerprint = sha256Hex(JSON.stringify(sources))
  const warnings = [
    ...new Set([
      ...collected.warnings,
      ...BASE_OBJECTIVE_WARNINGS,
      ...(characters.length === 0 ? ['项目尚未创建人物卡，无法建立人物声线基线；可在补充人物卡后重新生成档案。'] : []),
    ]),
  ]
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const existing = await readJsonSession(session, STYLE_PROFILE_REL, 'invalid-style-profile', '文风档案')
    if (existing && opts.force !== true && existing.sourceFingerprint === sourceFingerprint && isRecord(existing.objective)) {
      return { profile: existing, reused: true }
    }
    const now = nowIso()
    const objective = buildStyleObjective(collected.samples, characters)
    try {
      const upstreamFingerprint = runRenweiFingerprint(collected.samples.map(sample => sample.text).join('\n\n'))
      if (upstreamFingerprint.available) {
        objective.renweiFingerprint = {
          source: 'MAXCUK/renwei@476dc23138bee549df2fac3f76484552b59a8e57',
          metrics: upstreamFingerprint.metrics,
          notes: upstreamFingerprint.notes || [],
          usage: '指标仅作客观基线与漂移提醒；不阻断、不自动改写。',
        }
      }
    } catch {}
    const profile = {
      formatVersion: STYLE_FORMAT_VERSION,
      id: existing && typeof existing.id === 'string' && existing.id !== '' ? existing.id : `style_${randomUUID().slice(0, 12)}`,
      projectId: meta.id,
      createdAt: existing && typeof existing.createdAt === 'string' && existing.createdAt !== '' ? existing.createdAt : now,
      updatedAt: now,
      revision: (existing && Number.isFinite(existing.revision) ? existing.revision : 0) + 1,
      sourceFingerprint,
      sources,
      objective,
      ...(existing && existing.sourceFingerprint === sourceFingerprint && isRecord(existing.quantitative) ? { quantitative: existing.quantitative } : {}),
      subjective: normalizeSubjectiveRecord(existing?.subjective),
      warnings,
      disclaimer: STYLE_DISCLAIMER,
    }
    await session.write(STYLE_PROFILE_REL, `${JSON.stringify(profile, null, 2)}\n`)
    return { profile, reused: false }
  }, { kind: 'generate-style-profile', purpose: 'generate style profile' })
}

// ---------------------------------------------------------------------------
// P3-2: quantitative style layer (author-accepted chapters only)

export const QUANTITATIVE_STYLE_MIN_CHARS = 6000
export const QUANTITATIVE_SCENE_MIN_CHARS = 800
export const QUANTITATIVE_STYLE_METHOD = 'local-deterministic-quant-v1'
const QUANTITATIVE_OVERRIDE_RELATIVE_THRESHOLD = 0.15
const QUANTITATIVE_SCENE_KEYS = Object.freeze({ dialogue: '对话', fight: '打斗', ensemble: '群像' })
const QUANTITATIVE_SCENE_ALIASES = Object.freeze({
  '对话': 'dialogue', '对白': 'dialogue', dialogue: 'dialogue',
  '打斗': 'fight', '战斗': 'fight', fight: 'fight', action: 'fight',
  '群像': 'ensemble', ensemble: 'ensemble', '群戏': 'ensemble',
})
const QUANTITATIVE_ADJECTIVES = normalizePhraseList([
  '温柔', '冰冷', '寒冷', '温暖', '炎热', '巨大', '渺小', '明亮', '昏暗', '安静', '嘈杂', '寂静', '喧闹',
  '漂亮', '美丽', '英俊', '丑陋', '愤怒', '悲伤', '高兴', '快乐', '痛苦', '焦急', '紧张', '平静', '严肃',
  '沉重', '轻松', '坚定', '犹豫', '疑惑', '惊讶', '恐惧', '雪白', '通红', '漆黑', '碧绿', '金黄', '认真',
  '仔细', '缓慢', '迅速', '轻轻', '慢慢', '缓缓', '微微', '淡淡', '深深', '苍白', '红润', '湿润', '干燥',
  '破旧', '崭新', '古老', '年轻', '苍老', '瘦削', '高大', '矮小', '宽阔', '狭窄', '深邃', '清澈', '浑浊',
])
const QUANTITATIVE_SUBJECTS = ['我们', '你们', '他们', '她们', '它们', '咱们', '大家', '众人', '我', '你', '您', '他', '她', '它']
const QUANTITATIVE_STOP_HAN = new Set(Array.from('的了是在我你他她它们这那不和与就都也很还又被把给让到上下里中说说道着过地得一个吗呢吧啊呀么其之而或但却因所以于为对从向跟比能会要可没有'))

function quantSceneKey(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  return QUANTITATIVE_SCENE_ALIASES[raw] || QUANTITATIVE_SCENE_ALIASES[raw.toLowerCase()] || ''
}

function quantSceneLabels(value) {
  const list = Array.isArray(value) ? value : [value]
  const out = []
  for (const item of list) {
    const key = quantSceneKey(item)
    if (key && !out.includes(key)) out.push(key)
  }
  return out
}

function quantSentenceLengths(text) {
  return String(text ?? '').split(/[。！？!?…]+/u)
    .map(fragment => nonSpaceLen(fragment.replace(/[“”「」『』（）()《》〈〉【】\n]/gu, '')))
    .filter(length => length > 0)
}

function quantPercentile(sorted, ratio) {
  if (sorted.length === 0) return 0
  const position = (sorted.length - 1) * ratio
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

function quantSentenceStats(lengths) {
  const sorted = [...lengths].sort((a, b) => a - b)
  const count = sorted.length
  const mean = count > 0 ? sorted.reduce((sum, value) => sum + value, 0) / count : 0
  const variance = count > 0 ? sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count : 0
  const std = Math.sqrt(variance)
  const shareOf = predicate => (count > 0 ? round4(sorted.filter(predicate).length / count) : 0)
  return {
    count,
    mean: round4(mean),
    std: round4(std),
    cv: mean > 0 ? round4(std / mean) : 0,
    min: count > 0 ? sorted[0] : 0,
    p10: round4(quantPercentile(sorted, 0.1)),
    p25: round4(quantPercentile(sorted, 0.25)),
    median: round4(quantPercentile(sorted, 0.5)),
    p75: round4(quantPercentile(sorted, 0.75)),
    p90: round4(quantPercentile(sorted, 0.9)),
    max: count > 0 ? sorted[count - 1] : 0,
    buckets: {
      short: shareOf(length => length <= 12),
      medium: shareOf(length => length > 12 && length < 36),
      long: shareOf(length => length >= 36),
    },
    bucketBounds: { shortMax: 12, longMin: 36 },
  }
}

function quantSynonymCycle(text, windowChars = 200) {
  const lastSeen = new Map()
  let repeats = 0
  let nearRepeats = 0
  for (let index = 0; index + 1 < text.length; index += 1) {
    const first = text[index]
    const second = text[index + 1]
    if (!/\p{Script=Han}/u.test(first) || !/\p{Script=Han}/u.test(second)) continue
    if (QUANTITATIVE_STOP_HAN.has(first) || QUANTITATIVE_STOP_HAN.has(second)) continue
    const bigram = first + second
    if (lastSeen.has(bigram)) {
      repeats += 1
      if (index - lastSeen.get(bigram) <= windowChars) nearRepeats += 1
    }
    lastSeen.set(bigram, index)
  }
  return {
    rate: repeats > 0 ? round4((repeats - nearRepeats) / repeats) : 0,
    repeatedBigrams: repeats,
    nearRepeats,
    windowChars,
    method: '实词（双字）重复中，间隔超过窗口才再次出现的比例；越高表示越倾向换词或延后重复。词表/窗口启发式，仅作观察。',
  }
}

function quantSubjectOmission(text, characters) {
  const narration = stripDialogue(text)
  const sentences = narration.split(/[。！？!?…\n]+/u)
    .map(sentence => sentence.replace(/[“”「」『』（）()《》〈〉【】\s]/gu, ''))
    .filter(sentence => sentence.length >= 2 && /\p{Script=Han}/u.test(sentence))
  const names = (Array.isArray(characters) ? characters : [])
    .map(character => String(character?.name || '').trim()).filter(Boolean)
  const markers = [...names, ...QUANTITATIVE_SUBJECTS].sort((a, b) => b.length - a.length)
  let omitted = 0
  for (const sentence of sentences) {
    const head = Array.from(sentence).slice(0, 8).join('')
    if (!markers.some(marker => head.includes(marker))) omitted += 1
  }
  return {
    rate: sentences.length > 0 ? round4(omitted / sentences.length) : 0,
    omitted,
    narrationSentences: sentences.length,
    method: '旁白句（剔除引号内对白）句首 8 字内未出现代词或角色名即计为主语省略。启发式，仅作观察。',
  }
}

function computeQuantitativeMetrics(text, characters = []) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  const analysis = analyzeText(normalized)
  const nonSpace = analysis.nonSpaceChars || 0
  const paragraphs = splitStyleParagraphs(normalized)
  const paragraphLengths = paragraphs.map(paragraph => nonSpaceLen(paragraph))
  const paragraphMean = paragraphLengths.length > 0 ? paragraphLengths.reduce((sum, value) => sum + value, 0) / paragraphLengths.length : 0
  const paragraphVariance = paragraphLengths.length > 0 ? paragraphLengths.reduce((sum, value) => sum + (value - paragraphMean) ** 2, 0) / paragraphLengths.length : 0
  const adjectiveCount = QUANTITATIVE_ADJECTIVES.reduce((sum, phrase) => sum + countPhraseHits(normalized, [phrase]), 0)
  const leCount = (normalized.match(/了/gu) || []).length
  const cycle = quantSynonymCycle(normalized)
  const omission = quantSubjectOmission(normalized, characters)
  return {
    sentenceLength: quantSentenceStats(quantSentenceLengths(normalized)),
    dialogueRatio: round4(Number(analysis.dialogueRatio) || 0),
    adjectiveDensityPer1000: per1000(adjectiveCount, nonSpace),
    adjectiveCount,
    paragraphLengthVariance: {
      mean: round4(paragraphMean),
      variance: round4(paragraphVariance),
      std: round4(Math.sqrt(paragraphVariance)),
      paragraphCount: paragraphs.length,
    },
    leDensityPer1000: per1000(leCount, nonSpace),
    leCount,
    synonymCycleRate: cycle.rate,
    synonymCycleDetail: { repeatedBigrams: cycle.repeatedBigrams, nearRepeats: cycle.nearRepeats, windowChars: cycle.windowChars },
    subjectOmissionRate: omission.rate,
    subjectOmissionDetail: { omitted: omission.omitted, narrationSentences: omission.narrationSentences },
    nonSpaceChars: nonSpace,
    methodNotes: {
      sentenceLength: '按句末标点切分，统计非空白字符数（含标点）。',
      dialogueRatio: '引号内对白字符占全文非空白字符比例（与文风档案 objective.dialogue.ratio 同源）。',
      adjectiveDensityPer1000: '常见形容词词表命中次数 / 非空白字符 × 1000；词表启发式，仅作观察。',
      paragraphLengthVariance: '各段非空白字符数的总体方差。',
      leDensityPer1000: '「了」字数 / 非空白字符 × 1000。',
      synonymCycleRate: cycle.method,
      subjectOmissionRate: omission.method,
    },
  }
}

const QUANTITATIVE_OVERRIDE_FIELDS = [
  ['sentenceLength.mean', metrics => metrics.sentenceLength.mean],
  ['sentenceLength.cv', metrics => metrics.sentenceLength.cv],
  ['sentenceLength.buckets.short', metrics => metrics.sentenceLength.buckets.short],
  ['sentenceLength.buckets.long', metrics => metrics.sentenceLength.buckets.long],
  ['dialogueRatio', metrics => metrics.dialogueRatio],
  ['adjectiveDensityPer1000', metrics => metrics.adjectiveDensityPer1000],
  ['paragraphLengthVariance.std', metrics => metrics.paragraphLengthVariance.std],
  ['leDensityPer1000', metrics => metrics.leDensityPer1000],
  ['synonymCycleRate', metrics => metrics.synonymCycleRate],
  ['subjectOmissionRate', metrics => metrics.subjectOmissionRate],
]

function quantOverride(baseMetrics, sceneMetrics) {
  const override = {}
  for (const [key, read] of QUANTITATIVE_OVERRIDE_FIELDS) {
    const baseline = read(baseMetrics)
    const value = read(sceneMetrics)
    if (!Number.isFinite(baseline) || !Number.isFinite(value)) continue
    const scale = Math.max(Math.abs(baseline), 0.01)
    if (Math.abs(value - baseline) / scale >= QUANTITATIVE_OVERRIDE_RELATIVE_THRESHOLD) {
      override[key] = { value: round4(value), baseline: round4(baseline), delta: round4(value - baseline) }
    }
  }
  return override
}

function buildQuantitativeLayer(samples, characters, opts = {}) {
  const joined = samples.map(sample => sample.text).join('\n\n')
  const metrics = computeQuantitativeMetrics(joined, characters)
  const warnings = []
  const scenes = {}
  const chapterScenes = isRecord(opts.chapterScenes) ? opts.chapterScenes : {}
  const grouped = new Map()
  for (const sample of samples) {
    for (const key of quantSceneLabels(chapterScenes[sample.chapterId])) {
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key).push(sample)
    }
  }
  for (const key of Object.keys(QUANTITATIVE_SCENE_KEYS)) {
    const group = grouped.get(key)
    if (!group || group.length === 0) continue
    const label = QUANTITATIVE_SCENE_KEYS[key]
    const sceneText = group.map(sample => sample.text).join('\n\n')
    const sceneChars = nonSpaceLen(sceneText)
    if (sceneChars < QUANTITATIVE_SCENE_MIN_CHARS) {
      warnings.push(`场景“${label}”样本仅 ${sceneChars} 字（低于 ${QUANTITATIVE_SCENE_MIN_CHARS} 字），未生成场景差异卡。`)
      continue
    }
    const sceneMetrics = computeQuantitativeMetrics(sceneText, characters)
    const override = quantOverride(metrics, sceneMetrics)
    if (Object.keys(override).length === 0) {
      warnings.push(`场景“${label}”与总体基线差异未超过 ${Math.round(QUANTITATIVE_OVERRIDE_RELATIVE_THRESHOLD * 100)}%，未写入 override。`)
      continue
    }
    scenes[key] = {
      scene: label,
      sampleCount: group.length,
      chapterIds: [...new Set(group.map(sample => sample.chapterId).filter(Boolean))],
      chars: sceneChars,
      override,
      note: '只写与总体基线差异超过阈值的指标（value=场景值，baseline=总体基线，delta=差值）。',
    }
  }
  const totalChars = samples.reduce((sum, sample) => sum + (Number(sample.chars) || nonSpaceLen(sample.text)), 0)
  return {
    formatVersion: 1,
    method: QUANTITATIVE_STYLE_METHOD,
    generatedAt: nowIso(),
    minChars: QUANTITATIVE_STYLE_MIN_CHARS,
    totalChars,
    sampleCount: samples.length,
    sourceFingerprint: sha256Hex(JSON.stringify(samples.map(sample => [sample.chapterId || '', sample.hash || sha256Hex(canonicalStyleText(sample.text))]))),
    chapterIds: [...new Set(samples.map(sample => sample.chapterId).filter(Boolean))],
    metrics,
    scenes,
    warnings,
    notes: [
      '量化风格层只从作者已验收章节计算，机器生成文本与未验收草稿永不进入；重算只能由作者显式触发。',
      '所有数值是观察值而非硬性模板，只宜稀疏注入作参考；题材、场景与叙事目的都会造成合理差异。',
      '形容词密度、同义词循环率、主语省略率均为透明词表/标点启发式，只作线索。',
    ],
    disclaimer: '本量化层由本地确定性脚本生成，不调用模型，不判断作者身份，不是硬性模板。',
  }
}

/**
 * P3-2 author-triggered quantitative style recompute. Only author-accepted
 * chapter versions are read; raw/external/machine samples are rejected. Refuses
 * (and writes nothing) when fewer than 6000 non-space author chars are available
 * or when more than one genre is declared. Writes `profile.quantitative` into
 * .novel/style/profile.json while preserving the existing objective/subjective
 * layers untouched.
 */
export async function generateQuantitativeStyle(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const project = await getProject(workspace, projectRef)
  if (opts.includeAccepted === false || (Array.isArray(opts.samples) && opts.samples.length > 0)) {
    throw new LibraryError('quantitative-author-samples-only', '量化风格层只从作者已验收章节计算；外部样本与机器生成文本永不回写风格卡。')
  }
  const requestedIds = (Array.isArray(opts.chapterIds) ? opts.chapterIds : (Array.isArray(opts.chapters) ? opts.chapters : []))
    .filter(id => typeof id === 'string' && id.trim() !== '')
  const collected = await collectStyleSamples(workspace, projectRef, {
    includeAccepted: true,
    ...(typeof opts.chapter === 'string' && opts.chapter.trim() !== '' ? { chapter: opts.chapter.trim() } : {}),
    ...(requestedIds.length > 0 ? { chapters: requestedIds } : {}),
    maxSamples: opts.maxSamples,
    maxSampleChars: opts.maxSampleChars,
    maxTotalChars: opts.maxTotalChars,
  })
  const samples = collected.samples.filter(sample => sample.origin === 'author' && sample.chapterId)
  if (samples.length === 0) throw new LibraryError('no-style-samples', '没有可用于量化风格层的作者已验收章节（只接受作者验收版本）。')
  const totalChars = samples.reduce((sum, sample) => sum + sample.chars, 0)
  if (totalChars < QUANTITATIVE_STYLE_MIN_CHARS) {
    throw new LibraryError('style-sample-too-small', `量化风格层至少需要 ${QUANTITATIVE_STYLE_MIN_CHARS} 字作者已验收样本；当前仅 ${totalChars} 字（还差 ${QUANTITATIVE_STYLE_MIN_CHARS - totalChars} 字），已拒绝计算且未写入风格档案。`)
  }
  const genres = new Set()
  for (const token of String(project.genre || '').split(/[\/、,，|+＋\s]+/u)) if (token.trim()) genres.add(token.trim())
  const chapterGenres = isRecord(opts.chapterGenres) ? opts.chapterGenres : {}
  for (const sample of samples) {
    const declared = chapterGenres[sample.chapterId]
    if (typeof declared === 'string' && declared.trim()) genres.add(declared.trim())
  }
  if (genres.size > 1) {
    throw new LibraryError('style-genres-mixed', `量化风格层检测到多个题材（${[...genres].join('、')}），拒绝混合计算；请只保留同一题材的已验收章节后重试，未写入风格档案。`)
  }
  let characters = []
  try { characters = (await getCharacters(workspace, projectRef)).characters || [] } catch { characters = [] }
  const quantitative = buildQuantitativeLayer(samples, characters, opts)
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const existing = await readJsonSession(session, STYLE_PROFILE_REL, 'invalid-style-profile', '文风档案')
    const now = nowIso()
    const base = isRecord(existing) ? existing : {}
    const profile = {
      formatVersion: STYLE_FORMAT_VERSION,
      id: typeof base.id === 'string' && base.id ? base.id : `style_${randomUUID().slice(0, 12)}`,
      projectId: meta.id,
      createdAt: typeof base.createdAt === 'string' && base.createdAt ? base.createdAt : now,
      updatedAt: now,
      revision: (Number.isFinite(base.revision) ? base.revision : 0) + 1,
      sourceFingerprint: typeof base.sourceFingerprint === 'string' ? base.sourceFingerprint : '',
      sources: Array.isArray(base.sources) ? base.sources : samples.map(sourceMetadata),
      objective: isRecord(base.objective) ? base.objective : null,
      subjective: normalizeSubjectiveRecord(base.subjective),
      quantitative,
      warnings: Array.isArray(base.warnings) ? base.warnings : [...BASE_OBJECTIVE_WARNINGS],
      disclaimer: typeof base.disclaimer === 'string' && base.disclaimer ? base.disclaimer : STYLE_DISCLAIMER,
    }
    await session.write(STYLE_PROFILE_REL, `${JSON.stringify(profile, null, 2)}\n`)
    return { profile, quantitative, reused: false }
  }, { kind: 'generate-quantitative-style', purpose: 'generate quantitative style layer' })
}

/** Read the persisted profile only; never recomputes. Returns null when absent. */
export async function getStyleProfile(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => readJsonSession(session, STYLE_PROFILE_REL, 'invalid-style-profile', '文风档案'))
}

/**
 * Save the author's subjective preferences (likes/dislikes/perspective/humor/
 * notes) into profile.subjective. Creates a minimal subjective-only profile
 * when none exists yet; confirmed preference fields are never set here.
 */
export async function updateStyleProfileSubjective(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const existing = await readJsonSession(session, STYLE_PROFILE_REL, 'invalid-style-profile', '文风档案')
    const now = nowIso()
    const base = existing || createMinimalProfile(meta.id, null, now)
    const profile = {
      ...base,
      formatVersion: STYLE_FORMAT_VERSION,
      projectId: meta.id,
      updatedAt: now,
      revision: (Number.isFinite(base.revision) ? base.revision : 0) + 1,
      subjective: applySubjectivePatch(base.subjective, opts),
    }
    await session.write(STYLE_PROFILE_REL, `${JSON.stringify(profile, null, 2)}\n`)
    return { profile }
  }, { kind: 'update-style-subjective', purpose: 'update subjective style preferences' })
}

// ---------------------------------------------------------------------------
// Author preference persistence

function globalPreferencesPath(workspace) {
  return join(workspace, ...GLOBAL_STYLE_PREFERENCES_REL.split('/'))
}

/** Normalized text used only for dedupe comparisons of preferences. */
function normalizePreferenceText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[。.!！?？]+$/u, '').trim()
}

function cleanPreferenceText(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n?/g, '\n').trim().slice(0, STYLE_LIMITS.maxPreferenceTextChars)
}

function cleanPreferenceCategory(value) {
  const category = typeof value === 'string' ? value.trim().slice(0, 40) : ''
  return category || 'general'
}

function preferencesDocObject(doc, preferences, revision, updatedAt) {
  return { formatVersion: STYLE_FORMAT_VERSION, revision, updatedAt, preferences }
}

function normalizePreferenceInvalidations(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).map(item => ({
    action: item.action === 'replace' ? 'replace' : 'forget',
    at: typeof item.at === 'string' ? item.at : '',
    by: 'author',
    reason: typeof item.reason === 'string' ? item.reason.slice(0, 300) : '',
    scope: item.scope === 'global' ? 'global' : 'project',
    ...(typeof item.replacedBy === 'string' && item.replacedBy ? { replacedBy: item.replacedBy.slice(0, 80) } : {}),
    ...(typeof item.replacedId === 'string' && item.replacedId ? { replacedId: item.replacedId.slice(0, 80) } : {}),
  })).slice(-STYLE_LIMITS.maxPreferenceHistory)
}

function normalizeStoredPreference(item, fallbackScope, code = 'invalid-style-preferences') {
  const id = typeof item?.id === 'string' ? item.id.trim() : ''
  if (!id) throw new LibraryError(code, '文风偏好条目缺少 id，未修改原文件。')
  const text = typeof item.text === 'string' ? item.text : ''
  const scope = item.scope === 'global' ? 'global' : item.scope === 'project' ? 'project' : fallbackScope
  const history = Array.isArray(item.history) ? item.history.filter(isRecord).map(snapshot => ({
    action: typeof snapshot.action === 'string' ? snapshot.action : 'update',
    at: typeof snapshot.at === 'string' ? snapshot.at : '',
    revision: Number.isFinite(snapshot.revision) ? snapshot.revision : 0,
    status: PREFERENCE_STATUSES.includes(snapshot.status) ? snapshot.status : 'pending',
    text: typeof snapshot.text === 'string' ? snapshot.text : '',
    normalizedText: typeof snapshot.normalizedText === 'string' ? snapshot.normalizedText : normalizePreferenceText(snapshot.text ?? ''),
    category: typeof snapshot.category === 'string' && snapshot.category !== '' ? snapshot.category : 'general',
    scope: snapshot.scope === 'global' ? 'global' : 'project',
    confidence: PREFERENCE_CONFIDENCES.includes(snapshot.confidence) ? snapshot.confidence : 'low',
    confirmedAt: typeof snapshot.confirmedAt === 'string' ? snapshot.confirmedAt : '',
    updatedAt: typeof snapshot.updatedAt === 'string' ? snapshot.updatedAt : '',
  })) : []
  return {
    id,
    text,
    normalizedText: normalizePreferenceText(text),
    category: typeof item.category === 'string' && item.category.trim() !== '' ? item.category.trim().slice(0, 40) : 'general',
    scope,
    status: PREFERENCE_STATUSES.includes(item.status) ? item.status : 'pending',
    source: PREFERENCE_SOURCES.includes(item.source) ? item.source : 'manual',
    confidence: PREFERENCE_CONFIDENCES.includes(item.confidence) ? item.confidence : 'low',
    evidence: Array.isArray(item.evidence) ? item.evidence.filter(isRecord).slice(0, STYLE_LIMITS.maxEvidencePerPreference) : [],
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
    confirmedAt: typeof item.confirmedAt === 'string' ? item.confirmedAt : '',
    revision: Number.isFinite(item.revision) ? item.revision : 1,
    history: history.slice(-STYLE_LIMITS.maxPreferenceHistory),
    scene: typeof item.scene === 'string' && item.scene.trim() !== '' ? item.scene.trim().slice(0, 60) : '通用场景',
    useCount: Number.isFinite(Number(item.useCount)) && Number(item.useCount) >= 0 ? Math.floor(Number(item.useCount)) : 0,
    unusedCycles: Number.isFinite(Number(item.unusedCycles)) && Number(item.unusedCycles) >= 0 ? Math.floor(Number(item.unusedCycles)) : 0,
    conflictWith: Array.isArray(item.conflictWith) ? item.conflictWith.filter(id => typeof id === 'string').slice(0, 10) : [],
    invalidations: normalizePreferenceInvalidations(item.invalidations),
    ...(typeof item.supersededBy === 'string' && item.supersededBy ? { supersededBy: item.supersededBy.slice(0, 80) } : {}),
    ...(typeof item.supersededAt === 'string' && item.supersededAt ? { supersededAt: item.supersededAt } : {}),
    ...(typeof item.forgottenAt === 'string' && item.forgottenAt ? { forgottenAt: item.forgottenAt } : {}),
    ...(typeof item.invalidatedReason === 'string' && item.invalidatedReason ? { invalidatedReason: item.invalidatedReason.slice(0, 300) } : {}),
    ...(typeof item.replaces === 'string' && item.replaces ? { replaces: item.replaces.slice(0, 80) } : {}),
    ...(item.permanent === true ? { permanent: true } : {}),
    ...(typeof item.originProjectId === 'string' && item.originProjectId !== '' ? { originProjectId: item.originProjectId } : {}),
  }
}

function normalizePreferencesDocument(parsed, fallbackScope, code = 'invalid-style-preferences') {
  if (!isRecord(parsed) || !Array.isArray(parsed.preferences)) throw new LibraryError(code, '文风偏好文件格式无效，未修改原文件。')
  const preferences = parsed.preferences.map(item => {
    if (!isRecord(item)) throw new LibraryError(code, '文风偏好文件包含无效条目，未修改原文件。')
    return normalizeStoredPreference(item, fallbackScope, code)
  })
  return {
    formatVersion: STYLE_FORMAT_VERSION,
    revision: Number.isFinite(parsed.revision) ? parsed.revision : 0,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    preferences,
  }
}

async function readPreferencesFromSession(session) {
  const raw = await session.read(STYLE_PREFERENCES_REL)
  if (raw === null) return { formatVersion: STYLE_FORMAT_VERSION, revision: 0, updatedAt: '', preferences: [] }
  let parsed
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch {
    throw new LibraryError('invalid-style-preferences', '文风偏好文件不是合法 JSON，未修改原文件。')
  }
  return normalizePreferencesDocument(parsed, 'project')
}

async function readGlobalPreferencesDoc(workspace) {
  let raw
  try {
    raw = await readFile(globalPreferencesPath(workspace), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { formatVersion: STYLE_FORMAT_VERSION, revision: 0, updatedAt: '', preferences: [] }
    throw error
  }
  let parsed
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch {
    throw new LibraryError('invalid-style-preferences', '全局作者文风偏好文件不是合法 JSON，未修改原文件。')
  }
  return normalizePreferencesDocument(parsed, 'global')
}

function mergedActivePreferences(projectPreferences, globalPreferences) {
  const seen = new Set()
  const out = []
  for (const preference of [...projectPreferences, ...globalPreferences]) {
    if (!preference || preference.status !== 'active' || seen.has(preference.id)) continue
    seen.add(preference.id)
    out.push(preference)
  }
  return out
}

function preferenceSnapshot(preference, action, now) {
  return {
    action,
    at: now,
    revision: preference.revision,
    status: preference.status,
    text: preference.text,
    normalizedText: preference.normalizedText,
    category: preference.category,
    scope: preference.scope,
    confidence: preference.confidence,
    confirmedAt: preference.confirmedAt,
    updatedAt: preference.updatedAt,
  }
}

/** Mutate a copy and push the state being replaced onto history (bounded). */
function applyPreferenceChange(preference, changes, action, now) {
  const history = [...(Array.isArray(preference.history) ? preference.history : []), preferenceSnapshot(preference, action, now)]
  return {
    ...preference,
    ...changes,
    updatedAt: now,
    revision: (Number.isFinite(preference.revision) ? preference.revision : 1) + 1,
    history: history.slice(-STYLE_LIMITS.maxPreferenceHistory),
  }
}

function locatePreference(projectDoc, globalDoc, id, scope) {
  const order = scope === 'global' ? ['global', 'project'] : ['project', 'global']
  for (const list of order) {
    const source = list === 'project' ? projectDoc : globalDoc
    const index = source.preferences.findIndex(preference => preference.id === id)
    if (index !== -1) return { list, index }
  }
  return null
}

async function syncProfileConfirmations(session, meta, projectPreferences, globalPreferences, options = {}) {
  const active = mergedActivePreferences(projectPreferences, globalPreferences)
  const existing = await readJsonSession(session, STYLE_PROFILE_REL, 'invalid-style-profile', '文风档案')
  if (!existing && options.createIfMissing !== true) return null
  const now = nowIso()
  const base = existing || createMinimalProfile(meta.id, null, now)
  const ids = active.map(preference => preference.id)
  const rules = active.map(preference => ({ id: preference.id, text: preference.text, category: preference.category, scope: preference.scope }))
  const currentSubjective = normalizeSubjectiveRecord(base.subjective)
  const unchanged = JSON.stringify(currentSubjective.confirmedPreferenceIds) === JSON.stringify(ids)
    && JSON.stringify(currentSubjective.confirmedRules) === JSON.stringify(rules)
  if (unchanged && existing) return existing
  const profile = {
    ...base,
    formatVersion: STYLE_FORMAT_VERSION,
    projectId: meta.id,
    updatedAt: now,
    revision: (Number.isFinite(base.revision) ? base.revision : 0) + 1,
    subjective: {
      ...currentSubjective,
      confirmedPreferenceIds: ids,
      confirmedRules: rules,
      confirmedAt: active.length > 0 ? now : '',
    },
  }
  await session.write(STYLE_PROFILE_REL, `${JSON.stringify(profile, null, 2)}\n`)
  return profile
}

/**
 * Deterministic preference extraction from one author edit pair.
 * Only short before/after snippets (<=80 chars) are kept as evidence.
 */
function bigramDice(left, right) {
  const a = Array.from(left.replace(/\s+/gu, ''))
  const b = Array.from(right.replace(/\s+/gu, ''))
  if (a.length === 0 && b.length === 0) return 1
  if (a.length < 2 || b.length < 2) return a.join('') === b.join('') ? 1 : 0
  const counts = new Map()
  for (let index = 0; index < a.length - 1; index += 1) {
    const gram = a[index] + a[index + 1]
    counts.set(gram, (counts.get(gram) || 0) + 1)
  }
  let intersection = 0
  for (let index = 0; index < b.length - 1; index += 1) {
    const gram = b[index] + b[index + 1]
    const available = counts.get(gram) || 0
    if (available > 0) { intersection += 1; counts.set(gram, available - 1) }
  }
  return (2 * intersection) / ((a.length - 1) + (b.length - 1))
}

function diffParagraphLists(left, right) {
  const m = left.length
  const n = right.length
  if (m === 0 && n === 0) return { hunks: [], added: 0, removed: 0 }
  if (m * n > 1500000) {
    let prefix = 0
    while (prefix < m && prefix < n && left[prefix] === right[prefix]) prefix += 1
    let suffix = 0
    while (suffix < m - prefix && suffix < n - prefix && left[m - 1 - suffix] === right[n - 1 - suffix]) suffix += 1
    const removed = left.slice(prefix, m - suffix)
    const added = right.slice(prefix, n - suffix)
    return { hunks: removed.length || added.length ? [{ removed, added }] : [], added: added.length, removed: removed.length }
  }
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = left[i] === right[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const hunks = []
  let removed = []
  let added = []
  let addedCount = 0
  let removedCount = 0
  const flush = () => {
    if (removed.length || added.length) hunks.push({ removed, added })
    removed = []
    added = []
  }
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (left[i] === right[j]) { flush(); i += 1; j += 1 }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { removed.push(left[i]); i += 1; removedCount += 1 }
    else { added.push(right[j]); j += 1; addedCount += 1 }
  }
  while (i < m) { removed.push(left[i]); i += 1; removedCount += 1 }
  while (j < n) { added.push(right[j]); j += 1; addedCount += 1 }
  flush()
  return { hunks, added: addedCount, removed: removedCount }
}

function clipSnippetAround(text, index, length, max = STYLE_LIMITS.maxEvidenceSnippetChars) {
  const raw = String(text ?? '')
  const start = Math.max(0, index - 12)
  const end = Math.min(raw.length, index + length + 26)
  const snippet = raw.slice(start, end).replace(/\s+/gu, ' ').trim()
  if (snippet.length <= max) return snippet
  return `${snippet.slice(0, max - 1)}…`
}

function countInTexts(texts, countFn) {
  let count = 0
  for (const text of texts) count += countFn(text)
  return count
}

const EDIT_INTENSIFIER_PHRASES = normalizePhraseList([
  '非常', '十分', '极其', '极为', '格外', '分外', '异常', '无比', '着实', '简直', '几乎', '仿佛', '似乎',
  '微微', '淡淡', '缓缓', '轻轻', '默默', '悄悄', '深深', '紧紧', '狠狠', '冷冷', '不由得', '不禁',
  '下意识', '情不自禁', '不由自主', '略微', '稍稍', '稍微', '颇为', '尤为', '愈发', '越发', '渐渐', '逐渐',
  '猛地', '陡然', '骤然', '瞬间', '刹那间', '真的', '其实', '确实', '显然', '毕竟',
])

const EDIT_EXPLANATION_PHRASES = normalizePhraseList([
  '也就是说', '换句话说', '换言之', '这意味着', '事实上', '其实', '显然', '由此可见', '总而言之', '综上所述',
  '简单来说', '说白了', '要知道', '毕竟', '正是因为', '之所以', '原因是',
])

const EDIT_SUMMARY_PATTERNS = [
  /这一刻[，,][^。！？\n]{0,14}(?:终于)?(?:明白|懂得|意识到)/gu,
  /(?:他|她|我|他们|她们|我们)终于(?:明白|懂得|意识到)/gu,
  /原来[，,][^。！？\n]{0,24}(?:不过是|就是|早已|从来)/gu,
  /(?:或许|也许|大概)[，,]?(?:这|那)?就是(?:成长|生活|人生|命运|爱情|青春|意义|答案)/gu,
  /这(?:大概|或许|也许)?就是(?:成长|生活|人生|命运|意义)/gu,
  /(?:生活|人生|命运|岁月)就是(?:这样|如此)/gu,
  /一切(?:都会|终将)(?:好起来|过去)/gu,
  /(?:未来|前路|明天)还很?长/gu,
  /而?这一切[，,]?(?:才)?(?:只是|不过是|仅仅是|刚刚)?(?:一个)?开始/gu,
  /(?:故事|旅程|一切)才(?:刚刚)?开始/gu,
]

const EDIT_DIALOGUE_TAG_RE = /(?:他|她|我|你|他们|她们)(?:淡淡地?|缓缓地?|冷冷地?|轻声|低声|沉声|冷声|厉声|皱眉|笑着|叹了?口气|点了点头|摇了摇头)?(?:说道|问道|答道|笑道|叹道|喝道|吼道|喊道|叫道|低声道|轻声道|淡淡道|冷声道|沉声道|开口道|回答道|解释道|补充道|嘀咕道|说|问|答|道|开口|回答|解释|补充|嘀咕|吼|喊|叫)(?=[：:，,。！？!?…\s“」』]|$)/gu
const EDIT_EXCLAMATION_RE = /[！!]/gu
const EDIT_DIALOGUE_OPEN_RE = /[“「『]/gu
const EDIT_CONCRETE_DETAIL_RE = /[一二三四五六七八九十百千万两几\d]+(?:个|只|把|根|条|道|片|缕|阵|声|句|滴|步|米|厘米|寸|尺|丈|里|斤|分钟|秒|分|刻|年|月|日|次|回|遍|顿|口|层|间|位|名|张|块|枚|件|套|双|对|群|批|成|倍|岁|点|号|楼|级|段|截|柄|壶|盏|碗|杯|盘|包|袋|箱|车)/gu

function extractEditCandidates(beforeRaw, afterRaw) {
  const before = canonicalStyleText(beforeRaw)
  const after = canonicalStyleText(afterRaw)
  const beforeChars = nonSpaceLen(before)
  const afterChars = nonSpaceLen(after)
  const similarity = round4(bigramDice(before, after))
  const summary = {
    similarity,
    beforeChars,
    afterChars,
    removedParagraphs: 0,
    addedParagraphs: 0,
    hunks: 0,
    editTypes: [],
    tooLarge: false,
    warnings: [],
  }
  if (before === after) return { candidates: [], summary, tooLarge: false }
  if (similarity < STYLE_LIMITS.largeRewriteSimilarity) {
    summary.tooLarge = true
    summary.warnings.push(`整体改写幅度较大（字符二元组相似度 ${similarity}，低于 ${STYLE_LIMITS.largeRewriteSimilarity}），只报告证据，不提炼偏好候选。`)
    return { candidates: [], summary, tooLarge: true }
  }
  const diff = diffParagraphLists(splitStyleParagraphs(before), splitStyleParagraphs(after))
  summary.hunks = diff.hunks.length
  summary.removedParagraphs = diff.removed
  summary.addedParagraphs = diff.added
  const removedTexts = diff.hunks.flatMap(hunk => hunk.removed)
  const addedTexts = diff.hunks.flatMap(hunk => hunk.added)
  const candidates = []
  const addCandidate = (editType, text, category, strength, evidence) => {
    if (strength <= 0) return
    const confidence = strength >= 3 ? 'high' : strength === 2 ? 'medium' : 'low'
    candidates.push({
      editType,
      text,
      category,
      confidence,
      strength,
      evidence: evidence.filter(item => isRecord(item)).slice(0, STYLE_LIMITS.maxEvidencePerPreference),
    })
    summary.editTypes.push(editType)
  }

  const removalEvidence = (editType, phrases, regexes, maximum = 3) => {
    const evidence = []
    for (const source of removedTexts) {
      if (evidence.length >= maximum) break
      if (phrases) {
        for (const phrase of phrases) {
          const at = source.indexOf(phrase)
          if (at === -1) continue
          evidence.push({ type: editType, note: `删去“${phrase}”`, before: clipSnippetAround(source, at, phrase.length) })
          if (evidence.length >= maximum) break
        }
      } else {
        for (const regex of regexes || []) {
          regex.lastIndex = 0
          let match
          while ((match = regex.exec(source)) !== null) {
            if (match[0].length === 0) { regex.lastIndex += 1; continue }
            evidence.push({
              type: editType,
              note: `删去“${clipText(match[0], 24)}”`,
              before: clipSnippetAround(source, match.index, match[0].length),
            })
            if (evidence.length >= maximum) break
          }
          regex.lastIndex = 0
          if (evidence.length >= maximum) break
        }
      }
    }
    return evidence
  }

  const evaluateRemoval = ({ editType, phrases, regexes, text, category }) => {
    const countFn = source => (phrases ? countPhraseHits(source, phrases) : countRegexHits(source, regexes))
    const removedCount = countInTexts(removedTexts, countFn)
    const addedCount = countInTexts(addedTexts, countFn)
    const delta = removedCount - addedCount
    if (delta <= 0) return
    addCandidate(editType, text, category, delta, removalEvidence(editType, phrases, regexes))
  }

  evaluateRemoval({
    editType: 'trim-cliche',
    phrases: EDIT_CLICHE_PHRASES,
    text: '少用“眼中闪过一丝/嘴角勾起一抹/空气仿佛凝固”等套话，把情绪和画面落到具体动作、物件或细节上。',
    category: 'diction',
  })
  evaluateRemoval({
    editType: 'trim-intensifier',
    phrases: EDIT_INTENSIFIER_PHRASES,
    text: '少用程度副词和空泛修饰（如“微微、缓缓、仿佛、十分、其实”），让动词和名词自己承担力度。',
    category: 'diction',
  })
  evaluateRemoval({
    editType: 'trim-body-reaction',
    phrases: EDIT_BODY_REACTION_PHRASES,
    text: '情绪少用“心头一紧/呼吸一滞/瞳孔骤缩”等身体反应套语，改写为具体动作、选择或对白。',
    category: 'emotion',
  })
  evaluateRemoval({
    editType: 'trim-dialogue-tag',
    regexes: [EDIT_DIALOGUE_TAG_RE],
    text: '对白提示语从简：删去“他/她说道、淡淡道”等提示语，改用动作、停顿或上下文表明说话人。',
    category: 'dialogue',
  })
  evaluateRemoval({
    editType: 'trim-exclamations',
    regexes: [EDIT_EXCLAMATION_RE],
    text: '控制感叹号和感叹句的密度，避免情绪一直拉满。',
    category: 'punctuation',
  })
  evaluateRemoval({
    editType: 'trim-summary-elevation',
    regexes: EDIT_SUMMARY_PATTERNS,
    text: '少用“这一刻他终于明白/或许这就是……”式总结升华，把意义留给场景和人物行动。',
    category: 'ending',
  })
  evaluateRemoval({
    editType: 'trim-explanation',
    phrases: EDIT_EXPLANATION_PHRASES,
    text: '少用“也就是说/事实上/由此可见”等解释性衔接，让读者从动作和对白中自己得出结论。',
    category: 'exposition',
  })

  const additionEvidence = (editType, regexes, maximum = 3) => {
    const evidence = []
    for (const source of addedTexts) {
      if (evidence.length >= maximum) break
      for (const regex of regexes) {
        regex.lastIndex = 0
        const match = regex.exec(source)
        regex.lastIndex = 0
        if (!match || match[0].length === 0) continue
        evidence.push({ type: editType, note: `增补具体表达`, after: clipSnippetAround(source, match.index, match[0].length) })
        if (evidence.length >= maximum) break
      }
    }
    return evidence
  }
  const evaluateAddition = ({ editType, regexes, text, category, evidence }) => {
    const countFn = source => countRegexHits(source, regexes)
    const removedCount = countInTexts(removedTexts, countFn)
    const addedCount = countInTexts(addedTexts, countFn)
    const delta = addedCount - removedCount
    if (delta <= 0) return
    addCandidate(editType, text, category, delta, evidence || additionEvidence(editType, regexes))
  }
  evaluateAddition({
    editType: 'add-dialogue',
    regexes: [EDIT_DIALOGUE_OPEN_RE],
    text: '把部分叙述转成人物对白，让人物自己表态或推进冲突。',
    category: 'dialogue',
  })
  evaluateAddition({
    editType: 'add-concrete-detail',
    regexes: [EDIT_CONCRETE_DETAIL_RE],
    text: '增补具体可感的细节（数量、时间、物件、动作），让抽象判断落到场景上。',
    category: 'detail',
  })

  const splitEvidence = []
  const compressEvidence = []
  let splitHunks = 0
  let compressHunks = 0
  for (const hunk of diff.hunks) {
    if (hunk.removed.length === 0 || hunk.added.length === 0) continue
    const removedText = hunk.removed.join('\n')
    const addedText = hunk.added.join('\n')
    const removedStats = analyzeText(removedText).sentenceStats
    const addedStats = analyzeText(addedText).sentenceStats
    const removedNonSpace = nonSpaceLen(removedText)
    const addedNonSpace = nonSpaceLen(addedText)
    if (removedStats.count > 0 && addedStats.count > 0 && removedStats.mean >= 22 && addedStats.mean <= removedStats.mean * 0.8 && addedStats.count >= removedStats.count) {
      splitHunks += 1
      if (splitEvidence.length < 3) splitEvidence.push({
        type: 'split-long-sentences',
        note: `平均句长 ${removedStats.mean}→${addedStats.mean} 字，句数 ${removedStats.count}→${addedStats.count}`,
        before: clipText(hunk.removed[0]),
        after: clipText(hunk.added[0]),
      })
    }
    if (removedNonSpace >= 20 && addedNonSpace <= removedNonSpace * 0.72 && addedStats.count <= removedStats.count) {
      compressHunks += 1
      if (compressEvidence.length < 3) compressEvidence.push({
        type: 'compress-exposition',
        note: `删减篇幅 ${removedNonSpace}→${addedNonSpace} 字`,
        before: clipText(hunk.removed[0]),
        after: clipText(hunk.added[0]),
      })
    }
  }
  if (splitHunks > 0) addCandidate('split-long-sentences', '把长句拆成短句，控制单句长度，让节奏更利落。', 'rhythm', splitHunks, splitEvidence)
  if (compressHunks > 0) addCandidate('compress-exposition', '删减解释性说明、压缩篇幅，让叙述更利落，把推断留给读者。', 'exposition', compressHunks, compressEvidence)

  return { candidates, summary, tooLarge: false }
}

const EDIT_CLICHE_PHRASES = normalizePhraseList([
  '眼中闪过一丝', '眼底闪过一丝', '眼中闪过一抹', '嘴角勾起一抹', '嘴角勾起一丝', '嘴角微微上扬', '嘴角扬起一抹',
  '露出一丝不易察觉', '不易察觉的', '倒吸一口凉气', '瞳孔骤缩', '瞳孔微缩', '心头一震', '身形一震', '猛地一震',
  '心中一凛', '心中一紧', '心里一沉', '呼吸一滞', '呼吸一窒', '心跳漏了一拍', '空气仿佛凝固', '空气似乎凝固',
  '时间仿佛静止', '仿佛整个世界都安静了', '命运的齿轮', '苦笑一声', '冷哼一声', '轻笑一声', '淡淡一笑', '微微一笑',
  '似笑非笑', '哭笑不得', '无奈地摇了摇头', '轻轻叹了口气', '长长地叹了口气', '深吸了一口气', '深吸一口气',
  '缓缓开口', '淡淡开口', '沉声道', '冷声道', '厉声道', '轻声道', '低声道', '喃喃自语', '自言自语', '一字一顿',
  '一字一句', '不容置疑', '毋庸置疑', '显而易见', '不可否认', '值得一提的是', '众所周知', '总而言之', '综上所述',
  '换句话说', '宛如一幅', '犹如一幅', '空气中弥漫着', '仿佛在诉说着', '说不出的', '难以言喻', '复杂的神色', '莫名的情绪',
  '不知为何', '不知怎么的', '没有人注意到', '谁也没有注意到',
])

const EDIT_BODY_REACTION_PHRASES = normalizePhraseList([
  '心头一紧', '心头一震', '心里一沉', '心中一凛', '心中一紧', '心中一沉', '心中一惊', '心跳漏了一拍', '心跳加速',
  '心跳如鼓', '心脏狂跳', '呼吸一滞', '呼吸一窒', '呼吸一紧', '屏住呼吸', '屏住了呼吸', '瞳孔一缩', '瞳孔骤缩',
  '瞳孔微缩', '指尖发凉', '指尖发冷', '手脚冰凉', '后背发凉', '脊背发寒', '脊背一凉', '血液凝固', '浑身一震',
  '浑身一僵', '身子一僵', '身体一僵', '胸口一闷', '胸口一紧', '喉咙发紧', '喉头一紧', '眼眶一热', '眼眶发热',
  '鼻子一酸', '攥紧了拳头', '攥紧拳头', '长长地松了口气', '松了一大口气', '长舒了一口气', '眉头紧锁', '眉头微皱',
  '眉头一皱', '双腿发软', '头皮发麻', '寒毛直竖', '冷汗直流', '冷汗涔涔',
])

function confidenceRank(confidence) {
  return confidence === 'high' ? 3 : confidence === 'medium' ? 2 : 1
}

function mergeCandidatesFromPairs(pairResults) {
  const merged = new Map()
  for (const result of pairResults) {
    if (result.tooLarge) continue
    for (const candidate of result.candidates) {
      const key = normalizePreferenceText(candidate.text)
      if (!key) continue
      if (!merged.has(key)) {
        merged.set(key, {
          text: candidate.text,
          category: candidate.category,
          scene: preferenceSceneFor(candidate.category, candidate.editType, ''),
          confidence: candidate.confidence,
          strength: candidate.strength,
          evidence: [...candidate.evidence],
        })
        continue
      }
      const existing = merged.get(key)
      existing.strength += candidate.strength
      if (confidenceRank(candidate.confidence) > confidenceRank(existing.confidence)) existing.confidence = candidate.confidence
      for (const item of candidate.evidence) {
        if (existing.evidence.length >= STYLE_LIMITS.maxEvidencePerPreference) break
        if (!existing.evidence.some(other => JSON.stringify(other) === JSON.stringify(item))) existing.evidence.push(item)
      }
    }
  }
  return [...merged.values()].slice(0, 12)
}

function noAuthorEditResult(reason, warnings = []) {
  return {
    candidates: [],
    added: 0,
    merged: [],
    mergedCount: 0,
    conflicts: [],
    injectionDropped: [],
    reason,
    evidenceSummary: { pairs: 0, editTypes: [], tooLarge: false, warnings: [...warnings] },
    warnings: [...warnings],
  }
}

function buildEditEvidenceSummary(pairResults, pairs, explicit, warnings) {
  const similarities = pairResults.map(result => result.summary.similarity)
  return {
    provenance: explicit ? 'author-confirmed' : 'workbench-run',
    pairs: pairs.length,
    eligiblePairs: pairResults.filter(result => !result.tooLarge).length,
    sources: pairs.map(pair => ({ provenanceKey: pair.provenanceKey, ...pair.meta })),
    similarity: similarities.length > 0 ? Math.min(...similarities) : 0,
    beforeChars: pairResults.reduce((sum, result) => sum + result.summary.beforeChars, 0),
    afterChars: pairResults.reduce((sum, result) => sum + result.summary.afterChars, 0),
    removedParagraphs: pairResults.reduce((sum, result) => sum + result.summary.removedParagraphs, 0),
    addedParagraphs: pairResults.reduce((sum, result) => sum + result.summary.addedParagraphs, 0),
    hunks: pairResults.reduce((sum, result) => sum + result.summary.hunks, 0),
    editTypes: [...new Set(pairResults.flatMap(result => result.summary.editTypes))],
    tooLarge: pairResults.length > 0 && pairResults.every(result => result.tooLarge),
    warnings: [...new Set([...warnings, ...pairResults.flatMap(result => result.summary.warnings)])].slice(0, 10),
  }
}

async function readAcceptedEditPairs(workspace, projectRef, runIdInput, warnings) {
  const explicitRunId = typeof runIdInput === 'string' ? runIdInput.trim() : ''
  if (explicitRunId !== '' && !/^wb_[A-Za-z0-9_-]{6,80}$/.test(explicitRunId)) throw new LibraryError('invalid-run-id', '工作台运行 ID 无效。')
  return withProjectRead(workspace, projectRef, async session => {
    let dirs = []
    if (explicitRunId !== '') dirs = [explicitRunId]
    else {
      const entries = await session.list('.novel/workbench')
      dirs = entries
        .filter(entry => entry.isDirectory && /^wb_[A-Za-z0-9_-]{6,80}$/.test(entry.name))
        .map(entry => entry.name)
        .sort()
        .slice(-12)
    }
    const pairs = []
    let reason = 'no-author-edit'
    for (const runId of dirs) {
      const dir = `.novel/workbench/${runId}`
      const runRaw = await session.read(`${dir}/run.json`)
      if (runRaw === null) {
        if (explicitRunId !== '') throw new LibraryError('run-not-found', '找不到创作工作台运行记录。')
        continue
      }
      let run
      try { run = JSON.parse(runRaw.replace(/^\uFEFF/, '')) } catch { run = null }
      if (!isRecord(run)) {
        if (explicitRunId !== '') throw new LibraryError('invalid-run', '工作台运行记录损坏。')
        continue
      }
      if (run.stage !== 'accepted') {
        if (explicitRunId !== '') reason = 'run-not-accepted'
        continue
      }
      const edit = isRecord(run.acceptance?.authorEdit) ? run.acceptance.authorEdit : null
      if (!edit || edit.changed !== true) {
        if (explicitRunId !== '') reason = 'no-author-edit'
        continue
      }
      const baselineFile = typeof edit.baselineFile === 'string' ? edit.baselineFile.trim() : ''
      const safeBaseline = baselineFile !== '' && !baselineFile.includes('\\') && !baselineFile.startsWith('/')
        && !/^[A-Za-z]:/u.test(baselineFile) && !baselineFile.split('/').some(part => part === '' || part === '.' || part === '..')
      if (!safeBaseline) {
        if (explicitRunId !== '') throw new LibraryError('author-edit-invalid-baseline', '作者修改 provenance 的 baselineFile 无效。')
        warnings.push(`运行 ${runId} 的 authorEdit.baselineFile 无效，已跳过。`)
        continue
      }
      const baselineRaw = await session.read(`${dir}/${baselineFile}`)
      if (baselineRaw === null) {
        if (explicitRunId !== '') throw new LibraryError('author-edit-missing-baseline', '找不到作者修改前的基线文件。')
        warnings.push(`运行 ${runId} 找不到基线文件，已跳过。`)
        continue
      }
      const chapterId = typeof run.chapterId === 'string' ? run.chapterId : ''
      const acceptedVersion = typeof run.acceptedVersion === 'string' && /^v\d+$/.test(run.acceptedVersion)
        ? run.acceptedVersion
        : (typeof run.acceptance?.version === 'string' && /^v\d+$/.test(run.acceptance.version) ? run.acceptance.version : '')
      if (!/^ch_\d+$/.test(chapterId) || acceptedVersion === '') {
        if (explicitRunId !== '') throw new LibraryError('author-edit-missing-final', '作者修改 provenance 缺少章节或验收版本。')
        warnings.push(`运行 ${runId} 缺少章节或验收版本，已跳过。`)
        continue
      }
      const finalRaw = await session.read(`05_drafts/${chapterId}/${acceptedVersion}.md`)
      if (finalRaw === null) {
        if (explicitRunId !== '') throw new LibraryError('author-edit-missing-final', '找不到验收通过的正文版本文件。')
        warnings.push(`运行 ${runId} 找不到验收版本 ${acceptedVersion}，已跳过。`)
        continue
      }
      const baselineHash = typeof edit.baselineHash === 'string' ? edit.baselineHash : ''
      const finalHash = typeof edit.finalHash === 'string' ? edit.finalHash : ''
      if (baselineHash === '' || finalHash === '') {
        if (explicitRunId !== '') throw new LibraryError('author-edit-hash-missing', '作者修改 provenance 缺少哈希，无法验证，未提炼偏好。')
        warnings.push(`运行 ${runId} 的作者修改 provenance 缺少哈希，已跳过。`)
        continue
      }
      if (!textMatchesHash(baselineRaw, baselineHash) || !textMatchesHash(finalRaw, finalHash)) {
        if (explicitRunId !== '') throw new LibraryError('author-edit-hash-mismatch', '作者修改 provenance 的文本哈希不匹配（基线或验收版本已变化），未提炼偏好。')
        warnings.push(`运行 ${runId} 的作者修改文本哈希不匹配，已跳过。`)
        continue
      }
      const before = canonicalStyleText(baselineRaw)
      const after = canonicalStyleText(finalRaw)
      if (before === after) {
        if (explicitRunId !== '') reason = 'no-author-edit'
        continue
      }
      pairs.push({
        provenanceKey: `run:${runId}`,
        before,
        after,
        meta: { runId, chapterId, version: acceptedVersion, baselineKind: typeof edit.baselineKind === 'string' ? edit.baselineKind : '' },
      })
    }
    if (pairs.length === 0) return { pairs: [], reason: explicitRunId !== '' ? reason : 'no-author-edit' }
    return { pairs, reason: '' }
  })
}

/**
 * Extract pending preference candidates from author-confirmed edit provenance.
 * Accepted runs without acceptance.authorEdit.changed === true are ignored, so
 * AI-only revisions never become author preferences. New candidates are always
 * saved as pending; nothing becomes active until confirmAuthorPreference.
 */
export async function analyzeAuthorEditPreferences(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const warnings = []
  const explicit = opts.before !== undefined || opts.after !== undefined
  let pairs = []
  if (explicit) {
    if (opts.provenance !== 'author-confirmed') {
      return noAuthorEditResult('no-author-edit', ['显式提供的修改稿缺少 provenance:"author-confirmed"，不视为作者偏好。'])
    }
    if (typeof opts.before !== 'string' || typeof opts.after !== 'string') {
      throw new LibraryError('invalid-author-edit', '显式分析需要同时提供 before 与 after 文本。')
    }
    if (canonicalStyleText(opts.before) === canonicalStyleText(opts.after)) return noAuthorEditResult('no-author-edit')
    pairs = [{
      provenanceKey: `explicit:${typeof opts.chapter === 'string' && opts.chapter.trim() !== '' ? opts.chapter.trim() : 'manual'}`,
      before: opts.before,
      after: opts.after,
      meta: {
        runId: typeof opts.runId === 'string' ? opts.runId.trim() : '',
        chapterId: typeof opts.chapter === 'string' ? opts.chapter.trim() : '',
        version: typeof opts.version === 'string' ? opts.version.trim() : '',
        baselineKind: 'explicit',
      },
    }]
  } else {
    const runId = typeof opts.runId === 'string' ? opts.runId.trim() : ''
    const result = await readAcceptedEditPairs(workspace, projectRef, runId, warnings)
    pairs = result.pairs
    if (pairs.length === 0) return noAuthorEditResult(result.reason || 'no-author-edit', warnings)
  }
  const pairResults = pairs.map(pair => ({ pair, ...extractEditCandidates(pair.before, pair.after) }))
  const evidenceSummary = buildEditEvidenceSummary(pairResults, pairs, explicit, warnings)
  const eligible = pairResults.filter(result => !result.tooLarge)
  if (eligible.length === 0) {
    return {
      candidates: [],
      added: 0,
      reason: 'large-rewrite',
      evidenceSummary,
      warnings: [...new Set([...warnings, ...pairResults.flatMap(result => result.summary.warnings)])],
    }
  }
  const sceneOverride = typeof opts.scene === 'string' ? opts.scene : ''
  const merged = mergeCandidatesFromPairs(eligible).map(candidate => ({
    ...candidate,
    scene: preferenceSceneFor(candidate.category, '', sceneOverride || candidate.scene),
  }))
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const plan = planCandidatePreferenceMerges(merged, projectDoc.preferences, globalDoc.preferences)
    const now = nowIso()
    const newRecords = plan.toAdd.map(candidate => ({
      id: `pref_${randomUUID().replace(/-/gu, '').slice(0, 16)}`,
      text: candidate.text,
      normalizedText: normalizePreferenceText(candidate.text),
      category: candidate.category,
      scene: candidate.scene || preferenceSceneFor(candidate.category),
      useCount: 0,
      unusedCycles: 0,
      conflictWith: Array.isArray(candidate.conflictWith) ? candidate.conflictWith : [],
      scope: 'project',
      status: 'pending',
      source: 'author-edit',
      confidence: candidate.confidence,
      evidence: candidate.evidence.slice(0, STYLE_LIMITS.maxEvidencePerPreference),
      createdAt: now,
      updatedAt: now,
      confirmedAt: '',
      revision: 1,
      history: [],
      originProjectId: meta.id,
    }))
    const persistentMerges = plan.merges.filter(merge => merge.targetId)
    const mergedIds = new Set()
    let projectPrefs = projectDoc.preferences
    for (const merge of persistentMerges) {
      projectPrefs = projectPrefs.map(preference => {
        if (preference.id !== merge.targetId) return preference
        mergedIds.add(merge.targetId)
        return applyPreferenceChange(preference, merge.changes, 'merge-candidate', now)
      })
    }
    if (newRecords.length > 0 || mergedIds.size > 0) {
      const preferences = [...projectPrefs, ...newRecords]
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, preferences, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const mergedRecords = projectPrefs.filter(preference => mergedIds.has(preference.id))
    const injectionNotes = []
    if (plan.droppedInjection.length > 0) injectionNotes.push(`${plan.droppedInjection.length} 条候选含疑似指令注入或剥离后为空，已丢弃，未写入偏好文件。`)

    if (plan.toAdd.some(item => item.strippedInjectionFlags?.length)) injectionNotes.push('部分候选中的指令性/外部链接文本已被自动剥离，仅保留纯写作偏好表述。')
    return {
      candidates: newRecords,
      merged: mergedRecords,
      added: newRecords.length,
      mergedCount: mergedRecords.length,
      duplicates: plan.skips.map(skip => ({ normalizedText: skip.normalizedText, reason: skip.reason, existingId: skip.existingId })),
      conflicts: plan.conflicts.map(conflict => ({ ...conflict, candidateId: newRecords[conflict.candidateIndex]?.id || '' })),
      injectionDropped: plan.droppedInjection,
      evidenceSummary,
      warnings: [...new Set([...warnings, ...pairResults.flatMap(result => result.summary.warnings).slice(0, 5), ...injectionNotes])],
    }
  }, { kind: 'analyze-author-edit-preferences', purpose: 'analyze author edit preferences' })
}

// ---------------------------------------------------------------------------
// Preference management

/** List project + workspace-global preferences and the merged active set. */
export async function listAuthorPreferences(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    return {
      project: projectDoc.preferences,
      global: globalDoc.preferences,
      active: mergedActivePreferences(projectDoc.preferences, globalDoc.preferences),
    }
  })
}

/**
 * Author confirms a pending/disabled candidate. Requires confirmed === true.
 * scope 'global' moves it into the workspace-global file, 'project' keeps it
 * in the project file. Also writes the active rule summary/IDs into the
 * project's official style profile (creating a minimal profile if needed).
 */
export async function confirmAuthorPreference(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  if (opts.confirmed !== true) throw new LibraryError('confirmation-required', '作者确认偏好必须明确传入 confirmed: true。')
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少偏好 ID。')
  if (opts.scope !== undefined && opts.scope !== null && opts.scope !== '' && opts.scope !== 'project' && opts.scope !== 'global') {
    throw new LibraryError('invalid-field', 'scope 只能是 project 或 global。')
  }
  const editedText = opts.editedText !== undefined ? cleanPreferenceText(opts.editedText) : null
  if (opts.editedText !== undefined && editedText === '') throw new LibraryError('invalid-preference-text', '偏好内容不能为空。')
  const editedCategory = opts.category !== undefined ? cleanPreferenceCategory(opts.category) : null
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    const now = nowIso()
    const targetScope = scopeHint || (current.scope === 'global' ? 'global' : 'project')
    if (current.status === 'active') {
      const wantsEdit = (editedText !== null && editedText !== current.text) || (editedCategory !== null && editedCategory !== current.category) || targetScope !== current.scope
      if (wantsEdit) throw new LibraryError('preference-already-active', '该偏好已启用；请使用 updateAuthorPreference 或状态管理进行修改。')
      const profile = await syncProfileConfirmations(session, meta, projectDoc.preferences, globalDoc.preferences, { createIfMissing: true })
      return { preference: current, active: mergedActivePreferences(projectDoc.preferences, globalDoc.preferences), profile }
    }
    if (current.status === 'revoked') throw new LibraryError('preference-revoked', '已撤销的偏好不能直接确认；请先恢复状态，或重新提出候选。')
    if (current.status === 'forgotten' || current.status === 'superseded') {
      throw new LibraryError('preference-invalidated', '该偏好已遗忘或被新结论替换，不能重新确认；请新建候选偏好。')
    }
    const rawNextText = editedText !== null ? editedText : current.text
    const sanitizedNext = sanitizePreferenceText(rawNextText)
    if (!sanitizedNext.ok) throw new LibraryError('injection-rejected', '偏好内容为空或包含疑似指令注入文本，已拒绝启用。')
    const nextText = sanitizedNext.text
    const nextNormalized = normalizePreferenceText(nextText)
    if (nextNormalized === '') throw new LibraryError('invalid-preference-text', '偏好内容不能为空。')
    const duplicate = [...projectDoc.preferences, ...globalDoc.preferences].some(preference => preference.id !== id && (preference.status === 'pending' || preference.status === 'active') && preference.normalizedText === nextNormalized)
    if (duplicate) throw new LibraryError('duplicate-preference', '已有内容相同的待确认或已启用偏好，请直接编辑或启用那一条。')
    const updated = applyPreferenceChange(current, {
      status: 'active',
      source: 'author-confirmed',
      confirmedAt: now,
      text: nextText,
      normalizedText: nextNormalized,
      scope: targetScope,
      conflictWith: [],
      ...(editedCategory !== null && editedCategory !== '' ? { category: editedCategory } : {}),
    }, 'confirm', now)
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    const projectPrefs = originalProjectPrefs.filter(preference => preference.id !== id)
    const globalPrefs = originalGlobalPrefs.filter(preference => preference.id !== id)
    if (targetScope === 'global') globalPrefs.push(updated)
    else projectPrefs.push(updated)
    if (JSON.stringify(globalPrefs) !== JSON.stringify(originalGlobalPrefs)) {
      await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
    }
    if (JSON.stringify(projectPrefs) !== JSON.stringify(originalProjectPrefs)) {
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: true })
    return { preference: updated, active: mergedActivePreferences(projectPrefs, globalPrefs), profile }
  }, { kind: 'confirm-author-preference', purpose: 'confirm author style preference' })
}

/** Edit an existing preference (text/category/confidence) and keep history. */
export async function updateAuthorPreference(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少偏好 ID。')
  const patch = {}
  if (opts.text !== undefined) {
    if (cleanPreferenceText(opts.text) === '') throw new LibraryError('invalid-preference-text', '偏好内容不能为空。')
    const sanitized = sanitizePreferenceText(opts.text)
    const text = sanitized.ok ? cleanPreferenceText(sanitized.text) : ''
    if (text === '') throw new LibraryError('injection-rejected', '偏好内容包含疑似指令注入文本，已拒绝保存。')
    patch.text = text
    patch.normalizedText = normalizePreferenceText(text)
    if (patch.normalizedText === '') throw new LibraryError('invalid-preference-text', '偏好内容不能为空。')
  }
  if (opts.category !== undefined) {
    if (typeof opts.category !== 'string' || opts.category.trim() === '') throw new LibraryError('invalid-field', '分类不能为空。')
    patch.category = opts.category.trim().slice(0, 40)
  }
  if (opts.confidence !== undefined) {
    if (!PREFERENCE_CONFIDENCES.includes(opts.confidence)) throw new LibraryError('invalid-field', 'confidence 只能是 low、medium 或 high。')
    patch.confidence = opts.confidence
  }
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    if (current.status === 'forgotten' || current.status === 'superseded') {
      throw new LibraryError('preference-invalidated', '该偏好已遗忘或被新结论替换，不能再编辑。')
    }
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    if (Object.keys(patch).length === 0) {
      return { preference: current, active: mergedActivePreferences(originalProjectPrefs, originalGlobalPrefs) }
    }
    if (patch.normalizedText !== undefined) {
      const duplicate = [...originalProjectPrefs, ...originalGlobalPrefs].some(preference => preference.id !== id && (preference.status === 'pending' || preference.status === 'active') && preference.normalizedText === patch.normalizedText)
      if (duplicate) throw new LibraryError('duplicate-preference', '已有内容相同的待确认或已启用偏好。')
    }
    const now = nowIso()
    const updated = applyPreferenceChange(current, patch, 'update', now)
    const projectPrefs = location.list === 'project' ? originalProjectPrefs.map(preference => preference.id === id ? updated : preference) : originalProjectPrefs
    const globalPrefs = location.list === 'global' ? originalGlobalPrefs.map(preference => preference.id === id ? updated : preference) : originalGlobalPrefs
    if (location.list === 'global') {
      await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
    } else {
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
    return { preference: updated, active: mergedActivePreferences(projectPrefs, globalPrefs), profile }
  }, { kind: 'update-author-preference', purpose: 'update author style preference' })
}

/** Enable/disable/revoke an already-confirmed preference. Pending items cannot be set active here. */
export async function setAuthorPreferenceStatus(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少偏好 ID。')
  if (!['active', 'disabled', 'revoked'].includes(opts.status)) throw new LibraryError('invalid-field', 'status 只能是 active、disabled 或 revoked。')
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    if (current.status === 'forgotten' || current.status === 'superseded') {
      throw new LibraryError('preference-invalidated', '该偏好已遗忘或被新结论替换，不能再更改状态。')
    }
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    if (current.status === opts.status) {
      return { preference: current, active: mergedActivePreferences(originalProjectPrefs, originalGlobalPrefs), profile: null }
    }
    if (opts.status === 'active' && current.status === 'pending') {
      throw new LibraryError('confirmation-required', '待确认的候选偏好不能直接启用；请由作者通过 confirmAuthorPreference 明确确认。')
    }
    const now = nowIso()
    const changes = { status: opts.status }
    if (opts.status === 'active' && !current.confirmedAt) changes.confirmedAt = now
    const updated = applyPreferenceChange(current, changes, 'status', now)
    const projectPrefs = location.list === 'project' ? originalProjectPrefs.map(preference => preference.id === id ? updated : preference) : originalProjectPrefs
    const globalPrefs = location.list === 'global' ? originalGlobalPrefs.map(preference => preference.id === id ? updated : preference) : originalGlobalPrefs
    if (location.list === 'global') {
      await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
    } else {
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
    return { preference: updated, active: mergedActivePreferences(projectPrefs, globalPrefs), profile }
  }, { kind: 'set-author-preference-status', purpose: 'change author style preference status' })
}

/**
 * Author-confirmed forget: the preference leaves the active set immediately
 * (so it is no longer retrieved into writing context), while its record,
 * evidence and history are retained as invalidated for later audit.
 */
export async function forgetAuthorPreference(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  if (opts.confirmed !== true) {
    throw new LibraryError('confirmation-required', '遗忘作者偏好必须由作者明确确认（confirmed: true）。')
  }
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少偏好 ID。')
  const reason = typeof opts.reason === 'string' ? opts.reason.trim().slice(0, 300) : ''
  if (!reason) throw new LibraryError('invalid-field', '遗忘偏好必须填写原因（reason），以便审计。')
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    if (current.status === 'superseded') {
      throw new LibraryError('preference-invalidated', '该偏好已被新结论替换，不能再次遗忘。')
    }
    if (current.status === 'forgotten') {
      const audit = (current.invalidations || []).filter(item => item.action === 'forget').slice(-1)[0] || null
      return {
        preference: current,
        active: mergedActivePreferences(projectDoc.preferences, globalDoc.preferences),
        profile: null,
        receipt: audit ? { ...audit, id: current.id } : { action: 'forget', id: current.id, scope: current.scope, at: current.forgottenAt || '', reason: current.invalidatedReason || '', previousStatus: '' },
      }
    }
    const now = nowIso()
    const previousStatus = current.status
    const auditEntry = { action: 'forget', at: now, by: 'author', reason, scope: current.scope }
    const updated = applyPreferenceChange(current, {
      status: 'forgotten',
      forgottenAt: now,
      invalidatedReason: reason,
      invalidations: [...(Array.isArray(current.invalidations) ? current.invalidations : []), auditEntry].slice(-STYLE_LIMITS.maxPreferenceHistory),
    }, 'forget', now)
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    const projectPrefs = location.list === 'project' ? originalProjectPrefs.map(preference => preference.id === id ? updated : preference) : originalProjectPrefs
    const globalPrefs = location.list === 'global' ? originalGlobalPrefs.map(preference => preference.id === id ? updated : preference) : originalGlobalPrefs
    if (location.list === 'global') {
      await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
    } else {
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
    const active = mergedActivePreferences(projectPrefs, globalPrefs)
    return {
      preference: updated, active, profile,
      receipt: { action: 'forget', id, scope: current.scope, at: now, reason, by: 'author', previousStatus, activeIds: active.map(item => item.id) },
    }
  }, { kind: 'forget-author-preference', purpose: 'forget an author style preference with audit trail' })
}

/**
 * Author-confirmed replace: one atomic transaction marks the old conclusion
 * superseded and activates a new conclusion, so the two can never both be
 * active. The old record (plus evidence/history) stays for audit.
 */
export async function replaceAuthorPreference(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  if (opts.confirmed !== true) {
    throw new LibraryError('confirmation-required', '替换作者偏好必须由作者明确确认（confirmed: true）。')
  }
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少被替换偏好的 ID。')
  const reason = typeof opts.reason === 'string' ? opts.reason.trim().slice(0, 300) : ''
  if (!reason) throw new LibraryError('invalid-field', '替换偏好必须填写原因（reason），以便审计。')
  if (typeof opts.text !== 'string' || cleanPreferenceText(opts.text) === '') {
    throw new LibraryError('invalid-preference-text', '新结论内容不能为空。')
  }
  const sanitized = sanitizePreferenceText(opts.text)
  if (!sanitized.ok) throw new LibraryError('injection-rejected', '新结论包含疑似指令注入文本，已拒绝保存。')
  const nextText = cleanPreferenceText(sanitized.text)
  const nextNormalized = normalizePreferenceText(nextText)
  if (nextNormalized === '') throw new LibraryError('invalid-preference-text', '新结论内容不能为空。')
  if (opts.scope !== undefined && opts.scope !== null && opts.scope !== '' && opts.scope !== 'project' && opts.scope !== 'global') {
    throw new LibraryError('invalid-field', 'scope 只能是 project 或 global。')
  }
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    if (['forgotten', 'superseded', 'revoked'].includes(current.status)) {
      throw new LibraryError('preference-invalidated', '已遗忘、已被替换或已撤销的偏好不能作为替换对象；请直接新建候选偏好。')
    }
    if (current.normalizedText === nextNormalized) {
      throw new LibraryError('invalid-preference-text', '新结论与旧结论内容相同，无需替换。')
    }
    const duplicate = [...projectDoc.preferences, ...globalDoc.preferences].some(preference =>
      preference.id !== id && (preference.status === 'pending' || preference.status === 'active') && preference.normalizedText === nextNormalized)
    if (duplicate) throw new LibraryError('duplicate-preference', '已有内容相同的待确认或已启用偏好，请直接编辑或启用那一条。')
    const targetScope = scopeHint || (current.scope === 'global' ? 'global' : 'project')
    const category = opts.category !== undefined ? cleanPreferenceCategory(opts.category) : current.category
    const now = nowIso()
    const newId = `pref_${randomUUID().replace(/-/gu, '').slice(0, 16)}`
    const updatedOld = applyPreferenceChange(current, {
      status: 'superseded',
      supersededBy: newId,
      supersededAt: now,
      invalidatedReason: reason,
      invalidations: [...(Array.isArray(current.invalidations) ? current.invalidations : []), {
        action: 'replace', at: now, by: 'author', reason, scope: current.scope, replacedBy: newId,
      }].slice(-STYLE_LIMITS.maxPreferenceHistory),
    }, 'replace', now)
    const newRecord = {
      id: newId, text: nextText, normalizedText: nextNormalized, category,
      scene: preferenceSceneFor(category, '', current.scene),
      useCount: 0, unusedCycles: 0, conflictWith: [],
      scope: targetScope, status: 'active', source: 'author-confirmed',
      confidence: PREFERENCE_CONFIDENCES.includes(opts.confidence) ? opts.confidence : current.confidence,
      evidence: [], createdAt: now, updatedAt: now, confirmedAt: now,
      revision: 1, history: [], replaces: current.id, invalidations: [],
      originProjectId: meta.id,
    }
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    let projectPrefs = originalProjectPrefs.map(preference => preference.id === id ? updatedOld : preference)
    let globalPrefs = originalGlobalPrefs.map(preference => preference.id === id ? updatedOld : preference)
    if (targetScope === 'global') globalPrefs = [...globalPrefs, newRecord]
    else projectPrefs = [...projectPrefs, newRecord]
    if (JSON.stringify(globalPrefs) !== JSON.stringify(originalGlobalPrefs)) {
      await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
    }
    if (JSON.stringify(projectPrefs) !== JSON.stringify(originalProjectPrefs)) {
      await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
    }
    const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
    const active = mergedActivePreferences(projectPrefs, globalPrefs)
    return {
      preference: newRecord, replaced: updatedOld, active, profile,
      receipt: {
        action: 'replace', id: current.id, replacedId: current.id, newId,
        scope: targetScope, oldScope: current.scope, at: now, reason, by: 'author',
        activeIds: active.map(item => item.id),
      },
    }
  }, { kind: 'replace-author-preference', purpose: 'replace an author style preference with an audit trail' })
}

/**
 * Restore the previous history snapshot of a preference. A never-confirmed
 * pending candidate (no history) is removed instead. Confirmed items revert to
 * the state they had before confirmation (usually pending).
 */
export async function undoAuthorPreference(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const id = typeof opts.id === 'string' ? opts.id.trim() : ''
  if (id === '') throw new LibraryError('invalid-preference-id', '缺少偏好 ID。')
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const projectDoc = await readPreferencesFromSession(session)
    const globalDoc = await readGlobalPreferencesDoc(workspace)
    const scopeHint = opts.scope === 'project' || opts.scope === 'global' ? opts.scope : null
    const location = locatePreference(projectDoc, globalDoc, id, scopeHint)
    if (!location) throw new LibraryError('preference-not-found', `找不到偏好：${id}`)
    const current = location.list === 'project' ? projectDoc.preferences[location.index] : globalDoc.preferences[location.index]
    if (current.status === 'forgotten' || current.status === 'superseded') {
      throw new LibraryError('preference-invalidated', '已遗忘或被新结论替换的偏好不能撤销上一次修改；如需恢复请新建候选偏好。')
    }
    const originalProjectPrefs = projectDoc.preferences
    const originalGlobalPrefs = globalDoc.preferences
    const history = Array.isArray(current.history) ? current.history : []
    const now = nowIso()
    if (history.length > 0) {
      const snapshot = history[history.length - 1]
      const restoredStatus = PREFERENCE_STATUSES.includes(snapshot.status) ? snapshot.status : current.status
      const restoredText = typeof snapshot.text === 'string' && snapshot.text.trim() !== '' ? snapshot.text.slice(0, STYLE_LIMITS.maxPreferenceTextChars) : current.text
      const restoredNormalized = normalizePreferenceText(restoredText)
      if (restoredNormalized === '') throw new LibraryError('invalid-preference-text', '历史快照中的偏好内容为空，未恢复。')
      const restoredScope = snapshot.scope === 'global' ? 'global' : 'project'
      const restored = {
        ...current,
        text: restoredText,
        normalizedText: restoredNormalized,
        category: typeof snapshot.category === 'string' && snapshot.category.trim() !== '' ? snapshot.category.trim().slice(0, 40) : current.category,
        scope: restoredScope,
        status: restoredStatus,
        confidence: PREFERENCE_CONFIDENCES.includes(snapshot.confidence) ? snapshot.confidence : current.confidence,
        confirmedAt: typeof snapshot.confirmedAt === 'string' ? snapshot.confirmedAt : '',
        updatedAt: now,
        revision: (Number.isFinite(current.revision) ? current.revision : 1) + 1,
        history: history.slice(0, -1),
      }
      const projectPrefs = originalProjectPrefs.filter(preference => preference.id !== id)
      const globalPrefs = originalGlobalPrefs.filter(preference => preference.id !== id)
      const duplicate = [...projectPrefs, ...globalPrefs].some(preference => (preference.status === 'pending' || preference.status === 'active') && preference.normalizedText === restoredNormalized)
      if (duplicate) throw new LibraryError('duplicate-preference', '撤销后的文本与现有待确认/已启用偏好重复，未恢复。')
      if (restoredScope === 'global') globalPrefs.push(restored)
      else projectPrefs.push(restored)
      if (JSON.stringify(projectPrefs) !== JSON.stringify(originalProjectPrefs)) {
        await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
      }
      if (JSON.stringify(globalPrefs) !== JSON.stringify(originalGlobalPrefs)) {
        await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
      }
      const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
      return { preference: restored, active: mergedActivePreferences(projectPrefs, globalPrefs), profile, undone: true, removed: false }
    }
    if (current.status === 'pending') {
      const projectPrefs = originalProjectPrefs.filter(preference => preference.id !== id)
      const globalPrefs = originalGlobalPrefs.filter(preference => preference.id !== id)
      if (location.list === 'project') {
        await session.write(STYLE_PREFERENCES_REL, `${JSON.stringify(preferencesDocObject(projectDoc, projectPrefs, projectDoc.revision + 1, now), null, 2)}\n`)
      } else {
        await writeJsonAtomic(globalPreferencesPath(workspace), preferencesDocObject(globalDoc, globalPrefs, globalDoc.revision + 1, now))
      }
      const profile = await syncProfileConfirmations(session, meta, projectPrefs, globalPrefs, { createIfMissing: false })
      return { preference: { ...current, removed: true }, active: mergedActivePreferences(projectPrefs, globalPrefs), profile, undone: true, removed: true }
    }
    throw new LibraryError('nothing-to-undo', '这条偏好没有可撤销的历史快照。')
  }, { kind: 'undo-author-preference', purpose: 'undo author style preference change' })
}

// ---------------------------------------------------------------------------
// Style drift (review evidence only; wide thresholds; never edits or gates)

function driftEmptySummary(note) {
  return { findingCount: 0, byType: {}, bySeverity: { info: 0, low: 0, medium: 0 }, note }
}

function driftFinding(type, severity, message, evidence, baselineValue, currentValue) {
  return { type, severity, message, evidence, baselineValue, currentValue, disclaimer: STYLE_DRIFT_DISCLAIMER }
}

function unavailableDrift(chapterId, version, baselineRevision, generatedAt) {
  return {
    available: false,
    baselineRevision,
    chapter: chapterId,
    version,
    generatedAt,
    findings: [],
    summary: driftEmptySummary('尚无包含客观统计（objective）的持久化文风档案；请先调用 generateStyleProfile。'),
    disclaimer: STYLE_DRIFT_DISCLAIMER,
  }
}

/**
 * Compare one chapter draft against the persisted profile baseline. Returns
 * evidence-only findings with wide, genre-agnostic thresholds; never modifies
 * the manuscript and never gates. Requires input.chapter (e.g. "ch_001") and
 * optional input.version ("v2"; latest draft when omitted).
 */
export async function checkStyleDrift(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  const chapterId = typeof (opts.chapter ?? opts.chapterId) === 'string' ? String(opts.chapter ?? opts.chapterId).trim() : ''
  if (!/^ch_\d+$/.test(chapterId)) throw new LibraryError('invalid-chapter-id', '需要指定要检查的章节（如 ch_001）。')
  const requestedVersion = opts.version !== undefined && opts.version !== null && String(opts.version).trim() !== '' ? String(opts.version).trim() : ''
  if (requestedVersion !== '' && !/^v\d+$/.test(requestedVersion)) throw new LibraryError('invalid-version', '版本号格式无效。')
  const generatedAt = nowIso()
  const profile = await getStyleProfile(workspace, projectRef)
  const objective = isRecord(profile?.objective) ? profile.objective : null
  if (!profile || !objective || !isRecord(objective.sentenceLength) || !isRecord(objective.paragraphLength) || !isRecord(objective.dialogue)) {
    return unavailableDrift(chapterId, requestedVersion, profile && Number.isFinite(profile.revision) ? profile.revision : null, generatedAt)
  }
  const draft = await getChapterDraft(workspace, projectRef, chapterId, requestedVersion)
  const characters = (await getCharacters(workspace, projectRef)).characters || []
  const current = computeCoreMetrics(draft.content, characters)
  const baselineRevision = Number.isFinite(profile.revision) ? profile.revision : null
  if (current.nonSpaceChars < 200) {
    return {
      available: true,
      baselineRevision,
      chapter: chapterId,
      version: draft.version,
      generatedAt,
      findings: [],
      summary: driftEmptySummary(`章节过短（${current.nonSpaceChars} 个非空白字符，少于 200），样本不足，未做漂移比较。`),
      disclaimer: STYLE_DRIFT_DISCLAIMER,
    }
  }
  const findings = []

  // Sentence rhythm (median sentence length; wide band allows action/dialogue scenes).
  const baseSentence = isRecord(objective.sentenceLength) ? objective.sentenceLength : null
  if (baseSentence && Number(baseSentence.median) > 0 && current.sentenceLength.median > 0 && current.sentenceLength.count >= 5) {
    const baseMedian = Number(baseSentence.median)
    const curMedian = current.sentenceLength.median
    const longer = curMedian >= baseMedian * 1.6 + 4
    const shorter = curMedian <= baseMedian * 0.55 - 2
    if (longer || shorter) {
      const extreme = curMedian >= baseMedian * 2.2 || curMedian <= baseMedian * 0.4
      findings.push(driftFinding(
        'sentence_rhythm',
        extreme ? 'low' : 'info',
        `本章句长中位数 ${curMedian} 字，基线 ${baseMedian} 字（p90：本章 ${current.sentenceLength.p90} / 基线 ${baseSentence.p90}），超出宽松阈值；动作、战斗、对话密集等场景可能造成合理差异，仅供审稿参考。`,
        [{ kind: 'metric', note: '句长统计', baseline: baseSentence, current: current.sentenceLength }],
        baseMedian,
        curMedian,
      ))
    }
  }

  // Paragraph rhythm.
  const baseParagraph = isRecord(objective.paragraphLength) ? objective.paragraphLength : null
  if (baseParagraph && Number(baseParagraph.median) >= 10 && current.paragraphLength.median > 0 && current.paragraphLength.count >= 5) {
    const baseMedian = Number(baseParagraph.median)
    const curMedian = current.paragraphLength.median
    const longer = curMedian >= Math.max(baseMedian * 2.5, baseMedian + 80)
    const shorter = baseMedian >= 40 && curMedian <= baseMedian * 0.4
    if (longer || shorter) {
      findings.push(driftFinding(
        'paragraph_rhythm',
        'info',
        `本章段落长度中位数 ${curMedian} 字，基线 ${baseMedian} 字（p90：本章 ${current.paragraphLength.p90} / 基线 ${baseParagraph.p90}），${longer ? '明显偏长' : '明显偏短'}；战斗、对白、快节奏场景常使段落变短，长段也可能只是场景需要，请人工复核。`,
        [{ kind: 'metric', note: '段落长度统计', baseline: baseParagraph, current: current.paragraphLength }],
        baseMedian,
        curMedian,
      ))
    }
  }

  // Dialogue density.
  const baseDialogue = isRecord(objective.dialogue) ? objective.dialogue : null
  if (baseDialogue && typeof baseDialogue.ratio === 'number') {
    const diff = Math.abs(current.dialogue.ratio - baseDialogue.ratio)
    if (diff >= 0.38) {
      findings.push(driftFinding(
        'dialogue_density',
        'info',
        `本章对白占比约 ${(current.dialogue.ratio * 100).toFixed(1)}%，基线约 ${(baseDialogue.ratio * 100).toFixed(1)}%；纯对话、群像戏或纯叙述章出现这种差异是合理的，仅提示复核。`,
        [{ kind: 'metric', note: '对白统计（引号内字符占比、每千字对白段数、含对白段落比例）', baseline: baseDialogue, current: current.dialogue }],
        baseDialogue.ratio,
        current.dialogue.ratio,
      ))
    }
  }

  // Psychology marker density (word-list heuristic).
  const basePsychology = isRecord(objective.psychology) ? objective.psychology : null
  if (basePsychology && typeof basePsychology.per1000Chars === 'number') {
    const baseRate = basePsychology.per1000Chars
    const curRate = current.psychology.per1000Chars
    const higher = baseRate >= 1 && curRate >= Math.max(baseRate * 3, baseRate + 20)
    const lower = baseRate >= 8 && curRate <= baseRate * 0.2
    if (higher || lower) {
      findings.push(driftFinding(
        'psychology',
        'info',
        `心理描写词表密度约 ${curRate} 次/千字，基线约 ${baseRate} 次/千字，${higher ? '明显偏高' : '明显偏低'}；该指标只是词表启发式，第一人称、内心戏或动作章差异很大，仅供参考。`,
        [{ kind: 'metric', note: '心理词表密度', baseline: basePsychology, current: current.psychology }],
        baseRate,
        curRate,
      ))
    }
  }

  // Repetition density (repeated phrases / repeated exact sentences).
  const baseRepetition = isRecord(objective.repetition) ? objective.repetition : null
  if (baseRepetition) {
    const basePhraseRate = Number(baseRepetition.phraseHitsPer1000) || 0
    const curPhraseRate = current.repetition.phraseHitsPer1000
    const baseSentenceRate = Number(baseRepetition.sentenceHitsPer1000) || 0
    const curSentenceRate = current.repetition.sentenceHitsPer1000
    const phraseSpike = basePhraseRate > 0 ? (curPhraseRate >= basePhraseRate * 2.5 && curPhraseRate - basePhraseRate >= 2) : curPhraseRate >= 6
    const sentenceSpike = curSentenceRate >= Math.max(baseSentenceRate * 2 + 1.5, 2.5)
    const startSpike = current.repetition.repeatedParagraphStartCount >= 3 && (Number(baseRepetition.repeatedParagraphStartCount) || 0) === 0
    if (phraseSpike || sentenceSpike || startSpike) {
      findings.push(driftFinding(
        'repetition',
        'low',
        `本章重复表达密度高于基线：重复短语 ${curPhraseRate} 次/千字（基线 ${basePhraseRate}），整句重复 ${curSentenceRate} 次/千字（基线 ${baseSentenceRate}），重复段首 ${current.repetition.repeatedParagraphStartCount} 个（基线 ${Number(baseRepetition.repeatedParagraphStartCount) || 0}）。重复也可能是刻意的复沓、口头禅或母题，请人工确认。`,
        [{
          kind: 'metric',
          note: '重复统计（analyzeText 重复短语/整句/段首）',
          baseline: { phraseHitsPer1000: basePhraseRate, sentenceHitsPer1000: baseSentenceRate, repeatedParagraphStartCount: Number(baseRepetition.repeatedParagraphStartCount) || 0, topRepeatedPhrases: Array.isArray(baseRepetition.topRepeatedPhrases) ? baseRepetition.topRepeatedPhrases : [] },
          current: { phraseHitsPer1000: curPhraseRate, sentenceHitsPer1000: curSentenceRate, repeatedParagraphStartCount: current.repetition.repeatedParagraphStartCount, topRepeatedPhrases: current.repetition.topRepeatedPhrases },
        }],
        basePhraseRate,
        curPhraseRate,
      ))
    }
  }

  // Narrative person shift (based on pronouns outside dialogue).
  const basePov = isRecord(objective.narrativePerson) ? objective.narrativePerson : null
  const curPov = current.narrativePerson
  const povLabels = { first: '第一人称', third: '第三人称', second: '第二人称' }
  if (basePov && ['first', 'third', 'second'].includes(basePov.dominant) && ['first', 'third', 'second'].includes(curPov.dominant)
    && basePov.dominant !== curPov.dominant && curPov.pronounCount >= 8) {
    const curShare = curPov.dominant === 'first' ? curPov.firstShare : curPov.dominant === 'third' ? curPov.thirdShare : curPov.secondShare
    if (curShare >= 0.6) {
      findings.push(driftFinding(
        'pov',
        'medium',
        `叙述人称可能从「${povLabels[basePov.dominant]}」变为「${povLabels[curPov.dominant]}」（去除对白后的旁白代词占比：本章 我 ${Math.round(curPov.firstShare * 100)}% / 他她它 ${Math.round(curPov.thirdShare * 100)}% / 你您 ${Math.round(curPov.secondShare * 100)}%；基线 我 ${Math.round((basePov.firstShare || 0) * 100)}% / 他她它 ${Math.round((basePov.thirdShare || 0) * 100)}% / 你您 ${Math.round((basePov.secondShare || 0) * 100)}%）。若这是有意的人称实验或视角章，属于合理差异，仅供审稿参考。`,
        [{ kind: 'metric', note: '旁白代词计数（已剥离引号内对白，词法启发式）', baseline: basePov, current: curPov }],
        basePov.dominant,
        curPov.dominant,
      ))
    }
  }

  // Character voice: missing character-card fields + low-confidence change hints.
  const characterList = Array.isArray(characters) ? characters : []
  const characterById = new Map(characterList.filter(isRecord).map(character => [String(character.id || character.name), character]))
  const baseVoices = Array.isArray(objective.characterVoices) ? objective.characterVoices : []
  const voiceFindings = []
  for (const stat of current.characterVoices.slice(0, 6)) {
    if (stat.segments < 1) continue
    const character = characterById.get(String(stat.characterId)) || characterList.find(item => isRecord(item) && item.name === stat.name)
    const completeness = voiceCompleteness(character)
    const baseVoice = baseVoices.find(voice => String(voice.characterId) === String(stat.characterId) || voice.name === stat.name)
    if (character && completeness.ratio < 0.5) {
      voiceFindings.push(driftFinding(
        'voice',
        'info',
        `人物“${stat.name}”的人物卡声线字段只填写了 ${completeness.present}/${completeness.total} 项（缺少：${completeness.missingTitles.join('、')}），且本章对其对白的归属只是按人物名邻近关系的启发式估计，无法可靠比较声线是否漂移；建议作者补充人物卡，本节不构成结论。`,
        [{ kind: 'missing-fields', characterId: stat.characterId, characterName: stat.name, missing: completeness.missing, note: '声线资料缺失，仅提示补充；不由 AI 代填。' }],
        completeness.ratio,
        stat.segments,
      ))
    }
    if (baseVoice && Number(baseVoice.segments) >= 2 && stat.segments >= 2) {
      const baseAverage = Number(baseVoice.avgDialogueChars) || 0
      const curAverage = stat.avgDialogueChars
      const tolerance = Math.max(12, baseAverage * 0.6)
      if (baseAverage > 0 && Math.abs(curAverage - baseAverage) >= tolerance) {
        voiceFindings.push(driftFinding(
          'voice',
          'low',
          `人物“${stat.name}”在本章的对白平均长度约 ${curAverage} 字，基线约 ${baseAverage} 字，变化超过宽松阈值；可能来自场景、情绪或对话对象变化，也可能提示声线漂移（对白归属为启发式估计，低置信，不作硬结论）。`,
          [
            { kind: 'metric', note: '人物对白平均长度（按人物名邻近归属）', characterId: stat.characterId, characterName: stat.name, baseline: baseAverage, current: curAverage, baselineSegments: baseVoice.segments, currentSegments: stat.segments },
            ...stat.quotes.slice(0, 2).map(quote => ({ kind: 'quote', characterName: stat.name, quote })),
          ],
          baseAverage,
          curAverage,
        ))
      }
    }
  }
  findings.push(...voiceFindings.slice(0, 4))

  const byType = {}
  const bySeverity = { info: 0, low: 0, medium: 0 }
  for (const finding of findings) {
    byType[finding.type] = (byType[finding.type] || 0) + 1
    if (finding.severity in bySeverity) bySeverity[finding.severity] += 1
  }
  let renweiFingerprint = null
  try {
    const upstreamFingerprint = runRenweiFingerprint(draft.content)
    if (upstreamFingerprint.available) {
      renweiFingerprint = {
        source: 'MAXCUK/renwei@476dc23138bee549df2fac3f76484552b59a8e57',
        metrics: upstreamFingerprint.metrics, notes: upstreamFingerprint.notes || [],
        baselineMetrics: profile.objective?.renweiFingerprint?.metrics || null,
        advisory: true, blocking: false,
        usage: '上游 15 项指标用于人工对照；本插件自己的漂移 findings 已按场景允许宽松差异，不据此自动否定正文。',
      }
    }
  } catch {}
  return {
    available: true,
    baselineRevision,
    chapter: chapterId,
    version: draft.version,
    generatedAt,
    findings,
    renweiFingerprint,
    summary: {
      findingCount: findings.length,
      byType,
      bySeverity,
      chapterChars: current.nonSpaceChars,
      note: findings.length === 0
        ? '未发现超过宽松阈值的统计偏离；这只说明统计线索未报警，不代表正文没有问题。'
        : '以上均为审稿证据与低置信提示，阈值宽松；请结合章节功能（战斗/对话/高潮/视角章等）人工判断，系统不会据此改稿或拦截。',
    },
    disclaimer: STYLE_DRIFT_DISCLAIMER,
  }
}

// ---------------------------------------------------------------------------
// Local detector settings persisted in .novel/style/detector-settings.json

const MAX_WHITELIST_ENTRIES = 200
const MAX_WHITELIST_HISTORY = 100

function storedWhitelist(raw, previous = []) {
  const previousList = Array.isArray(previous) ? previous.filter(isRecord) : []
  const previousByKey = new Map(previousList.map(item => [`${item.ruleId || ''}\u0000${item.text || ''}`, item]))
  const normalized = normalizeToneWhitelist(Array.isArray(raw) ? raw : [])
  const now = nowIso()
  return normalized.slice(0, MAX_WHITELIST_ENTRIES).map(entry => {
    const prev = previousByKey.get(`${entry.ruleId || ''}\u0000${entry.text}`)
    return {
      id: entry.id || prev?.id || `wl_${randomUUID().replace(/-/gu, '').slice(0, 12)}`,
      text: entry.text,
      ruleId: entry.ruleId || '',
      reason: entry.reason || prev?.reason || '',
      createdAt: typeof prev?.createdAt === 'string' && prev.createdAt ? prev.createdAt : now,
      createdBy: 'author',
    }
  })
}

function storedWhitelistHistory(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).slice(-MAX_WHITELIST_HISTORY).map(item => ({
    id: typeof item.id === 'string' ? item.id.slice(0, 80) : '',
    action: ['add', 'remove', 'clear', 'update'].includes(item.action) ? item.action : 'update',
    at: typeof item.at === 'string' ? item.at : '',
    by: 'author',
    text: typeof item.text === 'string' ? item.text.slice(0, 300) : '',
    ruleId: typeof item.ruleId === 'string' ? item.ruleId.slice(0, 80) : '',
    reason: typeof item.reason === 'string' ? item.reason.slice(0, 200) : '',
    ...(Number.isFinite(item.count) ? { count: Math.floor(item.count) } : {}),
  }))
}

function whitelistDiffHistory(previous, next, at) {
  const prevByKey = new Map(previous.map(item => [`${item.ruleId || ''}\u0000${item.text}`, item]))
  const nextByKey = new Map(next.map(item => [`${item.ruleId || ''}\u0000${item.text}`, item]))
  const history = []
  for (const [key, item] of nextByKey) {
    const prev = prevByKey.get(key)
    if (!prev) {
      history.push({ id: item.id, action: 'add', at, by: 'author', text: item.text, ruleId: item.ruleId || '', reason: item.reason || '' })
    } else if ((prev.reason || '') !== (item.reason || '')) {
      history.push({ id: item.id, action: 'update', at, by: 'author', text: item.text, ruleId: item.ruleId || '', reason: item.reason || '' })
    }
  }
  for (const [key, item] of prevByKey) {
    if (nextByKey.has(key)) continue
    history.push({ id: item.id, action: 'remove', at, by: 'author', text: item.text, ruleId: item.ruleId || '', reason: item.reason || '' })
  }
  if (previous.length > 0 && next.length === 0) {
    history.push({ action: 'clear', at, by: 'author', text: '', ruleId: '', reason: '作者清空本书字面白名单', count: previous.length })
  }
  return history
}

function detectorSettingsDefaults(genre = '') {
  return {
    formatVersion: STYLE_FORMAT_VERSION,
    genre,
    thresholds: {},
    disabledRules: [],
    exceptions: [],
    customRules: [],
    whitelist: [],
    whitelistHistory: [],
    updatedAt: '',
    revision: 0,
  }
}

function normalizeUserThresholds(rawThresholds, customRules) {
  const out = {}
  if (!isRecord(rawThresholds)) return out
  const validated = normalizeDetectorOptions({ thresholds: rawThresholds, customRules })
  for (const key of Object.keys(rawThresholds)) {
    const id = key.trim()
    const effective = validated.effectiveThresholds[id]
    const provided = validated.thresholds[id]
    if (effective === undefined || provided === undefined) continue
    out[id] = effective.minDensity !== undefined
      ? { minCount: effective.minCount, minDensity: effective.minDensity }
      : effective.minCount
  }
  return out
}

function settingsFromStored(stored, projectGenre = '') {
  if (!isRecord(stored)) return detectorSettingsDefaults(typeof projectGenre === 'string' ? projectGenre : '')
  const storedGenre = typeof stored.genre === 'string' ? stored.genre.trim() : ''
  const genre = (storedGenre || (typeof projectGenre === 'string' ? projectGenre.trim() : '')).slice(0, 40)
  const validated = normalizeDetectorOptions({
    genre: '',
    thresholds: stored.thresholds,
    disabledRules: stored.disabledRules,
    exceptions: stored.exceptions,
    customRules: stored.customRules,
  })
  return {
    formatVersion: STYLE_FORMAT_VERSION,
    genre,
    thresholds: normalizeUserThresholds(stored.thresholds, validated.customRules),
    disabledRules: validated.disabledRules,
    exceptions: validated.exceptions,
    customRules: validated.customRules,
    whitelist: storedWhitelist(stored.whitelist),
    whitelistHistory: storedWhitelistHistory(stored.whitelistHistory),
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : '',
    revision: Number.isFinite(stored.revision) ? stored.revision : 0,
  }
}

/**
 * Read the project's local detector settings. Shape:
 *   { formatVersion, genre, thresholds, disabledRules, exceptions, customRules, whitelist, whitelistHistory, updatedAt, revision }
 * thresholds stores author overrides only; genre presets are applied by
 * detectAiTone at run time. Missing file yields defaults (genre = project genre).
 */
export async function getDetectorSettings(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async (session, meta) => {
    const stored = await readJsonSession(session, STYLE_DETECTOR_SETTINGS_REL, 'invalid-detector-settings', '本地检测设置')
    return settingsFromStored(stored, meta.genre)
  })
}

/**
 * Validate and save local detector settings. All fields are optional; omitted
 * fields keep their stored values. Shapes:
 *   genre: string
 *   thresholds: { [ruleId]: number | { minCount?: number, minDensity?: number } }
 *   disabledRules: string[]
 *   exceptions: [{ ruleId?: string, phrases: string[] }]
 *   customRules: [{ id?, label?, patterns: (string|object)[], threshold?, suggestion?, severity?, category? }]
 *   whitelist: [{ text, ruleId?, reason? } | string]  (book-literal, author-owned)
 * Unsafe/invalid custom regexes are rejected with LibraryError('invalid-custom-rule').
 */
export async function saveDetectorSettings(workspace, projectRef, input = {}) {
  const opts = isRecord(input) ? input : {}
  if (opts.genre !== undefined && opts.genre !== null && typeof opts.genre !== 'string') {
    throw new LibraryError('invalid-detector-settings', 'genre 必须是字符串。')
  }
  if (opts.thresholds !== undefined && !isRecord(opts.thresholds)) {
    throw new LibraryError('invalid-detector-settings', 'thresholds 必须是对象（规则 ID → 最小次数或 { minCount, minDensity }）。')
  }
  for (const key of ['disabledRules', 'exceptions', 'customRules']) {
    if (opts[key] !== undefined && !Array.isArray(opts[key])) throw new LibraryError('invalid-detector-settings', `${key} 必须是数组。`)
  }
  if (opts.whitelist !== undefined && !Array.isArray(opts.whitelist)) {
    throw new LibraryError('invalid-detector-settings', 'whitelist 必须是数组（字符串或 { text, ruleId?, reason? }）。')
  }
  if (Array.isArray(opts.whitelist)) {
    for (const [index, entry] of opts.whitelist.entries()) {
      if (typeof entry !== 'string' && (!isRecord(entry) || typeof entry.text !== 'string')) {
        throw new LibraryError('invalid-detector-settings', `whitelist[${index}] 必须是字面字符串或 { text, ruleId?, reason? }。`)
      }
      if (isRecord(entry) && entry.ruleId !== undefined && typeof entry.ruleId !== 'string') {
        throw new LibraryError('invalid-detector-settings', `whitelist[${index}].ruleId 必须是字符串。`)
      }
    }
  }
  if (Array.isArray(opts.disabledRules) && opts.disabledRules.some(item => typeof item !== 'string')) {
    throw new LibraryError('invalid-detector-settings', 'disabledRules 必须是规则 ID 字符串数组。')
  }
  if (Array.isArray(opts.exceptions)) {
    for (const [index, entry] of opts.exceptions.entries()) {
      if (!isRecord(entry) || !Array.isArray(entry.phrases) || entry.phrases.some(item => typeof item !== 'string')) {
        throw new LibraryError('invalid-detector-settings', `exceptions[${index}] 必须是 { ruleId?, phrases: string[] }。`)
      }
      if (entry.ruleId !== undefined && typeof entry.ruleId !== 'string') {
        throw new LibraryError('invalid-detector-settings', `exceptions[${index}].ruleId 必须是字符串。`)
      }
    }
  }
  return withProjectTransaction(workspace, projectRef, async (session, meta) => {
    const existing = await readJsonSession(session, STYLE_DETECTOR_SETTINGS_REL, 'invalid-detector-settings', '本地检测设置')
    const merged = {
      genre: opts.genre !== undefined ? String(opts.genre ?? '') : (typeof existing?.genre === 'string' ? existing.genre : (meta.genre || '')),
      thresholds: opts.thresholds !== undefined ? opts.thresholds : existing?.thresholds,
      disabledRules: opts.disabledRules !== undefined ? opts.disabledRules : existing?.disabledRules,
      exceptions: opts.exceptions !== undefined ? opts.exceptions : existing?.exceptions,
      customRules: opts.customRules !== undefined ? opts.customRules : existing?.customRules,
      whitelist: opts.whitelist !== undefined ? opts.whitelist : existing?.whitelist,
    }
    const validated = normalizeDetectorOptions({
      genre: '',
      thresholds: merged.thresholds,
      disabledRules: merged.disabledRules,
      exceptions: merged.exceptions,
      customRules: merged.customRules,
    })
    if (validated.rejectedCustomRules.length > 0) {
      const first = validated.rejectedCustomRules[0]
      throw new LibraryError('invalid-custom-rule', `自定义规则校验失败（${first.reason}${first.id ? `，规则 ${first.id}` : ''}${first.index >= 0 ? `，第 ${first.index + 1} 条` : ''}），未保存。`)
    }
    const now = nowIso()
    const previousWhitelist = storedWhitelist(existing?.whitelist)
    const nextWhitelist = storedWhitelist(merged.whitelist, previousWhitelist)
    const nextHistory = [
      ...storedWhitelistHistory(existing?.whitelistHistory),
      ...whitelistDiffHistory(previousWhitelist, nextWhitelist, now),
    ].slice(-MAX_WHITELIST_HISTORY)
    const stored = {
      formatVersion: STYLE_FORMAT_VERSION,
      genre: String(merged.genre ?? '').trim().slice(0, 40),
      thresholds: normalizeUserThresholds(merged.thresholds, validated.customRules),
      disabledRules: validated.disabledRules,
      exceptions: validated.exceptions,
      customRules: validated.customRules,
      whitelist: nextWhitelist,
      whitelistHistory: nextHistory,
      revision: (existing && Number.isFinite(existing.revision) ? existing.revision : 0) + 1,
      updatedAt: now,
    }
    await session.write(STYLE_DETECTOR_SETTINGS_REL, `${JSON.stringify(stored, null, 2)}\n`)
    return { ...settingsFromStored(stored, meta.genre), warnings: validated.warnings }
  }, { kind: 'save-detector-settings', purpose: 'save local detector settings' })
}
