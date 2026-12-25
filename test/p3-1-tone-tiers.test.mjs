import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  AI_TONE_TIER_DISCLAIMER,
  AI_TONE_TIER_RULES_SOURCE,
  detectAiTone,
  extractHardErrorFindings,
  normalizeDetectorOptions,
} from '../analytics-core.js'

function tierFinding(detection, tier, ruleId) {
  return (detection.tiers?.[tier] || []).find(finding => finding.ruleId === ruleId)
}

function assertLocationsPointIntoText(text, finding) {
  assert.ok(Array.isArray(finding.locations) && finding.locations.length > 0, `${finding.ruleId} has locations`)
  for (const location of finding.locations) {
    assert.ok(Number.isInteger(location.paragraph) && location.paragraph >= 1)
    assert.ok(Number.isInteger(location.index) && location.index >= 0)
    assert.ok(Number.isInteger(location.length) && location.length > 0)
    assert.equal(text.slice(location.index, location.index + location.length), location.quote, `quote slice matches for ${finding.ruleId}`)
    assert.equal(typeof location.reason, 'string')
    assert.ok(location.reason.length > 0)
  }
}

test('P3-1: rule table is external JSON and clean text produces an empty tier report', () => {
  const table = JSON.parse(readFileSync(new URL('../data/ai-tone-tiers.json', import.meta.url), 'utf8'))
  assert.equal(table.version, 1)
  assert.ok(table.tiers.T1 && table.tiers.T2 && table.tiers.T3)
  assert.ok(Array.isArray(table.rules) && table.rules.length >= 12)

  const clean = '巷口的灯亮了一次。\n老周把铜壶放回炉边，腾出手来添炭。'
  const result = detectAiTone(clean)
  assert.equal(result.tiers.formatVersion, 1)
  assert.equal(result.tiers.rulesVersion, table.version)
  assert.equal(result.tiers.rulesSource, AI_TONE_TIER_RULES_SOURCE)
  assert.equal(AI_TONE_TIER_RULES_SOURCE, 'data/ai-tone-tiers.json')
  assert.deepEqual(result.tiers.T1, [])
  assert.deepEqual(result.tiers.T2, [])
  assert.deepEqual(result.tiers.T3, [])
  assert.deepEqual(result.tiers.summary, { T1: 0, T2: 0, T3: 0, total: 0 })
  assert.equal(result.tiers.disclaimer, AI_TONE_TIER_DISCLAIMER)
  assert.ok(result.tiers.disclaimer.includes('不给出 AI 指数'))
  // Legacy contract stays intact.
  assert.equal(result.method, 'local-deterministic-v1')
  assert.deepEqual(result.summary, { totalFindings: 0, hardErrorCount: 0, styleFindingCount: 0, highestSeverity: 'none' })
  assert.equal(typeof detectAiTone(clean).then, 'undefined')
})

test('P3-1 T1: toxic sentence patterns and their variant outerwear are flagged once with advisory evidence', () => {
  const text = [
    '这不是结束，而是开始。',
    '他看似平静，实则早已打定主意。',
    '你以为她在笑，其实她在哭。',
    '钱不重要，重要的是那封信。',
    '他带着一丝疲惫推开门。',
    '那声音仿佛从井底传来一般。',
    '这一幕让他想起了童年。',
    '当他推开门的时候，屋里没人。',
    '他意识到事情不对。',
    '与此同时，城西也亮起了灯。',
  ].join('\n')
  const result = detectAiTone(text)
  const flip = tierFinding(result, 'T1', 'tone-t1-flip')
  assert.ok(flip, 'flip family fires')
  assert.equal(flip.tier, 'T1')
  assert.equal(flip.kind, 'advisory')
  assert.equal(flip.threshold, 1)
  assert.equal(flip.count, 4, '不是…而是 / 看似…实则 / 你以为…其实 / 不重要…重要的是')
  assertLocationsPointIntoText(text, flip)
  for (const ruleId of ['tone-t1-carry', 'tone-t1-simile', 'tone-t1-let', 'tone-t1-when', 'tone-t1-cognition', 'tone-t1-meantime']) {
    const finding = tierFinding(result, 'T1', ruleId)
    assert.ok(finding, `${ruleId} fires`)
    assert.equal(finding.kind, 'advisory')
    assert.equal(finding.severity, 'low')
    assert.equal(finding.count, 1)
    assert.equal(finding.threshold, 1)
    assertLocationsPointIntoText(text, finding)
  }
  assert.equal(result.tiers.summary.T1, 7)
  assert.equal(result.tiers.summary.total, 7 + result.tiers.summary.T2 + result.tiers.summary.T3)
  // Tier clues never enter the hard gate or the legacy findings list.
  assert.deepEqual(extractHardErrorFindings(result), [])
  assert.equal(result.findings.some(finding => String(finding.ruleId).startsWith('tone-t')), false)
})

test('P3-1 T1: narration-scoped rules skip quoted dialogue, any-scoped rules still apply', () => {
  const dialogue = '“这不是结束，而是开始。”他意识到事情不对。'
  const quoted = detectAiTone(dialogue)
  assert.equal(tierFinding(quoted, 'T1', 'tone-t1-flip'), undefined, 'dialogue is not narration')
  assert.ok(tierFinding(quoted, 'T1', 'tone-t1-cognition'), 'narration after the quote is still scanned')
  const narration = detectAiTone('这不是结束，而是开始。')
  assert.ok(tierFinding(narration, 'T1', 'tone-t1-flip'))
  const meantime = detectAiTone('“与此同时，城门关了。”她说。')
  assert.ok(tierFinding(meantime, 'T1', 'tone-t1-meantime'), 'scope=any is not filtered')
})

