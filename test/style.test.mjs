import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { LibraryError } from '../core.js'
import { createProject, saveCharacter } from '../project-store.js'
import { acceptChapterDraft, saveChapterDraft, saveChapterPlan } from '../project-outline.js'
import {
  GENRE_PROFILES,
  analyzeText,
  detectAiTone,
  extractHardErrorFindings,
  isSafeToneRegexSource,
  normalizeCustomToneRules,
} from '../analytics-core.js'
import {
  GLOBAL_STYLE_PREFERENCES_REL,
  STYLE_DETECTOR_SETTINGS_REL,
  STYLE_PREFERENCES_REL,
  STYLE_PROFILE_REL,
  analyzeAuthorEditPreferences,
  checkStyleDrift,
  collectStyleSamples,
  confirmAuthorPreference,
  describeVoiceProfile,
  generateStyleProfile,
  getDetectorSettings,
  getStyleProfile,
  hashStyleText,
  listAuthorPreferences,
  saveDetectorSettings,
  setAuthorPreferenceStatus,
  undoAuthorPreference,
  updateAuthorPreference,
  updateStyleProfileSubjective,
  voiceCompleteness,
} from '../style-core.js'

// ---------------------------------------------------------------------------
// Helpers (all prose below is original synthetic text written for these tests)

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-style-test-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function fileExists(pathValue) {
  try { await stat(pathValue); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

function assertLocationsPointIntoText(text, finding) {
  assert.ok(Array.isArray(finding.locations) && finding.locations.length > 0, `${finding.ruleId} has locations`)
  for (const location of finding.locations) {
    assert.ok(Number.isInteger(location.paragraph) && location.paragraph >= 1, 'paragraph is 1-based')
    assert.ok(Number.isInteger(location.index) && location.index >= 0, 'index is a 0-based offset')
    assert.ok(Number.isInteger(location.length) && location.length > 0, 'length is positive')
    assert.equal(text.slice(location.index, location.index + location.length), location.quote, `quote slice matches for ${finding.ruleId}`)
    assert.equal(location.quote.length, location.length)
    if (location.sentence !== undefined) assert.ok(Number.isInteger(location.sentence) && location.sentence >= 1, 'sentence is 1-based')
    assert.equal(typeof location.reason, 'string')
    assert.ok(location.reason.length > 0, 'location has a reason')
  }
}

function findingFor(detection, ruleId) {
  return detection.findings.find(finding => finding.ruleId === ruleId)
}

async function makeProject(dir, options = {}) {
  const project = await createProject(dir, {
    name: options.name || '文风测试',
    title: options.title || '文风测试',
    genre: options.genre === undefined ? '古言' : options.genre,
  })
  await saveChapterPlan(dir, project.id, { title: '雨夜', planned_words: 3000, goal: '测试章节目标' })
  return project
}

async function acceptText(dir, projectId, chapter, content) {
  await saveChapterDraft(dir, projectId, { chapter, content })
  const accepted = await acceptChapterDraft(dir, projectId, { chapter, content, confirmed: true })
  return accepted.version
}

const CLEAN_TEXT = '巷口的灯亮了一次。\n老周把铜壶放回炉边，腾出手来添炭。'
const CLICHE_TEXT = [
  '他的眼中闪过一丝惊讶，嘴角勾起一抹笑意。',
  '门外又有人眼中闪过一丝警惕。',
  '她嘴角勾起一抹苦笑。',
  '风停了，他嘴角勾起一抹冷笑。',
].join('\n')

// ---------------------------------------------------------------------------
// A. Local deterministic AI-tone detection

test('detectAiTone returns the stable empty structure for clean text and never reports single word hits', () => {
  const result = detectAiTone(CLEAN_TEXT)
  assert.equal(result.formatVersion, 1)
  assert.equal(result.method, 'local-deterministic-v1')
  assert.equal(result.chars, Array.from(CLEAN_TEXT).length)
  assert.deepEqual(result.findings, [])
  assert.deepEqual(result.rulesUsed, [])
  assert.deepEqual(result.summary, { totalFindings: 0, hardErrorCount: 0, styleFindingCount: 0, highestSeverity: 'none' })
  assert.equal(typeof result.disclaimer, 'string')
  assert.ok(result.disclaimer.includes('不'))

  // One cliché phrase and one intensifier are NOT enough to call anything "AI tone".
  const single = detectAiTone('她微微一笑，转身走进雨里。')
  assert.deepEqual(single.findings, [])
  assert.equal(single.summary.highestSeverity, 'none')
  assert.deepEqual(extractHardErrorFindings(single), [])
  assert.deepEqual(detectAiTone('').findings, [])
})

test('detectAiTone reports cliché clusters only above threshold with accurate locations for every repeated hit', () => {
  const result = detectAiTone(CLICHE_TEXT)
  const finding = findingFor(result, 'cliche-lexicon')
  assert.ok(finding, 'cliche cluster should fire')
  assert.equal(finding.kind, 'style_signal')
  assert.equal(finding.category, 'diction')
  assert.equal(finding.count, 5)
  assert.equal(finding.threshold, 4)
  assert.equal(finding.severity, 'low')
  assert.ok(['low', 'medium'].includes(finding.severity))
  assert.equal(finding.locations.length, 5)
  assertLocationsPointIntoText(CLICHE_TEXT, finding)
  assert.deepEqual(finding.locations.map(location => location.paragraph), [1, 1, 2, 3, 4])
  assert.deepEqual(finding.locations.map(location => location.sentence), [1, 1, 1, 1, 1])
  const quotes = finding.locations.map(location => `${location.index}:${location.quote}`)
  assert.ok(quotes.includes('2:眼中闪过一丝'))
  assert.ok(quotes.includes('11:嘴角勾起一抹'))
  assert.equal(new Set(finding.locations.map(location => location.index)).size, 5)
  assert.ok(result.rulesUsed.includes('cliche-lexicon'))
  assert.equal(result.summary.styleFindingCount, result.findings.filter(item => item.kind !== 'hard_error').length)
  assert.equal(extractHardErrorFindings(result).length, 0, 'style signals never enter the hard gate')
  assert.ok(!/概率|指数/.test(result.disclaimer.replace(/不给出“?AI 概率\/指数”?/g, '')))

  // Threshold overrides are clamped and respected.
  assert.equal(findingFor(detectAiTone(CLICHE_TEXT, { thresholds: { 'cliche-lexicon': 6 } }), 'cliche-lexicon'), undefined)
  assert.equal(findingFor(detectAiTone(CLICHE_TEXT, { thresholds: { 'cliche-lexicon': 2 } }), 'cliche-lexicon').threshold, 2)
  const clamped = detectAiTone('嘴角勾起一抹笑。\n嘴角勾起一抹叹。', { thresholds: { 'cliche-lexicon': 1 } })
  const clampedFinding = findingFor(clamped, 'cliche-lexicon')
  assert.ok(clampedFinding, 'threshold 1 clamps to the rule minimum of 2 and two hits qualify')
  assert.equal(clampedFinding.threshold, 2)
  assert.equal(clampedFinding.count, 2)
  assert.equal(findingFor(detectAiTone('嘴角勾起一抹笑。', { thresholds: { 'cliche-lexicon': 1 } }), 'cliche-lexicon'), undefined)
})

test('detectAiTone flags repeated sentences, repeated paragraph starts, mechanical patterns, summary elevation and body-reaction clichés at their thresholds', () => {
  const sentence = '他把窗子轻轻关上，转身回到了桌边。'
  const repeatedText = `${sentence}\n${sentence}\n${sentence}`
  const repeated = findingFor(detectAiTone(repeatedText), 'repeated-sentence')
  assert.ok(repeated)
  assert.equal(repeated.count, 3)
  assert.equal(repeated.threshold, 3)
  assert.equal(repeated.severity, 'low')
  assertLocationsPointIntoText(repeatedText, repeated)
  assert.equal(findingFor(detectAiTone(repeatedText, { thresholds: { 'repeated-sentence': 4 } }), 'repeated-sentence'), undefined)
  // Consecutive repeats inside one paragraph still get distinct offsets.
  const inlineRepeated = `${sentence}${sentence}`
  const inline = findingFor(detectAiTone(inlineRepeated, { thresholds: { 'repeated-sentence': 2 } }), 'repeated-sentence')
  assert.ok(inline)
  assert.equal(inline.count, 2)
  assert.deepEqual(inline.locations.map(location => location.index), [0, sentence.length])
  assert.equal(inline.locations[1].quote, sentence)

  const paragraphStartText = [
    '他抬头看了看天，云层很厚。',
    '他抬头看了看地，泥土湿润。',
    '他抬头看了看门，门虚掩着。',
  ].join('\n')
  const starts = findingFor(detectAiTone(paragraphStartText), 'repeated-paragraph-start')
  assert.ok(starts)
  assert.equal(starts.count, 3)
  assert.equal(starts.kind, 'style_signal')
  assertLocationsPointIntoText(paragraphStartText, starts)
  assert.equal(findingFor(detectAiTone(paragraphStartText, { thresholds: { 'repeated-paragraph-start': 4 } }), 'repeated-paragraph-start'), undefined)

  const contrastText = '他不是来道歉的，而是来告别的。\n这不是结束，而是另一种开始。\n那不是光，而是影子。'
  const contrast = findingFor(detectAiTone(contrastText), 'mechanical-contrast')
  assert.ok(contrast)
  assert.equal(contrast.count, 3)
  assert.equal(contrast.kind, 'style_signal')
  assertLocationsPointIntoText(contrastText, contrast)
  assert.equal(findingFor(detectAiTone(contrastText, { thresholds: { 'mechanical-contrast': 4 } }), 'mechanical-contrast'), undefined)

  const parallelText = [
    '她一边收拾碗筷，一边听着门外的动静。',
    '他既没有抬头，也没有停下笔。',
    '众人有的低声议论，有的悄悄离开。',
  ].join('\n')
  const parallel = findingFor(detectAiTone(parallelText), 'mechanical-parallelism')
  assert.ok(parallel)
  assert.equal(parallel.count, 3)
  assertLocationsPointIntoText(parallelText, parallel)

  const summaryText = '这一刻，他终于明白，路要自己走。\n或许这就是成长。\n原来，答案早已在身边。'
  const summary = findingFor(detectAiTone(summaryText), 'summary-elevation')
  assert.ok(summary)
  assert.equal(summary.count, 3)
  assert.equal(summary.threshold, 2)
  assert.equal(summary.kind, 'style_signal')
  assert.ok(['low', 'medium'].includes(summary.severity))
  assertLocationsPointIntoText(summaryText, summary)

  const bodyText = '她心头一紧，手中的杯子晃了一下。\n他呼吸一滞，脚步停在门口。\n她眼眶一热，低下头去擦桌角。'
  const body = findingFor(detectAiTone(bodyText), 'body-reaction-emotion')
  assert.ok(body)
  assert.equal(body.count, 3)
  assert.equal(body.threshold, 3)
  assert.equal(body.severity, 'low')
  assertLocationsPointIntoText(bodyText, body)
  assert.equal(findingFor(detectAiTone('她心头一紧，手中的杯子晃了一下。'), 'body-reaction-emotion'), undefined)
})

test('detectAiTone flags over-tidy dialogue only as a low-confidence advisory', () => {
  const lines = ['今天天气真好。', '明天还会下雨。', '后天就该放晴。', '大后天要降温。', '再往后就入冬。', '入冬前得买煤。']
  const tags = ['他说。', '她说。', '他答。', '她问。', '他说。', '她说。']
  const text = lines.map((line, index) => `“${line}”${tags[index]}`).join('\n')
  const result = detectAiTone(text)
  const tidy = findingFor(result, 'tidy-dialogue')
  assert.ok(tidy)
  assert.equal(tidy.kind, 'advisory')
  assert.equal(tidy.severity, 'low')
  assert.equal(tidy.count, 6)
  assert.equal(tidy.threshold, 6)
  assertLocationsPointIntoText(text, tidy)
  assert.ok(tidy.message.includes('低置信'))
  assert.equal(extractHardErrorFindings(result).length, 0)
  assert.equal(findingFor(detectAiTone(text, { thresholds: { 'tidy-dialogue': 8 } }), 'tidy-dialogue'), undefined)
})

test('detectAiTone separates writing/model meta text as a blocker hard error', () => {
  const text = '本次使用小说 skill：破晓\n以下是修改后的正文\n\n他推开门，把伞收在门边。'
  const result = detectAiTone(text)
  const meta = findingFor(result, 'meta-writing-instruction')
  assert.ok(meta)
  assert.equal(meta.kind, 'hard_error')
  assert.equal(meta.severity, 'blocker')
  assert.equal(meta.count, 2)
  assert.equal(meta.threshold, 1)
  assert.equal(meta.category, 'meta')
  assertLocationsPointIntoText(text, meta)
  assert.deepEqual(meta.locations.map(location => location.paragraph), [1, 2])
  assert.equal(result.summary.hardErrorCount, 1)
  assert.equal(result.summary.highestSeverity, 'blocker')
  const hard = extractHardErrorFindings(result)
  assert.deepEqual(hard.map(item => item.ruleId), ['meta-writing-instruction'])
  assert.ok(hard.every(item => item.kind === 'hard_error' && ['blocker', 'high'].includes(item.severity)))

  const other = '作为 AI，我不能继续写下去。\n以下是修改后的正文\n他推开门。'
  const otherMeta = findingFor(detectAiTone(other), 'meta-writing-instruction')
  assert.ok(otherMeta)
  assert.equal(otherMeta.count, 2)
  assertLocationsPointIntoText(other, otherMeta)

  // Hard errors are objective: threshold overrides cannot silence them or make them style findings.
  const still = detectAiTone(text, { thresholds: { 'meta-writing-instruction': 99 } })
  assert.equal(findingFor(still, 'meta-writing-instruction').severity, 'blocker')
  assert.equal(findingFor(still, 'meta-writing-instruction').count, 2)
})

test('detectAiTone separates format hard errors (quotes, dangling endings, garbled text, duplicate paragraphs, truncation) from style signals', () => {
  const text = [
    '他说：“我马上回来。',
    '她站在原地，没有动，',
    '门外的灯忽然忽明忽暗，像是有人提着灯笼走过长街。',
    '门外的灯忽然忽明忽暗，像是有人提着灯笼走过长街。',
    '门外的灯忽然忽明忽暗，像是有人提着灯笼走过长街。',
    '这段文字里有一个换\uFFFD符。',
    '最后一句没有标点',
  ].join('\n')
  const result = detectAiTone(text)
  for (const finding of result.findings) assertLocationsPointIntoText(text, finding)

  const quote = findingFor(result, 'unclosed-quote')
  assert.ok(quote)
  assert.equal(quote.kind, 'hard_error')
  assert.equal(quote.severity, 'high')
  assert.equal(quote.count, 1)
  assert.equal(quote.locations[0].paragraph, 1)
  assert.equal(quote.locations[0].quote, '“')

  const dangling = findingFor(result, 'dangling-paragraph-ending')
  assert.ok(dangling)
  assert.equal(dangling.kind, 'hard_error')
  assert.equal(dangling.severity, 'medium')
  assert.equal(dangling.locations[0].paragraph, 2)
  assert.ok(dangling.locations[0].quote.endsWith('，'))

  const garbled = findingFor(result, 'replacement-garbled')
  assert.ok(garbled)
  assert.equal(garbled.kind, 'hard_error')
  assert.equal(garbled.severity, 'high')
  assert.equal(garbled.count, 1)
  assert.equal(garbled.locations[0].paragraph, 6)
  assert.equal(garbled.locations[0].quote, '\uFFFD')

  const duplicate = findingFor(result, 'duplicate-paragraph')
  assert.ok(duplicate)
  assert.equal(duplicate.kind, 'hard_error')
  assert.equal(duplicate.severity, 'high', 'three adjacent duplicates are a clear copy/paste error')
  assert.equal(duplicate.count, 3)
  assert.deepEqual(duplicate.locations.map(location => location.paragraph), [3, 4, 5])

  const truncated = findingFor(result, 'truncated-ending')
  assert.ok(truncated)
  assert.equal(truncated.kind, 'hard_error')
  assert.equal(truncated.severity, 'medium')
  assert.equal(truncated.locations[0].paragraph, 7)

  const repeated = findingFor(result, 'repeated-sentence')
  assert.ok(repeated, 'the triplicated paragraph also surfaces as a style signal')
  assert.equal(repeated.kind, 'style_signal')
  assert.equal(repeated.severity, 'low')

  const hardIds = extractHardErrorFindings(result).map(item => item.ruleId).sort()
  assert.deepEqual(hardIds, ['duplicate-paragraph', 'replacement-garbled', 'unclosed-quote'])
  assert.ok(hardIds.every(id => id !== 'repeated-sentence'))
  assert.equal(result.summary.hardErrorCount, 5)
  assert.equal(result.summary.styleFindingCount, 1)
  assert.equal(result.summary.totalFindings, 6)
  assert.equal(result.summary.highestSeverity, 'high')

  // A dangling connective at the end of a paragraph is reported separately from dangling punctuation.
  const conjunctionText = '雨还在下，风也没有停。\n他本来想说些什么，但是'
  const danglingConj = detectAiTone(conjunctionText)
  const conj = findingFor(danglingConj, 'dangling-paragraph-ending')
  assert.ok(conj)
  assert.ok(conj.locations[0].quote.endsWith('但是'))
  assertLocationsPointIntoText(conjunctionText, conj)
})

test('detectAiTone supports custom rules (literal and safe regex), ignores unsafe regexes, and clamps custom severity/threshold', () => {
  const text = '老实说，这件事不好办。\n老实说，我也没把握。\n然而他却没有动。\n然而她却没有笑。'
  const result = detectAiTone(text, {
    customRules: [
      { id: 'my-phrase', label: '口头禅', patterns: ['老实说'], threshold: 2, suggestion: '换说法', severity: 'high' },
      { id: 'my-regex', label: '然而却', patterns: ['re:然而[^。！？]{0,8}却'], threshold: 2 },
      { id: 'unsafe', label: '危险正则', patterns: ['re:(a+)+$'], threshold: 1 },
      { id: 'bad-regex', label: '坏正则', patterns: ['re:['], threshold: 2 },
    ],
  })
  for (const finding of result.findings) assertLocationsPointIntoText(text, finding)
  const literal = findingFor(result, 'my-phrase')
  assert.ok(literal)
  assert.equal(literal.kind, 'style_signal')
  assert.equal(literal.severity, 'low', 'custom style rules are capped at medium and default to low')
  assert.equal(literal.count, 2)
  assert.equal(literal.threshold, 2)
  assert.equal(literal.title, '口头禅')
  assert.equal(literal.suggestion, '换说法')
  assert.deepEqual(literal.locations.map(location => location.paragraph), [1, 2])

  const regex = findingFor(result, 'my-regex')
  assert.ok(regex)
  assert.equal(regex.count, 2)
  assert.equal(regex.category, 'custom')
  assert.equal(findingFor(result, 'unsafe'), undefined)
  assert.equal(findingFor(result, 'bad-regex'), undefined)

  assert.equal(isSafeToneRegexSource('(a+)+$'), false)
  assert.equal(isSafeToneRegexSource('(a|aa)+$'), false)
  assert.equal(isSafeToneRegexSource('([a-z]+)*'), false)
  assert.equal(isSafeToneRegexSource('(?:a.*.*.*b)'), false)
  assert.equal(isSafeToneRegexSource('然而[^。！？]{0,8}却'), true)
  const normalized = normalizeCustomToneRules([
    { id: 'unsafe', patterns: ['re:(a+)+$'] },
    { id: 'good', patterns: ['老实说', { type: 'regex', source: '然而.{0,4}却' }], threshold: 99, severity: 'blocker' },
  ])
  assert.ok(normalized.rejected.some(item => item.reason === 'unsafe-or-invalid-regex'))
  assert.equal(normalized.rules.length, 1)
  assert.equal(normalized.rules[0].threshold, 50, 'custom threshold is clamped to 50')
  assert.equal(normalized.rules[0].severity, 'low', 'high/blocker is not accepted for custom style rules')

  const single = detectAiTone('老实说，这件事不好办。', { customRules: [{ id: 'single', patterns: ['老实说'], threshold: 1 }] })
  assert.equal(findingFor(single, 'single'), undefined, 'custom threshold 1 is clamped to 2 so a single hit is not reported')
})

test('detectAiTone honors exceptions, disabled rules and genre presets (style only, never hard errors)', () => {
  const text = '他嘴角勾起一抹笑。\n她嘴角勾起一抹泪。\n他眼中闪过一丝光。\n她眼中闪过一丝痛。'
  const base = detectAiTone(text)
  const baseFinding = findingFor(base, 'cliche-lexicon')
  assert.ok(baseFinding)
  assert.equal(baseFinding.count, 4)

  const exempt = detectAiTone(text, { exceptions: [{ ruleId: 'cliche-lexicon', phrases: ['嘴角勾起一抹'] }] })
  assert.equal(findingFor(exempt, 'cliche-lexicon'), undefined, 'two remaining hits fall below the default threshold of 4')
  const exemptLow = detectAiTone(text, {
    exceptions: [{ ruleId: 'cliche-lexicon', phrases: ['嘴角勾起一抹'] }],
    thresholds: { 'cliche-lexicon': 2 },
  })
  const exemptFinding = findingFor(exemptLow, 'cliche-lexicon')
  assert.ok(exemptFinding)
  assert.equal(exemptFinding.count, 2)
  assert.deepEqual(exemptFinding.locations.map(location => location.quote), ['眼中闪过一丝', '眼中闪过一丝'])
  // An exception without ruleId applies to every rule.
  assert.equal(findingFor(detectAiTone(text, { exceptions: [{ phrases: ['嘴角勾起一抹', '眼中闪过一丝'] }] }), 'cliche-lexicon'), undefined)

  const disabled = detectAiTone(text, { disabledRules: ['cliche-lexicon'] })
  assert.equal(findingFor(disabled, 'cliche-lexicon'), undefined)
  assert.ok(!disabled.rulesUsed.includes('cliche-lexicon'))
  assert.ok(disabled.rulesUsed.length < base.rulesUsed.length)

  // Genre presets nudge thresholds only. Four cliché hits fire by default and in 现言, not in 古言 (threshold 5).
  const four = ['他眼中闪过一丝光。', '她眼中闪过一丝痛。', '他眼中闪过一丝怒。', '她眼中闪过一丝惧。'].join('\n')
  const defaultResult = detectAiTone(four)
  const guyan = detectAiTone(four, { genre: '古言' })
  const xianyan = detectAiTone(four, { genre: '现言' })
  assert.ok(findingFor(defaultResult, 'cliche-lexicon'))
  assert.equal(findingFor(guyan, 'cliche-lexicon'), undefined)
  assert.ok(findingFor(xianyan, 'cliche-lexicon'))
  assert.deepEqual(detectAiTone(four, { genre: '不存在的题材' }).findings, defaultResult.findings)
  assert.ok(Object.keys(GENRE_PROFILES).includes('古言'))
  assert.ok(Object.keys(GENRE_PROFILES).includes('悬疑'))
  assert.ok(!Object.keys(GENRE_PROFILES['古言'].thresholds).some(id => id === 'meta-writing-instruction'))

  const meta = detectAiTone('作为 AI，这件事我无法继续。\n他推开门。', { genre: '古言' })
  assert.equal(findingFor(meta, 'meta-writing-instruction').severity, 'blocker', 'genre presets never relax hard errors')
})

test('detectAiTone intensifier rule needs both count and density, and clamps threshold objects', () => {
  const neutral = '河水绕过石桥，流向远处的田野。'.repeat(80)
  const text = `${neutral}他非常十分极其极为格外分外异常无比。`
  const defaultResult = detectAiTone(text, { disabledRules: ['repeated-sentence', 'repeated-sentence-opening', 'repeated-paragraph-start', 'formulaic-transition'] })
  assert.equal(findingFor(defaultResult, 'intensifier-cluster'), undefined, '8 hits across ~1300 chars are below the default density')
  const relaxed = detectAiTone(text, {
    disabledRules: ['repeated-sentence', 'repeated-sentence-opening', 'repeated-paragraph-start', 'formulaic-transition'],
    thresholds: { 'intensifier-cluster': { minCount: 8, minDensity: 5 } },
  })
  const finding = findingFor(relaxed, 'intensifier-cluster')
  assert.ok(finding)
  assert.equal(finding.count, 8)
  assert.equal(finding.threshold, 8)
  assert.ok(finding.message.includes('次/千字'))
  assertLocationsPointIntoText(text, finding)
  const tooHigh = detectAiTone(text, { thresholds: { 'intensifier-cluster': 20 } })
  assert.equal(findingFor(tooHigh, 'intensifier-cluster'), undefined)
  const shortText = '他非常十分极其极为格外分外异常无比地笑了笑，把门轻轻带上。'
  const dense = findingFor(detectAiTone(shortText), 'intensifier-cluster')
  assert.ok(dense)
  assert.equal(dense.count, 9)
  assert.equal(dense.threshold, 8)
})

test('detectAiTone is synchronous, offline and does not touch any model or network hook', () => {
  const originalFetch = globalThis.fetch
  let fetchCalled = false
  globalThis.fetch = () => { fetchCalled = true; throw new Error('network should never be used') }
  try {
    const result = detectAiTone(CLICHE_TEXT)
    assert.ok(result && Array.isArray(result.findings))
    assert.equal(fetchCalled, false)
    assert.equal(typeof detectAiTone(CLICHE_TEXT).then, 'undefined', 'detection is synchronous, not a model promise')
  } finally {
    globalThis.fetch = originalFetch
  }
  // analyzeText keeps every old field while adding p10/p90 outputs.
  const stats = analyzeText('第一段有五个字。\n第二段稍微长一些，也分成两句！最后一句？')
  assert.equal(stats.sentenceStats.p10, stats.sentenceLengthP10)
  assert.equal(stats.sentenceStats.p90, stats.sentenceLengthP90)
  assert.equal(stats.sentenceLengthP90, 13.6)
  assert.equal(stats.paragraphStats.p10, stats.paragraphLengthP10)
  assert.equal(stats.paragraphStats.p90, stats.paragraphLengthP90)
  assert.equal(stats.paragraphStats.p10, 9.2)
  assert.equal(stats.paragraphStats.p90, 18.8)
  assert.equal(stats.metrics.sentenceLengthP10, stats.sentenceLengthP10)
  assert.equal(stats.metrics.paragraphLengthP90, stats.paragraphLengthP90)
})

// ---------------------------------------------------------------------------
// B. Style profile collection, objective statistics and subjective preferences

const AUTHOR_CHAPTER_1 = [
  '“你还是要去吗？”林晚问。',
  '“去。”周行把伞收好。',
  '雨落在石阶上，声音很轻。他低头看了看手里的灯，灯芯跳了一下。',
  '“那就走吧。”她说。',
  '两人沿着长街往南走。夜色压在屋檐上，风从巷口灌进来。',
].join('\n')

const AUTHOR_CHAPTER_2 = [
  '“灯坏了。”周行说。',
  '林晚抬头看了看屋檐，雨珠顺着瓦当往下滴，落在青石板上，溅起细小的水花。',
  '“先避一避吧。”她把伞往他那边偏了偏。',
  '两个人站在药铺的檐下，谁也没有再开口。远处的更鼓声穿过雨幕，一下一下，敲得很慢。',
].join('\n')

const FULL_VOICE_FIELDS = {
  speechHabits: '说话简短，句尾常带“罢了”',
  speechVocabulary: '家常话，少用典故',
  speechLength: '多数对白不超过二十字',
  speechUnderPressure: '越急越短，只下命令',
  speechByRelationship: '对林晚直来直去，对长辈客气',
  speechFormality: '对官差称“大人”，对邻居直呼其名',
  speechForbidden: '绝不说文绉绉的长句',
  subtext: '关心人时只说“天冷了”之类的话',
}

test('collectStyleSamples reads author-accepted chapter versions, supports explicit samples, and rejects unauthorized references', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    const version = await acceptText(dir, project.id, 'ch_001', AUTHOR_CHAPTER_1)
    assert.equal(version, 'v1')
    await saveChapterPlan(dir, project.id, { id: 'ch_002', title: '第二章', goal: '未验收章节' })
    await saveChapterDraft(dir, project.id, { chapter: 'ch_002', content: AUTHOR_CHAPTER_2 })

    const collected = await collectStyleSamples(dir, project.id)
    assert.equal(collected.samples.length, 1, 'an unaccepted newer draft is never used as an author sample')
    const sample = collected.samples[0]
    assert.equal(sample.origin, 'author')
    assert.equal(sample.chapterId, 'ch_001')
    assert.equal(sample.version, 'v1')
    assert.equal(sample.title, '雨夜')
    assert.equal(sample.rightsConfirmed, true)
    assert.equal(sample.hash.length, 64)
    assert.equal(sample.chars, Array.from(AUTHOR_CHAPTER_1.replace(/\s+/g, '')).length)
    assert.equal(collected.totalChars, sample.chars)
    assert.ok(sample.text.includes('周行把伞收好'))
    assert.ok(!sample.text.includes('灯坏了'))
    assert.equal(collected.limits.maxSamples, 60)

    const combined = await collectStyleSamples(dir, project.id, {
      samples: [{ title: '原创参考', origin: 'reference', rightsConfirmed: true, text: '原创参考样本，只用于统计。' }],
    })
    assert.equal(combined.samples.length, 2)
    assert.equal(combined.samples[1].origin, 'reference')
    assert.equal(combined.samples[1].rightsConfirmed, true)
    assert.equal(combined.samples[1].chars, Array.from('原创参考样本，只用于统计。').length)

    const onlyExplicit = await collectStyleSamples(dir, project.id, {
      includeAccepted: false,
      samples: [{ title: '手写样本', text: '作者自己提供的一段文字。' }],
    })
    assert.equal(onlyExplicit.samples.length, 1)
    assert.equal(onlyExplicit.samples[0].origin, 'author')
    assert.equal(onlyExplicit.samples[0].rightsConfirmed, true)

    await assert.rejects(
      () => collectStyleSamples(dir, project.id, { samples: [{ title: '未授权参考', origin: 'reference', text: '某本文本。' }] }),
      error => error instanceof LibraryError && error.code === 'rights-not-confirmed',
    )
    await assert.rejects(
      () => collectStyleSamples(dir, project.id, { samples: [{ title: '未授权参考', origin: 'reference', rightsConfirmed: false, text: '某本文本。' }] }),
      error => error instanceof LibraryError && error.code === 'rights-not-confirmed',
    )
    await assert.rejects(
      () => collectStyleSamples(dir, project.id, { chapter: 'ch_002' }),
      error => error instanceof LibraryError && error.code === 'chapter-not-accepted',
    )
    await assert.rejects(
      () => collectStyleSamples(dir, project.id, { chapter: 'ch_099' }),
      error => error instanceof LibraryError && error.code === 'chapter-not-found',
    )

    const capped = await collectStyleSamples(dir, project.id, {
      includeAccepted: false,
      maxSamples: 1,
      samples: [{ title: '一', text: '第一段。' }, { title: '二', text: '第二段。' }],
    })
    assert.equal(capped.samples.length, 1)
    assert.ok(capped.warnings.some(item => item.includes('上限')))

    const longText = '字'.repeat(260)
    const truncated = await collectStyleSamples(dir, project.id, {
      includeAccepted: false,
      maxSampleChars: 200,
      samples: [{ title: '长样本', text: longText }],
    })
    assert.equal(truncated.samples[0].chars, 200)
    assert.ok(truncated.warnings.some(item => item.includes('截断')))
  })
})

