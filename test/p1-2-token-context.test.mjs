import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { assembleWritingContext, estimateContextTokens } from '../recommend-core.js'
import { setProjectSkills } from '../skill-store.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-p1-2-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function put(file, content) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, content, 'utf8')
}

async function setup(dir) {
  const skillsRoot = join(dir, '.dsh', 'skills')
  await put(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'),
    '---\nname: novel-creation-preferences\ndescription: "默认偏好"\nwhenToUse: "默认启用"\n---\n# 默认偏好\n\n第三人称叙事，只有一个男主。\n')
  await put(join(skillsRoot, 'humor-style', 'SKILL.md'),
    `---\nname: humor-style\ndescription: "幽默专项"\nwhenToUse: "绑定本作时"\n---\n# 幽默专项\n\n专项 Skill 独有标记XYZ。\n${'幽默来自信息错位与认真过头的反应，不靠旁白解释。'.repeat(30)}\n`)
  const project = await createProject(dir, { title: 'Token预算测试书', genre: '古言' })
  await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不可凭空产生。', locked: true, confirmLocked: true })
  const lin = await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '书生', speechHabits: '说话简短', neverDoes: '绝不失信' } })
  const shen = await saveCharacter(dir, project.id, { name: '沈砚', fields: { identity: '捕快', speechHabits: '爱反问', neverDoes: '绝不收贿' } })
  await setProjectSkills(dir, project.id, { skills: ['humor-style'] })
  const volume = await saveVolume(dir, project.id, { title: '第一卷 风起', start_chapter: 1, end_chapter: 20, goal: '进入主线' })
  const ch1 = (await saveChapterPlan(dir, project.id, { title: '雨夜来信', volume: volume.id, planned_words: 1500, goal: '林晚收到神秘来信', pov: '林晚' })).chapter
  const ch2 = (await saveChapterPlan(dir, project.id, { title: '追查铜印', volume: volume.id, planned_words: 1500, goal: '林晚与沈砚追查铜印', pov: '林晚' })).chapter
  return { pid: project.id, project, volume, lin, shen, ch1, ch2 }
}

test('P1-2 token budget: protected stable prefix is byte-identical across adjacent chapters and never truncated', async () => {
  await withTempDir(async dir => {
    const { pid, lin, shen, ch1, ch2 } = await setup(dir)
    const first = await assembleWritingContext(dir, pid, {
      chapter: ch1.id, maxTokens: 6000, characters: [lin.id, shen.id], writeLog: false,
    })
    const second = await assembleWritingContext(dir, pid, {
      chapter: ch2.id, maxTokens: 6000, characters: [lin.id, shen.id], writeLog: false,
    })
    assert.equal(first.budgetMode, 'tokens')
    assert.equal(first.budgetTokens, 6000)
    assert.equal(first.maxTokens, 6000)
    assert.equal(first.budget, null)
    assert.equal(first.tokens, estimateContextTokens(first.text))
    assert.ok(first.tokens <= 6000, `tokens ${first.tokens} > 6000`)
    assert.ok(second.tokens <= 6000)

    const marker = '# 本章任务上下文（动态部分）'
    const firstPrefix = first.text.slice(0, first.text.indexOf(marker))
    const secondPrefix = second.text.slice(0, second.text.indexOf(marker))
    assert.ok(firstPrefix.length > 500)
    assert.equal(firstPrefix, secondPrefix, 'stable prefix must be byte-identical across adjacent chapters')
    assert.equal(first.cache.prefixHash, second.cache.prefixHash)

    const protectedItems = first.included.filter(item => item.budgetClass === 'protected')
    assert.ok(protectedItems.length >= 6)
    assert.ok(protectedItems.every(item => item.truncated === false && item.budgetClass === 'protected'))
    assert.ok(first.text.includes('第三人称叙事，只有一个男主'))
    assert.ok(first.text.includes('灵力不可凭空产生'))
    assert.ok(first.text.includes('声线') || first.text.includes('说话简短'))
    assert.ok(first.text.includes('全书大纲') && first.text.includes('当前卷大纲'))
    assert.ok(first.included.find(item => item.title.includes('本章详细章纲')).budgetClass === 'protected')
    assert.equal(first.text.includes('本章写作目标与限制'), true)
  })
})

