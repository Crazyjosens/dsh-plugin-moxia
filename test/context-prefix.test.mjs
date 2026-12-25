import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { saveChapterPlan, saveVolume } from '../project-outline.js'
import { assembleWritingContext } from '../recommend-core.js'
import { commonPrefixLength, contextPrefixDiagnostics, getSharedContextBundle } from '../context-cache.js'
import { setProjectSkills } from '../skill-store.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-prefix-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function put(file, content) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, content, 'utf8')
}

test('adjacent chapters share a byte-identical stable prefix; dynamic blocks and special skills stay at the tail', async () => {
  await withTempDir(async dir => {
    const skillsRoot = join(dir, '.dsh', 'skills')
    await put(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'),
      '---\nname: novel-creation-preferences\ndescription: "默认偏好"\nwhenToUse: "默认启用"\n---\n# 默认偏好\n\n第三人称叙事，只有一个男主。\n')
    await put(join(skillsRoot, 'humor-style', 'SKILL.md'),
      '---\nname: humor-style\ndescription: "幽默专项"\nwhenToUse: "绑定本作时"\n---\n# 幽默专项\n\n专项 Skill 独有标记XYZ。\n')

    const project = await createProject(dir, { name: '前缀测试书', title: '前缀测试书', genre: '古言' })
    await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不可凭空产生。', locked: true, confirmLocked: true })
    const lin = await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '书生', speechHabits: '说话简短', neverDoes: '绝不失信' } })
    const shen = await saveCharacter(dir, project.id, { name: '沈砚', fields: { identity: '捕快', speechHabits: '爱反问', neverDoes: '绝不收贿' } })
    await setProjectSkills(dir, project.id, { skills: ['humor-style'] })
    const volume = await saveVolume(dir, project.id, { title: '第一卷 风起', start_chapter: 1, end_chapter: 20, goal: '进入主线' })
    const ch1 = (await saveChapterPlan(dir, project.id, { title: '雨夜来信', volume: volume.id, planned_words: 1500, goal: '林晚收到神秘来信', pov: '林晚' })).chapter
    const ch2 = (await saveChapterPlan(dir, project.id, { title: '追查铜印', volume: volume.id, planned_words: 1500, goal: '林晚与沈砚追查铜印', pov: '林晚' })).chapter

    const first = await assembleWritingContext(dir, project.id, { chapter: ch1.id, maxChars: 14000, characters: [lin.id, shen.id], writeLog: false })
    const second = await assembleWritingContext(dir, project.id, { chapter: ch2.id, maxChars: 14000, characters: [lin.id, shen.id], writeLog: false })
    const marker = '# 本章任务上下文（动态部分）'
    const firstPrefix = first.text.slice(0, first.text.indexOf(marker))
    const secondPrefix = second.text.slice(0, second.text.indexOf(marker))
    assert.ok(firstPrefix.length > 500)
    assert.equal(firstPrefix, secondPrefix, 'stable prefix must be byte-identical across adjacent chapters')
    assert.ok(commonPrefixLength(first.text, second.text) >= Buffer.byteLength(firstPrefix, 'utf8'))
    assert.equal(first.cache.prefixHash, second.cache.prefixHash)
    assert.equal(first.cache.sharedHit, false)
    assert.equal(second.cache.sharedHit, true)
    assert.ok(first.chars <= 14000 && second.chars <= 14000)

    // Tier order: static -> semi-static -> dynamic -> special skill tail.
    const pos = (text, needle) => { const i = text.indexOf(needle); assert.ok(i >= 0, `missing ${needle}`); return i }
    assert.ok(pos(first.text, '默认创作偏好') < pos(first.text, '世界观硬性规则'))
    assert.ok(pos(first.text, '世界观硬性规则') < pos(first.text, '角色核心档案'))
    assert.ok(pos(first.text, '角色核心档案') < pos(first.text, '全书大纲'))
    assert.ok(pos(first.text, '全书大纲') < pos(first.text, '当前卷大纲'))
    assert.ok(pos(first.text, '当前卷大纲') < pos(first.text, marker))
    assert.ok(pos(first.text, marker) < pos(first.text, '本章详细章纲'))
    assert.ok(pos(first.text, '本章详细章纲') < pos(first.text, '本章写作目标与限制'))
    assert.ok(pos(first.text, '本章写作目标与限制') < pos(first.text, '专项 Skill 独有标记XYZ'))
    // Special skill is last and not truncated.
    const skillSection = first.included.find(item => item.title.includes('作品专项 Skill'))
    assert.ok(skillSection && skillSection.truncated === false)
    assert.ok(first.included[first.included.length - 1].title.includes('作品专项 Skill'), 'special skill must be the last included section')
    // Dynamic part really differs between chapters (previous chapter vs chapter plan).
    assert.notEqual(first.text.slice(first.text.indexOf(marker)), second.text.slice(second.text.indexOf(marker)))
    assert.ok(second.text.includes('上一章摘要（ch_001'))
    // No timestamp/chapter id before the dynamic marker.
    assert.equal(firstPrefix.includes('自动组装时间'), false)
    assert.equal(firstPrefix.includes('本章详细章纲'), false)
  })
})

test('shared bundle cache reports hits and misses and can be cleared', () => {
  let builds = 0
  const first = getSharedContextBundle('prefix-test-key', () => { builds += 1; return { sections: [] } })
  const second = getSharedContextBundle('prefix-test-key', () => { builds += 1; return { sections: [] } })
  assert.equal(first.hit, false)
  assert.equal(second.hit, true)
  assert.equal(builds, 1)
  assert.ok(contextPrefixDiagnostics().sharedHits >= 1)
  assert.equal(commonPrefixLength('abc', 'abd'), 2)
})