test('generateStyleProfile persists objective statistics separately from subjective preferences and reuses unchanged profiles without recomputation', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await saveCharacter(dir, project.id, { name: '林晚', fields: FULL_VOICE_FIELDS })
    await acceptText(dir, project.id, 'ch_001', AUTHOR_CHAPTER_1)
    const profilePath = join(dir, project.directory, '.novel', 'style', 'profile.json')

    const first = await generateStyleProfile(dir, project.id)
    assert.equal(first.reused, false)
    const profile = first.profile
    assert.equal(profile.formatVersion, 1)
    assert.equal(profile.projectId, project.id)
    assert.match(profile.id, /^style_/)
    assert.equal(profile.revision, 1)
    assert.equal(typeof profile.createdAt, 'string')
    assert.equal(typeof profile.updatedAt, 'string')
    assert.equal(profile.sourceFingerprint.length, 64)
    assert.equal(profile.sources.length, 1)
    assert.deepEqual(Object.keys(profile.sources[0]).sort(), ['chapterId', 'chars', 'hash', 'origin', 'rightsConfirmed', 'title', 'version'])
    assert.equal(profile.sources[0].origin, 'author')
    assert.equal(profile.sources[0].chapterId, 'ch_001')
    assert.equal(profile.sources[0].version, 'v1')
    assert.equal(profile.sources[0].rightsConfirmed, true)
    assert.equal(profile.sources[0].hash.length, 64)

    const objective = profile.objective
    assert.equal(objective.sampleCount, 1)
    assert.equal(objective.totalChars, profile.sources[0].chars)
    for (const key of ['p10', 'p25', 'median', 'p75', 'p90', 'mean']) {
      assert.equal(typeof objective.sentenceLength[key], 'number', `sentenceLength.${key}`)
      assert.equal(typeof objective.paragraphLength[key], 'number', `paragraphLength.${key}`)
    }
    assert.equal(typeof objective.narrativePerson.dominant, 'string')
    assert.equal(typeof objective.dialogue.ratio, 'number')
    assert.equal(typeof objective.dialogue.segmentsPer1000, 'number')
    assert.equal(typeof objective.dialogue.paragraphRatio, 'number')
    assert.equal(typeof objective.rhythm.sentencesPerParagraph, 'number')
    assert.equal(typeof objective.rhythm.infoDensity, 'number')
    for (const key of ['psychology', 'action', 'environment', 'humorIrony', 'sceneTransitions', 'openings', 'endings', 'repetition']) {
      assert.ok(objective[key] && typeof objective[key] === 'object', `objective.${key}`)
    }
    assert.ok(Array.isArray(objective.patterns.topWords))
    assert.ok(Array.isArray(objective.patterns.topParagraphStarts))
    const voice = objective.characterVoices.find(item => item.name === '林晚')
    assert.ok(voice, 'character voice baseline is stored as an observation')
    assert.ok(voice.segments >= 1)
    assert.equal(typeof voice.avgDialogueChars, 'number')
    assert.ok(objective.heuristicsNote.includes('启发式'))

    assert.deepEqual(profile.subjective, {
      likes: [], dislikes: [], perspective: '', humor: '', notes: '',
      confirmedPreferenceIds: [], confirmedRules: [], confirmedAt: '',
    })
    assert.ok(profile.warnings.some(item => item.includes('观察值')))
    assert.ok(profile.warnings.some(item => item.includes('启发式')))
    assert.ok(profile.disclaimer.includes('非硬性模板'))

    // Persisted inside the project and free of source full text / unique sentences.
    assert.equal(await fileExists(profilePath), true)
    const raw = await readFile(profilePath, 'utf8')
    assert.deepEqual(JSON.parse(raw), profile)
    assert.ok(!raw.includes('两人沿着长街往南走。夜色压在屋檐上'))
    assert.ok(!raw.includes(AUTHOR_CHAPTER_1))
    assert.equal(JSON.parse(raw).sources.some(source => 'text' in source), false)

    // Unchanged source hashes: reuse the stored profile without analysing again.
    const second = await generateStyleProfile(dir, project.id)
    assert.equal(second.reused, true)
    assert.deepEqual(second.profile, profile)

    // Tamper with a statistic; reuse must return it untouched, proving no recompute happens.
    const tampered = JSON.parse(raw)
    tampered.objective.sentenceLength.median = 999
    tampered._sentinel = 'not-recomputed'
    await writeFile(profilePath, JSON.stringify(tampered, null, 2))
    const third = await generateStyleProfile(dir, project.id)
    assert.equal(third.reused, true)
    assert.equal(third.profile.objective.sentenceLength.median, 999)
    assert.equal(third.profile._sentinel, 'not-recomputed')

    // force !== true is the only switch that bypasses reuse.
    const forced = await generateStyleProfile(dir, project.id, { force: true })
    assert.equal(forced.reused, false)
    assert.equal(forced.profile.revision, 2)
    assert.notEqual(forced.profile.objective.sentenceLength.median, 999)
    assert.equal(forced.profile._sentinel, undefined)
    assert.equal(forced.profile.id, profile.id)
    assert.equal(forced.profile.createdAt, profile.createdAt)

    // A changed source set invalidates the fingerprint and triggers a recompute.
    await saveChapterPlan(dir, project.id, { id: 'ch_002', title: '第二章', goal: '第二章目标' })
    await acceptText(dir, project.id, 'ch_002', AUTHOR_CHAPTER_2)
    const regenerated = await generateStyleProfile(dir, project.id)
    assert.equal(regenerated.reused, false)
    assert.equal(regenerated.profile.revision, 3)
    assert.equal(regenerated.profile.sources.length, 2)
    assert.equal(regenerated.profile.objective.sampleCount, 2)
    assert.equal(regenerated.profile.objective.totalChars, regenerated.profile.sources.reduce((sum, source) => sum + source.chars, 0))
    assert.equal(regenerated.profile.sources[1].chapterId, 'ch_002')
    assert.ok(regenerated.profile.warnings.length >= 2)

    // getStyleProfile is a pure read of the persisted file.
    assert.deepEqual(await getStyleProfile(dir, project.id), regenerated.profile)
    const edited = { ...regenerated.profile, objective: { ...regenerated.profile.objective, sampleCount: 42 } }
    await writeFile(profilePath, JSON.stringify(edited, null, 2))
    assert.equal((await getStyleProfile(dir, project.id)).objective.sampleCount, 42)

    // Reference samples need explicit rights confirmation; unsafe input never writes a profile.
    const other = await makeProject(dir, { name: '参考样本项目' })
    assert.equal(await getStyleProfile(dir, other.id), null)
    await assert.rejects(
      () => generateStyleProfile(dir, other.id, { includeAccepted: false }),
      error => error instanceof LibraryError && error.code === 'no-style-samples',
    )
    await assert.rejects(
      () => generateStyleProfile(dir, other.id, {
        includeAccepted: false,
        samples: [{ title: '未授权参考', origin: 'reference', text: AUTHOR_CHAPTER_2 }],
      }),
      error => error instanceof LibraryError && error.code === 'rights-not-confirmed',
    )
    assert.equal(await getStyleProfile(dir, other.id), null)
    const referenceProfile = await generateStyleProfile(dir, other.id, {
      includeAccepted: false,
      samples: [{ title: '授权参考', origin: 'reference', rightsConfirmed: true, text: AUTHOR_CHAPTER_2 }],
    })
    assert.equal(referenceProfile.reused, false)
    assert.equal(referenceProfile.profile.sources.length, 1)
    assert.equal(referenceProfile.profile.sources[0].origin, 'reference')
    assert.equal(referenceProfile.profile.sources[0].rightsConfirmed, true)
    assert.equal(referenceProfile.profile.objective.sampleCount, 1)
  })
})

