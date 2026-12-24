import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  RENWEI_ADOPTION,
  runRenweiDeai,
  runRenweiFingerprint,
} from '../renwei-adapter.js'

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu

function countHan(text) {
  return text.match(HAN_RE)?.length ?? 0
}

test('RENWEI_ADOPTION 固定来源、许可证与采用边界', () => {
  assert.equal(RENWEI_ADOPTION.repository, 'https://github.com/MAXCUK/renwei')
  assert.equal(RENWEI_ADOPTION.commit, '476dc23138bee549df2fac3f76484552b59a8e57')
  assert.equal(RENWEI_ADOPTION.license, 'MIT')
  assert.equal(RENWEI_ADOPTION.copyright, 'Copyright (c) 2026 mol')
  assert.ok(RENWEI_ADOPTION.files.includes('vendor/renwei/LICENSE'))
  assert.ok(RENWEI_ADOPTION.files.includes('vendor/renwei/skills/renwei-deai/scripts/lib/deai.mjs'))
  assert.ok(RENWEI_ADOPTION.files.includes('vendor/renwei/skills/renwei-style/scripts/lib/fingerprint.mjs'))
  assert.match(RENWEI_ADOPTION.scope.deai, /不返回、不使用 AI 腔指数或等级/)
  assert.match(RENWEI_ADOPTION.scope.fingerprint, /仅作文风漂移提醒/)
  assert.match(RENWEI_ADOPTION.scope.runtime, /不启动子进程/)
})

