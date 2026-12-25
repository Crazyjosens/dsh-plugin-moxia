import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LibraryError } from '../core.js'
import { apply as applyHost } from '../index.js'
import { createProject, saveWorldSection } from '../project-store.js'
import { saveChapterPlan } from '../project-outline.js'
import {
  computeContextFingerprint,
  generateForecast,
  getForecast,
  listForecasts,
  parseForecastOutput,
  selectForecastBranch,
} from '../forecast.js'

const execFileAsync = promisify(execFile)
const CLI = fileURLToPath(new URL('../project-tool.mjs', import.meta.url))

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-6-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function makeBranches(baseChapter = 2, count = 2) {
  return Array.from({ length: count }, (_, index) => ({
    title: `分支${index + 1}`,
    premise: `前提${index + 1}`,
    beats: [
      { chapter: baseChapter, summary: `第${baseChapter}章节拍${index + 1}` },
      { chapter: baseChapter + 1, summary: `第${baseChapter + 1}章节拍${index + 1}` },
    ],
    characterDecisions: [{ character: '林晚', decision: `决定${index + 1}` }],
    projectedChanges: {
      characters: [`人物变化${index + 1}`],
      relationships: [`关系变化${index + 1}`],
      world: [`世界变化${index + 1}`],
      hooks: [`钩子${index + 1}`],
    },
    risks: [{ kind: '人物动机', description: `风险${index + 1}` }],
    uncertainties: [`不确定${index + 1}`],
    intentFit: 85 - index * 10,
    intentRationale: `意图理由${index + 1}`,
  }))
}

async function seedProject(dir) {
  const project = await createProject(dir, { title: '推演测试', genre: '古言' })
  const pid = project.id
  await saveChapterPlan(dir, pid, { id: 'ch_001', title: '旧章', goal: '旧目标' })
  await saveChapterPlan(dir, pid, { id: 'ch_002', title: '当前章', goal: '当前目标', hook: '旧钩子' })
  return { pid, directory: project.directory }
}