test('updateStyleProfileSubjective saves author-owned subjective fields without altering objective statistics', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await acceptText(dir, project.id, 'ch_001', AUTHOR_CHAPTER_1)
    const generated = await generateStyleProfile(dir, project.id)
    const objectiveBefore = structuredClone(generated.profile.objective)

    const updated = await updateStyleProfileSubjective(dir, project.id, {
      likes: ['短句推进', '对白带动作', '短句推进'],
      dislikes: ['总结升华', '连续排比'],
      perspective: '第三人称限知',
      humor: '冷幽默，靠对白错位',
      notes: '少用感叹号；打斗段可以短句。',
    })
    assert.deepEqual(updated.profile.subjective.likes, ['短句推进', '对白带动作'])
    assert.deepEqual(updated.profile.subjective.dislikes, ['总结升华', '连续排比'])
    assert.equal(updated.profile.subjective.perspective, '第三人称限知')
    assert.equal(updated.profile.subjective.humor, '冷幽默，靠对白错位')
    assert.equal(updated.profile.subjective.notes, '少用感叹号；打斗段可以短句。')
    assert.deepEqual(updated.profile.subjective.confirmedPreferenceIds, [])
    assert.equal(updated.profile.subjective.confirmedAt, '')
    assert.deepEqual(updated.profile.objective, objectiveBefore)
    assert.equal(updated.profile.revision, generated.profile.revision + 1)
    assert.equal(updated.profile.id, generated.profile.id)
    assert.deepEqual(await getStyleProfile(dir, project.id), updated.profile)

    const partial = await updateStyleProfileSubjective(dir, project.id, { notes: '只改备注', likes: null })
    assert.deepEqual(partial.profile.subjective.likes, [])
    assert.equal(partial.profile.subjective.notes, '只改备注')
    assert.deepEqual(partial.profile.subjective.dislikes, ['总结升华', '连续排比'])
    assert.deepEqual(partial.profile.objective, objectiveBefore)

    const other = await makeProject(dir, { name: '只有主观偏好的项目' })
    const minimal = await updateStyleProfileSubjective(dir, other.id, { likes: ['先记偏好'], perspective: '第一人称' })
    assert.equal(minimal.profile.objective, null)
    assert.deepEqual(minimal.profile.subjective.likes, ['先记偏好'])
    assert.equal(minimal.profile.subjective.perspective, '第一人称')
    assert.ok(minimal.profile.warnings.some(item => item.includes('objective 为 null')))
    assert.equal((await getStyleProfile(dir, other.id)).subjective.perspective, '第一人称')
  })
})