test('deai：同步本地运行、不调用网络/模型，命中带准确原文位置且不返回指数等级', () => {
  const text = '雨后的巷子很安静。\n他眼中闪过一丝不易察觉的笑意，然后转身。\n她低头系好鞋带。\n'
  const originalFetch = globalThis.fetch
  let fetchCalled = false
  globalThis.fetch = () => {
    fetchCalled = true
    throw new Error('adapter must not call the network')
  }
  try {
    const result = runRenweiDeai(text)
    assert.equal(result.available, true)
    assert.equal(result.rulesVersion, 1)
    assert.equal(fetchCalled, false)
    assert.equal(typeof result.then, 'undefined')
    assert.deepEqual(Object.keys(result), ['available', 'rulesVersion', 'findings', 'rawCounts', 'notes'])
    assert.equal('index' in result, false)
    assert.equal('grade' in result, false)

    const ruleIds = new Set(result.findings.map((finding) => finding.ruleId))
    assert.ok(ruleIds.has('cliche.eye-flash'))
    assert.ok(ruleIds.has('cliche.imperceptible'))
    assert.equal(result.rawCounts.bySeverity.high, 2)
    assert.equal(result.rawCounts.byRule['cliche.eye-flash'], 1)
    assert.equal(result.rawCounts.total, result.findings.length)

    for (const finding of result.findings) {
      assert.equal(typeof finding.ruleId, 'string')
      assert.equal(typeof finding.title, 'string')
      assert.ok(['all', 'dialogue', 'narration'].includes(finding.scope))
      assert.ok(finding.severity === undefined || ['high', 'medium', 'low'].includes(finding.severity))
      assert.equal(typeof finding.quote, 'string')
      assert.ok(Number.isInteger(finding.offset))
      assert.equal(text.slice(finding.offset, finding.offset + finding.quote.length), finding.quote)
      assert.equal(typeof finding.suggestion, 'string')
      assert.equal(finding.raw.rule.id, finding.ruleId)
      assert.equal(finding.raw.hit.match, finding.quote)
      assert.equal(finding.count, finding.raw.rule.count)
    }

    const eyeFlash = result.findings.find((finding) => finding.ruleId === 'cliche.eye-flash')
    assert.equal(eyeFlash.quote, '眼中闪过一丝')
    assert.equal(eyeFlash.offset, text.indexOf('眼中闪过一丝'))
    assert.equal(eyeFlash.scope, 'all')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('deai：low 命中只保留原文证据，不直接定性为 AI', () => {
  const text = '他停了一下——又走了。'
  const result = runRenweiDeai(text)
  assert.equal(result.available, true)
  assert.equal(result.findings.length, 1)
  const [finding] = result.findings
  assert.equal(finding.ruleId, 'structure.dash')
  assert.equal(finding.severity, 'low')
  assert.equal(finding.quote, '——')
  assert.equal(finding.offset, text.indexOf('——'))
  assert.equal(result.rawCounts.bySeverity.low, 1)
  assert.ok(result.notes.some((note) => note.includes('low 级提示')))
  assert.ok(result.notes.some((note) => note.includes('不据此定性为 AI 写作')))
  assert.ok(result.notes.some((note) => note.includes('不自动改写')))
  assert.equal('index' in result, false)
  assert.equal('grade' in result, false)
})

test('deai：普通对白不被草率定性，叙述专用结构不误伤引号内台词', () => {
  const naturalDialogue = [
    '雨停了一会儿。',
    '“不是我不想去，而是雨太大了。”她把伞靠在门边。',
    '“那你明天还来吗？”他问。',
    '“看情况。”她说。',
    '他把门拉开，风灌进来。',
    '',
  ].join('\n')
  const natural = runRenweiDeai(naturalDialogue)
  assert.equal(natural.available, true)
  assert.equal(natural.rawCounts.bySeverity.high, 0)
  assert.equal(natural.findings.some((finding) => finding.ruleId === 'structure.not-but'), false)
  assert.equal(natural.findings.some((finding) => finding.severity === 'high'), false)
  assert.ok(natural.notes.some((note) => note.includes('不等于 AI 生成结论')))
  // not-but-loose 的 scope 是 all，仍可留下可定位的 medium 证据；
  // 叙述专用的 structure.not-but 则必须尊重引号遮罩。
  const loose = natural.findings.find((finding) => finding.ruleId === 'structure.not-but-loose')
  assert.ok(loose)
  assert.equal(loose.severity, 'medium')
  assert.equal(loose.quote, '不是我不想去，而是雨太大了')
  assert.equal(naturalDialogue.slice(loose.offset, loose.offset + loose.quote.length), loose.quote)

  const stylizedDialogue = [
    '“我真的没有一丝害怕。”他笑道，“那一刻，我仿佛明白了，命运早就安排好了。”',
    '“别这样说——先把灯点上。”',
    '',
  ].join('\n')
  const stylized = runRenweiDeai(stylizedDialogue)
  assert.equal(stylized.available, true)
  assert.ok(stylized.findings.length > 0)
  assert.equal(stylized.rawCounts.bySeverity.high, 0)
  assert.equal(stylized.rawCounts.bySeverity.medium, 0)
  assert.ok(stylized.findings.every((finding) => finding.severity === 'low'))
  assert.ok(stylized.notes.some((note) => note.includes('不据此定性为 AI 写作')))
})

test('deai：空输入、短文本、非法类型与非法参数安全返回', () => {
  const empty = runRenweiDeai('')
  assert.equal(empty.available, true)
  assert.equal(empty.rulesVersion, 1)
  assert.deepEqual(empty.findings, [])
  assert.equal(empty.rawCounts.total, 0)
  assert.ok(empty.notes.some((note) => note.includes('未发现可定位的规则命中')))

  const whitespace = runRenweiDeai('  \n\t  ')
  assert.equal(whitespace.available, true)
  assert.deepEqual(whitespace.findings, [])

  const tiny = runRenweiDeai('好。')
  assert.equal(tiny.available, true)
  assert.deepEqual(tiny.findings, [])

  const nonString = runRenweiDeai(null)
  assert.equal(nonString.available, false)
  assert.deepEqual(nonString.findings, [])
  assert.ok(nonString.notes.some((note) => note.includes('必须是字符串')))

  const badGenre = runRenweiDeai('普通的一句话。', { genre: '不存在的题材' })
  assert.equal(badGenre.available, false)
  assert.equal(badGenre.rulesVersion, 1)
  assert.deepEqual(badGenre.findings, [])
  assert.ok(badGenre.notes.some((note) => note.includes('检测调用失败')))

  const badOptions = runRenweiDeai('普通的一句话。', [])
  assert.equal(badOptions.available, false)
  assert.ok(badOptions.notes.some((note) => note.includes('检测调用失败')))
})

test('fingerprint：无基线只返回当前指标，并标注低样本置信度', () => {
  const sample = '雨停了一会儿。她推门进来。“你回来了。”他说。'
  const result = runRenweiFingerprint(sample)
  assert.equal(result.available, true)
  assert.equal('comparison' in result, false)
  assert.equal('drift' in result, false)
  assert.equal(result.metrics.han, countHan(sample))
  assert.ok(result.metrics.sentences > 0)
  assert.ok(result.metrics.sentence.avg > 0)
  assert.equal(typeof result.metrics.sentence.cv, 'number')
  assert.equal(typeof result.metrics.paragraph.avgHan, 'number')
  assert.equal(typeof result.metrics.dialogueRatio, 'number')
  assert.equal(typeof result.metrics.punctuation.comma, 'number')
  assert.equal(typeof result.metrics.density.simile, 'number')
  assert.ok(Array.isArray(result.metrics.topWords))
  assert.ok(result.notes.some((note) => note.includes('未提供基线')))
  assert.ok(result.notes.some((note) => note.includes('低样本置信度')))
  assert.ok(result.notes.some((note) => note.includes('仅提醒、不阻断、不自动改写')))

  const emptyBaseline = runRenweiFingerprint(sample, '   ')
  assert.equal(emptyBaseline.available, true)
  assert.equal('comparison' in emptyBaseline, false)
  assert.equal('drift' in emptyBaseline, false)
  assert.ok(emptyBaseline.notes.some((note) => note.includes('基线文本为空')))
})

test('fingerprint：基线对照保留 15 项基线/当前值/阈值，漂移只提醒', () => {
  const baseline = '暮色从河面慢慢升起来，岸边的灯火一盏接着一盏亮了。她把船票折好，放回外衣内侧的口袋里，又低头看了看手表，离最后一班渡船还有二十分钟。风从桥洞里穿过来，带着潮湿的水草气味，她拢紧围巾，沿着石阶往码头走去，脚步不快，也没有回头。'
  const current = [
    '“走！”他喊。',
    '“现在？”她问。',
    '“对！”他把船票一扔，转身就跑。',
    '她追上去，喘着气，笑得停不下来！',
    '“快点！船要开了！”他回头吼。',
    '她迈开步子，鞋底拍在石板上，一下比一下响！',
  ].join('\n')

  const result = runRenweiFingerprint(current, baseline)
  assert.equal(result.available, true)
  assert.equal(result.metrics.han, countHan(current))
  assert.equal(result.comparison.length, 15)
  for (const item of result.comparison) {
    assert.equal(typeof item.base, 'number')
    assert.equal(typeof item.current, 'number')
    assert.equal(typeof item.delta, 'number')
    assert.equal(typeof item.off, 'boolean')
    assert.ok(item.threshold)
    assert.ok(['rel', 'abs'].includes(item.threshold.mode))
    assert.equal(typeof item.threshold.tolerance, 'number')
  }

  const avg = result.comparison.find((item) => item.key === 'sentence.avg')
  assert.deepEqual(avg.threshold, { mode: 'rel', tolerance: 0.2 })
  const exclaim = result.comparison.find((item) => item.key === 'punctuation.exclaim')
  assert.deepEqual(exclaim.threshold, { mode: 'rel', tolerance: 0.6, minAbsDelta: 2 })

  assert.ok(result.drift.offCount >= 3)
  assert.equal(result.drift.verdict, '文风漂移')
  assert.equal(result.drift.offCountThreshold, 3)
  assert.equal(result.drift.baseHan, countHan(baseline))
  assert.equal(result.drift.currentHan, countHan(current))
  assert.equal(result.drift.lowConfidence, true)
  assert.equal(result.drift.advisory, true)
  assert.equal(result.drift.blocking, false)
  assert.equal(result.drift.autoRewrite, false)
  assert.ok(result.notes.some((note) => note.includes('仅提醒、不阻断、不自动改写')))
  assert.ok(result.notes.some((note) => note.includes('低样本置信度：基线')))
  assert.ok(result.notes.some((note) => note.includes('低样本置信度：当前稿')))

  const same = runRenweiFingerprint(baseline, baseline)
  assert.equal(same.available, true)
  assert.equal(same.drift.verdict, '和基线一致')
  assert.equal(same.drift.offCount, 0)
  assert.equal(same.comparison.length, 15)
  assert.ok(same.comparison.every((item) => item.off === false))
})

test('fingerprint：空文本、仅标点、非字符串与短文本安全返回', () => {
  for (const text of ['', '   ', '……', '——']) {
    const result = runRenweiFingerprint(text)
    assert.equal(result.available, false)
    assert.equal(result.metrics, null)
    assert.ok(result.notes.length > 0)
  }

  const nonString = runRenweiFingerprint(null)
  assert.equal(nonString.available, false)
  assert.equal(nonString.metrics, null)

  const badBaseline = runRenweiFingerprint('有一句话。', 42)
  assert.equal(badBaseline.available, false)
  assert.equal(badBaseline.metrics, null)

  const tiny = runRenweiFingerprint('好。')
  assert.equal(tiny.available, true)
  assert.equal(tiny.metrics.han, 1)
  assert.equal('comparison' in tiny, false)
  assert.equal('drift' in tiny, false)
  assert.ok(tiny.notes.some((note) => note.includes('低样本置信度')))
})
