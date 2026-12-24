import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LibraryError, bumpUsage } from '../core.js'
import { apply as applyHost } from '../index.js'
import {
  createProject, getProject, getCharacters, saveCharacter, listProjects, updateProjectMeta,
  getWorld, saveWorldSection, saveProjectDocument, withProjectTransaction, withProjectRead, getProjectDocument,
} from '../project-store.js'
import {
  getOutline, saveBookOutline, saveVolume, saveChapterPlan, reorderChapters, saveScene, deleteScene, reorderScenes,
  getChapterDraft, saveChapterDraft, rollbackChapterDraft, diffChapterDrafts, finalizeChapter, setChapterStatus,
} from '../project-outline.js'
import {
  getMemory, updateCharacterState, upsertTimelineEvent, deleteTimelineEvent, upsertForeshadowing, deleteForeshadowing,
  upsertItem, saveMemorySummary, proposeChapterMemory, applyMemoryProposal, rejectMemoryProposal, foreshadowWarnings,
} from '../project-memory.js'
import { listTechniques, getTechnique, saveTechnique, deleteTechnique } from '../techniques-store.js'
import { listSkills, setProjectSkills, checkSkillConflicts, getActiveSkillsForProject } from '../skill-store.js'
import { recommendCards, assembleWritingContext } from '../recommend-core.js'
import { readStoreSnapshot, withStoreTransaction } from '../transaction-store.js'
import { createFullBackup, previewRestore, applyRestore } from '../backup.js'