// ---------------------------------------------------------------------------
// Author-edit provenance -> pending preferences

const EDIT_BEFORE = [
  '他眼中闪过一丝慌乱，心头一紧，不由得后退一步。',
  '“你走吧。”他说道。',
  '他终于明白，原来，这就是成长。',
  '院子里很安静，风从门缝里钻进来，吹动了灯笼。灯影摇晃，他想起从前那个雨夜。',
  '门外传来两声狗叫，随后又安静下来。桌上的油灯晃了晃，把两个人的影子拉得很长很长。',
].join('\n')

const EDIT_AFTER = [
  '他后退一步。',
  '“你走吧。”',
  '院子里很安静，风从门缝里钻进来，吹动了灯笼。灯影摇晃，他想起三年前那个雨夜，泥水没过了鞋面。',
  '门外传来两声狗叫，随后又安静下来。桌上的油灯晃了晃，把两个人的影子拉得很长很长。',
].join('\n')

test('analyzeAuthorEditPreferences only turns author-confirmed edits into pending candidates and dedupes normalized text', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    const preferencesPath = join(dir, project.directory, '.novel', 'style', 'preferences.json')

    const noProvenance = await analyzeAuthorEditPreferences(dir, project.id, {
      before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'ai-auto',
    })
    assert.deepEqual(noProvenance.candidates, [])
    assert.equal(noProvenance.added, 0)
    assert.equal(noProvenance.reason, 'no-author-edit')
    assert.equal(await fileExists(preferencesPath), false)

    const noChange = await analyzeAuthorEditPreferences(dir, project.id, {
      before: EDIT_AFTER, after: EDIT_AFTER, provenance: 'author-confirmed',
    })
    assert.deepEqual(noChange.candidates, [])
    assert.equal(noChange.reason, 'no-author-edit')
    await assert.rejects(
      () => analyzeAuthorEditPreferences(dir, project.id, { before: EDIT_BEFORE, provenance: 'author-confirmed' }),
      error => error instanceof LibraryError && error.code === 'invalid-author-edit',
    )

    const result = await analyzeAuthorEditPreferences(dir, project.id, {
      before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'author-confirmed', chapter: 'ch_001',
    })
    assert.ok(result.added >= 6)
    assert.equal(result.added, result.candidates.length)
    assert.equal(result.duplicates.length, 0)
    const editTypes = result.evidenceSummary.editTypes
    for (const type of ['trim-cliche', 'trim-intensifier', 'trim-body-reaction', 'trim-dialogue-tag', 'trim-summary-elevation', 'compress-exposition', 'add-concrete-detail']) {
      assert.ok(editTypes.includes(type), `edit type ${type} extracted (got ${editTypes.join(',')})`)
    }
    assert.equal(result.evidenceSummary.provenance, 'author-confirmed')
    assert.equal(result.evidenceSummary.pairs, 1)
    assert.equal(result.evidenceSummary.sources[0].provenanceKey, 'explicit:ch_001')
    assert.ok(result.evidenceSummary.similarity >= 0.55)
    assert.equal(result.evidenceSummary.tooLarge, false)

    for (const candidate of result.candidates) {
      assert.match(candidate.id, /^pref_/)
      assert.equal(candidate.status, 'pending', 'new candidates are never auto-activated')
      assert.equal(candidate.source, 'author-edit')
      assert.equal(candidate.scope, 'project')
      assert.equal(candidate.originProjectId, project.id)
      assert.ok(['low', 'medium', 'high'].includes(candidate.confidence))
      assert.equal(typeof candidate.category, 'string')
      assert.ok(candidate.category.length > 0)
      assert.ok(candidate.normalizedText.length > 0)
      assert.equal(candidate.confirmedAt, '')
      assert.equal(candidate.revision, 1)
      assert.deepEqual(candidate.history, [])
      assert.ok(candidate.evidence.length >= 1 && candidate.evidence.length <= 5)
      for (const item of candidate.evidence) {
        assert.equal(typeof item.type, 'string')
        for (const field of ['before', 'after']) {
          if (item[field] !== undefined) {
            assert.equal(typeof item[field], 'string')
            assert.ok(item[field].length <= 80, `evidence ${field} is a short excerpt`)
          }
        }
      }
    }
    const byType = type => {
      if (type === 'trim-cliche') return result.candidates.find(item => item.evidence.some(evidence => evidence.type === 'trim-cliche'))
      if (type === 'trim-summary-elevation') return result.candidates.find(item => item.evidence.some(evidence => evidence.type === 'trim-summary-elevation'))
      if (type === 'compress-exposition') return result.candidates.find(item => item.evidence.some(evidence => evidence.type === 'compress-exposition'))
      if (type === 'add-concrete-detail') return result.candidates.find(item => item.evidence.some(evidence => evidence.type === 'add-concrete-detail'))
      return result.candidates.find(item => item.evidence.some(evidence => evidence.type === type))
    }
    const cliche = byType('trim-cliche')
    assert.ok(cliche)
    assert.equal(cliche.confidence, 'low')
    assert.equal(cliche.category, 'diction')
    assert.ok(cliche.evidence[0].before.includes('眼中闪过一丝'))
    const summary = byType('trim-summary-elevation')
    assert.ok(summary)
    assert.equal(summary.confidence, 'medium')
    assert.equal(summary.category, 'ending')
    const compress = byType('compress-exposition')
    assert.ok(compress)
    assert.equal(compress.category, 'exposition')
    assert.ok(compress.evidence[0].before.length <= 80 && compress.evidence[0].after.length <= 80)
    assert.ok(compress.evidence[0].after.includes('他后退一步'))
    const concrete = byType('add-concrete-detail')
    assert.ok(concrete)
    assert.equal(concrete.category, 'detail')
    assert.ok(concrete.evidence.some(item => item.after && (item.after.includes('一步') || item.after.includes('三年'))))
    assert.equal(byType('trim-dialogue-tag').category, 'dialogue')
    assert.equal(byType('trim-body-reaction').category, 'emotion')

    const listed = await listAuthorPreferences(dir, project.id)
    assert.equal(listed.project.length, result.added)
    assert.deepEqual(listed.global, [])
    assert.deepEqual(listed.active, [], 'pending candidates do not enter active preferences')
    assert.equal(await fileExists(preferencesPath), true)
    const raw = await readFile(preferencesPath, 'utf8')
    assert.ok(!raw.includes(EDIT_BEFORE), 'large source text is not copied into preference storage')
    assert.ok(!raw.includes(EDIT_AFTER))
    const persisted = JSON.parse(raw)
    assert.equal(persisted.preferences.length, result.added)
    assert.ok(persisted.preferences.every(preference => preference.status === 'pending'))
    assert.ok(persisted.preferences.every(preference => preference.evidence.every(item => ['before', 'after'].every(field => item[field] === undefined || item[field].length <= 80))))

    const again = await analyzeAuthorEditPreferences(dir, project.id, {
      before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'author-confirmed', chapter: 'ch_001',
    })
    assert.equal(again.added, 0)
    assert.deepEqual(again.candidates, [])
    assert.equal(again.duplicates.length, result.added, 'existing pending text is deduped by normalized text')
    assert.equal((await listAuthorPreferences(dir, project.id)).project.length, result.added)

    const largeRewrite = await analyzeAuthorEditPreferences(dir, project.id, {
      before: '春风吹过山坡，草叶一层层翻起，远处的河水亮了一下。',
      after: '铁门在午夜合拢，值班室的灯忽明忽暗，值班员抬起手表。',
      provenance: 'author-confirmed',
    })
    assert.deepEqual(largeRewrite.candidates, [])
    assert.equal(largeRewrite.added, 0)
    assert.equal(largeRewrite.reason, 'large-rewrite')
    assert.equal(largeRewrite.evidenceSummary.tooLarge, true)
    assert.ok(largeRewrite.evidenceSummary.similarity < 0.55)
    assert.equal((await listAuthorPreferences(dir, project.id)).project.length, result.added)
  })
})