test('P1-2 token budget: protected overflow fails with detailed token diagnostics', async () => {
  await withTempDir(async dir => {
    const { pid, ch1 } = await setup(dir)
    await assert.rejects(
      assembleWritingContext(dir, pid, { chapter: ch1.id, maxTokens: 200, writeLog: false }),
      error => {
        assert.equal(error.code, 'context-budget-insufficient')
        assert.equal(error.details.budgetMode, 'tokens')
        assert.equal(error.details.budgetTokens, 200)
        assert.ok(error.details.requiredTokens > error.details.budgetTokens)
        assert.ok(Array.isArray(error.details.protectedSections) && error.details.protectedSections.length >= 4)
        assert.ok(error.details.protectedSections.every(item => item.budgetClass === 'protected' && item.tokens > 0))
        assert.ok(error.details.protectedSections.some(item => item.title.includes('世界观硬性规则')))
        assert.ok(error.details.protectedSections.some(item => item.title.includes('本章详细章纲')))
        assert.ok(error.details.protectedSections.some(item => item.title.includes('默认创作偏好')))
        return true
      },
    )
  })
})

test('P1-2 compression candidates must reference allowed sources and never rewrite protected sections', async () => {
  await withTempDir(async dir => {
    const { pid, project, ch1 } = await setup(dir)
    const original = await assembleWritingContext(dir, pid, { chapter: ch1.id, maxTokens: 6000, writeLog: false })
    assert.ok(original.text.includes('专项 Skill 独有标记XYZ'))
    const skillSource = '.dsh/skills/humor-style/SKILL.md'

    await assert.rejects(
      assembleWritingContext(dir, pid, {
        chapter: ch1.id, maxTokens: 6000, writeLog: false,
        compression: [{ source: 'https://example.invalid/unknown-source', text: '伪造来源的压缩结果' }],
      }),
      error => {
        assert.equal(error.code, 'unknown-context-source')
        assert.equal(error.details.source, 'https://example.invalid/unknown-source')
        assert.ok(error.details.allowedSources.includes(skillSource))
        assert.ok(error.details.allowedSources.includes(`${project.directory}/01_world.md`))
        return true
      },
    )
    await assert.rejects(
      assembleWritingContext(dir, pid, {
        chapter: ch1.id, maxTokens: 6000, writeLog: false,
        compression: [{ source: `${project.directory}/01_world.md`, title: '世界观硬性规则（不得擅自变更）', text: '被篡改的硬性规则' }],
      }),
      error => error.code === 'protected-section-immutable' && error.details.budgetClass === 'protected',
    )

    const compressed = await assembleWritingContext(dir, pid, {
      chapter: ch1.id, maxTokens: 6000, writeLog: false,
      compression: [{ source: skillSource, text: '压缩后的专项提示：只保留幽默错位方法。' }],
    })
    assert.ok(compressed.text.includes('压缩后的专项提示：只保留幽默错位方法。'))
    assert.equal(compressed.text.includes('专项 Skill 独有标记XYZ'), false)
    const skillItem = compressed.included.find(item => item.title.includes('作品专项 Skill'))
    assert.ok(skillItem && skillItem.compressed === true && skillItem.budgetClass === 'compressible')
    assert.ok(skillItem.tokens < original.included.find(item => item.title.includes('作品专项 Skill')).tokens)
    assert.ok(compressed.tokens <= 6000)
    // Compression never disturbs the protected stable prefix.
    const marker = '# 本章任务上下文（动态部分）'
    assert.equal(
      compressed.text.slice(0, compressed.text.indexOf(marker)),
      original.text.slice(0, original.text.indexOf(marker)),
    )
  })
})