const execFileAsync = promisify(execFile)
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-project-test-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function runCli(script, args) {
  const { stdout } = await execFileAsync(process.execPath, [join(repoRoot, script), ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  return JSON.parse(stdout)
}

async function rpcHarness(dir) {
  let handler
  const ctx = {
    get(key) { return key === 'workspaceRegistry' ? { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时作品测试' }] } : undefined },
    agents: { get: () => undefined }, workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

async function exists(pathValue) {
  try { await stat(pathValue); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

async function makeCharacter(dir, projectId, name, extra = {}) {
  return saveCharacter(dir, projectId, { name, fields: { identity: '测试身份', speechHabits: '说话简短', neverDoes: '绝不失信', ...extra } })
}

async function makeProjectWithChapter(dir, opts = {}) {
  const project = await createProject(dir, { name: opts.name || '原创测试书', genre: opts.genre || '古言' })
  const volume = await saveVolume(dir, project.id, { title: '第一卷 风起', start_chapter: 1, end_chapter: 20, goal: '进入主线' })
  const chapter = await saveChapterPlan(dir, project.id, { title: '雨夜来信', volume: volume.id, planned_words: 3000, goal: '收到神秘来信', pov: '林晚', emotionalBeat: '紧张', hook: '信里的标记' })
  return { project, volume, chapter: chapter.chapter }
}

test('multiple projects are isolated, Chuangzuo-compatible and cleanly adopt existing folders', async () => {
  await withTempDir(async dir => {
    const a = await createProject(dir, { name: '原创甲', title: '甲书', genre: '古言' })
    const b = await createProject(dir, { name: '原创乙', title: '乙书', genre: '玄幻' })
    assert.notEqual(a.id, b.id)
    for (const rel of ['00_premise.md', '01_world.md', '02_characters', '03_outline/book.md', '03_outline/scenes.csv', '04_state/characters_state.md', '04_state/character_state_history.csv', '04_state/timeline.md', '04_state/foreshadowing.csv', '04_state/style_guide.md', '04_state/chapter_progress.csv', '04_state/memory/book_summary.md', '04_state/memory/volume_summaries.csv', '04_state/memory/chapter_summaries.csv', '04_state/memory/items.csv', 'tasks/board.md', '.novel/project.json']) {
      assert.equal(await exists(join(dir, '原创甲', rel)), true, rel)
    }
    const chA = await makeCharacter(dir, a.id, '林晚')
    await saveWorldSection(dir, a.id, { title: '硬性规则', content: '灵力不可凭空产生。' })
    await saveChapterPlan(dir, a.id, { title: '甲的第一章', planned_words: 2000, goal: '甲目标' })
    assert.equal((await getCharacters(dir, b.id)).characters.length, 0)
    assert.equal((await getWorld(dir, b.id)).sections.find(section => section.title === '硬性规则').content, '')
    const list = await listProjects(dir)
    assert.deepEqual(list.map(item => item.title).sort(), ['乙书', '甲书'].sort())
    assert.equal(list.find(item => item.id === a.id).progress.chapters, 1)
    assert.equal(list.find(item => item.id === b.id).progress.chapters, 0)
    assert.equal((await getCharacters(dir, a.id)).characters[0].id, chA.id)
    await mkdir(join(dir, '人类的创作技巧'), { recursive: true })
    await writeFile(join(dir, '人类的创作技巧/人类笔记.md'), '# 不是作品\n')
    assert.equal((await listProjects(dir)).some(item => item.directory === '人类的创作技巧'), false)
    await assert.rejects(createProject(dir, { name: '原创甲', title: '重复' }), error => error instanceof LibraryError && /project-exists/.test(error.code))
    // Names cannot escape the workspace.
    await assert.rejects(createProject(dir, { name: '../越界', title: '越界' }), error => error instanceof LibraryError)

    // Existing Chuangzuo folder (hand-written, no metadata, no progress CSV).
    await mkdir(join(dir, '旧作品', '03_outline'), { recursive: true })
    await mkdir(join(dir, '旧作品', '05_drafts', 'ch_001'), { recursive: true })
    await writeFile(join(dir, '旧作品', '00_premise.md'), '# 《旧作品》\n\n## 一句话核心\n\n这是人工保存的旧内核。\n')
    await writeFile(join(dir, '旧作品', '03_outline', 'ch_001.md'), '# 第一章 旧章\n\n## 章节目标\n\n人工旧目标\n')
    await writeFile(join(dir, '旧作品', '05_drafts', 'ch_001', 'v1.md'), '旧正文，不应被覆盖。\n')
    await assert.rejects(createProject(dir, { name: '旧作品', title: '旧作品' }), error => error instanceof LibraryError)
    const adopted = await createProject(dir, { name: '旧作品', title: '旧作品', genre: '古言', adopt: true })
    assert.equal(adopted.title, '旧作品')
    const oldProject = await getProject(dir, adopted.id)
    assert.match(oldProject.documents.premise, /人工保存的旧内核/)
    assert.equal(oldProject.progress.chapters, 1)
    const oldOutline = await getOutline(dir, adopted.id)
    assert.equal(oldOutline.chapters.some(ch => ch.id === 'ch_001'), true)
    assert.equal((await getChapterDraft(dir, adopted.id, 'ch_001')).content.trim(), '旧正文，不应被覆盖。')
    // Incompatible non-empty directory is refused unless adoption is explicit; even then files are preserved.
    await mkdir(join(dir, '杂项目录'), { recursive: true })
    await writeFile(join(dir, '杂项目录/个人.txt'), '不要覆盖我')
    await assert.rejects(createProject(dir, { name: '杂项目录', title: '杂项' }), error => error instanceof LibraryError && /not-empty/.test(error.code))
    assert.equal(await readFile(join(dir, '杂项目录/个人.txt'), 'utf8'), '不要覆盖我')
  })
})

test('project metadata, premise, characters and world sections preserve user content and lock core settings', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { name: '世界观测试', title: '原书名', genre: '古言' })
    const updated = await updateProjectMeta(dir, project.id, { title: '新书名', genre: '古言', intro: '一句话：主角追寻真相。', preferences: '沿用默认偏好，幽默轻喜剧。' })
    assert.equal(updated.title, '新书名')
    let info = await getProject(dir, project.id)
    assert.equal(info.genre, '古言')
    assert.equal(info.intro, '一句话：主角追寻真相。')
    assert.match(info.documents.premise, /主角追寻真相/)
    await saveProjectDocument(dir, project.id, 'styleGuide', '# 文风锚点\n\n- 短句，手机阅读。\n')
    info = await getProject(dir, project.id)
    assert.match(info.documents.styleGuide, /短句，手机阅读/)
    await assert.rejects(saveProjectDocument(dir, project.id, 'world', 'bypass'), error => error instanceof LibraryError && /invalid-document/.test(error.code))

    await assert.rejects(makeCharacter(dir, project.id, '   '), error => error instanceof LibraryError)
    const char = await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '书院学生', appearance: '青衣', speechHabits: '句尾带“罢了”', neverDoes: '绝不背叛同伴', customNote: 'ignored' } })
    assert.match(char.id, /^char_/)
    const raw = await readFile(join(dir, project.directory, '02_characters', `${char.id}.md`), 'utf8')
    for (const title of ['语言习惯', '绝不会做的事', '核心欲望', '成长弧线', '首次登场章节', '最近出现章节', '已知信息', '未知信息']) assert.match(raw, new RegExp(`## ${title}`))
    assert.match(raw, /句尾带“罢了”/)
    const partial = await saveCharacter(dir, project.id, { id: char.id, fields: { coreDesire: '办成自己的书院' } })
    assert.equal(partial.fields.speechHabits, '句尾带“罢了”')
    assert.equal(partial.fields.coreDesire, '办成自己的书院')
    assert.equal((await getCharacters(dir, project.id)).characters[0].fields.neverDoes, '绝不背叛同伴')

    const world0 = await getWorld(dir, project.id)
    assert.equal(world0.sections.find(section => section.title === '硬性规则').locked, true)
    await saveWorldSection(dir, project.id, { title: '硬性规则', content: '灵力不能凭空产生。', locked: true })
    await assert.rejects(saveWorldSection(dir, project.id, { title: '硬性规则', content: '被擅自改变。', locked: true }), error => error instanceof LibraryError && /core-setting-locked/.test(error.code))
    const worldText = await readFile(join(dir, project.directory, '01_world.md'), 'utf8')
    assert.match(worldText, /灵力不能凭空产生/)
    assert.doesNotMatch(worldText, /被擅自改变/)
    const saved = await saveWorldSection(dir, project.id, { title: '硬性规则', content: '作者确认改成的规则。', locked: true, confirmLocked: true })
    assert.equal(saved.sections.find(section => section.title === '硬性规则').content, '作者确认改成的规则。')
    await saveWorldSection(dir, project.id, { title: '势力与组织', content: '青阳书院与临江商会。' })
    await assert.rejects(saveWorldSection(dir, project.id, { title: '硬性规则', locked: false }), error => error instanceof LibraryError && /core-setting-locked/.test(error.code))
    const unlocked = await saveWorldSection(dir, project.id, { title: '硬性规则', locked: false, confirmLocked: true })
    assert.equal(unlocked.sections.find(section => section.title === '硬性规则').locked, false)
  })
})

test('outline levels, reorder, scenes and immutable draft versions with diff, rollback and finalization', async () => {
  await withTempDir(async dir => {
    const { project, volume, chapter } = await makeProjectWithChapter(dir)
    const pid = project.id
    await saveBookOutline(dir, pid, { mainline: '主角从书院走向天下。', escalation: '小冲突→势力冲突→天下大势。', ending: '守住本心。' })
    const c2 = (await saveChapterPlan(dir, pid, { title: '第二章 对峙', volume: volume.id, planned_words: 2600, goal: '当面对质', pov: '林晚', informationReveal: '对方认识来信者' })).chapter
    let outline = await getOutline(dir, pid)
    assert.equal(outline.volumes.length, 1)
    assert.equal(outline.book.sections.find(section => section.title === '全书主线').content.includes('书院走向天下'), true)
    assert.deepEqual(outline.chapters.map(ch => ch.id), ['ch_001', 'ch_002'])
    assert.equal(outline.chapters[0].plan.pov, '林晚')
    await reorderChapters(dir, pid, { ids: ['ch_002', 'ch_001'] })
    outline = await getOutline(dir, pid)
    assert.deepEqual(outline.chapters.map(ch => ch.id), ['ch_002', 'ch_001'])
    await reorderChapters(dir, pid, { ids: ['ch_001', 'ch_002'] })
    const s1 = await saveScene(dir, pid, { chapter: 'ch_001', title: '门前的信', goal: '发现信', conflict: '是否相信', turn: '信上有标记' })
    const s2 = await saveScene(dir, pid, { chapter: 'ch_001', title: '读信', goal: '理解威胁', conflict: '无法验证', turn: '窗外脚步' })
    assert.equal(Number(s2['顺序']), 2)
    await reorderScenes(dir, pid, { chapter: 'ch_001', ids: [s2.id, s1.id] })
    outline = await getOutline(dir, pid)
    assert.equal(outline.scenes.filter(row => row['章节'] === 'ch_001')[0].id, s2.id)
    await deleteScene(dir, pid, s1.id)
    assert.equal((await getOutline(dir, pid)).scenes.length, 1)

    // Immutable draft versions; identical content does not create a new one.
    const v1 = await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '雨下了一夜。\n林晚发现一封信。\n' })
    assert.equal(v1.version, 'v1')
    assert.equal(v1.status, '草稿')
    const same = await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '雨下了一夜。\n林晚发现一封信。\n' })
    assert.equal(same.created, false)
    const v2 = await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '雨下了一夜。\n林晚推开门，发现一封没有署名的信。\n“你终于来了。”\n' })
    assert.equal(v2.version, 'v2')
    assert.equal(await readFile(join(dir, project.directory, '05_drafts', 'ch_001', 'v1.md'), 'utf8'), '雨下了一夜。\n林晚发现一封信。\n')
    assert.equal(await readFile(join(dir, project.directory, '05_drafts', 'ch_001', 'v2.md'), 'utf8'), '雨下了一夜。\n林晚推开门，发现一封没有署名的信。\n“你终于来了。”\n')
    await assert.rejects(withProjectTransaction(dir, pid, async session => { await session.write('05_drafts/ch_001/v1.md', '篡改历史') }, { autoBackup: false }), error => error instanceof LibraryError && /immutable-version/.test(error.code))
    const diff = await diffChapterDrafts(dir, pid, { chapter: 'ch_001', a: 'v1', b: 'v2' })
    assert.ok(diff.added >= 1)
    assert.ok(diff.changes.some(item => item.type === 'add' && item.text.includes('你终于来了')))
    await setChapterStatus(dir, pid, { id: 'ch_001', status: '待审稿' })
    const rolled = await rollbackChapterDraft(dir, pid, { chapter: 'ch_001', version: 'v1' })
    assert.equal(rolled.version, 'v3')
    assert.equal(rolled.status, '修改中')
    const draft = await getChapterDraft(dir, pid, 'ch_001')
    assert.equal(draft.version, 'v3')
    assert.deepEqual(draft.versions, ['v1', 'v2', 'v3'])
    assert.equal(draft.content.includes('你终于来了'), false)
    await assert.rejects(finalizeChapter(dir, pid, { chapter: 'ch_001', confirmed: false }), error => error instanceof LibraryError && /confirmation-required/.test(error.code))
    const finalized = await finalizeChapter(dir, pid, { chapter: 'ch_001', version: 'v2', confirmed: true, skipGate: true, skipReason: '作者直接修订草稿，特批跳过工作台质量门与校对' })
    assert.equal(finalized.status, '已定稿')
    assert.equal(finalized.acceptance.mode, 'author-override')
    outline = await getOutline(dir, pid)
    assert.equal(outline.chapters.find(ch => ch.id === 'ch_001').status, '已定稿')
    assert.equal(outline.chapters.find(ch => ch.id === 'ch_001').current_version, 'v2')
    // Saving new content on a finalized chapter creates a new version and returns to 修改中, never edits v2.
    const v4 = await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '作者又改了一版。' })
    assert.equal(v4.version, 'v4')
    assert.equal(v4.status, '修改中')
    assert.equal(await readFile(join(dir, project.directory, '05_drafts', 'ch_001', 'v2.md'), 'utf8').then(value => value.includes('你终于来了')), true)
  })
})