test('analyzeAuthorEditPreferences reads only accepted author-confirmed workbench runs and verifies baseline/final hashes', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await acceptText(dir, project.id, 'ch_001', EDIT_AFTER)
    const runRoot = join(dir, project.directory, '.novel', 'workbench')
    const writeRun = async (runId, run, baselineText) => {
      const runDir = join(runRoot, runId)
      await mkdir(runDir, { recursive: true })
      await writeFile(join(runDir, 'baseline.md'), baselineText)
      await writeFile(join(runDir, 'run.json'), JSON.stringify(run, null, 2))
    }
    const authorEdit = {
      baselineFile: 'baseline.md',
      baselineKind: 'draft',
      baselineHash: hashStyleText(EDIT_BEFORE),
      finalHash: hashStyleText(EDIT_AFTER),
      changed: true,
    }
    await writeRun('wb_authorrun_01', {
      id: 'wb_authorrun_01', chapterId: 'ch_001', acceptedVersion: 'v1', stage: 'accepted',
      acceptance: { confirmed: true, version: 'v1', authorEdit },
    }, EDIT_BEFORE)
    await writeRun('wb_autorun_02', {
      id: 'wb_autorun_02', chapterId: 'ch_001', acceptedVersion: 'v1', stage: 'accepted',
      acceptance: { confirmed: true, version: 'v1', authorEdit: { ...authorEdit, changed: false } },
    }, EDIT_BEFORE)
    // Accepted by the author without any recorded author edit (e.g. AI output accepted as-is).
    await writeRun('wb_autorun_03', {
      id: 'wb_autorun_03', chapterId: 'ch_001', acceptedVersion: 'v1', stage: 'accepted',
      acceptance: { confirmed: true, version: 'v1' },
    }, EDIT_BEFORE)
    await writeRun('wb_autorun_04', {
      id: 'wb_autorun_04', chapterId: 'ch_001', acceptedVersion: 'v1', stage: 'proofread',
      acceptance: { confirmed: true, version: 'v1', authorEdit },
    }, EDIT_BEFORE)
    await writeRun('wb_autorun_05', {
      id: 'wb_autorun_05', chapterId: 'ch_001', acceptedVersion: 'v1', stage: 'accepted',
      acceptance: { confirmed: true, version: 'v1', authorEdit },
    }, `${EDIT_BEFORE}\n被篡改过的基线`)

    const fromRun = await analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_authorrun_01' })
    assert.ok(fromRun.added >= 6)
    assert.equal(fromRun.evidenceSummary.provenance, 'workbench-run')
    assert.equal(fromRun.evidenceSummary.sources[0].runId, 'wb_authorrun_01')
    assert.equal(fromRun.evidenceSummary.sources[0].chapterId, 'ch_001')
    assert.equal(fromRun.evidenceSummary.sources[0].version, 'v1')
    assert.equal(fromRun.evidenceSummary.sources[0].provenanceKey, 'run:wb_authorrun_01')
    assert.ok(fromRun.candidates.every(candidate => candidate.status === 'pending' && candidate.source === 'author-edit'))

    const changedFalse = await analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_autorun_02' })
    assert.deepEqual(changedFalse.candidates, [])
    assert.equal(changedFalse.reason, 'no-author-edit')
    const noEditProvenance = await analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_autorun_03' })
    assert.deepEqual(noEditProvenance.candidates, [])
    assert.equal(noEditProvenance.reason, 'no-author-edit')
    const notAccepted = await analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_autorun_04' })
    assert.deepEqual(notAccepted.candidates, [])
    assert.equal(notAccepted.reason, 'run-not-accepted')
    await assert.rejects(
      () => analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_autorun_05' }),
      error => error instanceof LibraryError && error.code === 'author-edit-hash-mismatch',
    )
    await assert.rejects(
      () => analyzeAuthorEditPreferences(dir, project.id, { runId: 'wb_missing_run_1' }),
      error => error instanceof LibraryError && error.code === 'run-not-found',
    )
    await assert.rejects(
      () => analyzeAuthorEditPreferences(dir, project.id, { runId: '../escape' }),
      error => error instanceof LibraryError && error.code === 'invalid-run-id',
    )

    // Scanning without runId uses the valid run, reports the tampered one as a warning, and dedupes existing pending text.
    const scanned = await analyzeAuthorEditPreferences(dir, project.id, {})
    assert.equal(scanned.added, 0)
    assert.ok(scanned.duplicates.length >= 6)
    assert.equal(scanned.evidenceSummary.sources.length, 1)
    assert.equal(scanned.evidenceSummary.sources[0].runId, 'wb_authorrun_01')
    assert.ok(scanned.warnings.some(item => item.includes('哈希不匹配')))
    assert.equal((await listAuthorPreferences(dir, project.id)).project.length, fromRun.added)
  })
})

// ---------------------------------------------------------------------------
// Preference confirmation, editing, status, undo, global/project isolation

test('confirmAuthorPreference activates a pending candidate, writes the official profile, and edit/disable/undo stay consistent', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await acceptText(dir, project.id, 'ch_001', AUTHOR_CHAPTER_1)
    const generated = await generateStyleProfile(dir, project.id)
    const analyzed = await analyzeAuthorEditPreferences(dir, project.id, {
      before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'author-confirmed',
    })
    const candidates = analyzed.candidates
    assert.ok(candidates.length >= 6)
    const [candA, candB, candC, candD] = candidates
    const preferencesPath = join(dir, project.directory, '.novel', 'style', 'preferences.json')

    await assert.rejects(() => confirmAuthorPreference(dir, project.id, { id: candA.id }), error => error instanceof LibraryError && error.code === 'confirmation-required')
    await assert.rejects(() => confirmAuthorPreference(dir, project.id, { confirmed: true }), error => error instanceof LibraryError && error.code === 'invalid-preference-id')
    await assert.rejects(() => confirmAuthorPreference(dir, project.id, { id: 'pref_missing', confirmed: true }), error => error instanceof LibraryError && error.code === 'preference-not-found')
    await assert.rejects(() => setAuthorPreferenceStatus(dir, project.id, { id: candC.id, status: 'active' }), error => error instanceof LibraryError && error.code === 'confirmation-required')

    const confirmedA = await confirmAuthorPreference(dir, project.id, { id: candA.id, confirmed: true })
    assert.equal(confirmedA.preference.status, 'active')
    assert.equal(confirmedA.preference.source, 'author-confirmed')
    assert.equal(confirmedA.preference.scope, 'project')
    assert.ok(confirmedA.preference.confirmedAt.length > 0)
    assert.equal(confirmedA.preference.revision, candA.revision + 1)
    assert.equal(confirmedA.preference.history.length, 1)
    assert.equal(confirmedA.preference.history[0].status, 'pending')
    assert.equal(confirmedA.preference.history[0].text, candA.text)
    assert.ok(confirmedA.active.some(item => item.id === candA.id))
    assert.deepEqual(confirmedA.profile.subjective.confirmedPreferenceIds, [candA.id])
    assert.equal(confirmedA.profile.subjective.confirmedRules.length, 1)
    assert.deepEqual(confirmedA.profile.subjective.confirmedRules[0], { id: candA.id, text: candA.text, category: candA.category, scope: 'project' })
    assert.ok(confirmedA.profile.subjective.confirmedAt.length > 0)
    assert.ok(confirmedA.profile.revision > generated.profile.revision)
    const profileOnDisk = JSON.parse(await readFile(join(dir, project.directory, '.novel', 'style', 'profile.json'), 'utf8'))
    assert.deepEqual(profileOnDisk.subjective.confirmedPreferenceIds, [candA.id])
    assert.ok((await listAuthorPreferences(dir, project.id)).active.some(item => item.id === candA.id))

    const confirmedAgain = await confirmAuthorPreference(dir, project.id, { id: candA.id, confirmed: true })
    assert.equal(confirmedAgain.preference.history.length, 1, 'idempotent re-confirm does not add history')
    assert.equal(confirmedAgain.preference.revision, confirmedA.preference.revision)

    const editedText = '对白少用提示语，改用动作和停顿。'
    const confirmedB = await confirmAuthorPreference(dir, project.id, {
      id: candB.id, confirmed: true, editedText, category: 'dialogue', scope: 'project',
    })
    assert.equal(confirmedB.preference.text, editedText)
    assert.equal(confirmedB.preference.category, 'dialogue')
    assert.equal(confirmedB.preference.status, 'active')
    assert.equal(confirmedB.preference.history[0].text, candB.text, 'history keeps the original candidate text')
    assert.deepEqual([...confirmedB.profile.subjective.confirmedPreferenceIds].sort(), [candA.id, candB.id].sort())
    assert.equal(confirmedB.profile.subjective.confirmedRules.find(rule => rule.id === candB.id).text, editedText)

    const updatedText = '对白尽量不用提示语，让动作和停顿承担说明。'
    const updated = await updateAuthorPreference(dir, project.id, { id: candB.id, text: updatedText, category: 'dialogue', confidence: 'medium' })
    assert.equal(updated.preference.text, updatedText)
    assert.equal(updated.preference.confidence, 'medium')
    assert.equal(updated.preference.history.length, 2)
    assert.equal(updated.preference.history[1].status, 'active')
    assert.equal(updated.preference.history[1].text, editedText)
    assert.equal(updated.preference.revision, confirmedB.preference.revision + 1)
    assert.equal(updated.profile.subjective.confirmedRules.find(rule => rule.id === candB.id).text, updatedText)
    await assert.rejects(() => updateAuthorPreference(dir, project.id, { id: candB.id, text: '   ' }), error => error instanceof LibraryError && error.code === 'invalid-preference-text')
    await assert.rejects(() => updateAuthorPreference(dir, project.id, { id: candB.id, confidence: 'certain' }), error => error instanceof LibraryError && error.code === 'invalid-field')
    await assert.rejects(() => updateAuthorPreference(dir, project.id, { id: candB.id, text: candA.text }), error => error instanceof LibraryError && error.code === 'duplicate-preference')
    await assert.rejects(() => updateAuthorPreference(dir, project.id, { id: 'pref_missing', text: 'x' }), error => error instanceof LibraryError && error.code === 'preference-not-found')

    let listed = await listAuthorPreferences(dir, project.id)
    assert.deepEqual(listed.project.find(item => item.id === candB.id).evidence, confirmedB.preference.evidence, 'history/edits keep evidence')
    assert.equal(listed.project.find(item => item.id === candB.id).text, updatedText)

    // Disable/reactivate an active rule and check the profile mirror is updated each time.
    const disabled = await setAuthorPreferenceStatus(dir, project.id, { id: candA.id, status: 'disabled' })
    assert.equal(disabled.preference.status, 'disabled')
    assert.ok(!disabled.active.some(item => item.id === candA.id))
    assert.deepEqual(disabled.profile.subjective.confirmedPreferenceIds, [candB.id])
    assert.ok(disabled.preference.history.length >= 1)
    const reactivated = await setAuthorPreferenceStatus(dir, project.id, { id: candA.id, status: 'active' })
    assert.equal(reactivated.preference.status, 'active')
    assert.deepEqual([...reactivated.profile.subjective.confirmedPreferenceIds].sort(), [candA.id, candB.id].sort())
    assert.equal(reactivated.profile.subjective.confirmedRules.length, 2)
    const revoked = await setAuthorPreferenceStatus(dir, project.id, { id: candA.id, status: 'revoked' })
    assert.equal(revoked.preference.status, 'revoked')
    assert.deepEqual(revoked.profile.subjective.confirmedPreferenceIds, [candB.id])
    await assert.rejects(() => confirmAuthorPreference(dir, project.id, { id: candA.id, confirmed: true }), error => error instanceof LibraryError && error.code === 'preference-revoked')
    const undoneRevoke = await undoAuthorPreference(dir, project.id, { id: candA.id })
    assert.equal(undoneRevoke.undone, true)
    assert.equal(undoneRevoke.removed, false)
    assert.equal(undoneRevoke.preference.status, 'active', 'undo restores the state before revoke')
    assert.deepEqual([...undoneRevoke.profile.subjective.confirmedPreferenceIds].sort(), [candA.id, candB.id].sort())

    // Undo the text edit, then undo the confirmation itself: B returns to its original pending candidate.
    const undoEdit = await undoAuthorPreference(dir, project.id, { id: candB.id })
    assert.equal(undoEdit.preference.text, editedText)
    assert.equal(undoEdit.preference.status, 'active')
    assert.equal(undoEdit.preference.history.length, 1)
    const undoConfirm = await undoAuthorPreference(dir, project.id, { id: candB.id })
    assert.equal(undoConfirm.preference.status, 'pending')
    assert.equal(undoConfirm.preference.text, candB.text)
    assert.equal(undoConfirm.preference.confirmedAt, '')
    assert.equal(undoConfirm.preference.history.length, 0)
    assert.deepEqual(undoConfirm.profile.subjective.confirmedPreferenceIds, [candA.id])
    assert.deepEqual(undoConfirm.profile.subjective.confirmedRules.map(rule => rule.id), [candA.id])

    // Never-confirmed pending candidates can be removed by undo; active rules without history cannot.
    const pendingBefore = (await listAuthorPreferences(dir, project.id)).project.length
    const removed = await undoAuthorPreference(dir, project.id, { id: candC.id })
    assert.equal(removed.removed, true)
    assert.equal(removed.undone, true)
    assert.equal(removed.preference.removed, true)
    listed = await listAuthorPreferences(dir, project.id)
    assert.equal(listed.project.length, pendingBefore - 1)
    assert.ok(!listed.project.some(item => item.id === candC.id))
    await assert.rejects(() => undoAuthorPreference(dir, project.id, { id: candC.id }), error => error instanceof LibraryError && error.code === 'preference-not-found')
    await assert.rejects(() => undoAuthorPreference(dir, project.id, { id: 'pref_missing' }), error => error instanceof LibraryError && error.code === 'preference-not-found')
    // candD is still pending and was persisted untouched.
    assert.equal(listed.project.find(item => item.id === candD.id).status, 'pending')
    const persisted = JSON.parse(await readFile(preferencesPath, 'utf8'))
    assert.ok(persisted.preferences.some(item => item.id === candD.id && item.status === 'pending'))
    assert.ok(persisted.preferences.every(item => item.history.length <= 20))
  })
})

