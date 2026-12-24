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
 *   buildRelationshipGraph(characters)
 *   buildTimelineView(timeline)
 *   buildForeshadowBoard(foreshadowing, warnings?, options?)
 *   buildProgressView(project, outline, memory, options?)
 *   buildDashboard(project, outline, memory, characters, options?)
 */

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
    median: count ? round2(quantile(sorted, 0.5)) : 0,
    p50: count ? round2(quantile(sorted, 0.5)) : 0,
    mean: count ? round2(total / count) : 0,
    max: count ? sorted[count - 1] : 0,
    p25: count ? round2(quantile(sorted, 0.25)) : 0,
    p75: count ? round2(quantile(sorted, 0.75)) : 0,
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

function countDialogue(chars) {
  const stack = []
  let charsInside = 0
  let segments = 0
  for (const ch of chars) {
    const expectedCloser = QUOTE_PAIRS.get(ch)
    if (expectedCloser) {
      stack.push(expectedCloser)
      continue
    }
    if (stack.length > 0 && ch === stack[stack.length - 1]) {
      stack.pop()
      segments += 1
      continue
    }
    if (stack.length > 0 && !WHITESPACE_RE.test(ch)) charsInside += 1
  }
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
  const sentenceStats = lengthStats(sentenceLengths, { p90: sentenceLengths.length ? round2(quantile([...sentenceLengths].sort((a, b) => a - b), 0.9)) : 0 })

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
    sentenceLengthP90: sentenceStats.p90,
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
