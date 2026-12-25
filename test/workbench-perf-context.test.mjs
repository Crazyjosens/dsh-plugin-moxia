import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply as applyHost } from '../index.js'
import { createProject, saveCharacter, saveWorldSection } from '../project-store.js'
import { acceptChapterDraft, saveChapterDraft, saveChapterPlan, saveVolume } from '../project-outline.js'
import { assembleWritingContext } from '../recommend-core.js'
import { startWorkbench } from '../workbench-core.js'
import { setProjectSkills } from '../skill-store.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-perf-context-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function deferred() {
  let resolve
  const promise = new Promise(res => { resolve = res })
  return { promise, resolve }
}

function rpcHarness(dir, { llm, streamDelay } = {}) {
  let handler
  const agents = { get: () => ({ model: { current: () => ({ provider: 'fake', model: 'fake-model' }) } }) }
  const ctx = {
    get(key) {
      if (key === 'workspaceRegistry') return { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试' }] }
      if (key === 'agents') return agents
      if (key === 'llm') return llm
      return undefined
    },
    agents,
    llm,
    workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

const sampleDraft = '雨下了一夜。\n林晚在门前拆开信，纸角有一枚朱砂印。\n她抬眼望向楼梯口，门外脚步声停住了。'

async function setupBase(dir) {
  const project = await createProject(dir, { name: '并发与上下文测试', title: '并发与上下文测试', genre: '古言' })
  const pid = project.id
  await saveCharacter(dir, pid, { name: '林晚', fields: { identity: '书院学生', personality: '谨慎好奇', motivation: '查明来信', speechHabits: '短句，句尾带罢了', neverDoes: '不背叛同伴' } })
  await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不可凭空产生。' })
  const vol = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 20 })
  const ch1 = (await saveChapterPlan(dir, pid, { title: '第一章', volume: vol.id, goal: '林晚收到来信', pov: '林晚' })).chapter
  const ch2 = (await saveChapterPlan(dir, pid, { title: '第二章', volume: vol.id, goal: '林晚追查来信', pov: '林晚' })).chapter
  return { pid, vol, ch1, ch2 }
}

test('model run no longer blocks workbenchGet / read RPCs through the global serialize queue', async () => {
  await withTempDir(async dir => {
    const { pid, ch2 } = await setupBase(dir)
    const started = await startWorkbench(dir, pid, { chapter: ch2.id })
    const streamEntered = deferred()
    const releaseStream = deferred()
    const llm = {
      stream() {
        return (async function* () {
          streamEntered.resolve()
          await releaseStream.promise
          yield { type: 'text-delta', text: sampleDraft }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
    const rpc = rpcHarness(dir, { llm })
    const rolePromise = rpc('workbenchRole', { projectId: pid, runId: started.run.id, action: 'write' })
    await streamEntered.promise

    const t0 = Date.now()
    const stateRes = await rpc('workbenchGet', { projectId: pid, chapterId: ch2.id, runId: started.run.id })
    const projRes = await rpc('projectGet', { projectId: pid })
    const outlineRes = await rpc('outlineGet', { projectId: pid })
    const elapsed = Date.now() - t0
    assert.equal(stateRes.ok, true)
    assert.ok(stateRes.value.run.activeCall, 'activeCall should be visible while model is streaming')
    assert.equal(stateRes.value.run.activeCall.action, 'write')
    assert.equal(projRes.ok, true)
    assert.equal(outlineRes.ok, true)
    assert.ok(elapsed < 3000, `reads during model run should be fast, took ${elapsed}ms`)

    releaseStream.resolve()
    const roleRes = await rolePromise
    assert.equal(roleRes.ok, true, JSON.stringify(roleRes.error || {}))
    assert.equal(roleRes.value.run.currentDraftFile, 'draft-v1.md')
    assert.equal(roleRes.value.run.activeCall, null)
  })
})

test('duplicate workbench model start is atomically rejected and cannot clobber the running call', async () => {
  await withTempDir(async dir => {
    const { pid, ch2 } = await setupBase(dir)
    const started = await startWorkbench(dir, pid, { chapter: ch2.id })
    const streamEntered = deferred()
    const releaseStream = deferred()
    let streamCount = 0
    const llm = {
      stream() {
        return (async function* () {
          streamCount += 1
          streamEntered.resolve()
          await releaseStream.promise
          yield { type: 'text-delta', text: sampleDraft }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
    const rpc = rpcHarness(dir, { llm })
    const first = rpc('workbenchRole', { projectId: pid, runId: started.run.id, action: 'write' })
    await streamEntered.promise

    const second = await rpc('workbenchRole', { projectId: pid, runId: started.run.id, action: 'write' })
    assert.equal(second.ok, false)
    assert.equal(second.error.code, 'novel-materials/workbench-model-busy')
    assert.match(second.error.message, /本工作台已有模型正在运行/)

    releaseStream.resolve()
    const firstRes = await first
    assert.equal(firstRes.ok, true, JSON.stringify(firstRes.error || {}))
    assert.equal(streamCount, 1, 'second model stream must never start')
    assert.equal(firstRes.value.run.lastError, null)
    assert.equal(firstRes.value.run.currentDraftFile, 'draft-v1.md')
  })
})

test('special skill and per-character core fields survive tight context budgets, relevance sorted', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { name: '上下文预算测试', title: '上下文预算测试', genre: '女尊都市' })
    const pid = project.id
    const skillsRoot = join(dir, '.dsh', 'skills')
    await mkdir(join(skillsRoot, 'special-voice'), { recursive: true })
    await writeFile(join(skillsRoot, 'special-voice', 'SKILL.md'), '---\nname: special-voice\ndescription: "专项"\nwhenToUse: "绑定"\n---\n# 专项 Skill 独有标记XYZ\n\n保持错位喜剧节奏。\n')
    await setProjectSkills(dir, pid, { skills: ['special-voice'] })

    const names = ['沈轩', '苏颜倾', '安沐', '苏晴', '郑慧', '黄明溪']
    for (let i = 0; i < names.length; i += 1) {
      await saveCharacter(dir, pid, {
        name: names[i],
        fields: {
          identity: `${names[i]}专属身份`,
          personality: `性格-${names[i]}-独有标记`,
          motivation: `动机-${names[i]}-独有标记`,
          speechHabits: `声线-${names[i]}-独有标记`,
          neverDoes: `底线-${names[i]}-独有标记`,
          appearance: `${names[i]}外貌描写。`.repeat(220),
          background: `${names[i]}背景经历。`.repeat(260),
          relationships: `${names[i]}人物关系网。`.repeat(180),
          arc: `${names[i]}成长弧线。`.repeat(180),
        },
      })
    }
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '世界观硬规则不可违背。' })
    const vol = await saveVolume(dir, pid, { title: '第一卷', start_chapter: 1, end_chapter: 500 })
    // 苏颜倾 mentioned twice + explicit character list puts her before 沈轩; alphabetical filename order would differ.
    const ch = (await saveChapterPlan(dir, pid, {
      title: '群像饭局', volume: vol.id, goal: '沈轩与苏颜倾在饭局周旋，苏颜倾护短，安沐、苏晴、郑慧、黄明溪依次表态' // 苏颜倾 twice, pov: '沈轩',
    })).chapter

    const ctx = await assembleWritingContext(dir, pid, { chapter: ch.id, maxChars: 16000, writeLog: false })
    const skillSection = ctx.included.find(item => item.title.includes('作品专项 Skill'))
    assert.ok(skillSection, 'special skill must be included, not squeezed out')
    assert.equal(skillSection.truncated, false)
    assert.ok(ctx.text.includes('专项 Skill 独有标记XYZ'))

    const coreSection = ctx.included.find(item => item.title.includes('角色核心档案'))
    assert.ok(coreSection, 'core character section must be included')
    assert.equal(coreSection.truncated, false, 'core character section should not be cut mid-list under default-like budget')
    for (const name of names) {
      for (const marker of [`性格-${name}-独有标记`, `动机-${name}-独有标记`, `声线-${name}-独有标记`, `底线-${name}-独有标记`]) {
        const pos = ctx.text.indexOf(marker)
        assert.ok(pos >= 0, `core marker must survive budget: ${marker}`)
      }
    }
    // 苏颜倾 appears twice in goal while 安沐 appears once -> 苏颜倾 core block ranks ahead.
    assert.ok(ctx.text.indexOf('声线-苏颜倾-独有标记') < ctx.text.indexOf('声线-安沐-独有标记'))

    const def = await assembleWritingContext(dir, pid, { chapter: ch.id, writeLog: false })
    assert.equal(def.budget, 36000, 'default context budget must be 36000')
  })
})

test('previous chapter default stays canon-only with 2500-char accepted tail; Option A opt-in loads draft marked non-canon', async () => {
  await withTempDir(async dir => {
    const { pid, vol, ch1, ch2 } = await setupBase(dir)
    const longEnding = `${'前段铺陈。'.repeat(900)}\n${'结尾动作与语气衔接段。'.repeat(80)}`
    await saveChapterDraft(dir, pid, { chapter: ch1.id, content: longEnding })
    await acceptChapterDraft(dir, pid, { chapter: ch1.id, content: longEnding, confirmed: true })
    await saveChapterDraft(dir, pid, { chapter: ch1.id, content: '未验收的新草稿内容绝不应默认进入。' })

    const defaultCtx = await assembleWritingContext(dir, pid, { chapter: ch2.id, writeLog: false })
    assert.ok(defaultCtx.text.includes('结尾动作与语气衔接段'))
    assert.ok(defaultCtx.text.includes('上一章定稿结尾 2500 字'))
    assert.equal(defaultCtx.text.includes('未验收的新草稿内容'), false)

    // ch3 has never been accepted (same situation as chapters 473–481).
    const ch3 = (await saveChapterPlan(dir, pid, { title: '第三章', volume: vol.id, goal: '继续对峙' })).chapter
    await saveChapterDraft(dir, pid, { chapter: ch3.id, content: '第三章未验收草稿全文：她把朱砂信拍在桌上。' })
    const ch4 = (await saveChapterPlan(dir, pid, { title: '第四章', volume: vol.id, goal: '第四日清晨接话' })).chapter
    const guarded = await assembleWritingContext(dir, pid, { chapter: ch4.id, writeLog: false })
    assert.equal(guarded.text.includes('第三章未验收草稿全文'), false)

    const optedIn = await assembleWritingContext(dir, pid, { chapter: ch4.id, includePreviousDraft: true, writeLog: false })
    assert.ok(optedIn.text.includes('第三章未验收草稿全文：她把朱砂信拍在桌上。'))
    assert.ok(optedIn.text.includes('仅供参考，不当正典'))
  })
})
