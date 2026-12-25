/**
 * P3-5 minimal-intervention revision discipline (no external detectors).
 * Pure, local and deterministic:
 * - non-target regions verified byte-identical via SHA-256 comparison
 * - fragment first/last sentence verbatim retention + ±3% length band checks
 *   (advisory for dialogue-block compression / exposition trimming)
 * - adjudication order: author canon & chapter plan > genre knowledge >
 *   structure defaults > detection score
 * - stop-loss on stagnating/worsening rounds and immediate author rollback
 * - deterministic "plot unchanged" heuristic evidence for review only
 */
import { createHash } from 'node:crypto'

export const REVISION_PRIORITY_ORDER = '作者设定与章纲 > 题材知识 > 结构默认值 > 检测分数'

export function hashRevisionText(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
}

function partsHash(chunks) {
  return hashRevisionText(chunks.map(part => `${part.length}:${part}`).join('|'))
}

/** Verify everything outside patched spans is character-for-character untouched. */
export function verifyUntouchedIntegrity(beforeRaw, afterRaw, patches = []) {
  const before = String(beforeRaw ?? '').replace(/\r\n?/g, '\n')
  const after = String(afterRaw ?? '').replace(/\r\n?/g, '\n')
  const spans = []
  for (const patch of patches || []) {
    const find = String(patch?.find ?? patch?.excerpt ?? '').replace(/\r\n?/g, '\n')
    const replace = String(patch?.replace ?? '').replace(/\r\n?/g, '\n')
    const start = find ? before.indexOf(find) : -1
    if (start === -1 || before.indexOf(find, start + 1) !== -1) return { intact: false, reason: 'find-not-unique-in-before' }
    spans.push({ start, end: start + find.length, find, replace })
  }
  spans.sort((a, b) => a.start - b.start)
  let cursor = 0
  let expected = ''
  const outsideBefore = []
  for (const span of spans) {
    if (span.start < cursor) return { intact: false, reason: 'overlapping-spans' }
    const outside = before.slice(cursor, span.start)
    outsideBefore.push(outside)
    expected += outside + span.replace
    cursor = span.end
  }
  const tail = before.slice(cursor)
  outsideBefore.push(tail)
  expected += tail
  const outsideHashBefore = partsHash(outsideBefore)
  return {
    intact: after === expected,
    outsideHashBefore,
    outsideHashAfter: after === expected ? outsideHashBefore : '',
    checkedPatches: spans.length,
  }
}

function splitSentences(text) {
  return String(text || '').match(/[^。！？!?…]+[。！？!?…]*/gu)?.map(item => item.trim()).filter(Boolean) || []
}

export function assessPatchDiscipline({ draft, applied, mustFix = [] } = {}) {
  const text = String(draft ?? '').replace(/\r\n?/g, '\n')
  const patches = Array.isArray(applied?.patches) ? applied.patches : []
  const output = String(applied?.text ?? '').replace(/\r\n?/g, '\n')
  const integrity = verifyUntouchedIntegrity(text, output, patches)
  const advisories = []
  const hardViolations = []
  const perPatch = []

  if (!integrity.intact) hardViolations.push({ code: 'untouched-region-modified', reason: integrity.reason || '非目标区域发生变化' })

  patches.forEach((patch, index) => {
    const find = String(patch.find ?? patch.excerpt ?? '')
    const replace = String(patch.replace || '')
    const lengthRatio = find.length > 0 ? Number((replace.length / find.length).toFixed(4)) : 0
    const withinLengthBand = Math.abs(lengthRatio - 1) <= 0.03
    const sentences = splitSentences(find)
    const multiSentence = sentences.length >= 2
    const firstKept = !multiSentence || (replace !== '' && replace.includes(sentences[0]))
    const lastKept = !multiSentence || (replace !== '' && replace.includes(sentences[sentences.length - 1]))
    const issueEvidence = Number.isInteger(patch.issue) || mustFix.some(issue => issue?.quote && find.includes(String(issue.quote).slice(0, 8)))
    const hasEvidence = issueEvidence || String(patch.reason || '').trim().length >= 4
    perPatch.push({ index, lengthRatio, withinLengthBand, firstKept, lastKept, hasEvidence })

    // Boundary and ±3% length band are preferred discipline; paragraph-scale
    // dialogue compression or deleting redundant explanation is exempt.
    const smallLocalEdit = find.length <= 150 && replace !== ''
    if (smallLocalEdit && multiSentence && (!firstKept || !lastKept)) {
      advisories.push({ code: 'fragment-boundary-changed', index, message: '局部修改改动了片段首句或末句；非必要时应逐字保留首尾句。' })
    }
    if (smallLocalEdit && !withinLengthBand) {
      advisories.push({ code: 'length-band-exceeded', index, lengthRatio, message: `片段长度比 ${lengthRatio}，超出等长改幅 ±3% 优先区间（若为压缩对话/删冗长解释可忽略）。` })
    }
    if (!hasEvidence) {
      advisories.push({ code: 'patch-evidence-weak', index, message: '该补丁未关联明确审稿问题或修改理由，需确认不是无证据润色。' })
    }
  })

  return {
    ok: hardViolations.length === 0,
    priorityOrder: REVISION_PRIORITY_ORDER,
    hardViolations,
    advisories,
    integrity: { intact: integrity.intact, outsideHashBefore: integrity.outsideHashBefore || '', outsideHashAfter: integrity.outsideHashAfter || '' },
    perPatch,
  }
}