test('global author preferences are shared across projects while project preferences stay isolated', async () => {
  await withTempDir(async dir => {
    const projectA = await makeProject(dir, { name: '甲项目' })
    const projectB = await makeProject(dir, { name: '乙项目', title: '乙项目' })
    await acceptText(dir, projectA.id, 'ch_001', AUTHOR_CHAPTER_1)
    const generatedA = await generateStyleProfile(dir, projectA.id)
    const analyzedA = await analyzeAuthorEditPreferences(dir, projectA.id, { before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'author-confirmed' })
    const [globalCandidate, projectCandidate] = analyzedA.candidates
    const globalPath = join(dir, ...GLOBAL_STYLE_PREFERENCES_REL.split('/'))

    const confirmedGlobal = await confirmAuthorPreference(dir, projectA.id, { id: globalCandidate.id, confirmed: true, scope: 'global' })
    assert.equal(confirmedGlobal.preference.scope, 'global')
    assert.equal(confirmedGlobal.preference.status, 'active')
    assert.equal(await fileExists(globalPath), true)
    const globalFile = JSON.parse(await readFile(globalPath, 'utf8'))
    assert.equal(globalFile.preferences.length, 1)
    assert.equal(globalFile.preferences[0].id, globalCandidate.id)
    assert.equal(globalFile.preferences[0].scope, 'global')
    assert.equal(globalFile.preferences[0].status, 'active')
    let listedA = await listAuthorPreferences(dir, projectA.id)
    assert.ok(!listedA.project.some(item => item.id === globalCandidate.id), 'confirmed global preference moved out of the project file')
    assert.ok(listedA.global.some(item => item.id === globalCandidate.id))
    assert.deepEqual(listedA.active.map(item => item.id), [globalCandidate.id])
    assert.ok(confirmedGlobal.profile.subjective.confirmedPreferenceIds.includes(globalCandidate.id))
    assert.equal(confirmedGlobal.profile.subjective.confirmedRules.find(rule => rule.id === globalCandidate.id).scope, 'global')

    const confirmedProject = await confirmAuthorPreference(dir, projectA.id, { id: projectCandidate.id, confirmed: true })
    assert.equal(confirmedProject.preference.scope, 'project')
    listedA = await listAuthorPreferences(dir, projectA.id)
    assert.deepEqual(new Set(listedA.active.map(item => item.id)), new Set([globalCandidate.id, projectCandidate.id]))
    assert.deepEqual(new Set(confirmedProject.profile.subjective.confirmedPreferenceIds), new Set([globalCandidate.id, projectCandidate.id]))
    assert.ok(generatedA.profile.objective)

    // Project B sees the global rule but none of A's project rules; it has no profile until something is confirmed.
    let listedB = await listAuthorPreferences(dir, projectB.id)
    assert.deepEqual(listedB.project, [])
    assert.deepEqual(listedB.global.map(item => item.id), [globalCandidate.id])
    assert.deepEqual(listedB.active.map(item => item.id), [globalCandidate.id])
    const analyzedB = await analyzeAuthorEditPreferences(dir, projectB.id, { before: EDIT_BEFORE, after: EDIT_AFTER, provenance: 'author-confirmed' })
    assert.ok(analyzedB.added >= 1)
    // The first candidate text equals the already-active global rule, so pick a different pending candidate.
    const candidateB = analyzedB.candidates.find(item => item.normalizedText !== globalCandidate.normalizedText)
    assert.ok(candidateB)
    await assert.rejects(
      () => confirmAuthorPreference(dir, projectB.id, { id: analyzedB.candidates[0].id, confirmed: true }),
      error => error instanceof LibraryError && error.code === 'duplicate-preference',
    )
    const confirmedB = await confirmAuthorPreference(dir, projectB.id, { id: candidateB.id, confirmed: true })
    assert.equal(confirmedB.preference.scope, 'project')
    assert.equal(confirmedB.profile.objective, null, 'confirming in a project without a profile creates a subjective-only minimal profile')
    assert.deepEqual(new Set(confirmedB.profile.subjective.confirmedPreferenceIds), new Set([globalCandidate.id, candidateB.id]))
    listedB = await listAuthorPreferences(dir, projectB.id)
    assert.deepEqual(listedB.active.map(item => item.id), [candidateB.id, globalCandidate.id])
    assert.deepEqual(JSON.parse(await readFile(globalPath, 'utf8')).preferences.map(item => item.id), [globalCandidate.id])
    assert.ok(!listedA.project.some(item => item.id === candidateB.id), 'B project preference never leaks into A')
    assert.ok(!listedB.project.some(item => item.id === projectCandidate.id), 'A project preference never leaks into B')

    // Editing the global rule from A is immediately visible in B's merged active list and persisted.
    const newGlobalText = '全局规则：少用套话，把情绪落到具体动作上。'
    const updatedGlobal = await updateAuthorPreference(dir, projectA.id, { id: globalCandidate.id, text: newGlobalText })
    assert.equal(updatedGlobal.preference.scope, 'global')
    assert.equal(updatedGlobal.preference.text, newGlobalText)
    assert.ok(!(await listAuthorPreferences(dir, projectA.id)).project.some(item => item.id === globalCandidate.id))
    assert.equal((await listAuthorPreferences(dir, projectB.id)).active.find(item => item.id === globalCandidate.id).text, newGlobalText)
    assert.equal(JSON.parse(await readFile(globalPath, 'utf8')).preferences[0].text, newGlobalText)

    // Disabling the global rule from A removes it from active lists and from A's profile mirror; undo restores it.
    const disabledGlobal = await setAuthorPreferenceStatus(dir, projectA.id, { id: globalCandidate.id, status: 'disabled' })
    assert.equal(disabledGlobal.preference.status, 'disabled')
    assert.deepEqual(disabledGlobal.profile.subjective.confirmedPreferenceIds.filter(id => id === globalCandidate.id), [])
    assert.ok(!(await listAuthorPreferences(dir, projectB.id)).active.some(item => item.id === globalCandidate.id))
    assert.ok(!(await listAuthorPreferences(dir, projectA.id)).active.some(item => item.id === globalCandidate.id))
    const restoredGlobal = await undoAuthorPreference(dir, projectA.id, { id: globalCandidate.id })
    assert.equal(restoredGlobal.preference.status, 'active')
    assert.equal(restoredGlobal.preference.text, newGlobalText)
    assert.ok(restoredGlobal.profile.subjective.confirmedPreferenceIds.includes(globalCandidate.id))
    assert.ok((await listAuthorPreferences(dir, projectB.id)).active.some(item => item.id === globalCandidate.id))

    // Undoing B's project confirmation returns it to pending without touching A or the global file.
    const undoneB = await undoAuthorPreference(dir, projectB.id, { id: candidateB.id })
    assert.equal(undoneB.preference.status, 'pending')
    assert.equal(undoneB.preference.scope, 'project')
    assert.deepEqual(undoneB.profile.subjective.confirmedPreferenceIds, [globalCandidate.id])
    assert.deepEqual((await listAuthorPreferences(dir, projectA.id)).active.map(item => item.id).sort(), [globalCandidate.id, projectCandidate.id].sort())
  })
})

// ---------------------------------------------------------------------------
// Style drift (evidence only) and voice helpers

const DRIFT_BASELINE = [
  '清晨的风沿着河岸吹过来，把集市上潮湿的布棚吹得鼓起来。',
  '他把木格摆正，又用布巾擦去案板上的水汽。',
  '他抬头看了看东边的云，估摸着午后会有一场雨。',
  '石桥另一头，她挑着柴火，把担子换了肩，沿着台阶慢慢走下来。',
  '桥下的水声盖过了远处的吆喝，几片菜叶顺着水流打了几个转。',
  '她在药铺门口停下脚步，把竹篮放在脚边，理了理被风吹乱的头发。',
  '他正低头拨算盘，算珠碰撞的声音一下接一下。',
  '街上的人渐渐多了，他们踩着石板走过，留下两道湿痕。',
  '他接过伙计递来的药包，仔细折好纸角，才放进怀里。',
  '日头从云后露出来，街面亮了一截，屋檐滴水却还没停。',
].join('\n')

