import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createProject } from '../project-store.js'
import { saveChapterPlan } from '../project-outline.js'
import { proposeChapterMemory } from '../project-memory.js'

const execFileAsync = promisify(execFile)
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const bridge = join(repoRoot, 'chat-bridge.mjs')

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-chat-bridge-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function bridgeCall(workspace, ...args) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [bridge, workspace, ...args], { cwd: repoRoot })
    return JSON.parse(stdout)
  } catch (error) {
    return JSON.parse(String(error.stdout || '{}'))
  }
}

async function fixture() {
  const workspace = await mkdtemp(join(tmpdir(), 'moxia-chat-bridge-'))
  const project = await createProject(workspace, { name: '聊天桥测试书', title: '聊天桥测试书', genre: '古言' })
  await saveChapterPlan(workspace, project.id, {
    id: 'ch_001', title: '雨夜', planned_words: 120, goal: '林晚收到来信', pov: '林晚',
  })
  await saveChapterPlan(workspace, project.id, {
    id: 'ch_002', title: '追查', planned_words: 120, goal: '林晚追查线索', pov: '林晚',
  })
  return { workspace, project }
}

test('chat bridge requires explicit target-bearing confirmation and keeps audit log', async () => {
  await withTempWorkspace(async workspace => {
    const project = await createProject(workspace, { name: '确认门禁测试', title: '确认门禁测试', genre: '古言' })
    await saveChapterPlan(workspace, project.id, { id: 'ch_001', title: '第一章', goal: '开端' })
    const file = join(workspace, 'chapter.txt')
    await writeFile(file, '林晚在雨夜推开门，发现了一封没有署名的信。', 'utf8')

    for (const phrase of ['', '是', '确认', '保存第2章', '好的']) {
      const res = await bridgeCall(workspace, 'save-draft', project.id, 'ch_001', '--file', file, '--confirm', phrase)
      assert.equal(res.ok, false, `确认口令「${phrase}」必须被拒绝`)
      assert.equal(res.error.code, 'confirmation-required')
    }

    const saved = await bridgeCall(workspace, 'save-draft', project.id, 'ch_001', '--file', file, '--confirm', '保存第1章')
    assert.equal(saved.ok, true)
    assert.equal(saved.version, 'v1')
    assert.equal(saved.created, true)

    const audit = await readFile(join(workspace, '.novel/chat-bridge/log.jsonl'), 'utf8')
    assert.match(audit, /"confirm":"保存第1章"/)
    assert.match(audit, /"source":"chat-bridge"/)
  })
})

test('chat bridge normal acceptance enforces local hard rules and never skips gate silently', async () => {
  const { workspace, project } = await fixture()
  try {
    const badFile = join(workspace, 'bad.txt')
    const goodFile = join(workspace, 'good.txt')
    await writeFile(badFile, '窗外下着雨，桌上放着一封没有署名的信，没有人说话。', 'utf8')
    const goodText = '林晚在雨夜推开门，发现了一封没有署名的信。\n她把信拆开，纸角压着一枚朱砂印记。'
    await writeFile(goodFile, goodText, 'utf8')

    const checked = await bridgeCall(workspace, 'check', project.id, 'ch_001', '--file', badFile)
    assert.equal(checked.ok, true)
    assert.ok(checked.blockers.some(item => item.key === 'povPresent' && /正文未出现：林晚/.test(item.detail)))

    assert.equal((await bridgeCall(workspace, 'save-draft', project.id, 'ch_001', '--file', badFile, '--confirm', '保存第1章')).ok, true)
    const blocked = await bridgeCall(workspace, 'accept', project.id, 'ch_001', '--confirm', '验收第1章')
    assert.equal(blocked.ok, false)
    assert.equal(blocked.error.code, 'hard-rule-blocked')

    const overrideNoPhrase = await bridgeCall(workspace, 'accept', project.id, 'ch_001', '--confirm', '验收第1章', '--skip-gate', '--reason', '作者主动跳过')
    assert.equal(overrideNoPhrase.ok, false)
    assert.equal(overrideNoPhrase.error.code, 'skip-reason-required')

    const override = await bridgeCall(workspace, 'accept', project.id, 'ch_001', '--confirm', '特批验收第1章', '--skip-gate', '--reason', '作者主动跳过工作台审稿')
    assert.equal(override.ok, true)
    assert.equal(override.acceptance.mode, 'author-override')

    assert.equal((await bridgeCall(workspace, 'save-draft', project.id, 'ch_001', '--file', goodFile, '--confirm', '保存第1章')).ok, true)
    const accepted = await bridgeCall(workspace, 'accept', project.id, 'ch_001', '--confirm', '验收第1章')
    assert.equal(accepted.ok, true)
    assert.equal(accepted.acceptance.mode, 'normal')
    assert.equal(accepted.version, 'v2')

    const v1 = await readFile(join(workspace, project.directory, '05_drafts/ch_001/v1.md'), 'utf8')
    assert.match(v1, /没有人说话/)
    const progress = await readFile(join(workspace, project.directory, '04_state/chapter_progress.csv'), 'utf8')
    assert.match(progress, /ch_001,已定稿,.*,v2,.*,v2,.*,normal/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('chat bridge apply-memory requires target confirmation and applies pending proposal', async () => {
  const { workspace, project } = await fixture()
  try {
    const file = join(workspace, 'chapter.txt')
    await writeFile(file, '林晚在雨夜推开门，发现了一封没有署名的信。', 'utf8')
    assert.equal((await bridgeCall(workspace, 'save-draft', project.id, 'ch_001', '--file', file, '--confirm', '保存第1章')).ok, true)
    assert.equal((await bridgeCall(workspace, 'accept', project.id, 'ch_001', '--confirm', '验收第1章')).ok, true)
    const proposal = await proposeChapterMemory(workspace, project.id, {
      chapter: 'ch_001',
      sourceVersion: 'v1',
      payload: { summary: '林晚收到匿名来信', characters: [], events: ['林晚收到匿名来信'], openConflicts: [] },
    })

    const denied = await bridgeCall(workspace, 'apply-memory', project.id, proposal.id, '--confirm', '应用')
    assert.equal(denied.ok, false)
    assert.equal(denied.error.code, 'confirmation-required')

    const applied = await bridgeCall(workspace, 'apply-memory', project.id, proposal.id, '--confirm', '应用第1章记忆')
    assert.equal(applied.ok, true)
    assert.equal(applied.chapter, 'ch_001')
    const summaries = await readFile(join(workspace, project.directory, '04_state/memory/chapter_summaries.csv'), 'utf8')
    assert.match(summaries, /林晚收到匿名来信/)
    const audit = await readFile(join(workspace, '.novel/chat-bridge/log.jsonl'), 'utf8')
    assert.match(audit, /"confirm":"应用第1章记忆"/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})