async function snapshotCanon(dir, directory) {
  const root = join(dir, directory)
  const out = {}
  for (const rel of ['00_premise.md', '01_world.md']) out[rel] = await readFile(join(root, rel), 'utf8')
  async function walk(rel) {
    const entries = await readdir(join(root, rel), { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.keep')) continue
      const child = `${rel}/${entry.name}`
      if (entry.isDirectory()) await walk(child)
      else out[child] = await readFile(join(root, child), 'utf8')
    }
  }
  for (const rel of ['02_characters', '03_outline', '04_state']) await walk(rel)
  return out
}

async function exists(pathValue) {
  try { await stat(pathValue); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

function rpcHarness(dir) {
  let handler
  const ctx = {
    get(key) { return key === 'workspaceRegistry' ? { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试' }] } : undefined },
    agents: { get: () => undefined }, workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

test('P2-6 pure: branch output validates count/horizon/fields and assigns branch IDs server-side', () => {
  const branches = makeBranches(2, 2)
  branches[0].branchId = 'model-must-not-own-this'
  const valid = parseForecastOutput(JSON.stringify({ branches }), { count: 2, baseChapter: 2, horizon: 2 })
  assert.equal(valid.valid, true)
  assert.deepEqual(valid.branches.map(branch => branch.branchId), ['branch-1', 'branch-2'])
  assert.equal(valid.branches[0].intentFit, 85)
  assert.equal(valid.branches[0].beats[0].chapter, 2)

  const wrongCount = parseForecastOutput(JSON.stringify({ branches }), { count: 3, baseChapter: 2, horizon: 2 })
  assert.equal(wrongCount.valid, false)
  assert.equal(wrongCount.branches.length, 0)
  assert.ok(wrongCount.errors.some(error => /数量必须恰好为 3/.test(error)))

  const outOfHorizon = makeBranches(2, 2)
  outOfHorizon[0].beats[0].chapter = 4
  const badBeat = parseForecastOutput(JSON.stringify({ branches: outOfHorizon }), { count: 2, baseChapter: 2, horizon: 2 })
  assert.equal(badBeat.valid, false)
  assert.ok(badBeat.errors.some(error => /chapter 必须在 2–3 范围内/.test(error)))

  const badShape = makeBranches(2, 2)
  delete badShape[1].projectedChanges.hooks
  badShape[1].intentFit = 101
  const invalid = parseForecastOutput(JSON.stringify({ branches: badShape }), { count: 2, baseChapter: 2, horizon: 2 })
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some(error => /projectedChanges.hooks/.test(error)))
  assert.ok(invalid.errors.some(error => /intentFit/.test(error)))

  const nonJson = parseForecastOutput('not json', { count: 2 })
  assert.equal(nonJson.valid, false)
})

test('P2-6 integration: forecast is isolated, canon stays untouched, context changes mark it stale and select writes only a candidate plan', async () => {
  await withTempDir(async dir => {
    const { pid, directory } = await seedProject(dir)
    const before = await snapshotCanon(dir, directory)
    const fingerprintBefore = await computeContextFingerprint(dir, pid)
    assert.match(fingerprintBefore, /^[0-9a-f]{64}$/)
    const calls = []
    const invoke = async request => {
      calls.push(request)
      return { text: JSON.stringify({ branches: makeBranches(2, 2) }), meta: { provider: 'fake', model: 'fake' } }
    }
    const forecast = await generateForecast(dir, pid, { chapter: 'ch_002', count: 2, horizon: 2, intent: '保持主角主动', invoke })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].system.includes('不要输出 branchId'), true)
    assert.match(forecast.id, /^fc_/)
    assert.equal(forecast.branches.length, 2)
    assert.deepEqual(forecast.branches.map(branch => branch.branchId), ['branch-1', 'branch-2'])
    assert.equal(forecast.contextFingerprint, fingerprintBefore)
    assert.equal(forecast.status, 'active')
    assert.equal(forecast.stale, false)
    const forecastDir = join(dir, directory, '.novel', 'forecasts', forecast.id)
    assert.equal(await exists(join(forecastDir, 'forecast.json')), true)
    assert.equal(await exists(join(forecastDir, 'comparison.md')), true)
    const comparison = await readFile(join(forecastDir, 'comparison.md'), 'utf8')
    assert.match(comparison, /剧情分支对比/)
    assert.match(comparison, /branch-1 · 分支1/)
    assert.match(comparison, /意图匹配度/)
    assert.deepEqual(await snapshotCanon(dir, directory), before, 'forecast generation must not modify canonical files')

    const listed = await listForecasts(dir, pid)
    assert.equal(listed.currentFingerprint, fingerprintBefore)
    assert.equal(listed.forecasts.length, 1)
    assert.equal(listed.forecasts[0].stale, false)
    const loaded = await getForecast(dir, pid, { id: forecast.id })
    assert.equal(loaded.branches[0].title, '分支1')

    // A canon change invalidates old projections without rewriting canon.
    await saveWorldSection(dir, pid, { title: '地理与地点', content: '新增正典地点。' })
    const changed = await snapshotCanon(dir, directory)
    assert.notDeepEqual(changed, before)
    const stale = await getForecast(dir, pid, { id: forecast.id })
    assert.equal(stale.stale, true)
    assert.equal(stale.status, 'stale')
    assert.notEqual(stale.contextFingerprint, await computeContextFingerprint(dir, pid))
    assert.equal((await listForecasts(dir, pid)).forecasts[0].stale, true)

    const selected = await selectForecastBranch(dir, pid, { id: forecast.id, branchId: 'branch-2', note: '采用第二条' })
    assert.equal(selected.planPath, `.novel/forecasts/${forecast.id}/selected-branch-plan.md`)
    assert.equal(selected.stale, true)
    assert.equal(await exists(join(forecastDir, 'selected-branch-plan.md')), true)
    const plan = await readFile(join(forecastDir, 'selected-branch-plan.md'), 'utf8')
    assert.match(plan, /分支2/)
    assert.match(plan, /采用第二条/)
    assert.match(plan, /未修改 03_outline\//)
    assert.match(plan, /当前是否过期：是/)
    assert.equal(await exists(join(dir, directory, '03_outline', 'ch_003.md')), false, 'select must not create or apply a chapter outline')
    assert.deepEqual(await snapshotCanon(dir, directory), changed, 'select must not modify canonical files')

    const invalidInvoke = async () => ({ text: JSON.stringify({ branches: [] }), meta: {} })
    await assert.rejects(generateForecast(dir, pid, { chapter: 'ch_002', count: 2, horizon: 2, invoke: invalidInvoke }), error => error instanceof LibraryError && error.code === 'model-output-invalid')
    assert.equal((await listForecasts(dir, pid)).forecasts.length, 1, 'invalid output must not persist a forecast')
  })
})

test('P2-6 CLI/RPC: file-created forecast, list/show/select and owner RPC never write canon', async () => {
  await withTempDir(async dir => {
    const { pid, directory } = await seedProject(dir)
    const before = await snapshotCanon(dir, directory)
    const payloadPath = join(dir, 'branches.json')
    await writeFile(payloadPath, JSON.stringify({ branches: makeBranches(2, 2) }), 'utf8')
    const createdCli = await execFileAsync(process.execPath, [
      CLI, 'forecast', dir, pid, '--create', '--file', payloadPath, '--chapter', 'ch_002', '--count', '2', '--horizon', '2', '--intent', 'CLI推演',
    ], { encoding: 'utf8' })
    const created = JSON.parse(createdCli.stdout)
    assert.equal(created.ok, true)
    assert.match(created.forecast.id, /^fc_/)
    assert.equal(created.forecast.divergence, 'CLI推演')
    assert.deepEqual(await snapshotCanon(dir, directory), before, 'CLI forecast creation must not touch canon')

    const listedCli = await execFileAsync(process.execPath, [CLI, 'forecast', dir, pid, '--list'], { encoding: 'utf8' })
    assert.ok(JSON.parse(listedCli.stdout).forecasts.some(item => item.id === created.forecast.id))
    const shownCli = await execFileAsync(process.execPath, [CLI, 'forecast', dir, pid, '--show', created.forecast.id], { encoding: 'utf8' })
    assert.equal(JSON.parse(shownCli.stdout).forecast.branches.length, 2)
    const selectedCli = await execFileAsync(process.execPath, [CLI, 'forecast', dir, pid, '--select', created.forecast.id, '--branch', 'branch-1', '--note', 'CLI选择'], { encoding: 'utf8' })
    assert.equal(JSON.parse(selectedCli.stdout).selection.branchId, 'branch-1')
    assert.equal(await exists(join(dir, directory, '.novel', 'forecasts', created.forecast.id, 'selected-branch-plan.md')), true)
    assert.deepEqual(await snapshotCanon(dir, directory), before, 'CLI branch selection must not touch canon')

    const rpc = rpcHarness(dir)
    const rpcList = await rpc('forecastsList', { projectId: pid })
    assert.equal(rpcList.ok, true)
    assert.ok(rpcList.value.forecasts.some(item => item.id === created.forecast.id))
    const rpcGet = await rpc('forecastGet', { projectId: pid, id: created.forecast.id })
    assert.equal(rpcGet.ok, true)
    assert.equal(rpcGet.value.branches.length, 2)
    const rpcSelect = await rpc('forecastSelect', { projectId: pid, id: created.forecast.id, branchId: 'branch-2', note: 'RPC选择' })
    assert.equal(rpcSelect.ok, true)
    assert.equal(rpcSelect.value.branchId, 'branch-2')
    assert.deepEqual(await snapshotCanon(dir, directory), before, 'RPC branch selection must not touch canon')
  })
})