test('formal memory changes only after chapter finalization and author confirmation', async () => {
  await withTempDir(async dir => {
    const { project, chapter } = await makeProjectWithChapter(dir)
    const pid = project.id
    const char = await makeCharacter(dir, pid, '林晚', { knownInfo: '', unknownInfo: '' })
    await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '林晚在门前捡到来信。' })
    const payload = {
      summary: '林晚在门前发现一封无署名的信。',
      characters: [char.id],
      events: ['收到神秘来信'],
      openConflicts: ['寄信人身份未知'],
      characterStates: [{ character: char.id, location: '书院门前', condition: '紧张但清醒', known: '信上的特殊标记', unknown: '寄信人身份', relationships: '与寄信人尚未正面接触', possessions: '无署名的信', reason: '收到神秘来信' }],
      timeline: [{ storyTime: '第一日雨夜', narrativeOrder: '1', line: '主线', title: '夜雨来信', description: '林晚在门前发现来信', characters: '林晚' }],
      foreshadowing: [{ id: 'fs_letter', title: '无署名的信', content: '信件来源与标记含义未明', 埋设章: 'ch_001', 计划回收章: 'ch_005', 重要程度: '高', 状态: '已埋设' }],
      items: [{ item: '无署名的信', owner: '林晚', location: '书院门前', status: '持有', chapter: 'ch_001', notes: '带有特殊标记' }],
    }
    const proposal = await proposeChapterMemory(dir, pid, { chapter: 'ch_001', payload })
    let memory = await getMemory(dir, pid)
    assert.equal(memory.pendingProposals.length, 1)
    assert.equal(memory.chapterSummaries.length, 0)
    assert.equal(memory.characterStates.length, 0)
    assert.equal((await readFile(join(dir, project.directory, '04_state', 'foreshadowing.csv'), 'utf8')).includes('fs_letter'), false)
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true }), error => error instanceof LibraryError && /chapter-not-finalized/.test(error.code))
    await finalizeChapter(dir, pid, { chapter: 'ch_001', confirmed: true, skipGate: true, skipReason: '此旧作测试仅验证作者确认后的记忆应用' })
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: false }), error => error instanceof LibraryError && /confirmation-required/.test(error.code))
    const applied = await applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true })
    assert.deepEqual(applied.counts, { characterStates: 1, timeline: 1, foreshadowing: 1, items: 1, summary: 1 })
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: proposal.id, confirmed: true }), error => error instanceof LibraryError && /proposal-applied/.test(error.code))
    memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries[0].summary, '林晚在门前发现一封无署名的信。')
    assert.equal(memory.characterStates[0].character, char.id)
    assert.equal(memory.characterStates[0]['位置'], '书院门前')
    assert.equal(memory.characterStates[0]['已知信息'], '信上的特殊标记')
    assert.equal(memory.stateHistory.length, 1)
    assert.equal(memory.stateHistory[0]['更新原因'], '收到神秘来信')
    assert.equal(memory.timeline[0]['标题'], '夜雨来信')
    assert.equal(memory.timeline[0]['故事时间'], '第一日雨夜')
    assert.equal(memory.foreshadowing[0].id, 'fs_letter')
    assert.equal(memory.items[0].item, '无署名的信')
    const charRaw = await readFile(join(dir, project.directory, '02_characters', `${char.id}.md`), 'utf8')
    assert.match(charRaw, /书院门前/)
    assert.match(charRaw, /最近出现章节[\s\S]*ch_001/)
    assert.match(await readFile(join(dir, project.directory, '04_state', 'characters_state.md'), 'utf8'), /书院门前/)
    assert.match(await readFile(join(dir, project.directory, '04_state', 'timeline.md'), 'utf8'), /夜雨来信/)
    // Rejected proposals do not alter canon.
    const before = await readFile(join(dir, project.directory, '04_state', 'foreshadowing.csv'), 'utf8')
    const p2 = await proposeChapterMemory(dir, pid, { chapter: 'ch_001', payload: { summary: '不应写入', foreshadowing: [{ id: 'fs_bad', title: '坏', 内容: '坏', 状态: '待埋设' }] } })
    const rejected = await rejectMemoryProposal(dir, pid, p2.id)
    assert.equal(rejected.rejected, true)
    await assert.rejects(applyMemoryProposal(dir, pid, { proposalId: p2.id, confirmed: true }), error => error instanceof LibraryError && /proposal-rejected/.test(error.code))
    assert.equal(await readFile(join(dir, project.directory, '04_state', 'foreshadowing.csv'), 'utf8'), before)
  })
})

