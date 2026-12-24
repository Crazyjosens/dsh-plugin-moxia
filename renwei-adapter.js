/**
 * renwei（MAXCUK/renwei）固定提交的只读适配层。
 *
 * vendor/renwei/ 下为 MIT 源码的原样副本；本文件只 import 纯 API，不 import
 * 两个 CLI 入口，不启动子进程、不调用模型、不增加运行时依赖。
 *
 * deai: 只把规则命中作为局部改稿证据，不返回/使用 AI 腔指数或 grade 作结论；
 * low 命中保留原文证据，不据此定性或自动改写。
 * fingerprint: 只做文风漂移提醒，不阻断、不自动改写。
 */
import {
  analyzeText,
  buildRules,
  loadRuleBook,
  resolveGenre,
} from './vendor/renwei/skills/renwei-deai/scripts/lib/deai.mjs'
import { paragraphs } from './vendor/renwei/skills/renwei-deai/scripts/lib/zh-text.mjs'
import {
  METRICS,
  diffMetrics,
  drift,
  fingerprint,
} from './vendor/renwei/skills/renwei-style/scripts/lib/fingerprint.mjs'

const RENWEI_REPOSITORY = 'https://github.com/MAXCUK/renwei'
const RENWEI_COMMIT = '476dc23138bee549df2fac3f76484552b59a8e57'
const RENWEI_COPYRIGHT = 'Copyright (c) 2026 mol'
const FINGERPRINT_MIN_SAMPLE_HAN = 1500
const FINGERPRINT_MIN_BASELINE_HAN = 1500
const FINGERPRINT_MIN_CURRENT_HAN = 800
const DRIFT_OFF_COUNT_THRESHOLD = 3

/**
 * 描述 vendor 的固定来源与使用边界。供 UI/来源审计读取，不是行为配置。
 */
export const RENWEI_ADOPTION = Object.freeze({
  repository: RENWEI_REPOSITORY,
  commit: RENWEI_COMMIT,
  license: 'MIT',
  copyright: RENWEI_COPYRIGHT,
  licenseFile: 'vendor/renwei/LICENSE',
  files: Object.freeze([
    'vendor/renwei/LICENSE',
    'vendor/renwei/skills/renwei-deai/scripts/deai-check.mjs',
    'vendor/renwei/skills/renwei-deai/scripts/lib/deai.mjs',
    'vendor/renwei/skills/renwei-deai/scripts/lib/zh-text.mjs',
    'vendor/renwei/skills/renwei-deai/data/rules.json',
    'vendor/renwei/skills/renwei-style/scripts/style-fingerprint.mjs',
    'vendor/renwei/skills/renwei-style/scripts/lib/fingerprint.mjs',
    'vendor/renwei/skills/renwei-style/scripts/lib/zh-text.mjs',
  ]),
  scope: Object.freeze({
    deai: '只取规则命中做本地检测证据；不返回、不使用 AI 腔指数或等级作为结论；low 项不直接定性、不自动改写。',
    fingerprint: '仅作文风漂移提醒；不阻断、不自动改写；低样本置信度标注。',
    runtime: '直接 import vendor 的纯 API；不 import CLI 入口、不启动子进程、不调用模型、不新增运行时依赖。',
  }),
})

const METRIC_BY_KEY = new Map(METRICS.map((metric) => [metric.key, metric]))
let cachedRuleBook = null

function getRuleBook() {
  if (cachedRuleBook === null) cachedRuleBook = loadRuleBook()
  return cachedRuleBook
}

function emptySeverityCounts() {
  return { high: 0, medium: 0, low: 0 }
}

function unavailableDeai(note, rulesVersion = null) {
  return {
    available: false,
    rulesVersion,
    findings: [],
    rawCounts: {
      total: 0,
      bySeverity: emptySeverityCounts(),
      byRule: {},
      rhythmHints: 0,
    },
    notes: [note],
  }
}