const DRIFT_DIALOGUE = [
  '“你听见了吗？”她问。', '“听见了。”他说。', '“那是什么声音？”她压低嗓音问。', '“风。”他答。',
  '“风会这样响吗？”她问。', '“也许不是风。”他说。', '“那我们去看看。”她说。', '“别急。”他说。',
  '“为什么？”她问。', '“灯灭了。”他答。', '“谁灭了灯？”她问。', '“不知道。”他说。',
  '“你怕吗？”她问。', '“有一点。”他说。', '“那我们等天亮。”她说。', '“好。”他说。',
  '“你听。”她说。', '“又响了。”他说。', '“像是有人在哭。”她说。', '“我去开门。”他说。',
  '雨敲在窗纸上，外面的风一阵紧过一阵。她把手按在门闩上，回头看了一眼。',
].join('\n')

const DRIFT_FIRST_PERSON = [
  '我把伞靠在门边，沿着石阶往下走。',
  '雨从屋檐上落下来，打湿了我的袖口，也打湿了手里的药包。',
  '我回头看了一眼亮着灯的窗子，那里没有人影。',
  '街上的水已经漫过了脚背，每走一步都能听见鞋底挤出的声响。',
  '我把它抱在怀里，顺着墙根往南走，尽量不让雨水打湿纸角。',
  '巷口的灯笼被风吹得左右摇晃，光落在地上，又被水纹揉碎。',
  '我数着脚步往前走，数到第三十步的时候，终于看见那扇半开的木门。',
  '门里传来压低的说话声，我停下脚步，把伞收起，侧耳听了一会儿。',
  '雨声盖住了大半句话，只剩一个名字落进耳朵里。',
  '我站在门外，没有立刻推门，而是把手放在门环上，慢慢数到五。',
  '门忽然从里面拉开，灯光铺了出来。',
].join('\n')

const VOICE_BASELINE = [
  '雨下了半日，院子里的泥地已经积了浅浅一层水。',
  '林晚说：“走吧。”',
  '周行把包袱背好，回头看了看院门。',
  '林晚说：“快些。”',
  '两人沿着巷子往东走，鞋底踩过水洼，发出细碎的声响。',
  '林晚说：“别回头。”',
  '周行没有说话，只把伞往她那边递了递。',
  '巷口的灯在风里晃了晃，照出两道人影。',
  '远处的鼓声传来，一下又一下，渐渐被雨声盖住。',
  '林晚说：“到了。”',
  '他们在一扇旧门前停下，门缝里透出一点微弱的光。',
  '周行抬手敲了三下门，里面很快有了脚步声。',
  '门后传来一声轻响，有人从里面抽开了门闩。',
].join('\n')

const VOICE_CHAPTER = [
  '“我们先在这里等一等吧，等雨小一些再往前走，不然包袱里的药全都要湿透了。”林晚说。',
  '“那我去前面看看，你留在原地别动，听见有人来就敲两下门板。”周行说。',
  '“你小心些，别走太远，这巷子里的路滑得很，前两日才有人在这里摔过一跤，半天都没有爬起来。”林晚压低声音说。',
  '“你们两位站在这里做什么呢，这雨一时半会儿停不了，不如先进屋来坐坐，喝口热水暖暖身子再说。”陈皮笑着说。',
  '“也好，那就麻烦你了，我们先把东西搬进去，等雨停了再商量后面的事情。”林晚说。',
  '雨点打在瓦片上，声音越来越密。林晚望着檐外的水帘，把手拢在袖子里，没有再开口。周行靠着墙，低头看着脚边的水洼，像是在盘算明天一早该走哪条路。',
].join('\n')

const DRIFT_TYPES = ['voice', 'sentence_rhythm', 'paragraph_rhythm', 'dialogue_density', 'psychology', 'repetition', 'pov']
const DRIFT_SEVERITIES = ['info', 'low', 'medium']

function assertDriftShape(result) {
  assert.equal(typeof result.available, 'boolean')
  assert.equal(typeof result.generatedAt, 'string')
  assert.ok(Array.isArray(result.findings))
  assert.equal(typeof result.summary.findingCount, 'number')
  assert.equal(typeof result.disclaimer, 'string')
  if ('renweiFingerprint' in result) assert.ok(result.renweiFingerprint === null || typeof result.renweiFingerprint === 'object')
  for (const finding of result.findings) {
    assert.ok(DRIFT_TYPES.includes(finding.type))
    assert.ok(DRIFT_SEVERITIES.includes(finding.severity), 'drift never produces high/blocker verdicts')
    assert.equal(typeof finding.message, 'string')
    assert.ok(Array.isArray(finding.evidence) && finding.evidence.length > 0)
    assert.notEqual(finding.baselineValue, undefined)
    assert.notEqual(finding.currentValue, undefined)
    assert.equal(typeof finding.disclaimer, 'string')
  }
  assert.equal(result.summary.findingCount, result.findings.length)
}

test('checkStyleDrift compares the persisted baseline with a chapter and returns only wide, evidence-style findings', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    const generated = await generateStyleProfile(dir, project.id, {
      includeAccepted: false,
      samples: [{ title: '漂移基线', origin: 'author', text: DRIFT_BASELINE }],
    })
    assert.equal(generated.profile.objective.narrativePerson.dominant, 'third')
    assert.equal(generated.profile.objective.dialogue.ratio, 0)
    const profilePath = join(dir, project.directory, '.novel', 'style', 'profile.json')
    const profileRawBefore = await readFile(profilePath, 'utf8')

    const other = await makeProject(dir, { name: '无档案项目' })
    const unavailable = await checkStyleDrift(dir, other.id, { chapter: 'ch_001' })
    assert.equal(unavailable.available, false)
    assert.equal(unavailable.baselineRevision, null)
    assert.equal(unavailable.chapter, 'ch_001')
    assert.deepEqual(unavailable.findings, [])
    assert.equal(unavailable.summary.findingCount, 0)
    assert.equal(typeof unavailable.disclaimer, 'string')
    assertDriftShape(unavailable)
    await assert.rejects(() => checkStyleDrift(dir, other.id, {}), error => error instanceof LibraryError && error.code === 'invalid-chapter-id')
    await assert.rejects(() => checkStyleDrift(dir, other.id, { chapter: 'ch_001', version: 'bad' }), error => error instanceof LibraryError && error.code === 'invalid-version')

    // Identical-to-baseline chapter: no statistical drift finding.
    const sameDraft = await saveChapterDraft(dir, project.id, { chapter: 'ch_001', content: DRIFT_BASELINE })
    const same = await checkStyleDrift(dir, project.id, { chapter: 'ch_001' })
    assert.equal(same.available, true)
    assert.equal(same.baselineRevision, generated.profile.revision)
    assert.equal(same.chapter, 'ch_001')
    assert.equal(same.version, sameDraft.version)
    assert.deepEqual(same.findings, [])
    assert.equal(same.summary.findingCount, 0)
    assert.ok(same.summary.note.includes('宽松'))
    assert.ok(same.disclaimer.includes('不自动修改正文'))
    assertDriftShape(same)

    // A very short chapter is not compared (stable structure, explanatory note).
    const shortDraft = await saveChapterDraft(dir, project.id, { chapter: 'ch_001', content: '太短了。' })
    const short = await checkStyleDrift(dir, project.id, { chapter: 'ch_001' })
    assert.equal(short.available, true)
    assert.equal(short.version, shortDraft.version)
    assert.deepEqual(short.findings, [])
    assert.ok(short.summary.note.includes('样本不足'))
    assertDriftShape(short)

    // Dialogue-heavy chapter: valid scene choice, reported only as info/low evidence.
    const heavyDraft = await saveChapterDraft(dir, project.id, { chapter: 'ch_001', content: DRIFT_DIALOGUE })
    const heavy = await checkStyleDrift(dir, project.id, { chapter: 'ch_001' })
    assert.equal(heavy.available, true)
    assert.equal(heavy.version, heavyDraft.version)
    assertDriftShape(heavy)
    const heavyTypes = heavy.findings.map(finding => finding.type)
    assert.ok(heavyTypes.includes('sentence_rhythm'), `sentence_rhythm expected, got ${heavyTypes.join(',')}`)
    assert.ok(heavyTypes.includes('dialogue_density'), `dialogue_density expected, got ${heavyTypes.join(',')}`)
    const dialogueFinding = heavy.findings.find(finding => finding.type === 'dialogue_density')
    assert.ok(dialogueFinding.severity === 'info')
    assert.ok(dialogueFinding.baselineValue === 0)
    assert.ok(dialogueFinding.currentValue >= 0.38)
    assert.ok(heavy.findings.every(finding => finding.severity !== 'high' && finding.severity !== 'blocker'))
    assert.ok(heavy.summary.bySeverity.high === undefined && heavy.summary.bySeverity.blocker === undefined)

    // First-person chapter: POV shift is flagged at most as medium and never blocks.
    const povDraft = await saveChapterDraft(dir, project.id, { chapter: 'ch_001', content: DRIFT_FIRST_PERSON })
    const pov = await checkStyleDrift(dir, project.id, { chapter: 'ch_001', version: povDraft.version })
    assert.equal(pov.available, true)
    assert.equal(pov.version, povDraft.version)
    assertDriftShape(pov)
    const povFinding = pov.findings.find(finding => finding.type === 'pov')
    assert.ok(povFinding, `pov expected, got ${pov.findings.map(finding => finding.type).join(',')}`)
    assert.equal(povFinding.severity, 'medium')
    assert.equal(povFinding.baselineValue, 'third')
    assert.equal(povFinding.currentValue, 'first')
    assert.ok(povFinding.message.includes('审稿参考'))

    // Repetition spike is a low-confidence evidence hint.
    const repeatedDraft = await saveChapterDraft(dir, project.id, {
      chapter: 'ch_001',
      content: `${DRIFT_BASELINE}\n${'他把伞收了回来。'.repeat(4)}`,
    })
    const repeated = await checkStyleDrift(dir, project.id, { chapter: 'ch_001' })
    assert.equal(repeated.version, repeatedDraft.version)
    assertDriftShape(repeated)
    const repetitionFinding = repeated.findings.find(finding => finding.type === 'repetition')
    assert.ok(repetitionFinding)
    assert.equal(repetitionFinding.severity, 'low')
    assert.ok(repetitionFinding.message.includes('请人工确认'))
    assert.ok(repetitionFinding.evidence.some(item => item.kind === 'metric'))

    // Drift is read-only: neither the profile nor the latest draft was rewritten.
    assert.equal(await readFile(profilePath, 'utf8'), profileRawBefore)
    assert.equal((await getStyleProfile(dir, project.id)).revision, generated.profile.revision)
  })
})