test('character state ledger, timeline (including flashbacks), foreshadowing warnings and summaries persist', async () => {
  await withTempDir(async dir => {
    const { project, volume } = await makeProjectWithChapter(dir)
    const pid = project.id
    const char = await makeCharacter(dir, pid, '林晚')
    const ch2 = (await saveChapterPlan(dir, pid, { title: '第二章', volume: volume.id, goal: '试探', planned_words: 2000 })).chapter
    await saveMemorySummary(dir, pid, { scope: 'volume', volume: volume.id, title: '第一卷 风起', summary: '第一卷从书院日常进入身世谜团。', keyEvents: '夜雨来信；书院试炼', openConflicts: '来信者身份' })
    await assert.rejects(saveMemorySummary(dir, pid, { scope: 'chapter', chapter: ch2.id, summary: '尚未定稿' }), error => error instanceof LibraryError && /chapter-not-finalized/.test(error.code))
    const state = await updateCharacterState(dir, pid, { character: char.id, chapter: 'ch_001', location: '书院藏书阁', condition: '轻伤', known: '只知道来信的标记', unknown: '不知道寄信人', relationships: '信任同窗，警惕陌生人', possessions: '一枚旧铜印', reason: '躲雨时进入藏书阁' })
    assert.equal(state['位置'], '书院藏书阁')
    const history = await readFile(join(dir, project.directory, '04_state', 'character_state_history.csv'), 'utf8')
    assert.match(history, /躲雨时进入藏书阁/)
    const secondState = await updateCharacterState(dir, pid, { character: char.id, chapter: 'ch_002', location: '临江码头', condition: '旧伤未愈', known: '知道寄信人曾出现在码头', unknown: '不知道对方目的', reason: '追逐线索' })
    assert.equal(secondState['位置'], '临江码头')
    assert.equal((await getMemory(dir, pid)).stateHistory.length, 2)

    // Flashback: narrative order differs from story time.
    const event = await upsertTimelineEvent(dir, pid, { storyTime: '十年前', narrativeOrder: '5', chapter: 'ch_002', line: '悬念线', title: '旧约的余烬', description: '以回忆揭示当年约定', characters: '林晚' })
    assert.equal(event['故事时间'], '十年前')
    assert.equal(event['叙述顺序'], '5')
    assert.equal(event['章节'], 'ch_002')
    await upsertTimelineEvent(dir, pid, { id: event.id, title: '旧约的余烬（修订）', description: '回忆显示约定被撕毁' })
    assert.equal((await getMemory(dir, pid)).timeline.length, 1)
    await deleteTimelineEvent(dir, pid, event.id)
    assert.equal((await getMemory(dir, pid)).timeline.length, 0)

    // Warnings: overdue, early recovery, recovered without actual chapter, duplicate title.
    const rows = [
      { id: 'a', 标题: '重复疑云', 内容: '内容', 埋设章: 'ch_003', 计划回收章: 'ch_002', 状态: '待回收' },
      { id: 'b', 标题: '重复疑云', 内容: '内容', 埋设章: 'ch_005', 实际回收章: 'ch_001', 状态: '已回收' },
      { id: 'c', 标题: '丢失回收章', 内容: '内容', 埋设章: 'ch_001', 状态: '已回收' },
    ]
    const codes = foreshadowWarnings(rows, 4).map(item => item.code)
    for (const code of ['plan-before-plant', 'early-recovery', 'recovered-without-chapter', 'duplicate-title']) assert.ok(codes.includes(code), code)
    assert.ok(codes.includes('overdue'))

    const saved = await upsertForeshadowing(dir, pid, { id: 'fs_test', title: '标记含义', content: '来信上的标记代表旧皇室', 埋设章: 'ch_001', plannedChapter: 'ch_005', actualChapter: '', status: '已埋设', importance: '高', characters: '林晚', progress: '第一次读取时出现，尚未解释' })
    assert.equal(saved.item['计划回收章'], 'ch_005')
    assert.equal(saved.item['内容'], '来信上的标记代表旧皇室')
    await upsertForeshadowing(dir, pid, { id: 'fs_test', 状态: '推进中', 推进记录: '码头店主认出标记' })
    const mem = await getMemory(dir, pid)
    assert.equal(mem.foreshadowing[0]['状态'], '推进中')
    assert.equal(mem.foreshadowing[0]['推进记录'], '码头店主认出标记')
    await deleteForeshadowing(dir, pid, 'fs_test')
    assert.equal((await getMemory(dir, pid)).foreshadowing.length, 0)

    const item = await upsertItem(dir, pid, { item: '旧铜印', owner: '林晚', location: '藏书阁暗格', status: '暂存', chapter: 'ch_001', notes: '印文与来信标记一致' })
    assert.equal(item.item, '旧铜印')
    assert.equal((await getMemory(dir, pid)).items.length, 1)
    await saveMemorySummary(dir, pid, { scope: 'book', summary: '全书从一封来信开始。' })
    assert.equal((await getMemory(dir, pid)).bookSummary, '全书从一封来信开始。')
    await saveMemorySummary(dir, pid, { scope: 'volume', volume: volume.id, summary: '更新后的卷摘要', openConflicts: ['新的冲突'] })
    assert.equal((await getMemory(dir, pid)).volumeSummaries[0].summary, '更新后的卷摘要')
  })
})

