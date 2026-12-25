import test from 'node:test'
import assert from 'node:assert/strict'

import { detectAiTone, extractHardErrorFindings } from '../analytics-core.js'

function findingFor(result, ruleId) {
  return result.findings.find(finding => finding.ruleId === ruleId)
}

test('degeneration rules stay quiet on clean narration and dialogue', () => {
  const text = '雨下了一夜。\n他推开门，把伞收在门边。\n“明天再说吧。”她说。'
  const result = detectAiTone(text)
  assert.deepEqual(result.findings, [])
  assert.deepEqual(result.summary, { totalFindings: 0, hardErrorCount: 0, styleFindingCount: 0, highestSeverity: 'none' })
})

test('placeholder leakage is a high hard error outside dialogue and respects exceptions', () => {
  const text = '他推开门。\n（此处省略）\n“TODO 是什么意思？”她问。'
  const result = detectAiTone(text)
  const finding = findingFor(result, 'placeholder-leak')
  assert.ok(finding)
  assert.equal(finding.kind, 'hard_error')
  assert.equal(finding.severity, 'high')
  assert.equal(finding.count, 1)
  assert.equal(finding.locations[0].paragraph, 2)
  assert.equal(finding.locations[0].quote, '（此处省略）')
  assert.equal(text.slice(finding.locations[0].index, finding.locations[0].index + finding.locations[0].length), '（此处省略）')
  assert.ok(extractHardErrorFindings(result).some(item => item.ruleId === 'placeholder-leak'))

  const exempt = detectAiTone(text, { exceptions: [{ ruleId: 'placeholder-leak', phrases: ['（此处省略）'] }] })
  assert.equal(findingFor(exempt, 'placeholder-leak'), undefined)
  const disabled = detectAiTone(text, { disabledRules: ['placeholder-leak'] })
  assert.equal(findingFor(disabled, 'placeholder-leak'), undefined)
})

test('TODO and 待补充 outside dialogue are reported with exact locations', () => {
  const text = '他推开门。\nTODO：补完这场戏。\n人物的动机待补充。'
  const result = detectAiTone(text)
  const finding = findingFor(result, 'placeholder-leak')
  assert.ok(finding)
  assert.equal(finding.count, 2)
  assert.deepEqual(finding.locations.map(item => item.paragraph), [2, 3])
  assert.deepEqual(finding.locations.map(item => item.quote), ['TODO', '待补充'])
})

test('line-start English assistant openings are high hard errors', () => {
  const text = '他推开门。\nSure, here is the next chapter.\n她抬起头。'
  const result = detectAiTone(text)
  const finding = findingFor(result, 'model-refusal-leak')
  assert.ok(finding)
  assert.equal(finding.kind, 'hard_error')
  assert.equal(finding.severity, 'high')
  assert.equal(finding.count, 1)
  assert.equal(finding.locations[0].paragraph, 2)
  assert.equal(finding.locations[0].quote, 'Sure')

  const inDialogue = detectAiTone('他推开门。\n“Sure, I can do that.”她说。')
  assert.equal(findingFor(inDialogue, 'model-refusal-leak'), undefined)
})

test('existing AI self-reference stays under meta-writing-instruction without duplicate refusal finding', () => {
  const result = detectAiTone('作为 AI，我不能继续写下去。')
  assert.ok(findingFor(result, 'meta-writing-instruction'))
  assert.equal(findingFor(result, 'model-refusal-leak'), undefined)
})

test('Markdown bold residue is surfaced as medium, non-blocking format evidence', () => {
  const text = '他推开门。\n**重点**是她没有回头。'
  const result = detectAiTone(text)
  const finding = findingFor(result, 'markdown-bold-residue')
  assert.ok(finding)
  assert.equal(finding.kind, 'hard_error')
  assert.equal(finding.severity, 'medium')
  assert.equal(finding.count, 1)
  assert.equal(finding.locations[0].quote, '**重点**')
  assert.ok(!extractHardErrorFindings(result).some(item => item.ruleId === 'markdown-bold-residue'))
})

test('engineering terms are medium evidence only in narration, skipped inside dialogue', () => {
  const text = '他推开门。\n卷纲里写着，下一章要收束线索。'
  const result = detectAiTone(text)
  const finding = findingFor(result, 'engineering-meta-leak')
  assert.ok(finding)
  assert.equal(finding.kind, 'hard_error')
  assert.equal(finding.severity, 'medium')
  assert.equal(finding.count, 1)
  assert.equal(finding.locations[0].quote, '卷纲')
  assert.ok(!extractHardErrorFindings(result).some(item => item.ruleId === 'engineering-meta-leak'))

  const dialogue = detectAiTone('他推开门。\n“卷纲里都写好了。”她答。')
  assert.equal(findingFor(dialogue, 'engineering-meta-leak'), undefined)
})
