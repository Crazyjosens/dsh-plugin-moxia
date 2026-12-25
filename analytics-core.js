/**
 * Analytics core for the novel-materials plugin.
 *
 * This module is deliberately dependency-free, synchronous, side-effect-free
 * and offline: every number here is produced by deterministic local scripts.
 * It never calls a model and never writes to project files. All functions
 * tolerate empty, missing or malformed fields and never mutate their inputs.
 *
 * Public API:
 *   analyzeText(text, options?)
 *   analyzeProjectChapters(chapters, options?)
 *   detectAiTone(text, options?)
 *   extractHardErrorFindings(detection)
 *   buildRelationshipGraph(characters)
 *   buildTimelineView(timeline)
 *   buildForeshadowBoard(foreshadowing, warnings?, options?)
 *   buildProgressView(project, outline, memory, options?)
 *   buildDashboard(project, outline, memory, characters, options?)
 */
import { readFileSync } from 'node:fs'

export const CHAPTER_STATUSES = ['待规划', '待写作', '草稿', '待审稿', '修改中', '已定稿']
export const FORESHADOW_STATUSES = ['待埋设', '已埋设', '推进中', '待回收', '已回收', '已废弃']

export const TEXT_OPTION_DEFAULTS = Object.freeze({
  topN: 20,
  longSentenceChars: 80,
  longParagraphChars: 500,
  repeatedSentenceMinChars: 4,
  phraseMinChars: 3,
  phraseMaxChars: 6,
  phraseMinCount: 3,
  paragraphStartChars: 8,
  paragraphStartMinCount: 2,
})

// ---------------------------------------------------------------------------
// Generic helpers

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Convert an untrusted field to text without ever throwing. */
function toText(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString()
  try {
    return String(value)
  } catch {
    return ''
  }
}

/** Convert an untrusted field to a finite number, or return the fallback. */
function toFiniteNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'boolean') return fallback
  const text = toText(value).trim()
  if (text === '') return fallback
  const number = Number(text)
  return Number.isFinite(number) ? number : fallback
}

function toNonNegativeNumber(value) {
  const number = toFiniteNumber(value, 0)
  return number < 0 ? 0 : number
}

function roundTo(value, digits = 2) {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** digits
  return Math.round((value + Math.sign(value) * Number.EPSILON) * factor) / factor
}

function round2(value) {
  return roundTo(value, 2)
}

function round4(value) {
  return roundTo(value, 4)
}