function bigramDice(left, right) {
  const a = Array.from(String(left || '').replace(/\s+/gu, ''))
  const b = Array.from(String(right || '').replace(/\s+/gu, ''))
  if (a.length < 2 || b.length < 2) return a.join('') === b.join('') ? 1 : 0
  const counts = new Map()
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a[i] + a[i + 1]
    counts.set(gram, (counts.get(gram) || 0) + 1)
  }
  let inter = 0
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b[i] + b[i + 1]
    const avail = counts.get(gram) || 0
    if (avail > 0) { inter += 1; counts.set(gram, avail - 1) }
  }
  return (2 * inter) / ((a.length - 1) + (b.length - 1))
}

/** Heuristic plot-invariance comparison (advisory; never blocks by itself). */
export function assessPlotInvariance(beforeRaw, afterRaw) {
  const before = String(beforeRaw || '').replace(/\r\n?/g, '\n')
  const after = String(afterRaw || '').replace(/\r\n?/g, '\n')
  const numberRe = /\d+(?:\.\d+)?|[零一二三四五六七八九十百千万两]+(?=[年月日次岁文块个步层级句遍周天分钟])/gu
  const countMap = source => {
    const map = new Map()
    for (const token of source.match(numberRe) || []) map.set(token, (map.get(token) || 0) + 1)
    return map
  }
  const left = countMap(before)
  const right = countMap(after)
  const removedNumbers = []
  const addedNumbers = []
  for (const [token, count] of left) {
    const diff = count - (right.get(token) || 0)
    if (diff > 0) removedNumbers.push(diff > 1 ? `${token}×${diff}` : token)
  }
  for (const [token, count] of right) {
    const diff = count - (left.get(token) || 0)
    if (diff > 0) addedNumbers.push(diff > 1 ? `${token}×${diff}` : token)
  }
  const lastParagraph = source => source.split('\n').map(line => line.trim()).filter(Boolean).pop() || ''
  const endBefore = lastParagraph(before)
  const endAfter = lastParagraph(after)
  const endingSimilarity = Number(bigramDice(endBefore, endAfter).toFixed(3))
  const endingPreserved = endBefore === '' || endingSimilarity >= 0.55
  const suspect = removedNumbers.length > 0 || addedNumbers.length > 0 || !endingPreserved
  const parts = []
  if (removedNumbers.length || addedNumbers.length) parts.push(`数量/时间词变动（减少：${removedNumbers.join('、') || '无'}；新增：${addedNumbers.join('、') || '无'}）`)
  if (!endingPreserved) parts.push(`章末段落相似度仅 ${endingSimilarity}，需核对章末落点/钩子是否被改动`)
  if (parts.length === 0) parts.push('数量词与章末落点未见明显变动（仅为本地启发式证据，仍以审稿核对情节/动机/伏笔为准）')
  return { suspect, removedNumbers, addedNumbers, endingSimilarity, endingPreserved, detail: parts.join('；') }
}

export function isAuthorRollbackFeedback(text) {
  return /不如刚才|不如上一版|不如之前|适得其反|越改越差|改回去|立即回滚|回滚上一版/u.test(String(text || ''))
}

function reviewBurden(entry) {
  const score = Number(entry?.score)
  return (entry?.verdict === 'pass' ? 0 : 10) + (Number.isFinite(score) ? (1 - score) * 10 : 5)
}

/** Stop-loss: immediate rollback on author feedback; stagnation/worsening after revisions. */
export function assessRevisionStopLoss({ revisions = [], reviews = [], authorFeedback = '' } = {}) {
  if (isAuthorRollbackFeedback(authorFeedback)) {
    return { stopLoss: true, action: 'rollback', reason: '作者认为“不如刚才”，立即回滚到上一版草稿。', recentDeltas: [] }
  }
  const reviewed = (revisions || []).map(revision => {
    const beforeReview = [...reviews].reverse().find(item => item.draftFile === revision.fromDraftFile)
    const afterReview = [...reviews].reverse().find(item => item.draftFile === revision.toDraftFile)
    if (!beforeReview || !afterReview) return null
    return { round: revision.round, delta: Number((reviewBurden(afterReview) - reviewBurden(beforeReview)).toFixed(4)) }
  }).filter(Boolean).slice(-2)
  if (reviewed.length === 0) return { stopLoss: false, action: 'continue', reason: '', recentDeltas: [] }
  const last = reviewed[reviewed.length - 1]
  if (last.delta > 0) {
    return { stopLoss: true, action: 'switch-method-or-rollback', reason: `第 ${last.round} 轮修改后问题负担不降反升（质量门分数恶化）。下一轮停止同义词替换式改法：换内容/结构写法，或将恶化片段回滚到修改前表达。`, recentDeltas: reviewed.map(item => item.delta) }
  }
  if (reviewed.length >= 2 && reviewed.every(item => item.delta > -0.01)) {
    return { stopLoss: true, action: 'switch-method-or-rollback', reason: `最近两轮局部修改对同一质量门改善均不足（负担变化 ${reviewed.map(item => item.delta).join(' / ')}）。下一轮必须换修法或回滚，不再重复同类改法。`, recentDeltas: reviewed.map(item => item.delta) }
  }
  return { stopLoss: false, action: 'continue', reason: '', recentDeltas: reviewed.map(item => item.delta) }
}