function normalizeDeaiOptions(options) {
  if (options === null || options === undefined) {
    return { genre: 'default', allow: [], limits: {} }
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options 必须是对象')
  }

  const genre = options.genre === undefined || options.genre === null ? 'default' : options.genre
  if (typeof genre !== 'string' || genre.trim() === '') {
    throw new TypeError('options.genre 必须是非空字符串')
  }

  let allow = []
  if (options.allow !== undefined && options.allow !== null) {
    if (typeof options.allow === 'string') {
      allow = options.allow.split(/[,，\s]+/u).filter(Boolean)
    } else if (Array.isArray(options.allow) && options.allow.every((item) => typeof item === 'string')) {
      allow = options.allow
    } else {
      throw new TypeError('options.allow 必须是字符串或字符串数组')
    }
  }

  const limits = {}
  if (options.limits !== undefined && options.limits !== null) {
    if (typeof options.limits !== 'object' || Array.isArray(options.limits)) {
      throw new TypeError('options.limits 必须是规则 id 到非负有限数的映射')
    }
    for (const [ruleId, rawLimit] of Object.entries(options.limits)) {
      const limit = Number(rawLimit)
      if (rawLimit === '' || rawLimit === null || !Number.isFinite(limit) || limit < 0) {
        throw new TypeError(`options.limits.${ruleId} 必须是非负有限数`)
      }
      limits[ruleId] = limit
    }
  }

  return { genre, allow, limits }
}

/**
 * 对上游每个段落（去掉引用前缀后的一个非空行）计算其在原文中的起点。
 * `analyzeText` 只返回 line/column，适配层用它把 column 换算为绝对 offset。
 */
function paragraphStartOffsets(text) {
  const lines = text.split('\n')
  const lineStarts = []
  let cursor = 0
  for (const line of lines) {
    lineStarts.push(cursor)
    cursor += line.length + 1
  }

  const starts = new Map()
  for (const paragraph of paragraphs(text)) {
    const line = lines[paragraph.line - 1] ?? ''
    const leadingWhitespace = line.length - line.trimStart().length
    let start = lineStarts[paragraph.line - 1] + leadingWhitespace
    const rest = line.slice(leadingWhitespace)
    const quotePrefix = rest.match(/^>\s?/u)
    if (quotePrefix) start += quotePrefix[0].length
    starts.set(paragraph.line, start)
  }
  return starts
}

function locateHitOffset(text, starts, hit) {
  if (!hit || typeof hit.match !== 'string' || hit.match.length === 0) return undefined
  const paragraphStart = starts.get(hit.line)

  // 上游已有 line/column；优先使用 column，避免匹配到其他位置的相同短语。
  if (Number.isInteger(paragraphStart) && Number.isInteger(hit.column)) {
    const candidate = paragraphStart + hit.column - 1
    if (text.startsWith(hit.match, candidate)) return candidate
  }

  // 兜底：若上游调整 column 或未提供位置，先在当前段落内 indexOf，再全局查找。
  if (Number.isInteger(paragraphStart)) {
    const inParagraph = text.indexOf(hit.match, paragraphStart)
    if (inParagraph !== -1) return inParagraph
  }
  const anywhere = text.indexOf(hit.match)
  return anywhere === -1 ? undefined : anywhere
}

/**
 * 只读运行 renwei 检测器。
 *
 * @param {string} text 待检查原文（不会被修改）。
 * @param {{ genre?: string, allow?: string | string[], limits?: Record<string, number | string> }} [options]
 *   `genre` 使用上游可选值：default/通用、都市、古风、热血、悬疑及上游别名。
 *   `allow` 跳过规则或类别；`limits` 覆盖单条规则的每万字允许次数。
 * @returns {{
 *   available: boolean,
 *   rulesVersion: number | null,
 *   findings: Array<{
 *     ruleId: string, title: string, scope: string, severity?: string,
 *     quote: string, offset?: number, count?: number, suggestion: string, raw: object
 *   }>,
 *   rawCounts: { total: number, bySeverity: {high:number,medium:number,low:number}, byRule: Record<string, number>, rhythmHints: number },
 *   notes: string[]
 * }}
 *   `count` 为上游该规则去重叠后的命中总数；每条 finding 对应一个具体命中位置。
 */