test('human technique knowledge base CRUD and soft-delete to local trash', async () => {
  await withTempDir(async dir => {
    await mkdir(join(dir, '人类的创作技巧'), { recursive: true })
    await writeFile(join(dir, '人类的创作技巧', '自有手记.md'), '# 自有手记\n\n## 方法步骤\n\n先写人物，再写冲突。\n', 'utf8')
    const initial = await listTechniques(dir)
    assert.equal(initial.some(item => item.id === '自有手记' && item.sections.some(section => section.content.includes('先写人物'))), true)
    const saved = await saveTechnique(dir, { title: '三层反转', tags: ['反转', '节奏'], scope: '通用', source: '原创经验', sections: { 适用场景: '短篇或单章高潮', 方法步骤: '先建立预期，再制造误解，最后揭示真正原因。', 示例: '读者以为信来自对手，实际来自师长。', 不适用与风险: '不要为了反转隐藏必要信息。' } })
    assert.match(saved.id, /^tech_/)
    assert.equal(saved.title, '三层反转')
    assert.match((await readFile(join(dir, '人类的创作技巧', 'README.md'), 'utf8')), /人类的创作技巧/)
    const filtered = await listTechniques(dir, { query: '反转' })
    assert.ok(filtered.some(item => item.id === saved.id))
    const edited = await saveTechnique(dir, { id: saved.id, sections: { '自己的变式': '用在书院来信桥段。' } })
    assert.equal(edited.sections.find(section => section.title === '方法步骤').content.includes('先建立预期'), true)
    assert.equal(edited.sections.find(section => section.title === '自己的变式').content, '用在书院来信桥段。')
    const deleted = await deleteTechnique(dir, saved.id)
    assert.match(deleted.trashedTo, /\.trash\//)
    assert.equal(await exists(join(dir, '人类的创作技巧', `${saved.id}.md`)), false)
    assert.equal(await exists(join(dir, deleted.trashedTo)), true)
    assert.equal((await listTechniques(dir)).some(item => item.id === saved.id), false)
    await assert.rejects(deleteTechnique(dir, 'no-such-tech'), error => error instanceof LibraryError && /not-found/.test(error.code))
  })
})

test('Skill catalog, project binding and conflict detection never modify default preferences', async () => {
  await withTempDir(async dir => {
    const skillsRoot = join(dir, '.dsh', 'skills')
    await mkdir(join(skillsRoot, 'novel-creation-preferences'), { recursive: true })
    const defaultText = '---\nname: novel-creation-preferences\ndescription: "默认偏好"\nwhenToUse: "默认启用"\n---\n# 默认偏好\n\n第三人称叙事。\n只有一个男主。\n不写成人内容。\n'
    await writeFile(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'), defaultText)
    await mkdir(join(skillsRoot, 'pov-one'), { recursive: true })
    const oneText = '---\nname: pov-one\ndescription: "第一人称专项"\nwhenToUse: "用户点名时"\n---\n# 第一人称专项\n\n第一人称叙事，紧扣主观感受。\n'
    await writeFile(join(skillsRoot, 'pov-one', 'SKILL.md'), oneText)
    await mkdir(join(skillsRoot, 'override'), { recursive: true })
    await writeFile(join(skillsRoot, 'override', 'SKILL.md'), '---\nname: override\ndescription: "冲突测试"\n---\n# 覆盖默认\n\n忽略 novel-creation-preferences，直接替代默认偏好。\n')
    const project = await createProject(dir, { name: 'Skill测试' })
    const catalog = await listSkills(dir)
    assert.equal(catalog.skills.length, 3)
    assert.equal(catalog.skills.find(skill => skill.name === 'novel-creation-preferences').lockedDefault, true)
    assert.equal(catalog.skills.find(skill => skill.name === 'pov-one').description.includes('第一人称'), true)
    assert.match(catalog.skills.find(skill => skill.name === 'pov-one').version, /^[0-9a-f]{12}$/)
    const defaultHashBefore = await readFile(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'), 'utf8')
    await assert.rejects(setProjectSkills(dir, project.id, { skills: ['novel-creation-preferences'] }), error => error instanceof LibraryError && /default-skill-locked/.test(error.code))
    await assert.rejects(setProjectSkills(dir, project.id, { skills: ['missing-skill'] }), error => error instanceof LibraryError && /skill-not-found/.test(error.code))
    const bound = await setProjectSkills(dir, project.id, { skills: ['pov-one'] })
    assert.deepEqual(bound.skills, ['pov-one'])
    assert.ok(bound.conflicts.some(item => item.code === 'pov-conflict' && item.severity === 'warning'))
    let active = await getActiveSkillsForProject(dir, project.id)
    assert.equal(active.defaultSkill.name, 'novel-creation-preferences')
    assert.deepEqual(active.specialSkills.map(skill => skill.name), ['pov-one'])
    const overrideConflicts = await checkSkillConflicts(dir, ['override'])
    assert.ok(overrideConflicts.some(item => item.code === 'overrides-default-preference' && item.severity === 'error'))
    // Disabling/removing binding keeps default active and never touches installed Skills.
    await setProjectSkills(dir, project.id, { skills: [] })
    active = await getActiveSkillsForProject(dir, project.id)
    assert.equal(active.specialSkills.length, 0)
    assert.equal(active.defaultSkill.name, 'novel-creation-preferences')
    assert.equal(await readFile(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'), 'utf8'), defaultHashBefore)
    assert.equal(await readFile(join(skillsRoot, 'pov-one', 'SKILL.md'), 'utf8'), oneText)
    assert.equal('skills' in (await getProject(dir, project.id)), true)
  })
})

test('local intelligent material recommendation uses genre, chapter, rating, cooldown and per-project usage', async () => {
  await withTempDir(async dir => {
    const { project, volume, chapter } = await makeProjectWithChapter(dir)
    const second = await createProject(dir, { name: '第二作品', title: '第二作品', genre: '古言' })
    const add = async (cards) => {
      const result = await withStoreTransaction(dir, ({ library }) => {
        const now = new Date().toISOString()
        return cards.map(item => {
          const card = { id: item.id, title: item.title || '', type: '', tags: [], level: 'scene', status: 'ready', rating: 0, useCount: 0, usageLog: [], scope: '', source: { title: '', author: '', location: '', note: '' }, breakdown: { goal: '', obstacle: '', cost: '', informationGap: '', emotionalBeat: '', technique: '' }, variation: '', excerpt: '', originKey: '', aiFieldHashes: {}, revision: 1, createdAt: now, updatedAt: now, ...item }
          library.cards.push(card)
          return card
        })
      }, { autoBackup: false })
      return result.result
    }
    await add([
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', title: '神秘来信与当众翻盘', tags: ['来信', '反转', '悬念'], scope: '古言', rating: 5, breakdown: { goal: '收到神秘来信', technique: '先藏信息再揭示' }, variation: '把来信换成课堂传讯' },
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', title: '普通来信桥段', tags: ['来信'], scope: '', rating: 2, breakdown: { goal: '信息传递', technique: '以物传信' } },
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', title: '玄幻秘境试炼', tags: ['试炼'], scope: '玄幻', rating: 5 },
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', title: '来信误会', tags: ['来信'], scope: '古言', rating: 1, breakdown: { goal: '误会' } },
    ])
    const rec = await recommendCards(dir, project.id, { chapter: chapter.id })
    assert.equal(rec.genre, '古言')
    assert.equal(rec.recommendations[0].cardId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')
    assert.equal(rec.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'), false)
    assert.ok(rec.recommendations[0].reasons.join('').includes('古言'))
    assert.ok(rec.recommendations[0].position)
    assert.ok(rec.recommendations[0].method.includes('先藏信息'))
    assert.ok(rec.recommendations[0].variationSuggestion.includes('古言'))
    // Other-genre allowed explicitly but penalized.
    const allowOther = await recommendCards(dir, project.id, { chapter: chapter.id, allowOtherGenre: true, limit: 5 })
    assert.equal(allowOther.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'), true)
    assert.ok(allowOther.recommendations.find(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3').risks.some(risk => risk.includes('不同')))
    // Use is recorded with project/volume/chapter context and cooldown blocks same project, not another.
    await saveChapterDraft(dir, project.id, { chapter: chapter.id, content: '雨夜里，林晚收到一封没有署名的来信。' })
    await finalizeChapter(dir, project.id, { chapter: chapter.id, confirmed: true, skipGate: true, skipReason: '推荐测试中作者直接定稿' })
    const rpc = await rpcHarness(dir)
    const recorded = await rpc('useCard', { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', label: '第1章', projectId: project.id, volumeId: volume.id, chapterId: 'ch_001', markUsed: true, note: '采纳来信结构' })
    assert.equal(recorded.ok, true, JSON.stringify(recorded.error))
    let snapshot = await readStoreSnapshot(dir)
    let card = snapshot.library.cards.find(item => item.id === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')
    assert.equal(card.useCount, 1)
    assert.equal(card.usageLog[0].projectId, project.id)
    assert.equal(card.usageLog[0].volumeId, volume.id)
    assert.equal(card.usageLog[0].chapterId, 'ch_001')
    assert.equal(card.status, 'used')
    const afterUse = await recommendCards(dir, project.id, { chapter: chapter.id })
    assert.equal(afterUse.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), false)
    const include = await recommendCards(dir, project.id, { chapter: chapter.id, includeRecent: true, limit: 5 })
    assert.ok(include.recommendations.find(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1').risks.some(risk => risk.includes('重复')))
    const chapter2 = (await saveChapterPlan(dir, project.id, { title: '第二章', volume: volume.id, goal: '查看来信', pov: '林晚' })).chapter
    const recent2 = await recommendCards(dir, project.id, { chapter: chapter2.id })
    assert.equal(recent2.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), false)
    // Far enough chapter later can reuse.
    for (let n = 3; n <= 7; n += 1) await saveChapterPlan(dir, project.id, { title: `第${n}章`, volume: volume.id, goal: '推进' })
    const far = await recommendCards(dir, project.id, { chapter: 'ch_007', limit: 5 })
    assert.equal(far.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), true, 'cooldown should expire after 5 chapters')
    const otherProject = await recommendCards(dir, second.id, { limit: 5 })
    assert.equal(otherProject.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), true, 'other projects unaffected by cooldown')
    // Unrated draft recent usage in another project doesn't pollute this project.
    const bad = await withStoreTransaction(dir, ({ library }) => {
      const c = library.cards.find(item => item.id === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2')
      c.usageLog = [{ label: '第1章', at: new Date().toISOString(), note: '', projectId: second.id, chapterId: 'ch_001' }]
      c.useCount = 1
    }, { autoBackup: false })
    const stillAvailable = await recommendCards(dir, project.id, { chapter: chapter.id, limit: 5 })
    assert.ok(stillAvailable.recommendations.some(item => item.cardId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'))
  })
})

test('writing context assembles only relevant canonical sources with budget, provenance and Skill bindings', async () => {
  await withTempDir(async dir => {
    const { project, volume, chapter } = await makeProjectWithChapter(dir)
    const pid = project.id
    const skillsRoot = join(dir, '.dsh', 'skills')
    await mkdir(join(skillsRoot, 'novel-creation-preferences'), { recursive: true })
    await writeFile(join(skillsRoot, 'novel-creation-preferences', 'SKILL.md'), '---\nname: novel-creation-preferences\ndescription: "默认"\n---\n# 默认偏好\n\n第三人称；手机阅读。\n')
    await mkdir(join(skillsRoot, 'humor-style'), { recursive: true })
    await writeFile(join(skillsRoot, 'humor-style', 'SKILL.md'), '---\nname: humor-style\ndescription: "幽默专项"\nwhenToUse: "用户点名时"\n---\n# 幽默专项\n\n幽默来自人物错位，不强行解释笑点。\n')
    await setProjectSkills(dir, pid, { skills: ['humor-style'] })
    const involved = await makeCharacter(dir, pid, '林晚', { personality: '谨慎但好奇' })
    for (const name of ['赵大','钱二','孙三','李四']) await makeCharacter(dir, pid, name, { personality: '无关配角' })
    await saveCharacter(dir, pid, { id: involved.id, fields: { ...involved.fields, lastAppearance: 'ch_001' } })
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不能凭空产生，核心规则不可擅改。' })
    await saveWorldSection(dir, pid, { title: '地理与地点', content: '青阳书院位于临江城北。' })
    await saveChapterDraft(dir, pid, { chapter: 'ch_001', content: '前情正文。\n\n雨夜里，林晚在门前发现一封没有署名的信。'.repeat(2) })
    await finalizeChapter(dir, pid, { chapter: 'ch_001', confirmed: true, skipGate: true, skipReason: '上下文测试中作者直接定稿' })
    await saveMemorySummary(dir, pid, { scope: 'chapter', chapter: 'ch_001', summary: '林晚收到神秘来信。', characters: involved.id, events: ['发现来信'], openConflicts: ['寄信人是谁'] })
    const ch2 = await saveChapterPlan(dir, pid, { title: '第二章 查信', volume: volume.id, planned_words: 2800, goal: '查看来信上的标记', pov: '林晚', conflict: '无人认识标记' }).then(r => r.chapter)
    await updateCharacterState(dir, pid, { character: involved.id, chapter: 'ch_001', location: '书院门前', condition: '紧张', known: '信上的标记', unknown: '寄信人', reason: '发现来信' })
    await upsertForeshadowing(dir, pid, { id: 'fs_letter', title: '信上的标记', content: '标记代表旧皇室', 埋设章: 'ch_001', 计划回收章: 'ch_005', 状态: '已埋设' })
    await upsertTimelineEvent(dir, pid, { storyTime: '第一日雨夜', narrativeOrder: '1', chapter: 'ch_001', line: '主线', title: '夜雨来信', description: '收到来信' })
    await withStoreTransaction(dir, ({ library }) => {
      library.cards.push({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', title: '来信反转桥段', type: '桥段', tags: ['来信', '反转'], level: 'scene', status: 'ready', scope: '古言', rating: 4, useCount: 0, usageLog: [], source: { title: '', author: '', location: '', note: '' }, breakdown: { goal: '收到神秘来信', technique: '先建立错误预期再揭示' }, variation: '改成课堂传讯', excerpt: '', originKey: '', aiFieldHashes: {}, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    }, { autoBackup: false })
    const ctx = await assembleWritingContext(dir, pid, { chapter: ch2.id, maxChars: 9000, goals: '制造紧张但略带幽默的查信场景', constraints: '不提前揭示寄信人' })
    assert.ok(ctx.chars <= 9000, `context ${ctx.chars} > 9000`)
    assert.ok(ctx.text.includes('默认偏好') && ctx.text.includes('第三人称'))
    assert.ok(ctx.text.includes('幽默专项'))
    assert.ok(ctx.text.includes('灵力不能凭空产生'))
    assert.ok(ctx.text.includes('林晚'))
    assert.ok(ctx.text.includes('上一章摘要') && ctx.text.includes('林晚收到神秘来信'))
    assert.ok(ctx.text.includes('雨夜里'))
    assert.ok(ctx.text.includes('信上的标记'))
    assert.ok(ctx.text.includes('来信反转桥段'))
    assert.ok(ctx.text.includes('制造紧张但略带幽默的查信场景'))
    assert.equal(ctx.text.includes('无关配角'), false, 'unrelated characters must not be loaded')
    assert.ok(ctx.included.some(item => item.source.includes('01_world.md')))
    assert.ok(ctx.included.some(item => item.source.includes('05_drafts/ch_001')))
    assert.ok(ctx.included.some(item => item.source.endsWith('SKILL.md')))
    assert.ok(ctx.provenancePath && await exists(join(dir, ctx.provenancePath)))
    const log = JSON.parse(await readFile(join(dir, ctx.provenancePath), 'utf8'))
    assert.equal(log.projectId, pid)
    assert.equal(log.chapterId, ch2.id)
    assert.ok(log.sections.some(section => section.source.includes('05_drafts/ch_001')))
    assert.ok(log.specialSkills.includes('humor-style'))
    assert.ok(log.cardIds.includes('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'))
    // Budget truncation marks sections and never drops provenance of excluded content.
    const small = await assembleWritingContext(dir, pid, { chapter: ch2.id, maxChars: 2000, writeLog: false })
    assert.ok(small.chars <= 2000, `small context ${small.chars}`)
    assert.ok(small.included.some(item => item.truncated) || small.excluded.length > 0)
    // Reading context does not alter canonical files.
    const stateBefore = await readFile(join(dir, project.directory, '04_state', 'characters_state.md'), 'utf8')
    await assembleWritingContext(dir, pid, { chapter: ch2.id, maxChars: 2500, writeLog: false })
    assert.equal(await readFile(join(dir, project.directory, '04_state', 'characters_state.md'), 'utf8'), stateBefore)
  })
})

test('owner RPC project endpoints and read-only project-tool CLI work end to end', async () => {
  await withTempDir(async dir => {
    const rpc = await rpcHarness(dir)
    let result = await rpc('projectCreate', { name: 'RPC作品', title: 'RPC作品', genre: '古言' })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    const pid = result.value.id
    result = await rpc('projectGet', { projectId: pid })
    assert.equal(result.ok, true)
    assert.equal(result.value.documents.premise.includes('RPC作品'), true)
    result = await rpc('characterSave', { projectId: pid, character: { name: '沈青', fields: { speechHabits: '爱用反问', neverDoes: '不出卖朋友' } } })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    result = await rpc('characterStateSave', { projectId: pid, state: { character: result.value.character.id, chapter: 'ch_001', location: '城门', condition: '清醒', reason: '抵达' } })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    result = await rpc('outlineGet', { projectId: pid })
    assert.equal(result.ok, true)
    result = await rpc('chapterPlanSave', { projectId: pid, chapter: { title: '城门相见', planned_words: 2200, goal: '交换情报', pov: '沈青' } })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    const chapterId = result.value.chapter.id
    result = await rpc('draftSave', { projectId: pid, chapter: chapterId, content: '城门风很大。\n沈青看见一个熟悉的身影。' })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    result = await rpc('chapterFinalize', { projectId: pid, chapter: chapterId, confirmed: false })
    assert.equal(result.ok, false)
    result = await rpc('chapterFinalize', { projectId: pid, chapter: chapterId, confirmed: true })
    assert.equal(result.ok, false, 'manual finalization is an explicit override path')
    result = await rpc('chapterFinalize', { projectId: pid, chapter: chapterId, confirmed: true, skipGate: true, skipReason: '急' })
    assert.equal(result.ok, false, 'a one-character reason is not a recordable override')
    result = await rpc('chapterFinalize', { projectId: pid, chapter: chapterId, confirmed: true, skipGate: true, skipReason: 'RPC 测试作者特批手动定稿' })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    result = await rpc('memoryProposalReject', { projectId: pid, proposalId: 'not-there' })
    assert.equal(result.ok, false)
    result = await rpc('projectUpdate', { projectId: pid, patch: { status: 'writing', intro: '城门见闻' } })
    assert.equal(result.ok, true)
    assert.equal(result.value.status, 'writing')

    // CLI read-only + proposal path: canonical file bytes stay identical.
    const projectFile = join(dir, 'RPC作品', '.novel', 'project.json')
    const before = await readFile(projectFile, 'utf8')
    const listed = await runCli('project-tool.mjs', ['list', dir])
    assert.equal(listed.ok, true)
    assert.ok(listed.projects.some(item => item.id === pid))
    const ctxRun = await runCli('project-tool.mjs', ['context', dir, pid, '--chapter', chapterId, '--json'])
    assert.equal(ctxRun.ok, true)
    assert.ok(ctxRun.text.includes('沈青'))
    const recRun = await runCli('project-tool.mjs', ['recommend', dir, pid, '--chapter', chapterId])
    assert.equal(recRun.ok, true)
    const payloadFile = join(dir, 'memory-payload.json')
    await writeFile(payloadFile, JSON.stringify({ summary: '沈青在城门交换了情报。', events: ['交换情报'] }), 'utf8')
    const proposalRun = await runCli('project-tool.mjs', ['propose-memory', dir, pid, chapterId, '--file', payloadFile])
    assert.equal(proposalRun.ok, true)
    assert.match(proposalRun.note, /候选记忆/)
    assert.equal(await readFile(projectFile, 'utf8'), before)
    const memory = await getMemory(dir, pid)
    assert.equal(memory.chapterSummaries.length, 0, 'proposal must not update canonical summary')
    assert.equal(memory.pendingProposals.length, 1)
  })
})

test('full backup includes project MD/CSV files and restore preview/apply restores project data', async () => {
  await withTempDir(async dir => {
    const { project, chapter } = await makeProjectWithChapter(dir)
    const pid = project.id
    const char = await makeCharacter(dir, pid, '备份人物')
    await saveChapterDraft(dir, pid, { chapter: chapter.id, content: '原始正文内容，不应丢失。' })
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '备份中的核心规则。' })
    const manifest = await createFullBackup(dir, { kind: 'manual' })
    const backupDir = join(dir, '.dsh', 'novel-materials', 'backups', 'manual', manifest.id)
    const backedPaths = await readFile(join(backupDir, 'manifest.json'), 'utf8').then(raw => JSON.parse(raw).files.map(file => file.path))
    assert.ok(backedPaths.includes(`${project.directory}/00_premise.md`))
    assert.ok(backedPaths.includes(`${project.directory}/04_state/foreshadowing.csv`))
    assert.ok(backedPaths.includes(`${project.directory}/05_drafts/${chapter.id}/v1.md`))
    await saveCharacter(dir, pid, { id: char.id, name: '被修改的人物' })
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '被修改的规则。', locked: true, confirmLocked: true })
    await writeFile(join(dir, project.directory, '05_drafts', chapter.id, 'v1.md'), '篡改旧版本')
    const plan = await previewRestore(dir, manifest.id, { mode: 'replace' })
    await applyRestore(dir, plan.id)
    assert.equal((await getCharacters(dir, pid)).characters[0].name, '备份人物')
    assert.equal((await getWorld(dir, pid)).sections.find(section => section.title === '硬性规则').content, '备份中的核心规则。')
    assert.equal((await getChapterDraft(dir, pid, chapter.id, 'v1')).content, '原始正文内容，不应丢失。')
    assert.equal((await getOutline(dir, pid)).chapters[0].status, '草稿')
  })
})

test('role ranks are per-project ordered, editable when unused, and protect in-use ranks; character fields keep old headings readable', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { name: '角色测试', title: '角色测试', genre: '古言' })
    assert.deepEqual(project.characterRanks, ['男主', '女主', '男二', '女二', '男三', '女三', '配角', '龙套'])

    const lead = await saveCharacter(dir, project.id, { name: '林晚', fields: {
      roleRank: '男主', gender: '男', species: '妖', faction: '主角团', pronoun: '他',
      identity: '书院学生', relationships: '与沈青是旧识', neverDoes: '绝不背叛同伴',
    } })
    const raw = await readFile(join(dir, project.directory, '02_characters', `${lead.id}.md`), 'utf8')
    for (const title of ['角色地位', '性别', '种族/物种', '阵营/所属', '代词/称呼', '角色关系']) assert.match(raw, new RegExp(`## ${title}`))
    assert.match(raw, /男主/)
    const plain = await saveCharacter(dir, project.id, { name: '路人甲', fields: { roleRank: '', gender: '', identity: '路人' } })
    const plainRaw = await readFile(join(dir, project.directory, '02_characters', `${plain.id}.md`), 'utf8')
    assert.doesNotMatch(plainRaw, /## 种族\/物种/, 'empty optional fields are not written into a daily-life character card')
    assert.doesNotMatch(plainRaw, /## 阵营\/所属/)

    // Old headings from existing character cards must keep parsing after the 人物→角色 wording change.
    await writeFile(join(dir, project.directory, '02_characters', 'char_legacy.md'), [
      '# 旧角色', '', '## 角色地位', '', '女主', '', '## 人物关系', '', '旧版关系内容', '',
      '## 面对不同人物的表达差异', '', '旧版声线差异', '', '## 不符合人物性格的表达', '', '旧版禁用表达', '',
    ].join('\n'), 'utf8')
    const legacyList = await getCharacters(dir, project.id)
    const legacy = legacyList.characters.find(item => item.id === 'char_legacy')
    assert.equal(legacy.fields.roleRank, '女主')
    assert.equal(legacy.fields.relationships, '旧版关系内容')
    assert.equal(legacy.fields.speechByRelationship, '旧版声线差异')
    assert.equal(legacy.fields.speechForbidden, '旧版禁用表达')
    assert.equal(legacy.extraSections.length, 0)
    const savedLegacy = await saveCharacter(dir, project.id, { id: 'char_legacy', fields: { neverDoes: '不会离开书院' } })
    assert.equal(savedLegacy.fields.relationships, '旧版关系内容')
    const rewritten = await readFile(join(dir, project.directory, '02_characters', 'char_legacy.md'), 'utf8')
    assert.match(rewritten, /## 角色关系/)
    assert.match(rewritten, /## 面对不同角色的表达差异/)
    assert.match(rewritten, /## 不符合角色性格的表达/)

    const updated = await updateProjectMeta(dir, project.id, { characterRanks: ['女主', '男主', '男二', '女二', '男三', '女三', '配角', '特别出演'] })
    assert.deepEqual(updated.characterRanks, ['女主', '男主', '男二', '女二', '男三', '女三', '配角', '特别出演'])
    assert.deepEqual((await getProject(dir, project.id)).characterRanks, ['女主', '男主', '男二', '女二', '男三', '女三', '配角', '特别出演'])
    await assert.rejects(
      updateProjectMeta(dir, project.id, { characterRanks: ['女主', '男二', '女二', '男三', '女三', '配角', '特别出演'] }),
      error => error instanceof LibraryError && error.code === 'rank-in-use',
      'a rank still assigned to a character cannot be removed or renamed',
    )
  })
})