function clampInteger(value, fallback, min, max) {
  const number = toFiniteNumber(value, fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function nonNegativeOption(value, fallback) {
  const number = toFiniteNumber(value, fallback)
  return number >= 0 ? number : fallback
}

function clonePlain(value) {
  if (Array.isArray(value)) return value.map(clonePlain)
  if (isRecord(value)) {
    const out = {}
    for (const [key, item] of Object.entries(value)) out[key] = clonePlain(item)
    return out
  }
  return value
}

function charsOf(text) {
  return Array.from(text)
}

function charLength(text) {
  return charsOf(text).length
}

function normalizeTextOptions(options) {
  const source = isRecord(options) ? options : {}
  const topN = clampInteger(source.topN, TEXT_OPTION_DEFAULTS.topN, 1, 100)
  const phraseMinChars = clampInteger(source.phraseMinChars, TEXT_OPTION_DEFAULTS.phraseMinChars, 2, 12)
  const phraseMaxChars = clampInteger(source.phraseMaxChars, TEXT_OPTION_DEFAULTS.phraseMaxChars, phraseMinChars, 12)
  return {
    topN,
    longSentenceChars: nonNegativeOption(source.longSentenceChars, TEXT_OPTION_DEFAULTS.longSentenceChars),
    longParagraphChars: nonNegativeOption(source.longParagraphChars, TEXT_OPTION_DEFAULTS.longParagraphChars),
    repeatedSentenceMinChars: clampInteger(source.repeatedSentenceMinChars, TEXT_OPTION_DEFAULTS.repeatedSentenceMinChars, 1, 200),
    phraseMinChars,
    phraseMaxChars,
    phraseMinCount: clampInteger(source.phraseMinCount, TEXT_OPTION_DEFAULTS.phraseMinCount, 2, 100),
    paragraphStartChars: clampInteger(source.paragraphStartChars, TEXT_OPTION_DEFAULTS.paragraphStartChars, 1, 100),
    paragraphStartMinCount: clampInteger(source.paragraphStartMinCount, TEXT_OPTION_DEFAULTS.paragraphStartMinCount, 2, 100),
  }
}

// ---------------------------------------------------------------------------
// Text analysis

const HAN_RUN_RE = /\p{Script=Han}+/gu
const HAN_ONLY_RE = /^\p{Script=Han}+$/u
const WORDISH_RE = /^[\p{L}\p{N}]+$/u
const DIGITS_ONLY_RE = /^\p{N}+$/u
const WHITESPACE_RE = /\s/u

const SENTENCE_TERMINATORS = new Set(['。', '！', '？', '!', '?', '…'])
const SENTENCE_CLOSERS = new Set(['”', '’', '」', '』', '）', '】', '》', '〉', ')', ']', '"', "'"])
const QUOTE_PAIRS = new Map([['“', '”'], ['「', '」'], ['『', '』']])
const PUNCTUATION_RUN_CHARS = new Set([...'，。！？；：、,.!?;:…—'])

const HALF_WIDTH_PUNCTUATION = new Map([
  [',', 'comma'], ['.', 'period'], ['?', 'question'], ['!', 'exclamation'],
  [':', 'colon'], [';', 'semicolon'], ['(', 'parentheses'], [')', 'parentheses'],
  ['[', 'brackets'], [']', 'brackets'], ['"', 'straightQuotes'], ["'", 'straightQuotes'],
])

const WORD_STOPWORDS = new Set(`
的 了 和 是 在 就 都 而 及 与 着 或 也 又 再 还 却 才 只 便 即 很 太 更 最 不 没 别 未 无
我 你 他 她 它 其 之 此 该 每 各 某 等 谁 何 哪 这 那
我的 你的 他的 她的 它的 我们的 你们的 他们的 她们的 它们的
我们 你们 他们 她们 它们 咱们 自己 大家 别人 有人 没人 人们
这个 那个 这些 那些 这里 那里 这样 那样 这种 那种 这么 那么 这些 那些
什么 怎么 怎样 怎么样 为什么 哪里 哪些 哪个 多少 几时
因为 所以 但是 可是 不过 然后 接着 于是 还是 就是 只是 只有 不是 而是 并且 而且 或者 虽然 即使 既然 无论 不管 如果 假如 要是 否则
一个 一些 一点 一下 一直 一定 一样 一起 一声 一眼 一面 一边 有点 有些 有的 所有 很多 许多 不少 每个 各种 另外 其他 其它
已经 曾经 正在 现在 刚才 马上 立刻 突然 忽然 终于 仍然 依然 从来 向来 始终 永远
时候 一会儿 以前 以后 之后 之前 当时 有时 有时候
可以 可能 应该 必须 需要 能够 愿意 不得 不可 不能 不会 不要 不用
起来 出来 过来 下来 上去 下去 回来 回去 进来 进去 开来
的话 来说 来看 而言 之类 等等 云云
没有 不过 于是 因此 从而 以便 以免
`.split(/\s+/u).filter(Boolean))

const ENGLISH_STOPWORDS = new Set(`
a an the and or but if of to in on at for with from by as is are was were be been being
this that these those it its he she they we you i me my your his her their our them us
not no do does did have has had will would can could should may might must there here
what which who whom when where why how all any some each every more most other such only
own same so than too very just also into over after before under again further once
`.split(/\s+/u).filter(Boolean))

const WORD_STOPWORDS_LOWER = new Set([...WORD_STOPWORDS].map(word => word.toLowerCase()))

// Filler n-grams that are almost always grammar rather than a verbal tic.
const PHRASE_STOPWORDS = new Set([
  '的时候', '这样的', '那样的', '同样的', '一般的', '这个时候', '那个时候',
  '一个又一个', '一个又一个人', '不知道为', '的时候他', '的时候我',
])

function normalizeWordToken(raw) {
  const token = toText(raw).trim().toLowerCase()
  if (!token || charLength(token) < 2) return ''
  if (!WORDISH_RE.test(token) || DIGITS_ONLY_RE.test(token)) return ''
  if (WORD_STOPWORDS_LOWER.has(token) || ENGLISH_STOPWORDS.has(token)) return ''
  return token
}

function collectTopWords(text, topN) {
  const counts = new Map()
  const add = raw => {
    const token = normalizeWordToken(raw)
    if (!token) return
    counts.set(token, (counts.get(token) || 0) + 1)
  }
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
      for (const part of segmenter.segment(text)) {
        if (part.isWordLike) add(part.segment)
      }
    } catch {
      // Fall through to n-grams below when the runtime ICU implementation is absent.
      counts.clear()
      addFallbackNgrams(text, add)
    }
  } else {
    addFallbackNgrams(text, add)
  }
  const sorted = [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || b.word.length - a.word.length || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
  return { topWords: sorted.slice(0, topN), uniqueWordCount: counts.size }
}

function addFallbackNgrams(text, add) {
  for (const run of text.match(HAN_RUN_RE) || []) {
    const chars = charsOf(run)
    for (let size = 2; size <= 4; size += 1) {
      for (let index = 0; index + size <= chars.length; index += 1) {
        add(chars.slice(index, index + size).join(''))
      }
    }
  }
}

function findRepeatedPhrases(text, options) {
  const counts = new Map()
  for (const run of text.match(HAN_RUN_RE) || []) {
    const chars = charsOf(run)
    for (let size = options.phraseMinChars; size <= options.phraseMaxChars; size += 1) {
      for (let index = 0; index + size <= chars.length; index += 1) {
        const gram = chars.slice(index, index + size).join('')
        if (PHRASE_STOPWORDS.has(gram)) continue
        counts.set(gram, (counts.get(gram) || 0) + 1)
      }
    }
  }
  const candidates = [...counts.entries()]
    .filter(([phrase, count]) => count >= options.phraseMinCount && !PHRASE_STOPWORDS.has(phrase))
    .map(([phrase, count]) => ({ phrase, count, length: charLength(phrase) }))
    .sort((a, b) => b.length - a.length || b.count - a.count || (a.phrase < b.phrase ? -1 : a.phrase > b.phrase ? 1 : 0))
  const selected = []
  for (const candidate of candidates) {
    const covered = selected.some(item => item.count >= candidate.count && item.phrase.includes(candidate.phrase))
    if (!covered) selected.push(candidate)
  }
  return selected.sort((a, b) => b.count - a.count || b.length - a.length || (a.phrase < b.phrase ? -1 : a.phrase > b.phrase ? 1 : 0))
}

function quantile(sorted, q) {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const position = (sorted.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  const weight = position - lower
  return sorted[lower] * (1 - weight) + sorted[upper] * weight
}

function lengthStats(lengths, extra = {}) {
  const sorted = [...lengths].sort((a, b) => a - b)
  const count = sorted.length
  const total = sorted.reduce((sum, value) => sum + value, 0)
  return {
    count,
    total,
    min: count ? sorted[0] : 0,
    p10: count ? round2(quantile(sorted, 0.1)) : 0,
    median: count ? round2(quantile(sorted, 0.5)) : 0,
    p50: count ? round2(quantile(sorted, 0.5)) : 0,
    mean: count ? round2(total / count) : 0,
    max: count ? sorted[count - 1] : 0,
    p25: count ? round2(quantile(sorted, 0.25)) : 0,
    p75: count ? round2(quantile(sorted, 0.75)) : 0,
    p90: count ? round2(quantile(sorted, 0.9)) : 0,
    ...extra,
  }
}

function splitParagraphs(normalizedText) {
  return normalizedText
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
}

function scanSentences(paragraphs) {
  const sentences = []
  const flush = buffer => {
    const text = buffer.join('').trim()
    if (text === '') return
    sentences.push({
      text,
      length: charLength(text.replace(/\s+/gu, '')),
      index: sentences.length,
    })
  }
  for (const paragraph of paragraphs) {
    const chars = charsOf(paragraph)
    let buffer = []
    for (let index = 0; index < chars.length; index += 1) {
      const ch = chars[index]
      buffer.push(ch)
      if (!SENTENCE_TERMINATORS.has(ch)) continue
      // Attach runs of terminators and closing quotes/brackets to this sentence:
      // “快走！” and …… stay one sentence each.
      while (index + 1 < chars.length) {
        const next = chars[index + 1]
        if (!SENTENCE_TERMINATORS.has(next) && !SENTENCE_CLOSERS.has(next)) break
        index += 1
        buffer.push(next)
      }
      flush(buffer)
      buffer = []
    }
    flush(buffer)
  }
  return sentences
}

const MAX_DIALOGUE_BREAKS = 4
const MAX_DIALOGUE_CHARS = 600

/**
 * Fix frequent web-novel quote typos locally per line without letting an
 * unclosed “ swallow the rest of a book:
 * - 道：”...”  -> 道：“...”  (when the line has more ” than “)
 * - trailing …“ -> trailing …” (when the line still has unclosed “)
 */
export function normalizeDialogueQuoteTypos(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => {
    let next = line
    const opens = (next.match(/“/g) || []).length
    const closes = (next.match(/”/g) || []).length
    if (closes > opens) next = next.replace(/([：:])\s*”/, match => match.replace('”', '“'))
    const opensAfter = (next.match(/“/g) || []).length
    const closesAfter = (next.match(/”/g) || []).length
    if (opensAfter > closesAfter) {
      const end = next.search(/\s*$/)
      if (end > 0 && next[end - 1] === '“') next = `${next.slice(0, end - 1)}”${next.slice(end)}`
    }
    return next
  }).join('\n')
}

/**
 * Only CLOSED quote pairs are committed; unclosed openers that run past 4 line
 * breaks or 600 non-whitespace chars expire and never pollute narration. This
 * keeps normal “…”/「」/『』 results unchanged while tolerating source typos.
 */
function dialogueQuoteSpans(normalizedText) {
  const arr = Array.from(normalizedText)
  const stack = []
  const ranges = []
  let segments = 0
  for (let pos = 0; pos < arr.length; pos += 1) {
    const ch = arr[pos]
    const closer = QUOTE_PAIRS.get(ch)
    if (closer) {
      if (stack.length && stack[stack.length - 1].closer === closer) stack.pop()
      stack.push({ closer, start: pos, count: 0, breaks: 0 })
      continue
    }
    const top = stack[stack.length - 1]
    if (top && ch === top.closer) {
      stack.pop()
      if (top.breaks <= MAX_DIALOGUE_BREAKS && top.count <= MAX_DIALOGUE_CHARS) {
        ranges.push([top.start + 1, pos])
        segments += 1
      }
      continue
    }
    if (stack.length) {
      if (ch === '\n') {
        for (const entry of stack) entry.breaks += 1
      } else if (!WHITESPACE_RE.test(ch)) {
        for (const entry of stack) entry.count += 1
      }
      while (stack.length) {
        const current = stack[stack.length - 1]
        if (current.breaks <= MAX_DIALOGUE_BREAKS && current.count <= MAX_DIALOGUE_CHARS) break
        stack.pop()
      }
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([...range])
  }
  let charsInside = 0
  for (const [start, end] of merged) {
    for (let i = start; i < end; i += 1) if (!WHITESPACE_RE.test(arr[i])) charsInside += 1
  }
  return { arr, merged, chars: charsInside, segments }
}

export function stripDialogueQuotes(value) {
  const { arr, merged } = dialogueQuoteSpans(normalizeDialogueQuoteTypos(value))
  if (merged.length === 0) return arr.join('')
  let out = ''
  let cursor = 0
  for (const [start, end] of merged) {
    out += arr.slice(cursor, start).join('')
    cursor = end
  }
  out += arr.slice(cursor).join('')
  return out
}

function countDialogue(chars) {
  const { chars: charsInside, segments } = dialogueQuoteSpans(normalizeDialogueQuoteTypos(chars.join('')))
  return { chars: charsInside, segments }
}

function collectPunctuationAnomalies(text, chars) {
  const halfWidth = {
    comma: 0, period: 0, question: 0, exclamation: 0, colon: 0,
    semicolon: 0, parentheses: 0, brackets: 0, straightQuotes: 0,
  }
  const halfWidthExamples = []
  let halfWidthCount = 0
  for (let index = 0; index < chars.length; index += 1) {
    const bucket = HALF_WIDTH_PUNCTUATION.get(chars[index])
    if (!bucket) continue
    halfWidth[bucket] += 1
    halfWidthCount += 1
    if (halfWidthExamples.length < 5) halfWidthExamples.push({ char: chars[index], index })
  }

  const consecutiveExamples = []
  let consecutiveCount = 0
  let consecutiveSuspiciousCount = 0
  for (let index = 0; index < chars.length; index += 1) {
    if (!PUNCTUATION_RUN_CHARS.has(chars[index])) continue
    let end = index + 1
    while (end < chars.length && PUNCTUATION_RUN_CHARS.has(chars[end])) end += 1
    const length = end - index
    if (length >= 2) {
      const run = chars.slice(index, end).join('')
      const legitimate = /^…+$/u.test(run) || /^—+$/u.test(run)
      consecutiveCount += 1
      if (!legitimate) consecutiveSuspiciousCount += 1
      consecutiveExamples.push({ text: run, index, legitimate })
    }
    index = end - 1
  }
  return {
    halfWidthCount,
    halfWidth,
    halfWidthExamples,
    consecutiveCount,
    consecutiveSuspiciousCount,
    consecutiveExamples,
  }
}

function collectWhitespaceAnomalies(text, chars) {
  const counts = { spaces: 0, tabs: 0, fullWidthSpaces: 0, lineBreaks: 0, other: 0 }
  for (const ch of chars) {
    if (!WHITESPACE_RE.test(ch)) continue
    if (ch === ' ') counts.spaces += 1
    else if (ch === '\t') counts.tabs += 1
    else if (ch === '\u3000') counts.fullWidthSpaces += 1
    else if (ch === '\n') counts.lineBreaks += 1
    else counts.other += 1
  }
  const repeatedSpaceExamples = []
  const repeatedRe = / {2,}/gu
  let match
  while ((match = repeatedRe.exec(text)) !== null) {
    repeatedSpaceExamples.push({ index: match.index, length: match[0].length })
  }
  const spaceBeforePunctuationExamples = []
  const beforePunctuationRe = /[ \t\u3000]+(?=[，。！？；：、,.!?;:])/gu
  while ((match = beforePunctuationRe.exec(text)) !== null) {
    spaceBeforePunctuationExamples.push({ index: match.index, text: match[0] })
  }
  return {
    total: counts.spaces + counts.tabs + counts.fullWidthSpaces + counts.lineBreaks + counts.other,
    ...counts,
    repeatedSpaces: repeatedSpaceExamples.length,
    repeatedSpaceExamples,
    spaceBeforePunctuation: spaceBeforePunctuationExamples.length,
    spaceBeforePunctuationExamples,
  }
}

function previewText(text, max = 30) {
  const chars = charsOf(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`
}

/**
 * Objective, script-only text metrics. `text` is converted with String() when
 * it is not a string; null/undefined behave like empty text.
 */
export function analyzeText(text, options = {}) {
  const opts = normalizeTextOptions(options)
  const normalized = toText(text).replace(/\r\n?/g, '\n')
  const chars = charsOf(normalized)
  const nonWhitespaceText = normalized.replace(/\s+/gu, '')
  const nonWhitespaceChars = charLength(nonWhitespaceText)
  const chineseChars = (normalized.match(HAN_RUN_RE) || []).reduce((sum, run) => sum + charLength(run), 0)

  const paragraphs = splitParagraphs(normalized)
  const paragraphLengths = paragraphs.map(paragraph => charLength(paragraph.replace(/\s+/gu, '')))
  const sentences = scanSentences(paragraphs)
  const sentenceLengths = sentences.map(sentence => sentence.length)
  const paragraphStats = lengthStats(paragraphLengths)
  const sentenceStats = lengthStats(sentenceLengths)

  const dialogue = countDialogue(chars)
  const dialogueRatio = nonWhitespaceChars > 0 ? round4(dialogue.chars / nonWhitespaceChars) : 0

  const { topWords, uniqueWordCount } = collectTopWords(normalized, opts.topN)

  // Repeated sentences (whitespace-insensitive exact matches, punctuation kept).
  const sentenceCounts = new Map()
  for (const sentence of sentences) {
    const key = sentence.text.replace(/\s+/gu, '')
    if (charLength(key) < opts.repeatedSentenceMinChars) continue
    if (!sentenceCounts.has(key)) sentenceCounts.set(key, { text: sentence.text, count: 0, length: charLength(key), firstIndex: sentence.index })
    sentenceCounts.get(key).count += 1
  }
  const repeatedSentences = [...sentenceCounts.values()]
    .filter(item => item.count >= 2)
    .sort((a, b) => b.count - a.count || b.length - a.length || a.firstIndex - b.firstIndex)

  const repeatedPhrases = findRepeatedPhrases(normalized, opts)

  // Repeated paragraph openings: first N non-whitespace characters of a paragraph.
  const startCounts = new Map()
  for (const paragraph of paragraphs) {
    const start = charsOf(paragraph.replace(/\s+/gu, '')).slice(0, opts.paragraphStartChars).join('')
    if (charLength(start) < 2) continue
    if (!startCounts.has(start)) startCounts.set(start, { text: start, count: 0, length: charLength(start) })
    startCounts.get(start).count += 1
  }
  const repeatedParagraphStarts = [...startCounts.values()]
    .filter(item => item.count >= opts.paragraphStartMinCount)
    .sort((a, b) => b.count - a.count || b.length - a.length || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))

  const overlongSentences = sentences
    .filter(sentence => sentence.length > opts.longSentenceChars)
    .map(sentence => ({ index: sentence.index, text: sentence.text, length: sentence.length }))
  const overlongParagraphs = paragraphs
    .map((paragraph, index) => ({ index, length: paragraphLengths[index], preview: previewText(paragraph) }))
    .filter(item => item.length > opts.longParagraphChars)

  const punctuation = collectPunctuationAnomalies(normalized, chars)
  const whitespace = collectWhitespaceAnomalies(normalized, chars)

  const warnings = []
  for (const item of overlongParagraphs) {
    warnings.push({
      code: 'long-paragraph',
      severity: 'warning',
      message: `第 ${item.index + 1} 段共 ${item.length} 字，超过 ${opts.longParagraphChars} 字阈值。`,
      index: item.index,
      length: item.length,
      preview: item.preview,
    })
  }
  for (const item of overlongSentences) {
    warnings.push({
      code: 'long-sentence',
      severity: 'warning',
      message: `第 ${item.index + 1} 句共 ${item.length} 字，超过 ${opts.longSentenceChars} 字阈值。`,
      index: item.index,
      length: item.length,
      text: item.text,
    })
  }
  for (const item of repeatedSentences) {
    warnings.push({
      code: 'repeated-sentence',
      severity: 'warning',
      message: `重复句子“${previewText(item.text)}”出现 ${item.count} 次。`,
      text: item.text,
      count: item.count,
      length: item.length,
    })
  }
  for (const item of repeatedPhrases) {
    warnings.push({
      code: 'repeated-phrase',
      severity: 'warning',
      message: `重复表达“${item.phrase}”出现 ${item.count} 次，可能形成口头禅。`,
      phrase: item.phrase,
      count: item.count,
      length: item.length,
    })
  }
  for (const item of repeatedParagraphStarts) {
    warnings.push({
      code: 'repeated-paragraph-start',
      severity: 'warning',
      message: `有 ${item.count} 个段落以“${item.text}”开头。`,
      text: item.text,
      count: item.count,
      length: item.length,
    })
  }
  if (punctuation.halfWidthCount > 0) {
    warnings.push({
      code: 'half-width-punctuation',
      severity: 'warning',
      message: `发现 ${punctuation.halfWidthCount} 个半角标点，请检查是否与中文全角标点混用。`,
      count: punctuation.halfWidthCount,
      examples: punctuation.halfWidthExamples,
    })
  }
  for (const run of punctuation.consecutiveExamples) {
    if (run.legitimate) continue
    warnings.push({
      code: 'consecutive-punctuation',
      severity: 'warning',
      message: `发现可疑连续标点“${run.text}”。`,
      text: run.text,
      index: run.index,
    })
  }
  if (whitespace.repeatedSpaces > 0) {
    warnings.push({
      code: 'repeated-space',
      severity: 'info',
      message: `发现 ${whitespace.repeatedSpaces} 处连续多个半角空格。`,
      count: whitespace.repeatedSpaces,
      examples: whitespace.repeatedSpaceExamples.slice(0, 5),
    })
  }
  if (whitespace.spaceBeforePunctuation > 0) {
    warnings.push({
      code: 'space-before-punctuation',
      severity: 'info',
      message: `发现 ${whitespace.spaceBeforePunctuation} 处标点前有多余空格。`,
      count: whitespace.spaceBeforePunctuation,
      examples: whitespace.spaceBeforePunctuationExamples.slice(0, 5),
    })
  }
  // Whitespace-only input is an empty manuscript, not a prose-quality issue.
  const effectiveWarnings = nonWhitespaceChars > 0 ? warnings : []

  const metrics = {
    chars: chars.length,
    nonSpaceChars: nonWhitespaceChars,
    totalChars: chars.length,
    nonWhitespaceChars,
    chineseChars,
    paragraphCount: paragraphStats.count,
    paragraphLengthMin: paragraphStats.min,
    paragraphLengthMedian: paragraphStats.median,
    paragraphLengthMean: paragraphStats.mean,
    paragraphLengthMax: paragraphStats.max,
    sentenceCount: sentenceStats.count,
    sentenceLengthMin: sentenceStats.min,
    sentenceLengthMedian: sentenceStats.median,
    sentenceLengthMean: sentenceStats.mean,
    sentenceLengthMax: sentenceStats.max,
    sentenceLengthP50: sentenceStats.p50,
    sentenceLengthP10: sentenceStats.p10,
    sentenceLengthP90: sentenceStats.p90,
    paragraphLengthP10: paragraphStats.p10,
    paragraphLengthP90: paragraphStats.p90,
    dialogueChars: dialogue.chars,
    dialogueCharRatio: dialogueRatio,
    dialogueRatio,
    dialogueSegments: dialogue.segments,
    uniqueWordCount,
    repeatedSentenceCount: repeatedSentences.length,
    repeatedPhraseCount: repeatedPhrases.length,
    repeatedParagraphStartCount: repeatedParagraphStarts.length,
    overlongSentenceCount: overlongSentences.length,
    overlongParagraphCount: overlongParagraphs.length,
    halfWidthPunctuationCount: punctuation.halfWidthCount,
    consecutivePunctuationCount: punctuation.consecutiveCount,
    suspiciousConsecutivePunctuationCount: punctuation.consecutiveSuspiciousCount,
    repeatedSpaceCount: whitespace.repeatedSpaces,
    spaceBeforePunctuationCount: whitespace.spaceBeforePunctuation,
    tabCount: whitespace.tabs,
    fullWidthSpaceCount: whitespace.fullWidthSpaces,
    paragraphLengthStats: paragraphStats,
    paragraphStats,
    sentenceLengthStats: sentenceStats,
    sentenceStats,
  }

  return {
    ...metrics,
    chars: metrics.chars,
    nonSpaceChars: metrics.nonSpaceChars,
    paragraphLengthStats: paragraphStats,
    sentenceLengthStats: sentenceStats,
    dialogueCharRatio: dialogueRatio,
    paragraphStats,
    sentenceStats,
    dialogue: { chars: dialogue.chars, ratio: dialogueRatio, charRatio: dialogueRatio, segments: dialogue.segments },
    topWords,
    repeatedSentences,
    repeatedPhrases,
    repeatedParagraphStarts,
    overlongSentences,
    overlongParagraphs,
    punctuation,
    whitespace,
    metrics,
    warnings: effectiveWarnings,
  }
}

// ---------------------------------------------------------------------------
// Multi-chapter text analysis

const AVERAGE_METRICS = [
  'totalChars', 'nonWhitespaceChars', 'paragraphCount', 'sentenceCount',
  'paragraphLengthMean', 'sentenceLengthMean', 'sentenceLengthMedian', 'sentenceLengthP90',
  'dialogueRatio', 'overlongSentenceCount', 'repeatedSentenceCount', 'halfWidthPunctuationCount',
]

const RATIO_METRICS = new Set(['dialogueRatio'])

function parseChapterOrderFromId(value) {
  const match = toText(value).match(/(\d+)(?!.*\d)/u)
  return match ? Number(match[1]) : null
}

function chapterOrder(item, index) {
  const explicit = item.order ?? item.chapterNumber ?? item.chapter_number
  if (explicit !== undefined && explicit !== null && toText(explicit).trim() !== '') {
    const number = toFiniteNumber(explicit, NaN)
    if (Number.isFinite(number)) return number
  }
  for (const key of ['id', 'chapterId', 'chapter']) {
    const number = parseChapterOrderFromId(item[key])
    if (number !== null) return number
  }
  return index + 1
}

/**
 * Analyze an ordered list of chapter texts and aggregate objective metrics.
 * Only id/title/order and the chapter body are read; subjective fields such
 * as aiScore/rating/summary are intentionally ignored.
 */
export function analyzeProjectChapters(chapters, options = {}) {
  const list = Array.isArray(chapters) ? chapters : []
  const prepared = list.map((item, index) => {
    if (isRecord(item)) {
      const body = item.content ?? item.text ?? item.body ?? item['正文'] ?? ''
      const order = chapterOrder(item, index)
      const id = toText(item.id ?? item.chapterId ?? item.chapter ?? '').trim() || `chapter_${index + 1}`
      return { id, title: toText(item.title ?? item.name ?? '').trim(), order, content: toText(body), inputIndex: index }
    }
    const order = index + 1
    return { id: `chapter_${index + 1}`, title: '', order, content: toText(item), inputIndex: index }
  }).sort((a, b) => a.order - b.order || a.inputIndex - b.inputIndex)

  const analyzed = prepared.map(chapter => {
    const analysis = analyzeText(chapter.content, options)
    return { id: chapter.id, title: chapter.title, order: chapter.order, ...analysis }
  })

  const averages = {}
  for (const key of AVERAGE_METRICS) {
    const total = analyzed.reduce((sum, chapter) => sum + (Number.isFinite(chapter.metrics[key]) ? chapter.metrics[key] : 0), 0)
    averages[key] = analyzed.length === 0 ? 0 : (RATIO_METRICS.has(key) ? round4(total / analyzed.length) : round2(total / analyzed.length))
  }

  const trend = analyzed.map(chapter => ({
    order: chapter.order,
    id: chapter.id,
    title: chapter.title,
    chars: chapter.metrics.chars,
    nonSpaceChars: chapter.metrics.nonSpaceChars,
    totalChars: chapter.metrics.totalChars,
    nonWhitespaceChars: chapter.metrics.nonWhitespaceChars,
    paragraphCount: chapter.metrics.paragraphCount,
    sentenceCount: chapter.metrics.sentenceCount,
    paragraphLengthMean: chapter.metrics.paragraphLengthMean,
    sentenceLengthMean: chapter.metrics.sentenceLengthMean,
    sentenceLengthMedian: chapter.metrics.sentenceLengthMedian,
    dialogueCharRatio: chapter.metrics.dialogueCharRatio,
    dialogueRatio: chapter.metrics.dialogueRatio,
    overlongSentenceCount: chapter.metrics.overlongSentenceCount,
    repeatedSentenceCount: chapter.metrics.repeatedSentenceCount,
    warningCount: chapter.warnings.length,
  }))

  const warnings = analyzed.flatMap(chapter => chapter.warnings.map(warning => ({
    ...warning,
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    order: chapter.order,
  })))

  const overall = analyzeText(prepared.map(chapter => chapter.content).join('\n\n'), options)
  averages.chars = averages.totalChars
  averages.nonSpaceChars = averages.nonWhitespaceChars
  averages.dialogueCharRatio = averages.dialogueRatio

  return {
    chapters: analyzed,
    chapterCount: analyzed.length,
    averages,
    overall,
    trend,
    trends: trend,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Relationship graph

function stripListMarker(text) {
  return toText(text).replace(/^\s*(?:[#>*•·]+\s*|\d+[.)、]\s*)/u, '').trim()
}

function splitRelationshipClauses(text) {
  return toText(text)
    .replace(/\r\n?/g, '\n')
    .split(/[\n。！？!?；;]+/u)
    .map(stripListMarker)
    .filter(Boolean)
}

/** Find non-overlapping mentions of known names, preferring longer names. */
function findNameMentions(clause, nameEntries) {
  const clauseChars = charsOf(clause)
  const loweredChars = charsOf(clause.toLowerCase())
  const canLower = loweredChars.length === clauseChars.length
  const masked = new Array(clauseChars.length).fill(false)
  const mentions = []
  for (const entry of nameEntries) {
    const targetChars = entry.lowerChars
    const targetLength = targetChars.length
    if (targetLength === 0) continue
    for (let start = 0; start + targetLength <= clauseChars.length; start += 1) {
      let blocked = false
      for (let offset = 0; offset < targetLength; offset += 1) {
        if (masked[start + offset]) { blocked = true; break }
      }
      if (blocked) continue
      let matched = true
      for (let offset = 0; offset < targetLength; offset += 1) {
        const source = canLower ? loweredChars[start + offset] : clauseChars[start + offset]
        if (source !== targetChars[offset]) { matched = false; break }
      }
      if (!matched) continue
      for (let offset = 0; offset < targetLength; offset += 1) masked[start + offset] = true
      mentions.push({ nameKey: entry.lowerName, start, end: start + targetLength })
      start += targetLength - 1
    }
  }
  return { clauseChars, mentions: mentions.sort((a, b) => a.start - b.start) }
}

function sliceBeforeComma(chars) {
  for (let index = 0; index < chars.length; index += 1) {
    if (chars[index] === '，' || chars[index] === ',') return chars.slice(0, index)
  }
  return chars
}

function commaClauseContaining(clauseChars, mention) {
  let start = 0
  for (let index = 0; index <= clauseChars.length; index += 1) {
    const atEnd = index === clauseChars.length
    if (!atEnd && clauseChars[index] !== '，' && clauseChars[index] !== ',') continue
    if (mention.start >= start && mention.end <= index) return clauseChars.slice(start, index).join('')
    start = index + 1
  }
  return ''
}

/** Pull "信任" from "A：信任", "同窗" from "A（同窗）", else the short clause. */
function extractRelationLabel(clause, clauseChars, mention) {
  let rest = clauseChars.slice(mention.end)
  let offset = 0
  while (offset < rest.length && WHITESPACE_RE.test(rest[offset])) offset += 1
  rest = rest.slice(offset)
  if (rest.length > 0 && (rest[0] === '（' || rest[0] === '(')) {
    const closer = rest[0] === '（' ? '）' : ')'
    let closing = 1
    while (closing < rest.length && rest[closing] !== closer) closing += 1
    if (closing < rest.length) {
      const parenthetical = rest.slice(1, closing).join('').trim()
      let after = rest.slice(closing + 1)
      let skip = 0
      while (skip < after.length && WHITESPACE_RE.test(after[skip])) skip += 1
      after = after.slice(skip)
      if (after[0] === '：' || after[0] === ':') {
        const colonLabel = sliceBeforeComma(after.slice(1)).join('').trim()
        if (colonLabel) return colonLabel
      }
      if (parenthetical) return parenthetical
    }
  }
  if (rest[0] === '：' || rest[0] === ':') {
    const colonLabel = sliceBeforeComma(rest.slice(1)).join('').trim()
    if (colonLabel) return colonLabel
  }
  const subclause = commaClauseContaining(clauseChars, mention)
  return stripListMarker(subclause || clause) || stripListMarker(clause)
}

function parseRelationTextValue(value, self, context, addEdge) {
  const text = toText(value)
  if (text.trim() === '') return
  for (const clause of splitRelationshipClauses(text)) {
    const { clauseChars, mentions } = findNameMentions(clause, context.nameEntries)
    for (const mention of mentions) {
      const targets = context.idsByLowerName.get(mention.nameKey) || []
      const label = extractRelationLabel(clause, clauseChars, mention)
      if (!label) continue
      for (const targetId of targets) {
        if (targetId === self.id) continue
        addEdge(self.id, targetId, label, clause)
      }
    }
  }
}

function explicitLabel(value) {
  if (isRecord(value)) {
    for (const key of ['label', 'relation', 'relationship', 'type', 'kind', 'desc', 'description', 'text', 'value', '关系', '类型', '标签', '说明']) {
      if (value[key] === undefined || value[key] === null) continue
      const candidate = Array.isArray(value[key]) ? value[key].map(toText).filter(Boolean).join('；') : toText(value[key])
      if (candidate.trim() !== '') return candidate.trim()
    }
    return ''
  }
  if (Array.isArray(value)) {
    const labels = []
    for (const item of value) {
      const label = explicitLabel(item)
      if (label && !labels.includes(label)) labels.push(label)
    }
    return labels.join('；')
  }
  return toText(value).trim()
}

function explicitEvidence(value) {
  if (!isRecord(value)) return ''
  for (const key of ['evidence', 'quote', 'sourceText', '原文', '依据']) {
    if (value[key] === undefined || value[key] === null) continue
    const text = toText(value[key]).trim()
    if (text) return text
  }
  return ''
}

function parseRelationshipGraph(characters) {
  const list = Array.isArray(characters) ? characters : []
  const nodes = []
  const infos = []
  const byId = new Map()
  const byLowerName = new Map()
  for (const raw of list) {
    if (!isRecord(raw)) continue
    let id = toText(raw.id ?? raw.characterId ?? '').trim()
    let name = toText(raw.name ?? raw['姓名'] ?? '').trim()
    if (!id && !name) continue
    if (!id) id = name
    if (!name) name = id
    if (byId.has(id)) continue
    const fields = isRecord(raw.fields) ? raw.fields : {}
    const node = {
      id,
      name,
      identity: toText(raw.identity ?? fields.identity ?? fields['身份']).trim(),
      firstAppearance: toText(raw.firstAppearance ?? fields.firstAppearance ?? fields['首次登场章节']).trim(),
      lastAppearance: toText(raw.lastAppearance ?? fields.lastAppearance ?? fields['最近出现章节']).trim(),
    }
    nodes.push(node)
    const info = { id, name, raw, fields, node, lowerName: name.toLowerCase() }
    infos.push(info)
    byId.set(id, info)
    const lowered = name.toLowerCase()
    if (!byLowerName.has(lowered)) byLowerName.set(lowered, [])
    byLowerName.get(lowered).push(id)
  }

  const edges = []
  const seenEdges = new Set()
  const addEdge = (source, target, label, evidence) => {
    if (!source || !target || source === target) return
    if (!byId.has(source) || !byId.has(target)) return
    const cleanLabel = toText(label).trim()
    if (!cleanLabel) return
    // Only an identical source/target/label triple is a duplicate. Different
    // labels between the same pair are distinct facts and both are kept.
    const edgeKey = `${source}\u0000${target}\u0000${cleanLabel}`
    if (seenEdges.has(edgeKey)) return
    seenEdges.add(edgeKey)
    edges.push({
      source,
      target,
      label: cleanLabel,
      evidence: toText(evidence).trim(),
    })
  }

  const resolveRef = (ref, depth = 0) => {
    if (depth > 2 || ref === undefined || ref === null) return null
    if (isRecord(ref)) {
      for (const key of ['id', 'characterId', 'name', 'character']) {
        if (ref[key] !== undefined && ref[key] !== null) {
          const resolved = resolveRef(ref[key], depth + 1)
          if (resolved) return resolved
        }
      }
      return null
    }
    const text = toText(ref).trim()
    if (!text) return null
    if (byId.has(text)) return byId.get(text)
    const byName = byLowerName.get(text.toLowerCase())
    return byName && byName.length > 0 ? byId.get(byName[0]) : null
  }

  const isDescriptor = value => ['target', 'to', 'targetId', 'toCharacter', 'characterId', 'character', 'name', 'id', 'source', 'from']
    .some(key => Object.prototype.hasOwnProperty.call(value, key))

  for (const self of infos) {
    const context = {
      nameEntries: [...byLowerName.keys()]
        .map(lowerName => ({ lowerName, lowerChars: charsOf(lowerName) }))
        .filter(entry => entry.lowerChars.length > 0)
        .sort((a, b) => b.lowerChars.length - a.lowerChars.length || (a.lowerName < b.lowerName ? -1 : a.lowerName > b.lowerName ? 1 : 0)),
      idsByLowerName: byLowerName,
    }
    const addDescriptor = descriptor => {
      let source = self
      const hasSource = Object.prototype.hasOwnProperty.call(descriptor, 'source') || Object.prototype.hasOwnProperty.call(descriptor, 'from')
      if (hasSource) {
        const resolvedSource = resolveRef(descriptor.source ?? descriptor.from)
        if (!resolvedSource) return
        source = resolvedSource
      }
      let targetRef
      for (const key of ['target', 'to', 'targetId', 'toCharacter', 'characterId', 'character', 'name', 'id']) {
        if (descriptor[key] !== undefined && descriptor[key] !== null) { targetRef = descriptor[key]; break }
      }
      const target = resolveRef(targetRef)
      if (!target) return
      const label = explicitLabel(descriptor) || explicitEvidence(descriptor)
      if (!label) return
      const evidence = explicitEvidence(descriptor) || `${source.name}→${target.name}：${label}`
      addEdge(source.id, target.id, label, evidence)
    }

    const addMapEntry = (key, value) => {
      const target = resolveRef(key)
      if (!target) return
      if (value === undefined || value === null) return
      const label = explicitLabel(value)
      if (!label) return
      const evidence = explicitEvidence(value) || `${key}：${label}`
      addEdge(self.id, target.id, label, evidence)
    }

    const walk = (value, seen) => {
      if (value === undefined || value === null) return
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
        parseRelationTextValue(value, self, context, addEdge)
        return
      }
      if (typeof value !== 'object') return
      if (seen.has(value)) return
      seen.add(value)
      if (Array.isArray(value)) {
        for (const item of value) walk(item, seen)
        return
      }
      if (!isRecord(value)) return
      if (isDescriptor(value)) {
        addDescriptor(value)
        return
      }
      for (const [key, item] of Object.entries(value)) addMapEntry(key, item)
    }

    const relationships = self.fields.relationships !== undefined ? self.fields.relationships : self.raw.relationships
    walk(relationships, new WeakSet())
  }

  return { nodes, edges }
}

/**
 * Build a script-only relationship graph from project-store character cards.
 * Edges never point at names that are not registered characters. Repeated
 * source/target/label triples are deduplicated in input order.
 */
export function buildRelationshipGraph(characters) {
  return parseRelationshipGraph(characters)
}

// ---------------------------------------------------------------------------
// Timeline view

function parseChineseNumber(text) {
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  const units = { 十: 10, 百: 100, 千: 1000 }
  if (!/^[零〇一二两三四五六七八九十百千]+$/u.test(text)) return null
  let section = 0
  let number = 0
  for (const ch of charsOf(text)) {
    if (Object.prototype.hasOwnProperty.call(digits, ch)) {
      number = digits[ch]
    } else {
      const unit = units[ch]
      if (!unit) return null
      section += (number === 0 ? 1 : number) * unit
      number = 0
    }
  }
  const total = section + number
  return Number.isFinite(total) ? total : null
}

function parseLooseOrderNumber(value) {
  const text = toText(value).trim()
  if (text === '') return null
  const direct = Number(text)
  if (Number.isFinite(direct)) return direct
  const compact = text.replace(/^第\s*/u, '').replace(/[回章次序]/gu, '')
  const chinese = parseChineseNumber(compact)
  if (chinese !== null) return chinese
  const match = text.match(/^-?\d+(?:\.\d+)?/u)
  return match ? Number(match[0]) : null
}

function parseStoryTimeKey(value) {
  const text = toText(value).trim()
  if (text === '') return null
  if (/^-?\d+(?:\.\d+)?$/u.test(text)) return { kind: 'number', value: Number(text) }
  const now = { 现在: 0, 当前: 0, 此刻: 0, 如今: 0, 当下: 0, 今天: 0, 今日: 0, 当天: 0, 昨天: -24, 昨日: -24, 昨天夜里: -24, 明天: 24, 明日: 24, 次日: 24 }
  if (Object.prototype.hasOwnProperty.call(now, text)) return { kind: 'relative', value: now[text] }
  const toNumber = token => (/^\d+$/u.test(token) ? Number(token) : parseChineseNumber(token))

  const isoDate = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/u)
  if (isoDate) {
    const timestamp = Date.UTC(
      Number(isoDate[1]),
      Number(isoDate[2]) - 1,
      Number(isoDate[3]),
      Number(isoDate[4] ?? 0),
      Number(isoDate[5] ?? 0),
      Number(isoDate[6] ?? 0),
    )
    if (Number.isFinite(timestamp)) return { kind: 'date', value: timestamp }
  }
  const chineseDate = text.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/u)
  if (chineseDate) {
    const timestamp = Date.UTC(Number(chineseDate[1]), Number(chineseDate[2]) - 1, Number(chineseDate[3]))
    if (Number.isFinite(timestamp)) return { kind: 'date', value: timestamp }
  }

  // Chinese seasons are common in web-novel timelines: 第三年春 / 第1年冬天.
  const seasonMatch = text.match(/(?:第)?\s*([零〇一二两三四五六七八九十百千\d]+)\s*年(?:\s*(初|末|上|中|下))?\s*([春夏秋冬])(?:\s*(初|末|上|中|下))?/u)
  if (seasonMatch) {
    const year = toNumber(seasonMatch[1])
    const season = { 春: 0, 夏: 1, 秋: 2, 冬: 3 }[seasonMatch[3]]
    const phase = seasonMatch[2] || seasonMatch[4] || ''
    const phaseHours = { 初: 0, 上: 0, 中: 46 * 24, 下: 75 * 24, 末: 90 * 24 }[phase] ?? 0
    if (year !== null) return { kind: 'relative', value: year * 365 * 24 + season * 91 * 24 + phaseHours }
  }
  const bareSeason = text.match(/^(?:初|仲|暮|孟|季)?\s*([春夏秋冬])(?:天|季|初|末|中|时)?$/u)
  if (bareSeason) return { kind: 'relative', value: { 春: 0, 夏: 1, 秋: 2, 冬: 3 }[bareSeason[1]] * 91 * 24 }

  // General relative story times (第三年 / 三日后 / 三年前 / 两个月后 / 5年).
  const unitHours = new Map([
    ['年', 365 * 24], ['个月', 30 * 24], ['月', 30 * 24], ['周', 7 * 24], ['星期', 7 * 24],
    ['天', 24], ['日', 24], ['夜', 24], ['号', 24], ['时辰', 2], ['小时', 1], ['时', 1], ['刻', 0.25], ['分', 1 / 60],
  ])
  const relative = /([零〇一二两三四五六七八九十百千\d]+)\s*(个月|年|月|周|星期|天|日|夜|号|时辰|小时|时|刻|分)\s*(之后|之前|以后|以前|后|前)?/gu
  let total = 0
  let matched = false
  let match
  while ((match = relative.exec(text)) !== null) {
    const numeric = toNumber(match[1])
    const hours = unitHours.get(match[2])
    if (numeric === null || !hours) continue
    matched = true
    const direction = match[3] || ''
    const sign = /前/u.test(direction) ? -1 : 1
    total += sign * numeric * hours
  }
  if (matched) return { kind: 'relative', value: total }
  return null
}

function parseChapterNumber(value) {
  const match = toText(value).match(/(\d+)(?!.*\d)/u)
  return match ? Number(match[1]) : null
}

function timelineGrouping(events, key) {
  const groups = new Map()
  for (const event of events) {
    const value = event[key]
    if (!groups.has(value)) groups.set(value, [])
    groups.get(value).push(event)
  }
  return [...groups.entries()].map(([value, items]) => ({ [key]: value, count: items.length, events: items }))
}

/**
 * Turn timeline rows (Chinese memory keys, English aliases accepted) into
 * narrative-order and story-time views plus line/chapter groupings.
 */
export function buildTimelineView(timeline) {
  const rows = Array.isArray(timeline) ? timeline : []
  const entries = []
  rows.forEach((row, index) => {
    if (!isRecord(row)) return
    const narrativeRaw = toText(row['叙述顺序'] ?? row.narrativeOrder ?? '')
    const narrativeValue = parseLooseOrderNumber(narrativeRaw)
    const chapter = toText(row['章节'] ?? row.chapter ?? '').trim()
    const storyTime = toText(row['故事时间'] ?? row.storyTime ?? '')
    const line = toText(row['故事线'] ?? row.line ?? row.storyline ?? '').trim()
    const title = toText(row['标题'] ?? row.title ?? '').trim()
    const description = toText(row['描述'] ?? row.description ?? '').trim()
    const characters = toText(row['人物'] ?? row.characters ?? '').trim()
    const status = toText(row['状态'] ?? row.status ?? '').trim()
    const event = {
        id: toText(row.id ?? '').trim(),
        '故事时间': storyTime,
        storyTime,
        '叙述顺序': narrativeRaw,
        narrativeOrder: narrativeRaw.trim(),
        narrativeOrderValue: narrativeValue,
        narrativeOrderNumber: narrativeValue,
        chapter,
        '章节': chapter,
        line,
        '故事线': line,
        title,
        '标题': title,
        description,
        '描述': description,
        characters,
        '人物': characters,
        status,
        '状态': status,
    }
    entries.push({ index, event, storyKey: parseStoryTimeKey(event.storyTime) })
  })
  const events = entries.map(entry => entry.event)
  const narrativeSorted = [...entries].sort((a, b) => {
    const av = a.event.narrativeOrderValue
    const bv = b.event.narrativeOrderValue
    if (av !== null && bv !== null) return av - bv || a.index - b.index
    if (av !== null) return -1
    if (bv !== null) return 1
    return a.index - b.index
  })
  const byNarrative = narrativeSorted.map(entry => entry.event)

  const kinds = new Set(entries.filter(entry => entry.storyKey).map(entry => entry.storyKey.kind))
  const storySortable = entries.length > 0 && entries.every(entry => entry.storyKey) && kinds.size === 1
  const byStory = storySortable
    ? [...entries].sort((a, b) => a.storyKey.value - b.storyKey.value || a.index - b.index).map(entry => entry.event)
    : events.slice()

  const lines = timelineGrouping(byNarrative, 'line')
  const chapterGroups = timelineGrouping(byNarrative, 'chapter')
  const chapterFirstIndex = new Map()
  byNarrative.forEach((event, index) => {
    if (!chapterFirstIndex.has(event.chapter)) chapterFirstIndex.set(event.chapter, index)
  })
  const chapterOrderKey = new Map(chapterGroups.map(group => [group.chapter, parseChapterNumber(group.chapter)]))
  chapterGroups.sort((a, b) => {
    const ak = chapterOrderKey.get(a.chapter)
    const bk = chapterOrderKey.get(b.chapter)
    if (ak !== null && bk !== null && ak !== bk) return ak - bk
    if (ak !== null && bk === null) return -1
    if (ak === null && bk !== null) return 1
    return chapterFirstIndex.get(a.chapter) - chapterFirstIndex.get(b.chapter)
  })

  return {
    items: byNarrative,
    events,
    byNarrative,
    byStory,
    lines,
    chapters: chapterGroups,
    count: events.length,
  }
}

// ---------------------------------------------------------------------------
// Foreshadowing board

function importanceRank(value) {
  const text = toText(value).trim()
  if (text === '') return 0
  const numeric = Number(text)
  if (Number.isFinite(numeric)) return Math.max(0, numeric)
  const stars = (text.match(/[★⭐]/gu) || []).length
  if (stars > 0) return stars
  const lower = text.toLowerCase()
  if (/极|最高|核心|关键|critical|urgent/.test(lower)) return 5
  if (/高|重要|high|major/.test(lower)) return 4
  if (/中|一般|medium/.test(lower)) return 3
  if (/低|次要|low|minor/.test(lower)) return 2
  return 1
}

function normalizeWarnings(warnings) {
  let list = []
  if (Array.isArray(warnings)) list = warnings
  else if (isRecord(warnings) && Array.isArray(warnings.warnings)) list = warnings.warnings
  const normalized = []
  for (const warning of list) {
    if (typeof warning === 'string') {
      normalized.push({ id: '', code: 'warning', severity: 'warning', message: warning })
      continue
    }
    if (!isRecord(warning)) continue
    normalized.push({
      ...warning,
      id: toText(warning.id ?? warning.foreshadowId ?? warning.itemId ?? '').trim(),
      code: toText(warning.code ?? warning.type ?? 'warning').trim() || 'warning',
      severity: toText(warning.severity ?? 'warning').trim() || 'warning',
      message: toText(warning.message ?? warning.text ?? '').trim(),
    })
  }
  return normalized
}

/**
 * Group foreshadowing rows by status and rank them for a kanban/attention view.
 * Overdue comes from supplied warnings (`code === 'overdue'`) or from an
 * optional currentChapter option; terminal items (已回收/已废弃) never count.
 */
export function buildForeshadowBoard(foreshadowing, warnings = [], options = {}) {
  const rows = Array.isArray(foreshadowing) ? foreshadowing : []
  const inputWarnings = normalizeWarnings(warnings)
  const opts = isRecord(options) ? options : {}
  const explicitChapter = opts.currentChapter ?? opts.chapter
  const currentChapter = explicitChapter === undefined || explicitChapter === null || toText(explicitChapter).trim() === ''
    ? null
    : parseChapterNumber(explicitChapter)

  const items = []
  rows.forEach((row, index) => {
    if (!isRecord(row)) return
    const id = toText(row.id ?? '').trim()
    const status = toText(row['状态'] ?? row.status ?? '').trim()
    const plannedRaw = toText(row['计划回收章'] ?? row.plannedChapter ?? '').trim()
    const plantedRaw = toText(row['埋设章'] ?? row.plantedChapter ?? '').trim()
    const actualRaw = toText(row['实际回收章'] ?? row.actualChapter ?? '').trim()
    const item = {
      id,
      title: toText(row['标题'] ?? row.title ?? '').trim(),
      content: toText(row['内容'] ?? row.content ?? '').trim(),
      plantedChapter: plantedRaw,
      plantedChapterNo: parseChapterNumber(plantedRaw),
      plannedChapter: plannedRaw,
      plannedChapterNo: parseChapterNumber(plannedRaw),
      actualChapter: actualRaw,
      actualChapterNo: parseChapterNumber(actualRaw),
      importance: toText(row['重要程度'] ?? row.importance ?? '').trim(),
      importanceRank: importanceRank(row['重要程度'] ?? row.importance ?? ''),
      status,
      characters: toText(row['涉及人物'] ?? row.characters ?? '').trim(),
      relatedPlot: toText(row['关联剧情'] ?? row.relatedPlot ?? '').trim(),
      progress: toText(row['推进记录'] ?? row.progress ?? '').trim(),
      note: toText(row['更新说明'] ?? row.note ?? '').trim(),
      overdue: false,
      warnings: [],
    }
    if (id !== '') {
      for (const warning of inputWarnings) {
        if (warning.id === id) item.warnings.push(warning)
      }
    }
    const terminal = status === '已回收' || status === '已废弃'
    const warningOverdue = item.warnings.some(warning => warning.code === 'overdue')
    const computedOverdue = !terminal && currentChapter !== null && currentChapter > 0 && item.plannedChapterNo !== null && item.plannedChapterNo > 0 && currentChapter > item.plannedChapterNo
    item.overdue = !terminal && (warningOverdue || computedOverdue)
    if (item.overdue && !warningOverdue) {
      item.warnings.push({
        id,
        code: 'overdue',
        severity: 'warning',
        message: `伏笔 ${id || item.title} 计划在第 ${item.plannedChapterNo} 章回收，当前已到第 ${currentChapter} 章仍未回收。`,
      })
    }
    items.push({ item, index })
  })

  const sortedEntries = [...items].sort((a, b) => {
    if (a.item.overdue !== b.item.overdue) return a.item.overdue ? -1 : 1
    if (b.item.importanceRank !== a.item.importanceRank) return b.item.importanceRank - a.item.importanceRank
    const ap = a.item.plannedChapterNo !== null && a.item.plannedChapterNo > 0 ? a.item.plannedChapterNo : Number.POSITIVE_INFINITY
    const bp = b.item.plannedChapterNo !== null && b.item.plannedChapterNo > 0 ? b.item.plannedChapterNo : Number.POSITIVE_INFINITY
    if (ap !== bp) return ap - bp
    return a.index - b.index
  })
  const sortedItems = sortedEntries.map(entry => entry.item)

  const statusCounts = Object.fromEntries(FORESHADOW_STATUSES.map(status => [status, 0]))
  for (const item of sortedItems) statusCounts[item.status] = (statusCounts[item.status] || 0) + 1
  const groupMap = new Map(FORESHADOW_STATUSES.map(status => [status, []]))
  for (const item of sortedItems) {
    if (!groupMap.has(item.status)) groupMap.set(item.status, [])
    groupMap.get(item.status).push(item)
  }
  const statusGroups = [...groupMap.entries()].map(([status, groupItems]) => ({
    status,
    count: groupItems.length,
    items: groupItems,
  }))

  const total = sortedItems.length
  const recovered = sortedItems.filter(item => item.status === '已回收').length
  const abandoned = sortedItems.filter(item => item.status === '已废弃').length
  const active = total - recovered - abandoned
  const overdue = sortedItems.filter(item => item.overdue).length
  const generatedWarnings = sortedItems.flatMap(item => item.warnings.filter(warning => warning.code === 'overdue' && !inputWarnings.includes(warning)))
  const allWarnings = [...inputWarnings, ...generatedWarnings]
  const recoveryBase = total - abandoned
  const recoveryRate = recoveryBase > 0 ? round4(recovered / recoveryBase) : 0
  const recoveryRateIncludingAbandoned = total > 0 ? round4(recovered / total) : 0

  return {
    items: sortedItems,
    counts: { active, overdue, recovered, abandoned, total },
    total,
    active,
    overdue,
    recovered,
    abandoned,
    discarded: abandoned,
    // Abandoned entries are deliberately retired and do not dilute the rate.
    recoveryRate,
    recoveryRateExcludingAbandoned: recoveryRate,
    recoveryRateExcludingDiscarded: recoveryRate,
    recoveryRateIncludingAbandoned,
    statusCounts,
    statusGroups,
    warnings: allWarnings,
    currentChapter,
  }
}

// ---------------------------------------------------------------------------
// Progress view

const ACTIVE_DRAFT_STATUSES = new Set(['草稿', '待审稿', '修改中', '已定稿'])

function inferCurrentChapter(outline) {
  const chapters = isRecord(outline) && Array.isArray(outline.chapters) ? outline.chapters : []
  let max = 0
  for (const chapter of chapters) {
    if (!isRecord(chapter)) continue
    const status = toText(chapter.status ?? '').trim()
    if (!ACTIVE_DRAFT_STATUSES.has(status)) continue
    const number = parseChapterNumber(chapter.id ?? chapter.chapter ?? '')
    if (number !== null) max = Math.max(max, number)
  }
  return max
}

function resolveCurrentChapter(explicit, outline) {
  if (explicit !== undefined && explicit !== null && toText(explicit).trim() !== '') {
    const number = parseChapterNumber(explicit)
    return number === null ? 0 : number
  }
  return inferCurrentChapter(outline)
}

/**
 * Combine project progress, outline chapters and formal memory into a
 * script-computed progress dashboard model.
 */
export function buildProgressView(project, outline, memory, options = {}) {
  const opts = isRecord(options) ? options : {}
  const projectProgress = isRecord(project) && isRecord(project.progress) ? project.progress : {}
  const rawChapters = isRecord(outline) && Array.isArray(outline.chapters) ? outline.chapters.filter(isRecord) : []
  const mem = isRecord(memory) ? memory : {}
  const summaryRows = Array.isArray(mem.chapterSummaries) ? mem.chapterSummaries : []
  const summaryChapterIds = new Set()
  for (const row of summaryRows) {
    if (!isRecord(row)) continue
    const chapterId = toText(row.chapter ?? row.chapterId ?? row.id ?? '').trim()
    const summary = toText(row.summary ?? row['摘要'] ?? row['内容'] ?? '').trim()
    if (chapterId && summary) summaryChapterIds.add(chapterId)
  }

  const chapters = rawChapters.map(chapter => {
    const id = toText(chapter.id ?? chapter.chapter ?? '').trim()
    const status = toText(chapter.status ?? '').trim()
    const plannedWords = toNonNegativeNumber(chapter.planned_words ?? chapter.plannedWords)
    const actualWords = toNonNegativeNumber(chapter.actual_words ?? chapter.actualWords)
    const finalized = status === '已定稿'
    const progress = plannedWords > 0 ? round2((actualWords / plannedWords) * 100) : 0
    return {
      id,
      title: toText(chapter.title ?? '').trim(),
      status,
      volume: toText(chapter.volume ?? '').trim(),
      plannedWords,
      actualWords,
      progress,
      progressPercent: progress,
      percent: progress,
      currentVersion: toText(chapter.current_version ?? chapter.currentVersion ?? '').trim(),
      updatedAt: toText(chapter.updated_at ?? chapter.updatedAt ?? '').trim(),
      finalized,
      hasSummary: id !== '' && summaryChapterIds.has(id),
    }
  })

  const statusCounts = Object.fromEntries(CHAPTER_STATUSES.map(status => [status, 0]))
  const hasOutlineChapters = chapters.length > 0
  const hasOutlineStatuses = hasOutlineChapters && chapters.every(chapter => chapter.status !== '')
  if (hasOutlineStatuses) {
    for (const chapter of chapters) statusCounts[chapter.status] = (statusCounts[chapter.status] || 0) + 1
  } else {
    const fallback = isRecord(projectProgress.byStatus) ? projectProgress.byStatus : {}
    for (const [status, rawCount] of Object.entries(fallback)) {
      const count = toFiniteNumber(rawCount, 0)
      statusCounts[status] = (statusCounts[status] || 0) + (count > 0 ? count : 0)
    }
  }

  const plannedTotal = chapters.reduce((sum, chapter) => sum + chapter.plannedWords, 0)
  const actualTotal = hasOutlineChapters
    ? chapters.reduce((sum, chapter) => sum + chapter.actualWords, 0)
    : toNonNegativeNumber(projectProgress.totalWords)
  const percent = plannedTotal > 0 ? round2((actualTotal / plannedTotal) * 100) : 0

  const volumeMap = new Map()
  for (const chapter of chapters) {
    if (!volumeMap.has(chapter.volume)) {
      volumeMap.set(chapter.volume, {
        volume: chapter.volume,
        chapterCount: 0,
        plannedTotal: 0,
        actualTotal: 0,
        finalizedCount: 0,
      })
    }
    const volume = volumeMap.get(chapter.volume)
    volume.chapterCount += 1
    volume.plannedTotal += chapter.plannedWords
    volume.actualTotal += chapter.actualWords
    if (chapter.finalized) volume.finalizedCount += 1
  }
  const volumes = [...volumeMap.values()].map(volume => ({
    ...volume,
    percent: volume.plannedTotal > 0 ? round2((volume.actualTotal / volume.plannedTotal) * 100) : 0,
  }))

  const finalizedChapters = chapters.filter(chapter => chapter.finalized)
  const missingSummaryChapters = finalizedChapters
    .filter(chapter => !(chapter.id !== '' && summaryChapterIds.has(chapter.id)))
    .map(chapter => chapter.id)
  const finalizedWithSummary = finalizedChapters.length - missingSummaryChapters.length
  const projectFinalized = toNonNegativeNumber(isRecord(projectProgress.byStatus) ? projectProgress.byStatus['已定稿'] : 0)
  const memoryCoverage = hasOutlineChapters
    ? { finalized: finalizedChapters.length, withSummary: finalizedWithSummary }
    : { finalized: projectFinalized, withSummary: Math.min(projectFinalized, summaryChapterIds.size) }
  const withoutSummary = Math.max(0, memoryCoverage.finalized - memoryCoverage.withSummary)
  const memoryDetails = {
    finalizedChapters: memoryCoverage.finalized,
    finalizedWithSummary: memoryCoverage.withSummary,
    finalizedWithoutSummary: withoutSummary,
    summaryCoverage: memoryCoverage.finalized > 0 ? round4(memoryCoverage.withSummary / memoryCoverage.finalized) : 0,
    missingSummaryChapters,
    chapterSummaryRows: summaryRows.length,
    formalSummaryChapters: summaryChapterIds.size,
    characterStateCount: Array.isArray(mem.characterStates) ? mem.characterStates.length : 0,
  }

  const currentChapter = resolveCurrentChapter(opts.currentChapter, outline)
  const board = buildForeshadowBoard(mem.foreshadowing, mem.foreshadowingWarnings, { currentChapter })
  const foreshadowing = {
    total: board.total,
    active: board.active,
    overdue: board.overdue,
    recovered: board.recovered,
    abandoned: board.abandoned,
    discarded: board.discarded,
    recoveryRate: board.recoveryRate,
    recoveryRateExcludingAbandoned: board.recoveryRateExcludingAbandoned,
    recoveryRateExcludingDiscarded: board.recoveryRateExcludingDiscarded,
    statusCounts: board.statusCounts,
  }

  return {
    chapters,
    chapterCount: chapters.length,
    statusCounts,
    plannedTotal,
    actualTotal,
    percent,
    volumes,
    foreshadowing,
    memory: memoryDetails,
    memoryCoverage,
    draftVersions: toNonNegativeNumber(projectProgress.draftVersions),
  }
}

// ---------------------------------------------------------------------------
// Dashboard composition

/**
 * Compose all read-only analytical views for a project. Optional quality
 * input is either a precomputed object (`options.latestQuality` /
 * `options.quality`) or `options.latestChapter` whose text is analyzed here.
 */
export function buildDashboard(project, outline, memory, characters, options = {}) {
  const opts = isRecord(options) ? options : {}
  const mem = isRecord(memory) ? memory : {}
  const currentChapter = resolveCurrentChapter(opts.currentChapter, outline)
  const relationshipGraph = buildRelationshipGraph(characters)
  const timelineView = buildTimelineView(mem.timeline)
  const foreshadowBoard = buildForeshadowBoard(mem.foreshadowing, mem.foreshadowingWarnings, { currentChapter })
  const progressView = buildProgressView(project, outline, memory, { ...opts, currentChapter })

  let quality = null
  const providedQuality = opts.latestQuality ?? opts.quality
  if (providedQuality !== undefined && providedQuality !== null) {
    quality = clonePlain(providedQuality)
  } else if (opts.latestChapter !== undefined && opts.latestChapter !== null) {
    const latest = opts.latestChapter
    if (typeof latest === 'string') {
      quality = analyzeText(latest, opts.qualityOptions ?? opts)
    } else if (isRecord(latest)) {
      const body = latest.content ?? latest.text ?? latest.body ?? latest['正文'] ?? ''
      const analysis = analyzeText(body, opts.qualityOptions ?? opts)
      quality = {
        chapter: {
          id: toText(latest.id ?? latest.chapterId ?? '').trim(),
          title: toText(latest.title ?? '').trim(),
          order: latest.order === undefined || latest.order === null ? null : (toFiniteNumber(latest.order, null)),
        },
        ...analysis,
      }
    } else {
      quality = analyzeText(opts.latestChapter, opts.qualityOptions ?? opts)
    }
  }

  return {
    progress: progressView,
    relationships: relationshipGraph,
    relationshipGraph,
    timeline: timelineView,
    foreshadowing: foreshadowBoard,
    foreshadow: foreshadowBoard,
    quality,
    summary: {
      chapterCount: progressView.chapterCount,
      plannedTotal: progressView.plannedTotal,
      actualTotal: progressView.actualTotal,
      percent: progressView.percent,
      finalizedChapters: progressView.memory.finalizedChapters,
      memoryCoverage: progressView.memory.summaryCoverage,
      foreshadowingTotal: foreshadowBoard.total,
      foreshadowingActive: foreshadowBoard.active,
      foreshadowingOverdue: foreshadowBoard.overdue,
      foreshadowingRecovered: foreshadowBoard.recovered,
      relationshipCount: relationshipGraph.edges.length,
      relationshipNodeCount: relationshipGraph.nodes.length,
      timelineEventCount: timelineView.events.length,
      hasQuality: quality !== null,
    },
  }
}

// ---------------------------------------------------------------------------
// Local deterministic AI-tone detection (requirement A)
//
// This scanner is deliberately conservative: it never calls a model, never
// produces an "AI probability/index", and never edits text. Hard errors are
// objective manuscript problems (model meta text, broken quotes, garbled
// characters, dangling paragraph endings, duplicated paragraphs, truncation).
// Style signals are subjective hints built from transparent rule lists and
// count/density thresholds; a single word hit never produces a style finding.
//
// Offsets (`index`, `length`) are JavaScript UTF-16 string offsets into the
// input text, so `text.slice(index, index + length)` equals `quote` (for the
// capped length reported in `length`). `chars` counts Unicode code points.

export const AI_TONE_METHOD = 'local-deterministic-v1'
export const AI_TONE_DISCLAIMER = '本检测由本地确定性规则扫描生成，只提示明确的格式/元说明问题与可复核的文风线索，不判断作者身份，不给出“AI 概率/指数”，不自动改稿，也不单独作为质量门禁。'
export const AI_TONE_LIMITS = Object.freeze({
  maxCustomRules: 30,
  maxPatternsPerRule: 20,
  maxPatternLength: 80,
  maxExceptionEntries: 100,
  maxExceptionPhrases: 50,
  maxExceptionPhraseLength: 60,
  maxThresholdEntries: 80,
  maxDisabledRules: 80,
  maxWhitelistEntries: 200,
  maxWhitelistPhraseLength: 300,
  maxWhitelistRuleIdLength: 80,
})

const TONE_SEVERITY_RANK = Object.freeze({ low: 1, medium: 2, high: 3, blocker: 4 })
const RULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/

// ---------------------------------------------------------------------------
// P3-1: tiered expression clues (T1 single occurrence / T2 same-paragraph
// cluster / T3 whole-text density). Rule data lives in data/ai-tone-tiers.json
// so authors can add or remove rules without touching code. Findings are
// advisory evidence only and live in `detection.tiers`, separate from the hard
// gate and from the legacy `findings` list.

export const AI_TONE_TIER_RULES_SOURCE = 'data/ai-tone-tiers.json'
export const AI_TONE_TIER_DISCLAIMER = '分级表达线索由本地自建规则表（data/ai-tone-tiers.json）确定性扫描生成，只作修改建议与人工判断线索；不判断作者身份，不给出 AI 指数，不自动改稿，也不进入质量门禁。'
const AI_TONE_TIER_NAMES = ['T1', 'T2', 'T3']
const AI_TONE_TIER_METRICS = ['le-density', 'paragraph-uniformity', 'period-run', 'basic-word-density']

function loadAiToneTierRuleset() {
  const empty = { version: 0, tiers: {}, rules: [], notes: [] }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(new URL('./data/ai-tone-tiers.json', import.meta.url), 'utf8'))
  } catch (error) {
    return { ...empty, notes: [`分级规则表读取失败：${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.rules)) return { ...empty, notes: ['分级规则表格式无效，已忽略。'] }
  const notes = []
  const rules = []
  for (const raw of parsed.rules) {
    if (!isRecord(raw)) continue
    const id = toText(raw.id).trim()
    const tier = toText(raw.tier).trim().toUpperCase()
    if (!RULE_ID_RE.test(id) || !AI_TONE_TIER_NAMES.includes(tier)) continue
    const base = {
      id,
      tier,
      category: toText(raw.category).trim().slice(0, 20) || '表达',
      title: toText(raw.title).trim().slice(0, 60) || id,
      severity: ['low', 'medium', 'high'].includes(raw.severity) ? raw.severity : 'low',
      scope: raw.scope === 'narration' ? 'narration' : 'any',
      suggestion: toText(raw.suggestion).trim().slice(0, 300),
      message: toText(raw.message).trim().slice(0, 200),
      regexes: [],
    }
    if (tier === 'T3') {
      const metric = toText(raw.metric).trim()
      if (!AI_TONE_TIER_METRICS.includes(metric)) { notes.push(`规则 ${id} 的指标未知，已忽略。`); continue }
      rules.push({ ...base, ...raw, id, tier, metric, regexes: [] })
      continue
    }
    for (const pattern of (Array.isArray(raw.patterns) ? raw.patterns : []).slice(0, 20)) {
      const source = toText(pattern).trim()
      if (source === '' || source.length > 200) continue
      try {
        base.regexes.push(new RegExp(source, 'gu'))
      } catch {
        notes.push(`规则 ${id} 的正则无效，已忽略：${source.slice(0, 30)}`)
      }
    }
    if (base.regexes.length === 0) { notes.push(`规则 ${id} 没有可用模式，已忽略。`); continue }
    if (tier === 'T2') base.paragraphMin = clampInteger(raw.paragraphMin, 2, 2, 20)
    rules.push(base)
  }
  return { version: Number.isFinite(parsed.version) ? parsed.version : 0, tiers: isRecord(parsed.tiers) ? parsed.tiers : {}, rules, notes }
}

const AI_TONE_TIER_RULESET = loadAiToneTierRuleset()
const TONE_TIER_RULES = AI_TONE_TIER_RULESET.rules
export const AI_TONE_TIER_RULE_IDS = Object.freeze(TONE_TIER_RULES.map(rule => rule.id))

function isIndexInsideDialogue(dialogueSpans, index) {
  for (const span of dialogueSpans) {
    if (index >= span.start && index < span.end) return true
    if (span.start > index) break
  }
  return false
}

function collectTierRegexHits(layout, rule, dialogueSpans) {
  const hits = []
  for (const regex of rule.regexes) {
    regex.lastIndex = 0
    let match
    let guard = 0
    while ((match = regex.exec(layout.text)) !== null && guard < 500) {
      guard += 1
      if (match[0].length === 0) { regex.lastIndex += 1; continue }
      const start = match.index
      const length = match[0].length
      if (rule.scope === 'narration' && isIndexInsideDialogue(dialogueSpans, start)) continue
      hits.push({ start, length, matched: match[0] })
    }
    regex.lastIndex = 0
  }
  return normalizeToneHits(hits)
}

function makeTierFinding(layout, rule, hits, info) {
  const count = info.count ?? hits.length
  const threshold = info.threshold ?? 1
  const message = info.message || rule.message || `${rule.title}：命中 ${count} 处（阈值 ${threshold}）。`
  const locations = hits.slice(0, 50).map(hit => makeToneLocation(layout, hit, hit.reason || `${rule.tier} · ${rule.title}`))
  return {
    ruleId: rule.id,
    tier: rule.tier,
    category: rule.category,
    title: rule.title,
    severity: rule.severity,
    kind: 'advisory',
    message,
    suggestion: rule.suggestion,
    count,
    threshold,
    locations,
  }
}

function evaluateTierDensityRule(layout, rule) {
  if (rule.metric === 'le-density') {
    const minParagraphs = clampInteger(rule.minParagraphs, 3, 1, 1000)
    if (layout.paragraphs.length < minParagraphs) return null
    const minPerParagraph = toFiniteNumber(rule.minPerParagraph, 2.5)
    const rows = layout.paragraphs.map(paragraph => {
      const body = layout.text.slice(paragraph.start, paragraph.end)
      return { paragraph, count: (body.match(/了/gu) || []).length, body }
    })
    const total = rows.reduce((sum, row) => sum + row.count, 0)
    const average = rows.length > 0 ? total / rows.length : 0
    if (!(average > minPerParagraph)) return null
    let flagged = rows.filter(row => row.count > minPerParagraph)
    if (flagged.length === 0) {
      const peak = Math.max(...rows.map(row => row.count))
      flagged = rows.filter(row => row.count === peak)
    }
    const hits = flagged.map(row => ({
      start: row.paragraph.start,
      length: row.paragraph.end - row.paragraph.start,
      matched: row.body,
      reason: `「了」${row.count} 个`,
    }))
    return {
      hits,
      threshold: roundTo(minPerParagraph, 2),
      message: `「了」字全文共 ${total} 个，平均每段 ${roundTo(average, 2)} 个（超过 ${minPerParagraph} 个/段才提示）；标记 ${flagged.length} 个高密度段落，供作者判断是否保留。`,
    }
  }
  if (rule.metric === 'paragraph-uniformity') {
    const runLength = clampInteger(rule.runLength, 5, 3, 50)
    const maxDiff = clampInteger(rule.maxSentenceDiff, 1, 0, 10)
    const minSentences = clampInteger(rule.minParagraphSentences, 1, 1, 50)
    const counts = layout.paragraphs.map(paragraph => (layout.sentencesByParagraph.get(paragraph.number) || []).length)
    const flagged = new Map()
    let runStart = -1
    const closeRun = endIndex => {
      if (runStart >= 0 && endIndex - runStart + 1 >= runLength) {
        for (let index = runStart; index <= endIndex; index += 1) flagged.set(index, counts[index])
      }
      runStart = -1
    }
    for (let index = 0; index < layout.paragraphs.length; index += 1) {
      if (counts[index] < minSentences) { closeRun(index - 1); continue }
      if (runStart < 0) { runStart = index; continue }
      if (Math.abs(counts[index] - counts[index - 1]) <= maxDiff) continue
      closeRun(index - 1)
      runStart = index
    }
    closeRun(layout.paragraphs.length - 1)
    if (flagged.size === 0) return null
    const hits = [...flagged.keys()].sort((a, b) => a - b).map(index => {
      const paragraph = layout.paragraphs[index]
      return {
        start: paragraph.start,
        length: paragraph.end - paragraph.start,
        matched: layout.text.slice(paragraph.start, paragraph.end),
        reason: `${flagged.get(index)} 句`,
      }
    })
    return {
      hits,
      threshold: runLength,
      message: `连续 ${runLength} 段及以上句子数差值不超过 ${maxDiff}，共标记 ${flagged.size} 个段长过于均匀的段落（对白密集处可保留）。`,
    }
  }
  if (rule.metric === 'period-run') {
    const runLength = clampInteger(rule.runLength, 10, 3, 100)
    const flagged = []
    let run = []
    const flush = () => {
      if (run.length >= runLength) flagged.push(...run)
      run = []
    }
    for (const sentence of layout.sentences) {
      const body = layout.text.slice(sentence.start, sentence.end).trim()
      if (/。[”’」』）】》]*$/u.test(body)) run.push(sentence)
      else flush()
    }
    flush()
    if (flagged.length === 0) return null
    const hits = flagged.map(sentence => ({
      start: sentence.start,
      length: sentence.end - sentence.start,
      matched: layout.text.slice(sentence.start, sentence.end),
    }))
    return {
      hits,
      threshold: runLength,
      message: `连续 ${runLength} 句及以上都以句号收尾，共标记 ${flagged.length} 句；可适度打散，但不要机械替换标点。`,
    }
  }
  if (rule.metric === 'basic-word-density') {
    const words = (Array.isArray(rule.words) ? rule.words : []).map(word => toText(word).trim()).filter(Boolean).slice(0, 20)
    if (words.length === 0) return null
    const minCount = clampInteger(rule.minCount, 4, 1, 1000)
    const minPer1000 = Math.max(0, toFiniteNumber(rule.minPer1000, 2))
    const hits = normalizeToneHits(findLiteralToneHits(layout.text, words))
    const count = hits.length
    const density = layout.nonSpaceChars > 0 ? (count / layout.nonSpaceChars) * 1000 : 0
    if (count < minCount || !(density >= minPer1000)) return null
    return {
      hits,
      threshold: minCount,
      message: `「${words.join('/')}」全文共 ${count} 次（超过 ${minCount - 1} 次且密度 ≥${minPer1000} 次/千字才提示，当前 ${roundTo(density, 2)} 次/千字）；换成具体描述或删除。`,
    }
  }
  return null
}

function evaluateToneTiers(layout, config) {
  const result = { T1: [], T2: [], T3: [] }
  if (layout.paragraphs.length === 0) return result
  const dialogueSpans = collectDialogueSegments(layout).sort((a, b) => a.start - b.start)
  for (const rule of TONE_TIER_RULES) {
    if (config.disabledRules.includes(rule.id)) continue
    if (rule.tier === 'T3') {
      let info = null
      try { info = evaluateTierDensityRule(layout, rule) } catch { info = null }
      if (!info) continue
      const hits = (info.hits || []).filter(hit =>
        !isToneHitExcepted(rule.id, hit, config.exceptions)
        && !isToneHitWhitelisted(rule.id, hit, config.whitelistSpans))
      if (hits.length === 0) continue
      result.T3.push(makeTierFinding(layout, rule, hits, { count: hits.length, threshold: info.threshold ?? 1, message: info.message }))
      continue
    }
    let hits
    try { hits = collectTierRegexHits(layout, rule, dialogueSpans) } catch { continue }
    hits = hits.filter(hit => !isToneHitExcepted(rule.id, hit, config.exceptions))
    hits = hits.filter(hit => !isToneHitWhitelisted(rule.id, hit, config.whitelistSpans))
    if (hits.length === 0) continue
    if (rule.tier === 'T1') {
      result.T1.push(makeTierFinding(layout, rule, hits, { count: hits.length, threshold: 1 }))
      continue
    }
    const paragraphMin = rule.paragraphMin || 2
    const groups = new Map()
    for (const hit of hits) {
      const paragraphIndex = locateParagraphIndex(layout, hit.start)
      const paragraphNumber = paragraphIndex >= 0 ? layout.paragraphs[paragraphIndex].number : 1
      if (!groups.has(paragraphNumber)) groups.set(paragraphNumber, [])
      groups.get(paragraphNumber).push(hit)
    }
    const flagged = []
    for (const group of groups.values()) if (group.length >= paragraphMin) flagged.push(...group)
    if (flagged.length === 0) continue
    flagged.sort((a, b) => a.start - b.start)
    result.T2.push(makeTierFinding(layout, rule, flagged, {
      count: flagged.length,
      threshold: paragraphMin,
      message: `同段聚集：${flagged.length} 处命中分布在达到「同段 ≥${paragraphMin} 次」的段落里（单次出现不标记）。`,
    }))
  }
  return result
}

function toneCharLength(value) {
  return Array.from(value).length
}

function normalizeKeywordList(list) {
  const cleaned = [...new Set((Array.isArray(list) ? list : []).map(item => toText(item).trim()).filter(Boolean))]
  return cleaned.filter(phrase => !cleaned.some(other => other !== phrase && other.length > phrase.length && other.includes(phrase)))
}

const TONE_META_PATTERNS = [
  /本次使用小说\s*skill/giu,
  /本次(?:写作|创作)?(?:使用|采用|调用)了?[^\n。！？]{0,12}skill/giu,
  /以下是(?:修改|润色|重写|续写|调整|优化|删改|精简)(?:后|过|完成)的?(?:正文|章节|内容|文本)/gu,
  /(?:下面|如下)是(?:修改|润色|重写|续写|调整|优化)(?:后|过|完成)的?(?:正文|章节|内容|文本)/gu,
  /以上是(?:修改|润色|重写|续写|调整|优化)(?:后|过|完成)的?(?:正文|章节|内容|文本)/gu,
  /作为(?:一个|一名)?\s*(?:AI|人工智能|语言模型|大语言模型|AI\s*助手|人工智能助手)/giu,
  /我是(?:一个|一名)?\s*(?:AI|人工智能|语言模型|大语言模型|AI\s*助手)/giu,
  /希望(?:这|以上|上述)[^\n。！？]{0,14}(?:对你|对您)[^\n。！？]{0,6}帮助/gu,
  /如需(?:要)?(?:继续|进一步)(?:修改|调整|润色|扩写|续写|优化)/gu,
  /(?:以下|下面)(?:是|为)(?:我)?(?:为你|为您|根据(?:你的|您的要求))?(?:生成|创作|撰写|改写|润色)的?(?:正文|章节|内容|文本|版本)/gu,
  /(?:^|\n)[ \t]*(?:写作思路|创作说明|修改说明|润色说明|改写说明|内容摘要|正文如下)[：:]/gu,
  /(?:^|\n)[ \t]*(?:好的|当然|没问题)[，,][ \t]*(?:以下|下面|这是)(?:是|为)?(?:修改|润色|续写|重写|完整)?的?(?:正文|章节|内容|版本)/gu,
]

const TONE_GARBLED_PATTERNS = [
  /[\uFFFD]/gu,
  /锟斤拷|烫烫烫|屯屯屯|ï¿½|(?:Ã.|â€.)/gu,
]

// P3 degeneration checks adapted from zenstory-ai/oh-story
// (skills/story-deslop/scripts/check-degeneration.js, MIT, fixed commit
// 808b521c84823b7631ddad72049358ef2b0605ac). Only conservative, unambiguous
// patterns are kept. Narration-only rules skip balanced dialogue spans so a
// character may still talk about "TODO", "卷纲" or writing in-story.
const TONE_DEGENERATION_PLACEHOLDER_PATTERNS = [
  /[（(](?:(?:此处|以下|这里|下文|后续)\s*(?:省略|略去|略过|下略)|(?:省略|略去|略过|下略)|略(?=[）)]|[\s。，,、]))[^）)]{0,12}[）)]/gu,
  /(?:TODO|FIXME|占位符|placeholder|此处待填|此处待补|待补充)/giu,
]