export function runRenweiDeai(text, options = {}) {
  if (typeof text !== 'string') {
    return unavailableDeai('文本必须是字符串；本次未运行本地检测。')
  }

  let book
  try {
    book = getRuleBook()
  } catch (error) {
    return unavailableDeai(`renwei 规则库不可用：${error instanceof Error ? error.message : String(error)}`)
  }
  const rulesVersion = typeof book.version === 'number' ? book.version : null

  let normalizedOptions
  let rules
  let report
  try {
    normalizedOptions = normalizeDeaiOptions(options)
    const genre = resolveGenre(normalizedOptions.genre)
    rules = buildRules(book, {
      genre,
      allow: normalizedOptions.allow,
      limits: normalizedOptions.limits,
    })
    report = analyzeText(text, rules, book, { allow: normalizedOptions.allow })
  } catch (error) {
    return unavailableDeai(
      `renwei 检测调用失败：${error instanceof Error ? error.message : String(error)}`,
      rulesVersion,
    )
  }

  // 只取规则命中。不把 report.index / report.grade 写入返回值或用于结论。
  const scopeByRuleId = new Map(rules.map((rule) => [rule.id, rule.scope]))
  const starts = paragraphStartOffsets(text)
  const findings = []
  const byRule = {}
  const bySeverity = emptySeverityCounts()

  for (const ruleResult of report.rules) {
    byRule[ruleResult.id] = ruleResult.count
    const scope = scopeByRuleId.get(ruleResult.id) ?? 'all'
    for (const hit of ruleResult.hits) {
      const offset = locateHitOffset(text, starts, hit)
      if (ruleResult.severity in bySeverity) bySeverity[ruleResult.severity] += 1
      findings.push({
        ruleId: ruleResult.id,
        title: ruleResult.name,
        scope,
        ...(ruleResult.severity ? { severity: ruleResult.severity } : {}),
        quote: hit.match,
        ...(offset === undefined ? {} : { offset }),
        count: ruleResult.count,
        suggestion: ruleResult.hint ?? '',
        raw: { rule: ruleResult, hit },
      })
    }
  }

  const notes = []
  if (findings.length === 0) {
    notes.push('未发现可定位的规则命中；零命中不代表文本不存在其他文学问题。')
  } else {
    notes.push('命中仅作本地改稿线索，不等于 AI 生成结论，也不等同于作者身份判断。')
    if (bySeverity.low > 0) {
      notes.push('含 low 级提示：仅作风格线索并保留原文证据，不据此定性为 AI 写作，不自动改写。')
    }
  }
  if (report.rhythm.length > 0) {
    notes.push(`上游另有 ${report.rhythm.length} 条节奏提示；本适配器只返回可定位的规则命中。`)
  }
  if (report.han === 0) notes.push('文本没有可比对的汉字，未产生有效规则命中。')

  return {
    available: true,
    rulesVersion,
    findings,
    rawCounts: {
      total: findings.length,
      bySeverity,
      byRule,
      rhythmHints: report.rhythm.length,
    },
    notes,
  }
}

function unavailableFingerprint(note) {
  return { available: false, metrics: null, notes: [note] }
}

function thresholdForMetric(key) {
  const spec = METRIC_BY_KEY.get(key)
  if (!spec) return null
  return {
    mode: spec.mode,
    tolerance: spec.tol,
    ...(spec.minAbs !== undefined ? { minAbsDelta: spec.minAbs } : {}),
    ...(spec.pct ? { percentagePoints: true } : {}),
  }
}

function comparisonFor(base, current) {
  return diffMetrics(base, current).map((item) => ({
    ...item,
    threshold: thresholdForMetric(item.key),
  }))
}

