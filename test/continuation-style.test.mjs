import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeText } from '../analytics-core.js'
import { createProject, saveCharacter, saveProjectDocument } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { setProjectSkills } from '../skill-store.js'
import { assembleWritingContext, compactSpecialSkillContent } from '../recommend-core.js'
import { checkDialogueBaseline, runHardRuleChecks } from '../review-core.js'
import { startWorkbench, runWorkbenchRole } from '../workbench-core.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-continuation-style-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('analyzeText tolerates mistyped closing “ and :” typos without counting trailing narration as dialogue', () => {
  const typoText = '他提议道：“工资照算。“\n她笑了。'
  const typoResult = analyzeText(typoText)
  assert.equal(typoResult.dialogueChars, 5)
  assert.equal(typoResult.dialogueSegments, 1)

  const colonTypo = analyzeText('叶成解释道：”这是最好的办法。”')
  assert.equal(colonTypo.dialogueChars, 8)

  const runaway = analyzeText(`“未闭合的开头\n${'这是旁白不是台词。\n'.repeat(10)}结尾。”`)
  assert.equal(runaway.dialogueSegments, 0, 'stale unclosed quote must expire instead of swallowing 10 narration lines')
  assert.equal(runaway.dialogueChars, 0)
})

test('dialogue baseline check is advisory evidence and never changes hard-rule score or blockers', () => {
  const styleProfile = { objective: { dialogue: { ratio: 0.22 } } }
  const dialogueHeavy = Array.from({ length: 20 }, (_, i) => `“这是第${i + 1}句对白，用来把篇幅塞满台词。”`).join('\n')
  const baseline = checkDialogueBaseline(dialogueHeavy, styleProfile)
  assert.equal(baseline.applicable, true)
  assert.equal(baseline.exceeded, true)

  const baseArgs = { text: dialogueHeavy, chapterPlan: {}, memory: {}, styleGuide: '' }
  const withProfile = runHardRuleChecks({ ...baseArgs, styleProfile })
  const withoutProfile = runHardRuleChecks(baseArgs)
  assert.equal(withProfile.score, withoutProfile.score, 'advisory style ratio must not lower hard-rule score')
  assert.deepEqual(withProfile.blockers, withoutProfile.blockers)
  assert.equal(withProfile.dialogueBaseline.exceeded, true)
  assert.equal(withProfile.checks.some(check => check.key === 'dialogueBaseline'), false)
  assert.equal(checkDialogueBaseline(dialogueHeavy, null).applicable, false)
})

test('compactSpecialSkillContent drops meta sections and stays within cap', () => {
  const content = [
    '---\nname: demo\ndescription: "d"\n---',
    '# 示例\n\n> 前言说明',
    '## 0. 如何调用\n\n调用说明废话',
    '## 1. 一句话配方\n\n镜像反转加直男拆台。',
    '## 2. 六个支柱\n\n支柱内容。',
    '## 9. 参考文件\n\nreferences/xxx.md',
  ].join('\n\n')
  const compact = compactSpecialSkillContent(content, 200)
  assert.ok(compact.includes('镜像反转加直男拆台'))
  assert.equal(compact.includes('调用说明废话'), false)
  assert.equal(compact.includes('references/xxx.md'), false)
  assert.ok(compact.length <= 200)
})