const TONE_DEGENERATION_REFUSAL_PATTERNS = [
  /^(?:Sure|Certainly|Here(?:'|’)s|As an AI|I (?:cannot|can't|am unable|apologize))\b/gmu,
]

const TONE_DEGENERATION_MARKDOWN_PATTERNS = [
  /\*\*[^*\n]{2,80}\*\*/gu,
]

const TONE_DEGENERATION_ENGINEERING_PATTERNS = [
  /细纲|(?<!剧)情节点|卷纲|功能标签|目标情绪|字数目标|字数口径|章首钩子|章尾钩子|这章不能说破|本章禁止提前释放|排纲笔记|排纲底稿|节尾停在哪|结尾承接/gu,
]

const TONE_CLICHE_PHRASES = normalizeKeywordList([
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

const TONE_INTENSIFIER_PHRASES = normalizeKeywordList([
  '非常', '十分', '极其', '极为', '格外', '分外', '异常', '无比', '着实', '简直', '几乎', '仿佛', '似乎',
  '微微', '淡淡', '缓缓', '轻轻', '默默', '悄悄', '深深', '紧紧', '狠狠', '冷冷', '不由得', '不禁',
  '下意识', '情不自禁', '不由自主', '略微', '稍稍', '稍微', '颇为', '甚为', '尤为', '愈发', '越发', '渐渐',
  '逐渐', '猛地', '陡然', '骤然', '瞬间', '刹那间',
])

const TONE_BODY_REACTION_PHRASES = normalizeKeywordList([
  '心头一紧', '心头一震', '心里一沉', '心中一凛', '心中一紧', '心中一沉', '心中一惊', '心跳漏了一拍', '心跳加速',
  '心跳如鼓', '心脏狂跳', '呼吸一滞', '呼吸一窒', '呼吸一紧', '屏住呼吸', '屏住了呼吸', '瞳孔一缩', '瞳孔骤缩',
  '瞳孔微缩', '指尖发凉', '指尖发冷', '手脚冰凉', '后背发凉', '脊背发寒', '脊背一凉', '血液凝固', '浑身一震',
  '浑身一僵', '身子一僵', '身体一僵', '胸口一闷', '胸口一紧', '喉咙发紧', '喉头一紧', '眼眶一热', '眼眶发热',
  '鼻子一酸', '攥紧了拳头', '攥紧拳头', '长长地松了口气', '松了一大口气', '长舒了一口气', '眉头紧锁', '眉头微皱',
  '眉头一皱', '双腿发软', '头皮发麻', '寒毛直竖', '冷汗直流', '冷汗涔涔',
])

const TONE_SUMMARY_PATTERNS = [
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

const TONE_CONTRAST_PATTERNS = [
  /不是[^。！？\n]{1,24}?而是/gu,
  /并非[^。！？\n]{1,24}?而是/gu,
  /与其说[^。！？\n]{1,24}?不如说/gu,
  /没有[^。！？\n]{1,24}?只有/gu,
]

const TONE_PARALLEL_PATTERNS = [
  /一边[^。！？\n]{1,18}?一边/gu,
  /有的[^。！？\n]{1,14}?有的/gu,
  /一会儿[^。！？\n]{1,14}?一会儿/gu,
  /既[^。！？\n]{1,14}?又/gu,
  /既[^。！？\n]{1,14}?也/gu,
  /或是[^。！？\n]{1,14}?或是/gu,
  /不是[^。！？\n]{1,14}?就是/gu,
  /有时[^。！？\n]{1,14}?有时/gu,
  /一面[^。！？\n]{1,14}?一面/gu,
]

const TONE_TRANSITION_PREFIXES = normalizeKeywordList([
  '与此同时', '另一边', '而在另一边', '画面一转', '镜头一转', '时间来到', '转眼间', '不一会儿',
  '片刻之后', '过了一会儿', '不久之后', '不多时', '随后', '紧接着', '下一秒',
])

const DANGLING_END_PUNCT = new Set(['，', ',', '、', '；', ';', '：', ':'])
const DANGLING_END_CONJUNCTIONS = ['然后', '但是', '可是', '不过', '因为', '所以', '因此', '于是', '接着', '而且', '并且', '然而', '同时', '另外', '以及', '或者', '还是', '只是', '甚至', '不仅', '而是', '结果', '最后', '还有', '但']
const TERMINAL_END_CHARS = new Set(Array.from('。！？!?…."\'”’」』）】》〉)—'))
const QUOTE_TYPE_PAIRS = [['“', '”'], ['「', '」'], ['『', '』']]
const DIALOGUE_QUOTE_PAIRS = new Map(QUOTE_TYPE_PAIRS)

function buildToneLayout(text) {
  const paragraphs = []
  const lineRe = /[^\r\n]+/g
  let match
  while ((match = lineRe.exec(text)) !== null) {
    const raw = match[0]
    let start = 0
    let end = raw.length
    while (start < end && /\s/u.test(raw[start])) start += 1
    while (end > start && /\s/u.test(raw[end - 1])) end -= 1
    if (end <= start) continue
    const absStart = match.index + start
    paragraphs.push({ number: paragraphs.length + 1, start: absStart, end: match.index + end })
  }
  const sentences = []
  for (const paragraph of paragraphs) {
    const body = text.slice(paragraph.start, paragraph.end)
    let sentenceStart = 0
    let index = 0
    let number = 0
    const pushSentence = (from, to) => {
      let a = from
      let b = to
      while (a < b && /\s/u.test(body[a])) a += 1
      while (b > a && /\s/u.test(body[b - 1])) b -= 1
      if (b <= a) return
      number += 1
      sentences.push({ paragraph: paragraph.number, number, start: paragraph.start + a, end: paragraph.start + b })
    }
    while (index < body.length) {
      const ch = body[index]
      if (SENTENCE_TERMINATORS.has(ch)) {
        let next = index + 1
        while (next < body.length && (SENTENCE_TERMINATORS.has(body[next]) || SENTENCE_CLOSERS.has(body[next]))) next += 1
        pushSentence(sentenceStart, next)
        sentenceStart = next
        index = next
      } else {
        index += 1
      }
    }
    if (sentenceStart < body.length) pushSentence(sentenceStart, body.length)
  }
  const sentencesByParagraph = new Map()
  for (const sentence of sentences) {
    if (!sentencesByParagraph.has(sentence.paragraph)) sentencesByParagraph.set(sentence.paragraph, [])
    sentencesByParagraph.get(sentence.paragraph).push(sentence)
  }
  return {
    text,
    paragraphs,
    sentences,
    sentencesByParagraph,
    nonSpaceChars: toneCharLength(text.replace(/\s+/gu, '')),
  }
}

function locateParagraphIndex(layout, index) {
  const list = layout.paragraphs
  if (list.length === 0) return -1
  let low = 0
  let high = list.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (list[mid].start <= index) { found = mid; low = mid + 1 } else high = mid - 1
  }
  return found === -1 ? 0 : found
}

function locateSentenceNumber(layout, paragraphNumber, index) {
  const list = layout.sentencesByParagraph.get(paragraphNumber) || []
  if (list.length === 0) return null
  let lastBefore = null
  for (const sentence of list) {
    if (sentence.start <= index && index < sentence.end) return sentence.number
    if (sentence.start <= index) lastBefore = sentence
  }
  return lastBefore ? lastBefore.number : list[0].number
}

function makeToneLocation(layout, hit, reason) {
  const start = Math.max(0, Math.min(layout.text.length, hit.start))
  let length = Math.max(0, Math.min(hit.length, 80, layout.text.length - start))
  if (length > 0 && length < hit.length) {
    const code = layout.text.charCodeAt(start + length - 1)
    if (code >= 0xd800 && code <= 0xdbff && length > 1) length -= 1
  }
  const paragraphIndex = locateParagraphIndex(layout, start)
  const paragraphNumber = paragraphIndex >= 0 ? layout.paragraphs[paragraphIndex].number : 1
  const location = { paragraph: paragraphNumber }
  const sentenceNumber = locateSentenceNumber(layout, paragraphNumber, start)
  if (sentenceNumber !== null && sentenceNumber !== undefined) location.sentence = sentenceNumber
  location.index = start
  location.length = length
  location.quote = layout.text.slice(start, start + length)
  location.reason = reason || hit.reason || ''
  return location
}

function findLiteralToneHits(text, phrases) {
  const hits = []
  for (const phrase of phrases) {
    if (!phrase) continue
    let cursor = 0
    while (cursor <= text.length - phrase.length) {
      const found = text.indexOf(phrase, cursor)
      if (found === -1) break
      hits.push({ start: found, length: phrase.length, matched: phrase })
      cursor = found + Math.max(1, phrase.length)
    }
  }
  return hits
}

function findRegexToneHits(text, regexList, maxHits = 500) {
  const hits = []
  for (const regex of regexList) {
    regex.lastIndex = 0
    let guard = 0
    let match
    while ((match = regex.exec(text)) !== null && guard < maxHits) {
      guard += 1
      if (match[0].length === 0) { regex.lastIndex += 1; continue }
      hits.push({ start: match.index, length: match[0].length, matched: match[0] })
      if (match[0].length === 0) regex.lastIndex += 1
    }
    regex.lastIndex = 0
  }
  return hits
}

function collectNarrationRegexToneHits(layout, regexList) {
  const dialogue = collectDialogueSegments(layout)
  return findRegexToneHits(layout.text, regexList)
    .filter(hit => !dialogue.some(segment => hit.start >= segment.start && hit.start < segment.end))
}

/** Sort hits by position, preferring the longer match, and drop overlapping hits. */
function normalizeToneHits(hits) {
  const sorted = hits
    .filter(hit => hit && Number.isInteger(hit.start) && hit.start >= 0 && Number.isFinite(hit.length) && hit.length > 0)
    .sort((a, b) => a.start - b.start || b.length - a.length)
  const out = []
  let lastEnd = -1
  for (const hit of sorted) {
    if (hit.start < lastEnd) continue
    out.push(hit)
    lastEnd = hit.start + hit.length
  }
  return out
}

function normalizeToneExceptions(raw) {
  const out = []
  if (!Array.isArray(raw)) return out
  for (const entry of raw.slice(0, AI_TONE_LIMITS.maxExceptionEntries)) {
    if (!isRecord(entry)) continue
    const ruleId = toText(entry.ruleId).trim().slice(0, 60)
    const phrases = []
    for (const item of Array.isArray(entry.phrases) ? entry.phrases : []) {
      const phrase = toText(item).trim().slice(0, AI_TONE_LIMITS.maxExceptionPhraseLength)
      if (phrase && !phrases.includes(phrase)) phrases.push(phrase)
      if (phrases.length >= AI_TONE_LIMITS.maxExceptionPhrases) break
    }
    if (phrases.length > 0) out.push({ ruleId, phrases })
  }
  return out
}

function isToneHitExcepted(ruleId, hit, exceptions) {
  if (!Array.isArray(exceptions) || exceptions.length === 0) return false
  const matched = hit.matched !== undefined ? String(hit.matched) : ''
  if (matched === '') return false
  for (const entry of exceptions) {
    if (entry.ruleId && entry.ruleId !== '*' && entry.ruleId !== ruleId) continue
    for (const phrase of entry.phrases) if (matched.includes(phrase)) return true
  }
  return false
}

/**
 * Book-level literal whitelist: words, half-sentences or whole sentences the
 * author explicitly keeps. Plain literals only (no regex). An optional ruleId
 * scopes the exemption to one rule; empty/'*' scopes it to every style rule.
 * Used only for style findings, never for hard errors.
 */
export function normalizeToneWhitelist(raw) {
  const out = []
  const seen = new Set()
  if (!Array.isArray(raw)) return out
  for (const item of raw.slice(0, AI_TONE_LIMITS.maxWhitelistEntries)) {
    const record = isRecord(item) ? item : { text: item }
    const text = toText(record.text).trim().slice(0, AI_TONE_LIMITS.maxWhitelistPhraseLength)
    if (!text) continue
    const rawRule = toText(record.ruleId).trim().slice(0, AI_TONE_LIMITS.maxWhitelistRuleIdLength)
    const ruleId = rawRule === '*' ? '' : rawRule
    const key = `${ruleId}\u0000${text}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: typeof record.id === 'string' ? record.id.trim().slice(0, 80) : '',
      text, ruleId,
      reason: toText(record.reason).trim().slice(0, 200),
    })
  }
  return out
}

function collectWhitelistOccurrences(textValue, whitelist) {
  const spans = []
  const matchedEntries = new Set()
  for (let entryIndex = 0; entryIndex < whitelist.length; entryIndex += 1) {
    const entry = whitelist[entryIndex]
    let from = 0
    while (from <= textValue.length) {
      const index = textValue.indexOf(entry.text, from)
      if (index === -1) break
      spans.push({ start: index, end: index + entry.text.length, ruleId: entry.ruleId || '' })
      matchedEntries.add(entryIndex)
      from = index + Math.max(1, entry.text.length)
    }
  }
  return { spans, matchedEntries: matchedEntries.size }
}

function isToneHitWhitelisted(ruleId, hit, spans) {
  if (!Array.isArray(spans) || spans.length === 0) return false
  const start = hit.start
  const end = hit.start + hit.length
  for (const span of spans) {
    if (span.ruleId && span.ruleId !== ruleId) continue
    if (start < span.end && end > span.start) return true
  }
  return false
}

// Conservative static check that rejects common catastrophic-backtracking
// shapes before a user-supplied custom regex is ever compiled or run.
export function isSafeToneRegexSource(source) {
  if (typeof source !== 'string') return false
  const s = source.trim()
  if (s === '' || s.length > AI_TONE_LIMITS.maxPatternLength) return false
  if (/\\[1-9]/.test(s) || /\(\?<[=!]/.test(s)) return false
  const stack = []
  let lastAtom = null
  let quantCount = 0
  let unboundedDotQuantifiers = 0
  const readQuantifier = i => {
    const ch = s[i]
    if (ch === '*' || ch === '+' || ch === '?') return { end: i + 1, unbounded: true }
    if (ch === '{') {
      const match = /^\{(\d+)(?:,(\d*))?\}/.exec(s.slice(i))
      if (!match) return null
      const min = Number(match[1])
      const hasComma = match[0].includes(',')
      const max = hasComma ? (match[2] === '' || match[2] === undefined ? Infinity : Number(match[2])) : min
      if (min > 64 || (Number.isFinite(max) && max > 64)) return { end: -1, unbounded: false }
      return { end: i + match[0].length, unbounded: max === Infinity }
    }
    return null
  }
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (ch === '\\') { i += 1; lastAtom = { kind: 'char' }; continue }
    if (ch === '[') {
      i += 1
      while (i < s.length && s[i] !== ']') { if (s[i] === '\\') i += 1; i += 1 }
      if (i >= s.length) return false
      lastAtom = { kind: 'class' }
      continue
    }
    if (ch === '(') { stack.push({ hasQuantifier: false, hasAlternation: false }); lastAtom = null; continue }
    if (ch === ')') {
      const group = stack.pop()
      if (!group) return false
      if (group.hasQuantifier || group.hasAlternation) for (const open of stack) open.hasQuantifier = true
      lastAtom = { kind: 'group', hasQuantifier: group.hasQuantifier, hasAlternation: group.hasAlternation }
      continue
    }
    if (ch === '|') {
      if (stack.length > 0) stack[stack.length - 1].hasAlternation = true
      lastAtom = null
      continue
    }
    const quantifier = readQuantifier(i)
    if (quantifier) {
      if (quantifier.end === -1) return false
      const lazyModifier = ch === '?' && lastAtom && lastAtom.kind === 'quantifier'
      if (lazyModifier) { i = quantifier.end - 1; continue }
      if (!lastAtom) { i = quantifier.end - 1; continue }
      quantCount += 1
      if (quantCount > 12) return false
      if (lastAtom.kind === 'group' && (lastAtom.hasQuantifier || lastAtom.hasAlternation)) return false
      if (lastAtom.kind === 'dot' && quantifier.unbounded) {
        unboundedDotQuantifiers += 1
        if (unboundedDotQuantifiers >= 3) return false
      }
      for (const open of stack) open.hasQuantifier = true
      lastAtom = { kind: 'quantifier' }
      i = quantifier.end - 1
      continue
    }
    lastAtom = ch === '.' ? { kind: 'dot' } : { kind: 'char' }
  }
  return stack.length === 0
}

function verifyCustomRegex(source, flagsInput) {
  if (!isSafeToneRegexSource(source)) return null
  let flags = [...new Set(String(flagsInput || 'u').split(''))].filter(flag => 'imsu'.includes(flag)).join('')
  if (!flags.includes('u')) flags += 'u'
  try { new RegExp(source, flags); return flags } catch {}
  if (flags.includes('u')) {
    const fallback = flags.replace('u', '')
    try { new RegExp(source, fallback); return fallback } catch {}
  }
  return null
}

function normalizeCustomPattern(raw) {
  if (typeof raw === 'string') {
    const value = raw.trim()
    if (value === '') return { error: 'empty-pattern' }
    const prefix = value.match(/^(?:re|regex):/i)
    if (prefix) {
      const source = value.slice(prefix[0].length).trim()
      const flags = verifyCustomRegex(source, 'u')
      if (flags === null) return { error: 'unsafe-or-invalid-regex' }
      return { pattern: { type: 'regex', source, flags } }
    }
    if (value.length > AI_TONE_LIMITS.maxPatternLength) return { error: 'pattern-too-long' }
    return { pattern: { type: 'literal', value } }
  }
  if (!isRecord(raw)) return { error: 'invalid-pattern' }
  const type = toText(raw.type).toLowerCase()
  if (type === 'literal' || raw.literal !== undefined) {
    const value = toText(raw.literal ?? raw.value ?? raw.pattern).trim()
    if (value === '') return { error: 'empty-pattern' }
    if (value.length > AI_TONE_LIMITS.maxPatternLength) return { error: 'pattern-too-long' }
    return { pattern: { type: 'literal', value } }
  }
  const rawSource = raw.source ?? (raw.regex === true ? raw.pattern : (typeof raw.regex === 'string' ? raw.regex : raw.pattern))
  const source = toText(rawSource).trim()
  if (source === '') return { error: 'empty-pattern' }
  const flags = verifyCustomRegex(source, toText(raw.flags) || 'u')
  if (flags === null) return { error: 'unsafe-or-invalid-regex' }
  return { pattern: { type: 'regex', source, flags } }
}

/**
 * Normalize and validate author-defined detection rules. Invalid or unsafe
 * patterns are rejected (never evaluated); output is JSON-serializable and can
 * be fed back into the normalizer (e.g. from detector-settings.json).
 */
export function normalizeCustomToneRules(raw) {
  const rules = []
  const rejected = []
  if (!Array.isArray(raw)) return { rules, rejected }
  if (raw.length > AI_TONE_LIMITS.maxCustomRules) {
    rejected.push({ index: -1, reason: 'too-many-custom-rules', limit: AI_TONE_LIMITS.maxCustomRules })
  }
  const usedIds = new Set(RULE_SPECS.map(rule => rule.id))
  const limit = Math.min(raw.length, AI_TONE_LIMITS.maxCustomRules)
  for (let index = 0; index < limit; index += 1) {
    const item = raw[index]
    if (!isRecord(item)) { rejected.push({ index, reason: 'rule-not-object' }); continue }
    const rawId = toText(item.id).trim()
    let id = RULE_ID_RE.test(rawId) ? rawId : `custom-${index + 1}`
    if (usedIds.has(id)) id = `custom-${id}`.slice(0, 48)
    let suffix = 2
    while (usedIds.has(id)) { id = `${id.slice(0, 42)}-${suffix}`; suffix += 1 }
    const rawPatterns = Array.isArray(item.patterns) ? item.patterns : []
    if (rawPatterns.length === 0) { rejected.push({ index, id, reason: 'no-patterns' }); continue }
    if (rawPatterns.length > AI_TONE_LIMITS.maxPatternsPerRule) { rejected.push({ index, id, reason: 'too-many-patterns' }); continue }
    const patterns = []
    for (const rawPattern of rawPatterns) {
      const result = normalizeCustomPattern(rawPattern)
      if (result.error) { rejected.push({ index, id, reason: result.error }); continue }
      patterns.push(result.pattern)
    }
    if (patterns.length === 0) { rejected.push({ index, id, reason: 'no-valid-patterns' }); continue }
    const label = toText(item.label ?? item.title ?? '').trim().slice(0, 60) || `自定义规则 ${id}`
    const suggestion = toText(item.suggestion).trim().slice(0, 200) || '这是自定义检测规则命中的表达，请结合作品语境判断是否需要调整。'
    const category = /^[a-z][a-z0-9_-]{0,30}$/.test(toText(item.category)) ? toText(item.category) : 'custom'
    const severity = toText(item.severity).toLowerCase() === 'medium' ? 'medium' : 'low'
    const threshold = clampInteger(item.threshold, 2, 2, 50)
    usedIds.add(id)
    rules.push({ id, label, patterns, threshold, suggestion, severity, category })
  }
  return { rules, rejected }
}

function compileCustomRegex(pattern) {
  let flags = [...new Set(`${toText(pattern.flags) || 'u'}g`.split(''))].filter(flag => 'gimsu'.includes(flag)).join('')
  if (!flags.includes('g')) flags += 'g'
  try { return new RegExp(pattern.source, flags) } catch {
    if (flags.includes('u')) {
      try { return new RegExp(pattern.source, flags.replace('u', '')) } catch {}
    }
    return null
  }
}

function collectCustomRuleHits(layout, rule) {
  const hits = []
  for (const pattern of rule.patterns) {
    if (pattern.type === 'literal') {
      hits.push(...findLiteralToneHits(layout.text, [pattern.value]))
      continue
    }
    const regex = compileCustomRegex(pattern)
    if (!regex) continue
    regex.lastIndex = 0
    let guard = 0
    let match
    try {
      while ((match = regex.exec(layout.text)) !== null && guard < 200) {
        guard += 1
        if (match[0].length === 0) { regex.lastIndex += 1; continue }
        hits.push({ start: match.index, length: match[0].length, matched: match[0] })
      }
    } catch {
      // A faulty custom regex is ignored rather than breaking detection.
    }
  }
  return normalizeToneHits(hits)
}

function styleSeverityFor(count, threshold) {
  return count >= Math.max(threshold.minCount * 2, threshold.minCount + 2) ? 'medium' : 'low'
}

function collectUnbalancedQuotes(layout) {
  const hits = []
  for (const paragraph of layout.paragraphs) {
    const body = layout.text.slice(paragraph.start, paragraph.end)
    for (const [open, close] of QUOTE_TYPE_PAIRS) {
      const stack = []
      for (let i = 0; i < body.length; i += 1) {
        if (body[i] === open) stack.push(i)
        else if (body[i] === close) {
          if (stack.length > 0) stack.pop()
          else hits.push({ start: paragraph.start + i, length: 1, matched: close, reason: '出现多余的闭合引号，前面没有对应的开引号。' })
        }
      }
      for (const openIndex of stack) hits.push({ start: paragraph.start + openIndex, length: 1, matched: open, reason: '开引号在本段内没有闭合。' })
    }
  }
  return hits
}

function collectDuplicateParagraphs(layout) {
  const groups = new Map()
  for (const paragraph of layout.paragraphs) {
    const raw = layout.text.slice(paragraph.start, paragraph.end)
    const norm = raw.replace(/\s+/gu, '')
    if (toneCharLength(norm) < 20) continue
    if (!groups.has(norm)) groups.set(norm, [])
    groups.get(norm).push({ ...paragraph, raw })
  }
  const hits = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const firstNumber = group[0].number
    group.forEach((paragraph, index) => {
      const length = Math.min(paragraph.raw.length, 24)
      hits.push({
        start: paragraph.start,
        length,
        matched: layout.text.slice(paragraph.start, paragraph.start + length),
        reason: `整段文字与第 ${firstNumber} 段重复（第 ${index + 1} 次出现）。`,
        duplicateCount: group.length,
        adjacent: index > 0 && paragraph.number === group[index - 1].number + 1,
      })
    })
  }
  return hits
}

function collectDanglingParagraphEndings(layout) {
  const hits = []
  for (const paragraph of layout.paragraphs) {
    const raw = layout.text.slice(paragraph.start, paragraph.end)
    if (raw.length === 0) continue
    const last = raw[raw.length - 1]
    if (DANGLING_END_PUNCT.has(last)) {
      const length = Math.min(10, raw.length)
      hits.push({
        start: paragraph.end - length,
        length,
        matched: layout.text.slice(paragraph.end - length, paragraph.end),
        reason: `段落以“${last}”结尾，疑似句子未写完或误断段。`,
      })
      continue
    }
    const conjunction = DANGLING_END_CONJUNCTIONS.find(word => raw.length > word.length && raw.endsWith(word))
    if (conjunction) {
      const length = Math.min(12, raw.length)
      hits.push({
        start: paragraph.end - length,
        length,
        matched: layout.text.slice(paragraph.end - length, paragraph.end),
        reason: `段末停在连接词“${conjunction}”，疑似句子被截断或段落未写完。`,
      })
    }
  }
  return hits
}

function collectTruncatedEnding(layout) {
  if (layout.paragraphs.length === 0 || layout.nonSpaceChars < 80) return []
  const paragraph = layout.paragraphs[layout.paragraphs.length - 1]
  const raw = layout.text.slice(paragraph.start, paragraph.end)
  if (raw.length === 0) return []
  const last = raw[raw.length - 1]
  if (TERMINAL_END_CHARS.has(last) || DANGLING_END_PUNCT.has(last)) return []
  if (DANGLING_END_CONJUNCTIONS.some(word => raw.endsWith(word))) return []
  const length = Math.min(12, raw.length)
  return [{
    start: paragraph.end - length,
    length,
    matched: layout.text.slice(paragraph.end - length, paragraph.end),
    reason: '正文最后一段没有以句末标点或闭合引号结束，疑似被截断。',
  }]
}

function collectRepeatedSentenceGroup(layout) {
  const groups = new Map()
  for (const sentence of layout.sentences) {
    const raw = layout.text.slice(sentence.start, sentence.end)
    const norm = raw.replace(/\s+/gu, '')
    if (toneCharLength(norm) < 8) continue
    if (!groups.has(norm)) groups.set(norm, [])
    groups.get(norm).push({ sentence, raw })
  }
  const candidates = [...groups.values()].filter(group => group.length >= 2)
    .sort((a, b) => b.length - a.length || a[0].sentence.start - b[0].sentence.start)
  if (candidates.length === 0) return []
  const group = candidates[0]
  return group.map(({ sentence, raw }) => ({
    start: sentence.start,
    length: sentence.end - sentence.start,
    matched: raw,
    reason: `同一句话在正文中出现 ${group.length} 次。`,
  }))
}

function paragraphStartKey(body) {
  const norm = body.replace(/\s+/gu, '').replace(/^[“「『‘（(【《]+/u, '')
  return Array.from(norm).slice(0, 6).join('')
}

function collectRepeatedParagraphStartGroup(layout) {
  const groups = new Map()
  for (const paragraph of layout.paragraphs) {
    const raw = layout.text.slice(paragraph.start, paragraph.end)
    const key = paragraphStartKey(raw)
    if (toneCharLength(key) < 4) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ paragraph, raw, norm: raw.replace(/\s+/gu, '') })
  }
  const candidates = [...groups.entries()].map(([key, group]) => ({ key, group }))
    .filter(({ group }) => group.length >= 2 && new Set(group.map(item => item.norm)).size >= 2)
    .sort((a, b) => b.group.length - a.group.length || a.group[0].paragraph.start - b.group[0].paragraph.start)
  if (candidates.length === 0) return []
  const { key, group } = candidates[0]
  return group.map(({ paragraph, raw }) => ({
    start: paragraph.start,
    length: Math.min(raw.length, 12),
    matched: layout.text.slice(paragraph.start, paragraph.start + Math.min(raw.length, 12)),
    reason: `有 ${group.length} 个段落以“${key}”开头。`,
    groupKey: key,
  }))
}

function collectRepeatedSentenceOpeningGroup(layout) {
  const groups = new Map()
  for (const sentence of layout.sentences) {
    const raw = layout.text.slice(sentence.start, sentence.end)
    const norm = raw.replace(/\s+/gu, '').replace(/^[“「『‘（(【《]+/u, '')
    if (toneCharLength(norm) < 10) continue
    const key = Array.from(norm).slice(0, 4).join('')
    if (toneCharLength(key) < 4) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ sentence, raw, norm })
  }
  const candidates = [...groups.entries()].map(([key, group]) => ({ key, group }))
    .filter(({ group }) => group.length >= 2 && new Set(group.map(item => item.norm)).size >= 2)
    .sort((a, b) => b.group.length - a.group.length || a.group[0].sentence.start - b.group[0].sentence.start)
  if (candidates.length === 0) return []
  const { key, group } = candidates[0]
  return group.map(({ sentence, raw }) => ({
    start: sentence.start,
    length: Math.min(raw.length, 16),
    matched: layout.text.slice(sentence.start, sentence.start + Math.min(raw.length, 16)),
    reason: `有 ${group.length} 个句子以“${key}”开头。`,
    groupKey: key,
  }))
}

function collectDialogueSegments(layout) {
  const segments = []
  const text = layout.text
  for (const paragraph of layout.paragraphs) {
    const stack = []
    for (let index = paragraph.start; index < paragraph.end; index += 1) {
      const ch = text[index]
      if (DIALOGUE_QUOTE_PAIRS.has(ch)) { stack.push({ open: ch, index, close: DIALOGUE_QUOTE_PAIRS.get(ch) }); continue }
      const top = stack[stack.length - 1]
      if (!top || ch !== top.close) continue
      stack.pop()
      if (stack.length > 0) continue
      const inner = text.slice(top.index + 1, index)
      const after = text.slice(index + 1, Math.min(paragraph.end, index + 15))
      const before = text.slice(Math.max(paragraph.start, top.index - 15), top.index)
      const tagVerb = /(?:说|道|问|答|喊|叫|笑|叹|喝|开口|回答|解释|补充|低语|嘀咕|吼|嚷|沉声|冷声|轻声|低声|淡淡|缓缓)/
      const taggedAfter = /^[，,]?\s*[^\n。！？]{0,6}?(?:说|道|问|答|喊|叫|笑|叹|喝|开口|回答|解释|补充|低语|嘀咕|吼|嚷|沉声|冷声|轻声|低声|淡淡|缓缓)/.test(after)
      const taggedBefore = /(?:说|道|问|答|喊|叫|笑|叹|喝|开口|回答|解释|补充|低语|嘀咕|吼|嚷|沉声|冷声|轻声|低声|淡淡|缓缓)[^。！？\n]{0,4}[：:]\s*$/.test(before)
      const body = inner.replace(/\s+/gu, '')
      segments.push({
        start: top.index,
        end: index + 1,
        length: index + 1 - top.index,
        matched: text.slice(top.index, index + 1),
        innerLength: toneCharLength(body),
        tagged: taggedAfter || taggedBefore || tagVerb.test(after.slice(0, 4)),
        endsWithPeriod: /。[”」』]?$/.test(inner.trim()),
      })
    }
  }
  return segments
}

function medianNumber(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function toneTidyDialogueFinalize({ hits, count, threshold }) {
  if (count < threshold.minCount) return null
  const lengths = hits.map(hit => hit.innerLength)
  const median = medianNumber(lengths)
  const spread = Math.max(4, median * 0.3)
  const uniformRatio = lengths.filter(length => Math.abs(length - median) <= spread).length / count
  const taggedRatio = hits.filter(hit => hit.tagged).length / count
  const periodRatio = hits.filter(hit => hit.endsWithPeriod).length / count
  if (uniformRatio < 0.88 || !(taggedRatio >= 0.85 || periodRatio >= 0.9)) return null
  return {
    severity: 'low',
    message: `对白共 ${count} 段，长度高度集中在 ${Math.round(median)} 字附近${taggedRatio >= 0.85 ? '，且多数紧跟提示语' : ''}，可能显得过于工整机械（低置信提醒，仅供人工判断）。`,
    threshold: threshold.minCount,
  }
}

function toneIntensifierFinalize({ layout, count, threshold }) {
  const density = layout.nonSpaceChars > 0 ? round2((count / layout.nonSpaceChars) * 1000) : 0
  if (count < threshold.minCount || density < threshold.minDensity) return null
  return {
    severity: count >= threshold.minCount * 2 && density >= threshold.minDensity * 2 ? 'medium' : 'low',
    message: `程度副词/修饰词共出现 ${count} 次（约 ${density} 次/千字），达到“至少 ${threshold.minCount} 次且至少 ${threshold.minDensity} 次/千字”的聚集阈值，可能显得修饰过度。`,
    threshold: threshold.minCount,
  }
}

const RULE_SPECS = [
  {
    id: 'meta-writing-instruction',
    category: 'meta',
    title: '正文混入写作提示或模型元说明',
    kind: 'hard_error',
    severity: 'blocker',
    suggestion: '删除所有写作说明、skill 声明、模型口吻和“以下是正文”之类的过程文字，只保留小说正文。',
    threshold: null,
    collect: layout => findRegexToneHits(layout.text, TONE_META_PATTERNS),
    reason: '命中模型元说明或写作提示，不属于小说正文。',
    message: (count, threshold, hits) => `正文中出现 ${count} 处写作提示或模型元说明（如“${previewText(hits[0]?.matched || '', 16)}”），属于明确不应进入正文的过程文字。`,
  },
  {
    id: 'unclosed-quote',
    category: 'format',
    title: '引号未闭合或多余',
    kind: 'hard_error',
    severity: 'high',
    suggestion: '逐处核对引号：补上缺失的闭合引号，删除多余的闭合引号；如需跨段引用，请统一体例。',
    threshold: null,
    collect: collectUnbalancedQuotes,
    finalize: ({ layout, hits, count }) => {
      const globalUnbalanced = QUOTE_TYPE_PAIRS.some(([open, close]) => {
        const opens = layout.text.split(open).length - 1
        const closes = layout.text.split(close).length - 1
        return opens !== closes
      })
      return {
        severity: globalUnbalanced ? 'high' : 'medium',
        message: `发现 ${count} 处引号开合不配对${globalUnbalanced ? '，全文引号总数不平衡，疑似漏写或错用引号' : '（全文引号总数平衡，可能存在跨段引号或段内未闭合）'}。`,
      }
    },
  },
  {
    id: 'replacement-garbled',
    category: 'format',
    title: '疑似乱码或替换字符',
    kind: 'hard_error',
    severity: 'high',
    suggestion: '检查该处原始文本的编码与复制来源，替换为正确的汉字；不要带着替换字符（）或乱码发布。',
    threshold: null,
    collect: layout => findRegexToneHits(layout.text, TONE_GARBLED_PATTERNS),
    reason: '命中替换字符（）或典型编码乱码序列。',
    message: count => `发现 ${count} 处疑似乱码或替换字符（如 、锟斤拷等），属于明确的文本损坏。`,
  },
  {
    id: 'dangling-paragraph-ending',
    category: 'format',
    title: '段末悬空标点或连接词',
    kind: 'hard_error',
    severity: 'medium',
    suggestion: '检查段尾：补全被截断的句子，或把悬空的逗号/顿号/连接词改为句末标点并与下一段合并。',
    threshold: null,
    collect: collectDanglingParagraphEndings,
    message: count => `有 ${count} 个段落以逗号、顿号等标点或悬空连接词结尾，疑似句子被截断或误分段。`,
  },
  {
    id: 'duplicate-paragraph',
    category: 'format',
    title: '整段文字重复',
    kind: 'hard_error',
    severity: 'medium',
    suggestion: '确认是否为误复制；除非是有意的复沓结构，否则删除重复段落，只保留一处。',
    threshold: { default: 2, min: 2, max: 2 },
    collect: collectDuplicateParagraphs,
    finalize: ({ hits, count }) => {
      if (count < 2) return null
      const strong = hits.some(hit => hit.adjacent || hit.duplicateCount >= 3)
      return {
        severity: strong ? 'high' : 'medium',
        message: `有 ${count} 个段落整段重复（每段超过 20 字）${strong ? '，其中存在相邻重复或三次以上重复' : ''}，可能是复制粘贴或生成残留。`,
        threshold: 2,
      }
    },
  },
  {
    id: 'truncated-ending',
    category: 'format',
    title: '正文结尾疑似截断',
    kind: 'hard_error',
    severity: 'medium',
    suggestion: '确认正文是否完整：最后一段应以句末标点或闭合引号收束；若为节选，请忽略本提示。',
    threshold: null,
    collect: collectTruncatedEnding,
    message: () => '正文最后一段没有以句末标点或闭合引号结束，疑似在句子中间被截断。',
  },
  {
    id: 'placeholder-leak',
    category: 'degeneration',
    title: '占位符或省略标记泄漏',
    kind: 'hard_error',
    severity: 'high',
    suggestion: '把“（此处省略）/TODO/待补充”等占位文字替换成真正的正文；若整段尚未写完，先补完再验收。',
    threshold: null,
    collect: layout => collectNarrationRegexToneHits(layout, TONE_DEGENERATION_PLACEHOLDER_PATTERNS),
    reason: '正文旁白出现占位符或省略标记，不是完整成稿。',
    message: count => `正文旁白出现 ${count} 处占位符或省略标记（如“（此处省略）”“TODO”“待补充”），属于未完成内容。`,
  },
  {
    id: 'model-refusal-leak',
    category: 'meta',
    title: '模型拒绝语或英文开场残留',
    kind: 'hard_error',
    severity: 'high',
    suggestion: '删除段首的“Sure, here is…”“As an AI…”等助手式开场或拒绝语；让章节直接从场景、动作或对白开始。',
    threshold: null,
    collect: layout => findRegexToneHits(layout.text, TONE_DEGENERATION_REFUSAL_PATTERNS),
    reason: '段首命中英文助手式开场或拒绝语。',
    message: count => `正文有 ${count} 处段首残留英文助手式开场或拒绝语（如“Sure...”“As an AI...”），不属于小说正文。`,
  },
  {
    id: 'markdown-bold-residue',
    category: 'format',
    title: 'Markdown 粗体标记残留',
    kind: 'hard_error',
    severity: 'medium',
    suggestion: '去掉正文里的成对星号（**…**），成稿应为纯文本；若这是作者有意保留的 Markdown 排式，可在检测设置中禁用本规则。',
    threshold: null,
    collect: layout => findRegexToneHits(layout.text, TONE_DEGENERATION_MARKDOWN_PATTERNS),
    reason: '正文出现成对的 Markdown 粗体星号。',
    message: count => `正文有 ${count} 处 Markdown 粗体标记（**…**）残留，疑似模型格式没有清理干净。`,
  },
  {
    id: 'engineering-meta-leak',
    category: 'degeneration',
    title: '写作工程词泄漏到正文',
    kind: 'hard_error',
    severity: 'medium',
    suggestion: '把“细纲/卷纲/章首钩子/字数目标”等写作流水线术语改成角色当下能感知的场景表达；若角色在故事内确实讨论创作，请把该词加入规则例外。',
    threshold: null,
    collect: layout => collectNarrationRegexToneHits(layout, TONE_DEGENERATION_ENGINEERING_PATTERNS),
    reason: '正文旁白出现写作工程术语。',
    message: count => `正文旁白出现 ${count} 处写作工程词（如“细纲”“卷纲”“字数目标”），疑似把提纲或任务信息漏进成稿。`,
  },
  {
    id: 'cliche-lexicon',
    category: 'diction',
    title: '高频套话与陈词表达',
    kind: 'style_signal',
    severity: 'low',
        suggestion: '把套话换成具体的动作、物件、感官细节或只属于这个角色的说法；保留少数真正服务语境的即可。',
    threshold: { default: 4, min: 2, max: 40 },
    collect: layout => findLiteralToneHits(layout.text, TONE_CLICHE_PHRASES),
    finalize: ({ count, threshold, hits }) => {
      if (count < threshold.minCount) return null
      const distinct = [...new Set(hits.map(hit => hit.matched))]
      return {
        severity: styleSeverityFor(count, threshold),
        message: `检测到套话/陈词表达共 ${count} 次（阈值 ${threshold.minCount} 次），涉及 ${distinct.length} 种，如“${distinct.slice(0, 5).join('”“')}”。这是风格线索，不是 AI 判定。`,
        threshold: threshold.minCount,
      }
    },
  },
  {
    id: 'intensifier-cluster',
    category: 'diction',
    title: '程度副词与修饰词聚集',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '删去可省的“非常、仿佛、似乎、微微、缓缓”等修饰，让动词和名词承担力度。',
    threshold: { default: 8, min: 4, max: 100, densityDefault: 15, densityMin: 5, densityMax: 80 },
    collect: layout => findLiteralToneHits(layout.text, TONE_INTENSIFIER_PHRASES),
    finalize: toneIntensifierFinalize,
  },
  {
    id: 'body-reaction-emotion',
    category: 'emotion',
    title: '用身体反应套语写情绪',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '少用“心头一紧/呼吸一滞/瞳孔骤缩”这类身体反应套语；改写为具体动作、选择、停顿或对白，让情绪从情境里长出来。',
    threshold: { default: 3, min: 2, max: 30 },
    collect: layout => findLiteralToneHits(layout.text, TONE_BODY_REACTION_PHRASES),
    finalize: ({ count, threshold, hits }) => {
      if (count < threshold.minCount) return null
      const distinct = [...new Set(hits.map(hit => hit.matched))]
      return {
        severity: styleSeverityFor(count, threshold),
        message: `用身体反应写情绪的表达共出现 ${count} 次（阈值 ${threshold.minCount} 次），如“${distinct.slice(0, 5).join('”“')}”；可能显得模式化。`,
        threshold: threshold.minCount,
      }
    },
  },
  {
    id: 'summary-elevation',
    category: 'ending',
    title: '总结升华句',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '把“这一刻他终于明白/或许这就是……”式总结还给场景：删掉点题句，或改成一个具体动作、物件或留白。',
    threshold: { default: 2, min: 2, max: 10 },
    collect: layout => findRegexToneHits(layout.text, TONE_SUMMARY_PATTERNS),
    finalize: ({ count, threshold }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `检测到“总结/升华”式句子 ${count} 处（阈值 ${threshold.minCount} 处），可能替读者把意义说尽；请结合作品语气判断。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'mechanical-contrast',
    category: 'syntax',
    title: '机械化转折句式',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '“不是……而是……/并非……而是……”连续出现会显得像模板；可直接陈述，或换用更自然的口语与动作转折。',
    threshold: { default: 3, min: 2, max: 20 },
    collect: layout => findRegexToneHits(layout.text, TONE_CONTRAST_PATTERNS),
    finalize: ({ count, threshold }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `“不是……而是……”等对比转折句式出现 ${count} 次（阈值 ${threshold.minCount} 次），可能形成模板化节奏。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'mechanical-parallelism',
    category: 'syntax',
    title: '机械化排比句式',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '“一边……一边……/既……又……/有的……有的……”不必反复成对出现；保留最有必要的一处排比，其余改成具体动作。',
    threshold: { default: 3, min: 2, max: 20 },
    collect: layout => findRegexToneHits(layout.text, TONE_PARALLEL_PATTERNS),
    finalize: ({ count, threshold }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `“一边……一边……/既……又……”等整齐排比句式出现 ${count} 次（阈值 ${threshold.minCount} 次），可能显得工整机械。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'formulaic-transition',
    category: 'structure',
    title: '公式化段落过渡',
    kind: 'style_signal',
    severity: 'low',
        suggestion: '减少“与此同时/另一边/画面一转”等标签式过渡；用角色动作、时间线或场景内细节完成切换。',
    threshold: { default: 3, min: 2, max: 20 },
    collect: layout => {
      const hits = []
      for (const paragraph of layout.paragraphs) {
        const body = layout.text.slice(paragraph.start, paragraph.end).replace(/^[“「『‘（(]+/u, '')
        const prefix = TONE_TRANSITION_PREFIXES.find(item => body.startsWith(item))
        if (prefix) hits.push({ start: paragraph.start, length: Math.min(paragraph.end - paragraph.start, 12), matched: layout.text.slice(paragraph.start, paragraph.start + Math.min(paragraph.end - paragraph.start, 12)), reason: `段首使用公式化过渡“${prefix}”。` })
      }
      return hits
    },
    finalize: ({ count, threshold }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `有 ${count} 个段落以“与此同时/另一边/画面一转”等公式化过渡开头（阈值 ${threshold.minCount} 个）。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'repeated-sentence',
    category: 'repetition',
    title: '整句重复',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '确认是否为有意复沓；若不是，保留一次并改写其余重复句，避免同一句在多处原样出现。',
    threshold: { default: 3, min: 2, max: 20 },
    collect: collectRepeatedSentenceGroup,
    finalize: ({ count, threshold, hits }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `同一句话在正文中原样重复 ${count} 次（阈值 ${threshold.minCount} 次）：“${previewText(hits[0]?.matched || '', 20)}”。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'repeated-sentence-opening',
    category: 'repetition',
    title: '句首结构重复',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '连续多句用同一开头会形成机械节奏；可调整主语、语序或直接合并句子。',
    threshold: { default: 5, min: 3, max: 30 },
    collect: collectRepeatedSentenceOpeningGroup,
    finalize: ({ count, threshold, hits }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `有 ${count} 个句子以同样的“${previewText(hits[0]?.groupKey || '', 8)}”开头（阈值 ${threshold.minCount} 个），可能造成句式重复。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'repeated-paragraph-start',
    category: 'repetition',
    title: '段首重复',
    kind: 'style_signal',
    severity: 'low',
    suggestion: '检查是否连续多段用同一起笔方式；可换用动作、对白或环境细节开场。',
    threshold: { default: 3, min: 2, max: 20 },
    collect: collectRepeatedParagraphStartGroup,
    finalize: ({ count, threshold, hits }) => (count < threshold.minCount ? null : {
      severity: styleSeverityFor(count, threshold),
      message: `有 ${count} 个段落以“${previewText(hits[0]?.groupKey || '', 8)}”开头（阈值 ${threshold.minCount} 个），段首起笔方式重复。`,
      threshold: threshold.minCount,
    }),
  },
  {
    id: 'tidy-dialogue',
    category: 'dialogue',
    title: '对白过于工整（低置信提醒）',
    kind: 'advisory',
    severity: 'low',
        suggestion: '这只是低置信线索：可让角色对白长短错落，偶尔打断、答非所问或用动作代替提示语；若此处正是刻意整饬的风格，请保留。',
    threshold: { default: 6, min: 4, max: 40 },
    collect: collectDialogueSegments,
    finalize: toneTidyDialogueFinalize,
  },
]

const RULE_BY_ID = new Map(RULE_SPECS.map(rule => [rule.id, rule]))
const BUILTIN_RULE_IDS = RULE_SPECS.map(rule => rule.id)

/**
 * Transparent genre presets. They ONLY nudge style-signal thresholds; hard
 * errors are never relaxed, and no genre turns a trope into a hard rule.
 */
export const GENRE_PROFILES = Object.freeze({
  '古言': { key: '古言', description: '古代言情/古装', thresholds: { 'cliche-lexicon': 5, 'body-reaction-emotion': 4, 'summary-elevation': 3, 'tidy-dialogue': 8, 'mechanical-contrast': 4 } },
  '现言': { key: '现言', description: '现代言情', thresholds: { 'cliche-lexicon': 4, 'body-reaction-emotion': 4, 'tidy-dialogue': 6 } },
  '玄幻': { key: '玄幻', description: '玄幻/升级流', thresholds: { 'cliche-lexicon': 5, 'body-reaction-emotion': 5, 'mechanical-contrast': 4, 'repeated-sentence-opening': 6 } },
  '仙侠': { key: '仙侠', description: '仙侠/修真', thresholds: { 'cliche-lexicon': 6, 'body-reaction-emotion': 4, 'summary-elevation': 3, 'mechanical-contrast': 4, 'formulaic-transition': 4 } },
  '悬疑': { key: '悬疑', description: '悬疑/推理/惊悚', thresholds: { 'cliche-lexicon': 4, 'body-reaction-emotion': 4, 'summary-elevation': 4, 'tidy-dialogue': 6 } },
  '都市': { key: '都市', description: '都市/职场', thresholds: { 'cliche-lexicon': 4, 'tidy-dialogue': 6 } },
  '科幻': { key: '科幻', description: '科幻', thresholds: { 'cliche-lexicon': 4, 'body-reaction-emotion': 4, 'summary-elevation': 3, 'tidy-dialogue': 8 } },
  '历史': { key: '历史', description: '历史/架空历史', thresholds: { 'cliche-lexicon': 6, 'summary-elevation': 3, 'tidy-dialogue': 8 } },
})

const GENRE_PROFILE_KEYS = Object.keys(GENRE_PROFILES).sort((a, b) => b.length - a.length)
const GENRE_ALIASES = Object.freeze({
  '古代言情': '古言', '古装': '古言', '现代言情': '现言', '言情': '现言', '推理': '悬疑', '惊悚': '悬疑',
  '修真': '仙侠', '修仙': '仙侠', '都市言情': '都市', '科幻末世': '科幻', '历史架空': '历史',
})

function resolveGenreProfile(genre) {
  const normalized = toText(genre).trim().replace(/\s+/gu, '')
  if (normalized === '') return null
  if (GENRE_PROFILES[normalized]) return GENRE_PROFILES[normalized]
  if (GENRE_ALIASES[normalized]) return GENRE_PROFILES[GENRE_ALIASES[normalized]]
  for (const key of GENRE_PROFILE_KEYS) if (normalized.includes(key)) return GENRE_PROFILES[key]
  for (const [alias, key] of Object.entries(GENRE_ALIASES)) if (normalized.includes(alias)) return GENRE_PROFILES[key]
  return null
}

function resolveRuleThreshold(rule, raw) {
  const spec = rule.threshold
  if (!spec) return { minCount: 1 }
  const source = isRecord(raw) ? raw : { minCount: raw }
  const minCount = clampInteger(source.minCount, spec.default, spec.min, spec.max)
  const out = { minCount }
  if (spec.densityDefault !== undefined) {
    const density = Math.min(spec.densityMax, Math.max(spec.densityMin, toFiniteNumber(source.minDensity, spec.densityDefault)))
    out.minDensity = round2(density)
  }
  return out
}

/** Normalize detector options shared by detectAiTone and saved project settings. */
export function normalizeDetectorOptions(options = {}) {
  const source = isRecord(options) ? options : {}
  const warnings = []
  const genre = toText(source.genre).trim().slice(0, 40)
  const genreProfile = resolveGenreProfile(genre)
  const { rules: customRules, rejected: rejectedCustomRules } = normalizeCustomToneRules(source.customRules)
  const allIds = new Set([...BUILTIN_RULE_IDS, ...AI_TONE_TIER_RULE_IDS, ...customRules.map(rule => rule.id)])
  const thresholds = {}
  if (isRecord(source.thresholds)) {
    const entries = Object.entries(source.thresholds)
    if (entries.length > AI_TONE_LIMITS.maxThresholdEntries) warnings.push(`阈值条目超过 ${AI_TONE_LIMITS.maxThresholdEntries} 条，只采用前 ${AI_TONE_LIMITS.maxThresholdEntries} 条。`)
    for (const [rawKey, rawValue] of entries.slice(0, AI_TONE_LIMITS.maxThresholdEntries)) {
      const id = toText(rawKey).trim()
      if (!allIds.has(id)) { warnings.push(`未知规则阈值已忽略：${id || '(空)'}`); continue }
      if (isRecord(rawValue)) {
        const next = {}
        if (rawValue.minCount !== undefined) {
          const value = toFiniteNumber(rawValue.minCount, NaN)
          if (Number.isFinite(value)) next.minCount = value
        }
        if (rawValue.minDensity !== undefined) {
          const value = toFiniteNumber(rawValue.minDensity, NaN)
          if (Number.isFinite(value)) next.minDensity = value
        }
        if (Object.keys(next).length > 0) thresholds[id] = next
      } else {
        const value = toFiniteNumber(rawValue, NaN)
        if (Number.isFinite(value)) thresholds[id] = value
      }
    }
  }
  if (genreProfile) {
    for (const [id, value] of Object.entries(genreProfile.thresholds)) {
      if (!allIds.has(id)) continue
      if (thresholds[id] === undefined) thresholds[id] = value
    }
  }
  const disabledRules = []
  if (Array.isArray(source.disabledRules)) {
    if (source.disabledRules.length > AI_TONE_LIMITS.maxDisabledRules) warnings.push(`禁用规则超过 ${AI_TONE_LIMITS.maxDisabledRules} 条，只采用前 ${AI_TONE_LIMITS.maxDisabledRules} 条。`)
    for (const item of source.disabledRules.slice(0, AI_TONE_LIMITS.maxDisabledRules)) {
      const id = toText(item).trim()
      if (!id) continue
      if (!allIds.has(id)) { warnings.push(`未知规则已忽略：${id}`); continue }
      if (!disabledRules.includes(id)) disabledRules.push(id)
    }
  }
  const effectiveThresholds = {}
  for (const rule of RULE_SPECS) {
    if (rule.threshold) effectiveThresholds[rule.id] = resolveRuleThreshold(rule, thresholds[rule.id])
  }
  for (const customRule of customRules) {
    effectiveThresholds[customRule.id] = resolveRuleThreshold({ threshold: { default: customRule.threshold, min: 2, max: 50 } }, thresholds[customRule.id])
  }
  return {
    genre,
    profileKey: genreProfile ? genreProfile.key : '',
    thresholds,
    effectiveThresholds,
    disabledRules,
    exceptions: normalizeToneExceptions(source.exceptions),
    whitelist: normalizeToneWhitelist(source.whitelist),
    customRules,
    rejectedCustomRules,
    warnings,
  }
}

function evaluateToneRule(rule, layout, config) {
  let hits
  try { hits = normalizeToneHits(rule.collect(layout) || []) } catch { return null }
  hits = hits.filter(hit => !isToneHitExcepted(rule.id, hit, config.exceptions))
  // The author's literal whitelist exempts style findings only. Hard errors
  // (meta text, truncation, placeholders, format corruption) are never hidden.
  if (rule.kind !== 'hard_error') {
    hits = hits.filter(hit => !isToneHitWhitelisted(rule.id, hit, config.whitelistSpans))
  }
  if (hits.length === 0) return null
  const threshold = rule.kind === 'hard_error' && rule.threshold
    ? { minCount: rule.threshold.default, ...(rule.threshold.densityDefault !== undefined ? { minDensity: rule.threshold.densityDefault } : {}) }
    : resolveRuleThreshold(rule, config.thresholds[rule.id])
  const count = hits.length
  let result
  if (rule.finalize) {
    try { result = rule.finalize({ layout, rule, hits, count, threshold, config }) } catch { result = null }
    if (!result) return null
  } else {
    if (rule.threshold && count < threshold.minCount) return null
    result = {}
  }
  const severity = result.severity || rule.severity
  const message = result.message || rule.message(count, threshold, hits)
  const thresholdValue = result.threshold ?? (rule.threshold ? threshold.minCount : 1)
  const reason = result.reason || rule.reason || '命中检测规则。'
  const locations = hits.slice(0, 50).map(hit => makeToneLocation(layout, hit, hit.reason || (typeof reason === 'function' ? reason(hit) : reason)))
  return {
    ruleId: rule.id,
    category: rule.category,
    title: rule.title,
    severity,
    kind: rule.kind,
    message,
    suggestion: rule.suggestion,
    count,
    threshold: thresholdValue,
    locations,
  }
}

function customRuleAsSpec(rule) {
  return {
    id: rule.id,
    category: rule.category,
    title: rule.label,
    kind: 'style_signal',
    severity: rule.severity,
    suggestion: rule.suggestion,
    threshold: { default: rule.threshold, min: 2, max: 50 },
    collect: layout => collectCustomRuleHits(layout, rule),
    reason: '命中自定义检测规则。',
    message: (count, threshold) => `自定义规则“${rule.label}”命中 ${count} 次（阈值 ${threshold.minCount} 次）。`,
  }
}

/**
 * Local deterministic "AI-tone / polish" scan. Never calls a model and never
 * estimates authorship; style findings are thresholded hints only.
 *
 * options:
 *   genre?: string
 *   thresholds?: { [ruleId]: number | { minCount?: number, minDensity?: number } }
 *       (number = minimum hit count; minDensity is hits per 1000 non-space chars)
 *   disabledRules?: string[]
 *   exceptions?: [{ ruleId?: string, phrases: string[] }]
 *   customRules?: [{ id?, label?, patterns: (string|object)[], threshold?, suggestion?, severity?, category? }]
 *       Plain string patterns are literal; prefix "re:"/"regex:" or pass
 *       { type:'regex', source, flags } for a statically screened regex.
 */
import { runRenweiDeai } from './renwei-adapter.js'

export function detectAiTone(text, options = {}) {
  const input = toText(text)
  const config = normalizeDetectorOptions(options)
  const layout = buildToneLayout(input)
  const whitelistOccurrences = collectWhitelistOccurrences(input, config.whitelist || [])
  config.whitelistSpans = whitelistOccurrences.spans
  const findings = []
  if (layout.paragraphs.length > 0) {
    for (const rule of RULE_SPECS) {
      if (config.disabledRules.includes(rule.id)) continue
      const finding = evaluateToneRule(rule, layout, config)
      if (finding) findings.push(finding)
    }
    for (const customRule of config.customRules) {
      if (config.disabledRules.includes(customRule.id)) continue
      const finding = evaluateToneRule(customRuleAsSpec(customRule), layout, config)
      if (finding) findings.push(finding)
    }
  }
  findings.sort((a, b) => (TONE_SEVERITY_RANK[b.severity] - TONE_SEVERITY_RANK[a.severity])
    || ((a.locations[0]?.index ?? 0) - (b.locations[0]?.index ?? 0))
    || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0))
  const tierResult = evaluateToneTiers(layout, config)
  const hardErrorCount = findings.filter(finding => finding.kind === 'hard_error').length
  const styleFindingCount = findings.length - hardErrorCount
  let highestSeverity = 'none'
  for (const finding of findings) {
    if (highestSeverity === 'none' || TONE_SEVERITY_RANK[finding.severity] > TONE_SEVERITY_RANK[highestSeverity]) highestSeverity = finding.severity
  }
  // Direct adaptation of Renwei's local rule engine (fixed upstream commit,
  // MIT). Per the project's adoption boundary, hits are supplementary evidence
  // only: low hits never become an AI-tone verdict, and upstream index/grade are
  // intentionally not read. They are kept out of the gate's findings/score.
  let renwei = null
  try {
    const upstream = runRenweiDeai(input, { genre: config.genre || '' })
    if (upstream.available) {
      const renweiFindings = []
      for (const hit of upstream.findings || []) {
        const excess = Number(hit?.raw?.rule?.excess || 0)
        if (!(excess > 0)) continue
        const offset = Number.isFinite(hit.offset) ? Math.max(0, hit.offset) : null
        const paragraph = offset === null ? 1 : input.slice(0, offset).split(/\r\n?|\n/u).length
        renweiFindings.push({
          ruleId: `renwei:${hit.ruleId}`, category: hit.scope === 'dialogue' ? '对白' : '上游规则',
          title: hit.title || hit.ruleId, severity: 'low', kind: 'advisory',
          message: `上游规则命中${hit.raw?.rule?.excess !== undefined ? `（超出允许量 ${hit.raw.rule.excess}）` : ''}；仅作局部线索，不等于 AI 生成结论。`,
          suggestion: hit.suggestion || '', count: Number(hit.count) || 1, threshold: Number(hit.raw?.rule?.allowed ?? 0) + 1,
          locations: [{ paragraph, index: offset ?? 0, length: String(hit.quote || '').length, quote: String(hit.quote || ''), reason: 'Renwei 固定版本规则命中（excess > 0）' }],
        })
      }
      renwei = {
        available: true, source: 'MAXCUK/renwei@476dc23138bee549df2fac3f76484552b59a8e57',
        rulesVersion: upstream.rulesVersion ?? null,
        findings: renweiFindings.slice(0, 40), omitted: Math.max(0, renweiFindings.length - 40),
        rawCounts: upstream.rawCounts, notes: upstream.notes || [],
      }
    } else {
      renwei = { available: false, findings: [], notes: upstream.notes || [] }
    }
  } catch (error) {
    renwei = { available: false, findings: [], notes: [`上游规则适配层不可用：${error instanceof Error ? error.message : String(error)}`] }
  }
  return {
    formatVersion: 1,
    method: AI_TONE_METHOD,
    chars: toneCharLength(input),
    summary: { totalFindings: findings.length, hardErrorCount, styleFindingCount, highestSeverity },
    whitelist: {
      entries: (config.whitelist || []).length,
      matchedEntries: whitelistOccurrences.matchedEntries,
      spans: whitelistOccurrences.spans.length,
      scope: 'style_findings_only',
    },
    findings,
    tiers: {
      formatVersion: 1,
      rulesVersion: AI_TONE_TIER_RULESET.version,
      rulesSource: AI_TONE_TIER_RULES_SOURCE,
      tierDefinitions: AI_TONE_TIER_RULESET.tiers,
      T1: tierResult.T1,
      T2: tierResult.T2,
      T3: tierResult.T3,
      summary: {
        T1: tierResult.T1.length,
        T2: tierResult.T2.length,
        T3: tierResult.T3.length,
        total: tierResult.T1.length + tierResult.T2.length + tierResult.T3.length,
      },
      notes: AI_TONE_TIER_RULESET.notes,
      disclaimer: AI_TONE_TIER_DISCLAIMER,
    },
    renwei,
    rulesUsed: [...new Set(findings.map(finding => finding.ruleId))].sort(),
    disclaimer: AI_TONE_DISCLAIMER,
  }
}

/**
 * Objective hard errors that are strong enough for a review/quality gate
 * (kind === 'hard_error' and severity blocker/high). Style findings are never
 * returned here.
 */
export function extractHardErrorFindings(detection) {
  const findings = Array.isArray(detection?.findings) ? detection.findings : []
  return findings.filter(finding => finding && finding.kind === 'hard_error' && (finding.severity === 'blocker' || finding.severity === 'high'))
}