/**
 * 计算 renwei 文风指纹，可选与基线对照。
 *
 * @param {string} text 当前文本。
 * @param {string | null} [baselineText=null] 基线文本；null/undefined/空字符串 = 不做对照。
 * @returns {{
 *   available: boolean,
 *   metrics: object | null,
 *   comparison?: Array<object>,
 *   drift?: object,
 *   notes: string[]
 * }}
 */
export function runRenweiFingerprint(text, baselineText = null) {
  if (typeof text !== 'string') {
    return unavailableFingerprint('当前文本必须是字符串；本次未计算文风指纹。')
  }
  if (baselineText !== null && baselineText !== undefined && typeof baselineText !== 'string') {
    return unavailableFingerprint('baselineText 必须是字符串或 null；本次未计算文风指纹。')
  }

  let current
  try {
    current = fingerprint([text], ['current'])
  } catch (error) {
    return unavailableFingerprint(
      `renwei 指纹计算失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (current.han === 0) {
    return unavailableFingerprint('当前文本没有可比对的汉字，未计算文风指纹。')
  }

  const hasBaseline = typeof baselineText === 'string' && baselineText.trim() !== ''
  if (!hasBaseline) {
    const notes = ['未提供基线，本次只计算当前文本的文风指标，不做漂移判断。']
    if (typeof baselineText === 'string') notes.push('基线文本为空，未执行对照；仅返回当前指标。')
    notes.push('指标仅作客观描述，仅提醒、不阻断、不自动改写。')
    if (current.han < FINGERPRINT_MIN_SAMPLE_HAN) {
      notes.push(`低样本置信度：当前文本 ${current.han} 汉字（上游建议至少 ${FINGERPRINT_MIN_SAMPLE_HAN} 汉字），指标仅供参考。`)
    }
    return { available: true, metrics: current, notes }
  }

  let base
  try {
    base = fingerprint([baselineText], ['baseline'])
  } catch (error) {
    return unavailableFingerprint(
      `renwei 基线指纹计算失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (base.han === 0) {
    const notes = [
      '基线没有可比对的汉字，未执行对照；仅返回当前文本指标。',
      '指标仅作客观描述，仅提醒、不阻断、不自动改写。',
    ]
    if (current.han < FINGERPRINT_MIN_BASELINE_HAN) {
      notes.push(`低样本置信度：当前文本 ${current.han} 汉字（上游建议至少 ${FINGERPRINT_MIN_BASELINE_HAN} 汉字），指标仅供参考。`)
    }
    return { available: true, metrics: current, notes }
  }

  let comparison
  let upstreamDrift
  try {
    comparison = comparisonFor(base, current)
    upstreamDrift = drift(base, current)
  } catch (error) {
    return unavailableFingerprint(
      `renwei 漂移对照失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const lowConfidence = base.han < FINGERPRINT_MIN_BASELINE_HAN || current.han < FINGERPRINT_MIN_CURRENT_HAN
  const notes = ['文风漂移仅提醒、不阻断、不自动改写；请结合作品类型、场景与作者意图人工判断。']
  if (base.han < FINGERPRINT_MIN_BASELINE_HAN) {
    notes.push(`低样本置信度：基线仅 ${base.han} 汉字（上游建议至少 ${FINGERPRINT_MIN_BASELINE_HAN} 汉字）。`)
  }
  if (current.han < FINGERPRINT_MIN_CURRENT_HAN) {
    notes.push(`低样本置信度：当前稿仅 ${current.han} 汉字（上游建议至少 ${FINGERPRINT_MIN_CURRENT_HAN} 汉字）。`)
  }

  return {
    available: true,
    metrics: current,
    comparison,
    drift: {
      verdict: upstreamDrift.verdict,
      offCount: upstreamDrift.offCount,
      offCountThreshold: DRIFT_OFF_COUNT_THRESHOLD,
      baseHan: base.han,
      currentHan: current.han,
      lowConfidence,
      advisory: true,
      blocking: false,
      autoRewrite: false,
    },
    notes,
  }
}