test('original baseline and style anchors load ahead of character cores for continuation projects', async () => {
  await withTempDir(async dir => {
    const skillSlug = 'nv-test-continuation-skill'
    const skillDir = join(dir, '.dsh', 'skills', skillSlug)
    await mkdir(skillDir, { recursive: true })
    await writeFile(join(skillDir, 'SKILL.md'), `---\nname: ${skillSlug}\ndescription: "测试专项"\nwhenToUse: "测试"\n---\n\n## 1. 一句话配方\n\n错位轻喜剧。\n`, 'utf8')

    // Build a small synthetic original novel with clearly identifiable narrative paragraphs.
    const blocks = []
    for (let i = 1; i <= 40; i += 1) {
      const paras = []
      for (let p = 0; p < 14; p += 1) {
        paras.push(`第${i}场第${p}段：沈轩把账本折好塞进外套内袋，心里盘算着这个月的房租和违约金。窗外的雨刚停，巷口传来电动车的喇叭声，他没有急着回头，先确认了一遍门有没有锁好。`)
      }
      paras.push('“我们谈谈条件吧。”对面的女人说。')
      paras.push('“条件可以谈，先把上个月的加班费结了。”沈轩拉开椅子坐下，目光落在桌上的合同副本上。')
      blocks.push(`第${i}章 测试章节${i}\n\n${paras.join('\n\n')}\n`)
    }
    await mkdir(join(dir, '.dsh', 'novel-materials', 'texts'), { recursive: true })
    const textRel = '.dsh/novel-materials/texts/test-original.txt'
    await writeFile(join(dir, textRel), blocks.join('\n'), 'utf8')
    const sourcesRel = join(dir, '.dsh', 'novel-materials', 'sources.json')
    await writeFile(sourcesRel, JSON.stringify({
      version: 1,
      sources: [{ id: 'src-cont-1', title: '测试原书', textPath: textRel, skillSlug, rights: { confirmed: true, version: 1 } }],
    }), 'utf8')

    const project = await createProject(dir, {
      name: '续写基线测试', title: '测试续写项目', genre: '都市',
      preferences: '续写原作，保留原作特色。', skills: [skillSlug],
    })
    const pid = project.id
    await setProjectSkills(dir, pid, { skills: [skillSlug] })
    await saveCharacter(dir, pid, { name: '沈轩', fields: { identity: '打工人', speechHabits: '短句直给' } })
    await saveProjectDocument(dir, pid, 'styleGuide', '# 文风锚点\n\n叙述与动作细节交错。\n')
    const vol = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 10 })
    const ch = (await saveChapterPlan(dir, pid, { title: '继续谈判', volume: vol.id, goal: '沈轩与苏晴继续谈条件', pov: '沈轩' })).chapter

    const ctx = await assembleWritingContext(dir, pid, { chapter: ch.id, maxChars: 16000, writeLog: false })
    assert.ok(ctx.text.includes('原作叙事基线与正文样本'))
    assert.ok(ctx.text.includes('第1场第0段') || ctx.text.includes('第40场') || ctx.text.includes('心里盘算着这个月的房租'))
    assert.ok(ctx.text.includes('文风锚点'))
    assert.ok(ctx.text.indexOf('原作叙事基线与正文样本') < ctx.text.indexOf('角色核心档案'), 'original baseline enters before character cards in text order')

    await writeFile(sourcesRel, JSON.stringify({
      version: 1,
      sources: [{ id: 'src-cont-1', title: '测试原书', textPath: textRel, skillSlug, rights: { confirmed: false } }],
    }), 'utf8')
    const unconfirmed = await assembleWritingContext(dir, pid, { chapter: ch.id, maxChars: 16000, writeLog: false })
    assert.equal(unconfirmed.text.includes('原作叙事基线与正文样本'), false, 'unconfirmed rights never enter original samples')
  })
})

test('workbench writer uses continuation system prompt and chapter-plan dialogue guidance', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, {
      name: '续写提示测试', title: '续写提示测试', genre: '都市', preferences: '续写原作，保留原作特色。',
    })
    const pid = project.id
    await saveCharacter(dir, pid, { name: '沈轩', fields: { identity: '打工人', speechHabits: '直给' } })
    const vol = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 10 })
    const ch = (await saveChapterPlan(dir, pid, { title: '账本五百万', volume: vol.id, goal: '沈轩与丁丽议价并拒绝改地点', pov: '沈轩' })).chapter
    const { run } = await startWorkbench(dir, pid, { chapter: ch.id, maxChars: 20000 })
    const calls = []
    const invoke = async request => {
      calls.push(request)
      return { text: '沈轩把报价单推了回去，没有立刻接话。\n对方盯着他看了几秒，笑了一声。', meta: { provider: 'fake', model: 'fake', finish: { kind: 'stop' } } }
    }
    await runWorkbenchRole(dir, pid, { runId: run.id, action: 'write', invoke })
    assert.equal(calls.length, 1)
    assert.match(calls[0].system, /同一部原作写续章/)
    assert.match(calls[0].user, /章纲“情节推进\/笑点”里的引号台词仅作交锋意图参考/)
    assert.equal(calls[0].user.includes('不得泄露或照搬来源作品原文'), false)
  })
})