test('checkStyleDrift voice hints combine character-card completeness and heuristic dialogue length without hard conclusions', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    const lin = await saveCharacter(dir, project.id, { name: '林晚', fields: FULL_VOICE_FIELDS })
    const chen = await saveCharacter(dir, project.id, { name: '陈皮', fields: { speechHabits: '爱插话' } })
    const generated = await generateStyleProfile(dir, project.id, {
      includeAccepted: false,
      samples: [{ title: '声线基线', origin: 'author', text: VOICE_BASELINE }],
    })
    const baselineVoice = generated.profile.objective.characterVoices.find(voice => voice.name === '林晚')
    assert.ok(baselineVoice, 'baseline keeps per-character dialogue observations')
    assert.ok(baselineVoice.segments >= 2)
    assert.ok(baselineVoice.avgDialogueChars < 10)

    await saveChapterDraft(dir, project.id, { chapter: 'ch_001', content: VOICE_CHAPTER })
    const drift = await checkStyleDrift(dir, project.id, { chapter: 'ch_001' })
    assert.equal(drift.available, true)
    assertDriftShape(drift)
    const voiceFindings = drift.findings.filter(finding => finding.type === 'voice')
    assert.ok(voiceFindings.length >= 2)

    const linFinding = voiceFindings.find(finding => finding.message.includes('林晚') && finding.evidence.some(item => item.kind === 'metric'))
    assert.ok(linFinding)
    assert.equal(linFinding.severity, 'low')
    assert.ok(linFinding.baselineValue < 10)
    assert.ok(linFinding.currentValue > linFinding.baselineValue + 12)
    assert.ok(linFinding.message.includes('低置信'))
    assert.ok(linFinding.message.includes('不作硬结论'))
    const metric = linFinding.evidence.find(item => item.kind === 'metric')
    assert.equal(metric.characterId, lin.id)
    assert.ok(metric.currentSegments >= 2 && metric.baselineSegments >= 2)
    const quoteEvidence = linFinding.evidence.filter(item => item.kind === 'quote')
    assert.ok(quoteEvidence.length >= 1)
    assert.ok(quoteEvidence.every(item => item.quote.length <= 60))
    assert.ok(!voiceFindings.some(finding => finding.message.includes('林晚') && finding.evidence.some(item => item.kind === 'missing-fields')), 'a complete voice card is not reported as missing')

    const chenFinding = voiceFindings.find(finding => finding.message.includes('陈皮'))
    assert.ok(chenFinding)
    assert.equal(chenFinding.severity, 'info')
    assert.ok(chenFinding.message.includes('声线字段'))
    const missingEvidence = chenFinding.evidence.find(item => item.kind === 'missing-fields')
    assert.ok(missingEvidence)
    assert.equal(missingEvidence.characterId, chen.id)
    assert.ok(missingEvidence.missing.includes('speechLength'))
    assert.ok(missingEvidence.missing.includes('speechVocabulary'))
    assert.ok(!missingEvidence.missing.includes('speechHabits'))
    assert.equal(chenFinding.baselineValue, 0.125)
    assert.ok(chenFinding.message.includes('不构成结论'))
    // All findings remain evidence-level; nothing gates or rewrites the manuscript.
    assert.ok(drift.findings.every(finding => ['info', 'low', 'medium'].includes(finding.severity)))
  })
})

test('voiceCompleteness and describeVoiceProfile report present/missing voice fields without calling a model', () => {
  const empty = voiceCompleteness(null)
  assert.equal(empty.present, 0)
  assert.equal(empty.total, 8)
  assert.equal(empty.ratio, 0)
  assert.equal(empty.complete, false)
  assert.equal(empty.missing.length, 8)
  for (const key of ['speechHabits', 'speechVocabulary', 'speechLength', 'speechUnderPressure', 'speechByRelationship', 'speechFormality', 'speechForbidden', 'subtext']) {
    assert.ok(empty.missing.includes(key), `missing ${key}`)
  }
  assert.ok(empty.missingTitles.includes('语言习惯'))

  const partialCharacter = { name: '陈皮', fields: { speechHabits: '爱插话，句尾常带“嘛”' } }
  const partial = voiceCompleteness(partialCharacter)
  assert.equal(partial.name, '陈皮')
  assert.equal(partial.present, 1)
  assert.equal(partial.total, 8)
  assert.equal(partial.ratio, 0.125)
  assert.equal(partial.complete, false)
  assert.ok(!partial.missing.includes('speechHabits'))
  assert.ok(partial.missing.includes('speechLength'))
  const habitField = partial.fields.find(field => field.key === 'speechHabits')
  assert.equal(habitField.title, '语言习惯')
  assert.equal(habitField.present, true)
  assert.ok(habitField.preview.includes('爱插话'))

  const topLevel = voiceCompleteness({ name: '甲', speechHabits: '短句', speechLength: '不过十言', speechForbidden: '不说文绉绉的话' })
  assert.equal(topLevel.present, 3, 'top-level voice keys are accepted too')
  assert.ok(!topLevel.missing.includes('speechLength'))

  const fullCharacter = { name: '林晚', fields: FULL_VOICE_FIELDS }
  const full = voiceCompleteness(fullCharacter)
  assert.equal(full.present, 8)
  assert.equal(full.ratio, 1)
  assert.equal(full.complete, true)
  assert.deepEqual(full.missing, [])
  assert.deepEqual(full.missingTitles, [])

  const describedPartial = describeVoiceProfile(partialCharacter)
  assert.equal(describedPartial.name, '陈皮')
  assert.equal(describedPartial.complete, false)
  assert.equal(describedPartial.completeness, 0.125)
  assert.equal(describedPartial.ratio, 0.125)
  assert.equal(describedPartial.present.length, 1)
  assert.deepEqual(describedPartial.present[0], { key: 'speechHabits', title: '语言习惯', content: '爱插话，句尾常带“嘛”' })
  assert.equal(describedPartial.missing.length, 7)
  assert.ok(describedPartial.missing.every(item => typeof item.key === 'string' && typeof item.title === 'string'))
  assert.ok(describedPartial.missing.some(item => item.key === 'subtext' && item.title.length > 0))
  assert.ok(describedPartial.summary.includes('1/8'))
  assert.ok(describedPartial.summary.includes('缺少'))
  assert.ok(describedPartial.note.includes('不自动代填'))
  assert.doesNotThrow(() => JSON.stringify(describedPartial))

  const describedFull = describeVoiceProfile(fullCharacter)
  assert.equal(describedFull.complete, true)
  assert.equal(describedFull.present.length, 8)
  assert.deepEqual(describedFull.missing, [])
  assert.ok(describedFull.summary.includes('完整'))
  assert.equal(describeVoiceProfile(null).completeness, 0)
})

// ---------------------------------------------------------------------------
// Detector settings persistence

test('getDetectorSettings/saveDetectorSettings validate and persist genre, thresholds, exceptions and custom rules', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    const settingsPath = join(dir, project.directory, '.novel', 'style', 'detector-settings.json')
    assert.equal(await fileExists(settingsPath), false)
    const defaults = await getDetectorSettings(dir, project.id)
    assert.deepEqual(defaults, {
      formatVersion: 1,
      genre: '古言',
      thresholds: {},
      disabledRules: [],
      exceptions: [],
      customRules: [],
      whitelist: [],
      whitelistHistory: [],
      updatedAt: '',
      revision: 0,
    })

    const saved = await saveDetectorSettings(dir, project.id, {
      genre: '悬疑',
      thresholds: {
        'cliche-lexicon': 3,
        'intensifier-cluster': { minCount: 6, minDensity: 20 },
        'no-such-rule': 5,
      },
      disabledRules: ['tidy-dialogue', 'unknown-rule'],
      exceptions: [{ ruleId: 'cliche-lexicon', phrases: ['嘴角勾起一抹'] }],
      customRules: [
        { id: 'my-custom', label: '口头禅', patterns: ['老实说', 're:然而[^。！？]{0,8}却'], threshold: 2, suggestion: '少说口头禅', severity: 'high' },
      ],
    })
    assert.equal(saved.formatVersion, 1)
    assert.equal(saved.genre, '悬疑')
    assert.deepEqual(saved.thresholds, { 'cliche-lexicon': 3, 'intensifier-cluster': { minCount: 6, minDensity: 20 } })
    assert.deepEqual(saved.disabledRules, ['tidy-dialogue'])
    assert.deepEqual(saved.exceptions, [{ ruleId: 'cliche-lexicon', phrases: ['嘴角勾起一抹'] }])
    assert.equal(saved.customRules.length, 1)
    assert.equal(saved.customRules[0].id, 'my-custom')
    assert.equal(saved.customRules[0].label, '口头禅')
    assert.equal(saved.customRules[0].threshold, 2)
    assert.equal(saved.customRules[0].severity, 'low', 'custom severity is clamped to low/medium')
    assert.equal(saved.customRules[0].suggestion, '少说口头禅')
    assert.deepEqual(saved.customRules[0].patterns, [
      { type: 'literal', value: '老实说' },
      { type: 'regex', source: '然而[^。！？]{0,8}却', flags: 'u' },
    ])
    assert.equal(saved.revision, 1)
    assert.equal(typeof saved.updatedAt, 'string')
    assert.ok(Array.isArray(saved.warnings))
    assert.ok(saved.warnings.some(item => item.includes('unknown-rule')))

    assert.equal(await fileExists(settingsPath), true)
    const loaded = await getDetectorSettings(dir, project.id)
    const { warnings: _warnings, ...savedWithoutWarnings } = saved
    assert.deepEqual(loaded, savedWithoutWarnings)
    assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).genre, '悬疑')

    // Saved settings can be fed straight into detectAiTone: genre preset base + explicit overrides + exceptions + custom rule.
    const text = '他眼中闪过一丝光。\n她眼中闪过一丝痛。\n他眼中闪过一丝怒。\n她嘴角勾起一抹笑。\n他老实说，这件事不好办。\n她老实说，自己也没把握。'
    const detected = detectAiTone(text, loaded)
    const cliche = findingFor(detected, 'cliche-lexicon')
    assert.ok(cliche)
    assert.equal(cliche.threshold, 3, 'stored threshold overrides the genre preset')
    assert.equal(cliche.count, 3, 'the excepted phrase is removed from the count')
    assert.deepEqual(cliche.locations.map(location => location.quote), ['眼中闪过一丝', '眼中闪过一丝', '眼中闪过一丝'])
    const custom = findingFor(detected, 'my-custom')
    assert.ok(custom)
    assert.equal(custom.kind, 'style_signal')
    assert.equal(custom.severity, 'low')
    assert.equal(custom.count, 2)
    assert.equal(custom.title, '口头禅')
    assert.deepEqual(custom.locations.map(location => location.paragraph), [5, 6])
    assert.equal(findingFor(detected, 'tidy-dialogue'), undefined)

    // Partial update keeps omitted fields.
    const partial = await saveDetectorSettings(dir, project.id, { disabledRules: [] })
    assert.equal(partial.revision, 2)
    assert.equal(partial.genre, '悬疑')
    assert.deepEqual(partial.thresholds, { 'cliche-lexicon': 3, 'intensifier-cluster': { minCount: 6, minDensity: 20 } })
    assert.deepEqual(partial.disabledRules, [])
    assert.equal(partial.customRules.length, 1)
    assert.equal(partial.exceptions.length, 1)
    const afterPartial = await getDetectorSettings(dir, project.id)
    assert.equal(afterPartial.revision, 2)
    assert.deepEqual(afterPartial.disabledRules, [])

    // Unsafe regexes and oversized arrays are rejected without touching the stored file.
    const beforeInvalid = await readFile(settingsPath, 'utf8')
    await assert.rejects(
      () => saveDetectorSettings(dir, project.id, { customRules: [{ id: 'evil', patterns: ['re:(a+)+$'] }] }),
      error => error instanceof LibraryError && error.code === 'invalid-custom-rule',
    )
    await assert.rejects(
      () => saveDetectorSettings(dir, project.id, {
        customRules: Array.from({ length: 31 }, (_, index) => ({ id: `rule-${index}`, patterns: ['测试'] })),
      }),
      error => error instanceof LibraryError && error.code === 'invalid-custom-rule',
    )
    await assert.rejects(() => saveDetectorSettings(dir, project.id, { thresholds: [] }), error => error instanceof LibraryError && error.code === 'invalid-detector-settings')
    await assert.rejects(() => saveDetectorSettings(dir, project.id, { disabledRules: 'tidy-dialogue' }), error => error instanceof LibraryError && error.code === 'invalid-detector-settings')
    await assert.rejects(() => saveDetectorSettings(dir, project.id, { exceptions: [{ phrases: ['x', 3] }] }), error => error instanceof LibraryError && error.code === 'invalid-detector-settings')
    assert.equal(await readFile(settingsPath, 'utf8'), beforeInvalid)
    assert.equal((await getDetectorSettings(dir, project.id)).revision, 2)
  })
})