test('P3-1 T2: connectors and concessive pairs only fire when clustered in the same paragraph', () => {
  const single = detectAiTone('然而雨没有停。')
  assert.equal(tierFinding(single, 'T2', 'tone-t2-contrast-connectors'), undefined)
  const sameParagraph = '然而雨没有停，不过他还是出了门。'
  const clustered = detectAiTone(sameParagraph)
  const connector = tierFinding(clustered, 'T2', 'tone-t2-contrast-connectors')
  assert.ok(connector)
  assert.equal(connector.tier, 'T2')
  assert.equal(connector.kind, 'advisory')
  assert.equal(connector.count, 2)
  assert.equal(connector.threshold, 2)
  assertLocationsPointIntoText(sameParagraph, connector)
  assert.deepEqual([...new Set(connector.locations.map(location => location.paragraph))], [1])
  const split = detectAiTone('然而雨没有停。\n不过他还是出了门。')
  assert.equal(tierFinding(split, 'T2', 'tone-t2-contrast-connectors'), undefined, 'one hit per paragraph is not a cluster')
  const concessiveText = '虽然天冷，但是屋里有火；尽管风大，他却没关窗。'
  const concessive = tierFinding(detectAiTone(concessiveText), 'T2', 'tone-t2-concessive')
  assert.ok(concessive)
  assert.equal(concessive.count, 2)
  assert.equal(concessive.threshold, 2)
  assertLocationsPointIntoText(concessiveText, concessive)
})

test('P3-1 T3: 「了」 density only fires above average-per-paragraph threshold', () => {
  const dense = Array.from({ length: 3 }, () => '他吃了饭，洗了碗，出了门。').join('\n')
  const result = detectAiTone(dense)
  const finding = tierFinding(result, 'T3', 'tone-t3-le-density')
  assert.ok(finding)
  assert.equal(finding.tier, 'T3')
  assert.equal(finding.kind, 'advisory')
  assert.equal(finding.threshold, 2.5)
  assert.equal(finding.count, 3, 'three high-density paragraphs flagged')
  assert.match(finding.message, /平均每段 3 个/)
  assertLocationsPointIntoText(dense, finding)
  const tooFewParagraphs = detectAiTone(Array.from({ length: 2 }, () => '他吃了饭，洗了碗，出了门。').join('\n'))
  assert.equal(tierFinding(tooFewParagraphs, 'T3', 'tone-t3-le-density'), undefined)
  const sparse = detectAiTone(Array.from({ length: 4 }, () => '他推开门，屋里没人。').join('\n'))
  assert.equal(tierFinding(sparse, 'T3', 'tone-t3-le-density'), undefined)
})

test('P3-1 T3: paragraph uniformity and consecutive full stops only fire past their run thresholds', () => {
  const uniformText = Array.from({ length: 5 }, () => '他推开门。屋里没人。').join('\n')
  const uniform = tierFinding(detectAiTone(uniformText), 'T3', 'tone-t3-paragraph-uniformity')
  assert.ok(uniform)
  assert.equal(uniform.threshold, 5)
  assert.equal(uniform.count, 5)
  assertLocationsPointIntoText(uniformText, uniform)
  const variedText = [...Array.from({ length: 4 }, () => '他推开门。屋里没人。'), '他推开门。屋里没人。灯亮着。窗开着。狗叫了。'].join('\n')
  assert.equal(tierFinding(detectAiTone(variedText), 'T3', 'tone-t3-paragraph-uniformity'), undefined)

  const ten = Array.from({ length: 10 }, () => '他推开门。').join('')
  const run = tierFinding(detectAiTone(ten), 'T3', 'tone-t3-period-run')
  assert.ok(run)
  assert.equal(run.threshold, 10)
  assert.equal(run.count, 10)
  assertLocationsPointIntoText(ten, run)
  const nine = Array.from({ length: 9 }, () => '他推开门。').join('')
  assert.equal(tierFinding(detectAiTone(nine), 'T3', 'tone-t3-period-run'), undefined)
})

test('P3-1 T3: basic words need both count and density; author overrides can disable or except rules', () => {
  const basicText = '重要的事要记清。关键的话要说慢。核心的目标要守住。重要的人要珍惜。关键的步骤要核对。核心的念头要理清。'
  const basic = tierFinding(detectAiTone(basicText), 'T3', 'tone-t3-basic-words')
  assert.ok(basic)
  assert.equal(basic.count, 6)
  assert.equal(basic.threshold, 4)
  assertLocationsPointIntoText(basicText, basic)
  assert.equal(tierFinding(detectAiTone('这件事很重要。'), 'T3', 'tone-t3-basic-words'), undefined)
  // Count passes but density fails in a long text: 4 hits in >2000 chars.
  const diluted = `${'重要的事情要记清。'.repeat(1)}${'他推开门，屋里没人，灯还亮着。'.repeat(120)}`
  assert.equal(tierFinding(detectAiTone(diluted), 'T3', 'tone-t3-basic-words'), undefined)

  const carryText = '他带着一丝疲惫推开门。'
  assert.ok(tierFinding(detectAiTone(carryText), 'T1', 'tone-t1-carry'))
  assert.equal(tierFinding(detectAiTone(carryText, { disabledRules: ['tone-t1-carry'] }), 'T1', 'tone-t1-carry'), undefined)
  assert.equal(tierFinding(detectAiTone(carryText, { exceptions: [{ ruleId: 'tone-t1-carry', phrases: ['带着一丝疲惫'] }] }), 'T1', 'tone-t1-carry'), undefined)
  const normalized = normalizeDetectorOptions({ disabledRules: ['tone-t1-carry', 'tone-t3-le-density'] })
  assert.deepEqual(normalized.warnings, [])
  assert.deepEqual(normalized.disabledRules, ['tone-t1-carry', 'tone-t3-le-density'])
})
