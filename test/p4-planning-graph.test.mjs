import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { LibraryError } from '../core.js'
import { apply as applyHost } from '../index.js'
import { CHARACTER_STATE_HEADERS, FORESHADOW_HEADERS, createProject, saveCharacter, saveProjectDocument } from '../project-store.js'
import { saveChapterPlan } from '../project-outline.js'
import { renderMarkdownTable, stringifyCsv } from '../project-format.js'
import {
  buildVolumePlanTree,
  computeVolumeDownstreamImpact,
  createVolumePlanCandidate,
  getVolumePlanCandidate,
  listVolumePlanCandidates,
  normalizeVolumePlanPackage,
} from '../volume-planning.js'
import {
  diffRelationshipGraphs,
  fnv1aHash,
  getRelationshipGraph,
  hashRelationshipGraph,
  listRelationshipGraphSnapshots,
  projectRelationshipGraph,
} from '../relationship-graph.js'

const execFileAsync = promisify(execFile)
const PROJECT_TOOL = fileURLToPath(new URL('../project-tool.mjs', import.meta.url))

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-p4-pg-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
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
  return {
    owner: (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } }),
    stranger: (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'user' } }),
  }
}

async function snapshotCanon(workspace, dirRel) {
  const root = join(workspace, dirRel)
  const out = {}
  async function walk(rel) {
    const abs = rel ? join(root, rel) : root
    for (const entry of await readdir(abs, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (childRel === '.novel' || childRel.startsWith('.novel/')) continue
      if (entry.isDirectory()) await walk(childRel)
      else if (entry.isFile()) out[childRel] = createHash('sha256').update(await readFile(join(root, ...childRel.split('/')))).digest('hex')
    }
  }
  await walk('')
  return Object.fromEntries(Object.keys(out).sort().map(key => [key, out[key]]))
}

async function pathExists(abs) {
  try { await stat(abs); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

function samplePlanInput() {
  return {
    volume: { id: 'vol_02', title: '书院风云', startChapter: 3, endChapter: 4, goal: '林晚与苏颜倾查明信物真相' },
    arcs: [{ id: 'arc_a', title: '查案弧' }, { id: 'arc_b', title: '对决弧', startChapter: 4, endChapter: 4 }],
    chapters: [
      { id: 'ch_003', arcId: 'arc_a', title: '线索', goal: '林晚查信', pov: '林晚', foreshadowing: '推进 fs_letter' },
      { id: 'ch_004', arcId: 'arc_b', title: '对决', goal: '苏颜倾出手' },
    ],
    scenes: [{ id: 'sc_1', chapter: 'ch_003', title: '藏书阁', characters: '林晚', goal: '找信' }],
  }
}

test('P4-1 pure: four-level normalization, hierarchy validation and downstream impact counts', () => {
  const pkg = normalizeVolumePlanPackage(samplePlanInput())
  assert.deepEqual(pkg.levels, ['volume', 'arc', 'scene', 'chapter'])
  assert.equal(pkg.arcs.find(a => a.id === 'arc_b').startChapter, 4)
  assert.deepEqual(pkg.arcs.find(a => a.id === 'arc_a').chapterIds, ['ch_003'])

  const tree = buildVolumePlanTree(pkg)
  assert.equal(tree.arcs.length, 2)
  assert.equal(tree.arcs[0].chapters[0].scenes[0].title, '藏书阁')

  const current = {
    volumes: [{ id: 'vol_01', title: '第一卷' }],
    chapters: [{ id: 'ch_001' }, { id: 'ch_003' }],
    scenes: [{ '章节': 'ch_003', 标题: '旧场景' }],
    progressRows: [
      { id: 'ch_001', status: '已定稿', actual_words: 2000, current_version: 'v1' },
      { id: 'ch_003', status: '待写作', actual_words: 0, current_version: '' },
    ],
    draftChapterIds: ['ch_001'],
    characters: [
      { id: 'c_lin', name: '林晚', fields: { aliases: '晚晚' } },
      { id: 'c_su', name: '苏颜倾', fields: {} },
      { id: 'c_extra', name: '路人甲', fields: {} },
    ],
    characterStates: [
      { character: 'c_lin', '姓名': '林晚' },
      { character: 'c_su', '姓名': '苏颜倾' },
      { character: 'c_extra', '姓名': '路人甲' },
    ],
    foreshadowing: [
      { id: 'fs_range', 标题: '朱砂信', 状态: '已埋设', 计划回收章: 'ch_004' },
      { id: 'fs_letter', 标题: '旧信物', 状态: '推进中', 计划回收章: '第50章' },
      { id: 'fs_far', 标题: '远方伏笔', 状态: '已埋设', 计划回收章: 'ch_080' },
      { id: 'fs_dead', 标题: '废弃伏笔', 状态: '已废弃', 计划回收章: 'ch_003' },
    ],
  }
  const impact = computeVolumeDownstreamImpact(current, pkg)
  assert.deepEqual(impact.counts, { arcs: 2, scenes: 1, chapters: 2, characterStates: 2, foreshadowing: 2 })
  assert.deepEqual(impact.chapters, { planned: 2, newCount: 1, existingCount: 1, writtenCount: 0 })
  assert.equal(impact.scenes.existingInRange, 1)
  assert.deepEqual(impact.details.foreshadowing.map(f => f.id).sort(), ['fs_letter', 'fs_range'])

  assert.throws(() => normalizeVolumePlanPackage({
    volume: { id: 'vol_01' },
    chapters: [{ id: 'ch_001' }],
    scenes: [{ chapter: 'ch_099' }],
  }), error => error instanceof LibraryError && error.code === 'invalid-volume-plan')
  assert.throws(() => normalizeVolumePlanPackage({
    volume: { id: 'vol_01', startChapter: 1, endChapter: 2 },
    chapters: [{ id: 'ch_003' }],
  }), error => error instanceof LibraryError && error.code === 'invalid-volume-plan')
  assert.throws(() => normalizeVolumePlanPackage({
    volume: { id: 'vol_01' },
    chapters: [{ id: 'ch_001', arcId: 'missing_arc' }],
    arcs: [{ id: 'other_arc' }],
  }), error => error instanceof LibraryError && error.code === 'invalid-volume-plan')
})

test('P4-1 integration/CLI/RPC: candidates and impact never write canon and become stale on canon change', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { title: '四层规划项目', genre: '古言' })
    const pid = project.id
    const dirRel = project.directory
    const lin = await saveCharacter(dir, pid, { name: '林晚', fields: { aliases: '晚晚' } })
    const su = await saveCharacter(dir, pid, { name: '苏颜倾', fields: {} })
    await saveProjectDocument(dir, pid, 'premise', '# 《四层规划项目》\n\n## 一句话核心\n\n查信。')
    await saveChapterPlan(dir, pid, { id: 'ch_001', title: '开端', goal: '旧目标' })
    await writeFile(join(dir, dirRel, '04_state/characters_state.md'),
      `# 人物当前状态\n\n${renderMarkdownTable(CHARACTER_STATE_HEADERS, [
        { character: lin.id, '姓名': '林晚' },
        { character: su.id, '姓名': '苏颜倾' },
      ])}`, 'utf8')
    await writeFile(join(dir, dirRel, '04_state/foreshadowing.csv'), stringifyCsv(FORESHADOW_HEADERS, [
      { id: 'fs_letter', 标题: '朱砂信', 状态: '已埋设', 计划回收章: 'ch_003' },
      { id: 'fs_other', 标题: '其他', 状态: '已埋设', 计划回收章: 'ch_099' },
    ]), 'utf8')

    const before = await snapshotCanon(dir, dirRel)
    const created = await createVolumePlanCandidate(dir, pid, samplePlanInput())
    assert.match(created.candidate.id, /^vp_/)
    assert.equal(created.candidate.stale, undefined)
    assert.equal(created.candidate.impact.counts.characterStates, 2)
    assert.equal(created.candidate.impact.counts.foreshadowing, 1)
    assert.deepEqual(await snapshotCanon(dir, dirRel), before, 'volume plan candidate creation must not touch canon')

    const listed = await listVolumePlanCandidates(dir, pid)
    assert.equal(listed.candidates.length, 1)
    assert.equal(listed.candidates[0].stale, false)

    const filePath = join(dir, 'plan.json')
    await writeFile(filePath, JSON.stringify(samplePlanInput()), 'utf8')
    const cliCreated = JSON.parse((await execFileAsync(process.execPath, [PROJECT_TOOL, 'volume-plan', dir, pid, '--create', '--file', filePath], { encoding: 'utf8' })).stdout)
    assert.equal(cliCreated.ok, true)
    const cliShow = JSON.parse((await execFileAsync(process.execPath, [PROJECT_TOOL, 'volume-plan', dir, pid, '--show', created.candidate.id], { encoding: 'utf8' })).stdout)
    assert.equal(cliShow.candidate.plan.volume.id, 'vol_02')
    const cliList = JSON.parse((await execFileAsync(process.execPath, [PROJECT_TOOL, 'volume-plan', dir, pid], { encoding: 'utf8' })).stdout)
    assert.equal(cliList.candidates.length, 2)
    assert.deepEqual(await snapshotCanon(dir, dirRel), before, 'CLI volume-plan candidate creation must not touch canon')

    await saveChapterPlan(dir, pid, { id: 'ch_001', title: '开端', goal: '修改后的正典目标' })
    const staleView = await getVolumePlanCandidate(dir, pid, { id: created.candidate.id })
    assert.equal(staleView.stale, true)

    const rpc = rpcHarness(dir)
    const rpcCreate = await rpc.owner('volumePlanCreate', { projectId: pid, plan: samplePlanInput() })
    assert.equal(rpcCreate.ok, true, JSON.stringify(rpcCreate.error))
    const rpcGet = await rpc.owner('volumePlanGet', { projectId: pid, id: rpcCreate.value.candidate.id })
    assert.equal(rpcGet.ok, true)
    assert.equal(rpcGet.value.currentImpact.counts.chapters, 2)
    const rpcList = await rpc.owner('volumePlansList', { projectId: pid })
    assert.equal(rpcList.value.candidates.length, 3)
    assert.equal((await rpc.stranger('volumePlanCreate', { projectId: pid, plan: samplePlanInput() })).ok, false)
    assert.deepEqual((await snapshotCanon(dir, dirRel))['03_outline/ch_001.md'] !== undefined, true)
    assert.notEqual((await snapshotCanon(dir, dirRel))['03_outline/ch_001.md'], before['03_outline/ch_001.md'])
    // Only ch_001 changed by our explicit saveChapterPlan; candidate RPCs touched no canon.
    const afterCanon = await snapshotCanon(dir, dirRel)
    for (const key of Object.keys(before)) if (key !== '03_outline/ch_001.md') assert.equal(afterCanon[key], before[key])
  })
})

test('P4-2 pure: relationship graph projection, FNV-1a vectors, snapshot hash and topology diff', () => {
  assert.equal(fnv1aHash(''), '811c9dc5')
  assert.equal(fnv1aHash('a'), 'e40c292c')

  const characters = [
    { id: 'c1', name: '林晚', fields: { roleRank: '女主', aliases: '晚晚', relationships: '苏颜倾：闺蜜兼对手\n沈墨 → 林晚：暗恋' } },
    { id: 'c2', name: '苏颜倾', fields: { roleRank: '女二', aliases: '颜倾' } },
    { id: 'c3', name: '沈墨', fields: { identity: '师兄' } },
  ]
  const graph = projectRelationshipGraph({ characters, edges: [{ source: '苏颜倾', target: 'c3', label: '试探', directed: false }, { source: '不存在', target: 'c1', label: '忽略' }] })
  assert.equal(graph.nodes.length, 3)
  assert.equal(graph.edges.length, 3)
  const undirected = graph.edges.find(e => !e.directed && e.source !== 'c2')
  assert.ok(undirected)
  const crush = graph.edges.find(e => e.directed && e.label === '暗恋')
  assert.ok(crush)
  assert.equal(crush.source, 'c3')
  assert.equal(crush.target, 'c1')

  // Label-only change: snapshotHash changes, topologyHash stays stable, diff records changedEdges.
  const edited = structuredClone(graph)
  edited.edges[0] = { ...edited.edges[0], label: '表面同盟' }
  const h1 = hashRelationshipGraph(graph)
  const h2 = hashRelationshipGraph(edited)
  assert.notEqual(h1.snapshotHash, h2.snapshotHash)
  assert.equal(h1.topologyHash, h2.topologyHash)
  const labelDiff = diffRelationshipGraphs(graph, edited)
  assert.equal(labelDiff.topologyChanged, false)
  assert.equal(labelDiff.changedEdges.length, 1)
  assert.equal(labelDiff.addedEdges.length, 0)

  // Node + edge addition changes topology.
  const grown = { nodes: [...graph.nodes, { id: 'c4', name: '新角色', label: '新角色', roleRank: '', identity: '', faction: '' }], edges: [...graph.edges, { id: 'eg_new', source: 'c1', target: 'c4', label: '初遇', directed: false, origin: 'card' }] }
  const growDiff = diffRelationshipGraphs(graph, grown)
  assert.equal(growDiff.topologyChanged, true)
  assert.equal(growDiff.addedNodes.length, 1)
  assert.equal(growDiff.addedEdges.length, 1)
  assert.equal(growDiff.removedNodes.length, 0)
})

test('P4-2 integration/CLI/RPC: projection from character cards and isolated snapshots', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { title: '关系图项目' })
    const pid = project.id
    const dirRel = project.directory
    await saveCharacter(dir, pid, { name: '林晚', fields: { relationships: '苏颜倾：挚友' } })
    await saveCharacter(dir, pid, { name: '苏颜倾', fields: {} })

    const before = await snapshotCanon(dir, dirRel)
    const readOnlyGraph = await getRelationshipGraph(dir, pid)
    assert.equal(readOnlyGraph.nodes.length, 2)
    assert.equal(readOnlyGraph.edges.length, 1)
    assert.equal(readOnlyGraph.snapshotId, undefined)
    assert.equal(await pathExists(join(dir, dirRel, '.novel/graph-snapshots')), false)

    const snap1 = await getRelationshipGraph(dir, pid, { save: true })
    assert.match(snap1.snapshotId, /^gs_/)
    assert.equal(await pathExists(join(dir, dirRel, snap1.savedPath)), true)
    assert.deepEqual(await snapshotCanon(dir, dirRel), before, 'saving graph snapshot under .novel must not touch canon')

    const { getCharacters } = await import('../project-store.js')
    const chars = await getCharacters(dir, pid)
    const suCard = chars.characters.find(c => c.name === '苏颜倾')
    await saveCharacter(dir, pid, { id: suCard.id, name: '苏颜倾', fields: { relationships: '林晚：决裂' } })
    const snap2 = await getRelationshipGraph(dir, pid, { save: true, diffFromLatest: true })
    assert.equal(snap2.diff.changedEdges.length, 1)
    assert.equal(snap2.diff.topologyChanged, false)
    const snaps = await listRelationshipGraphSnapshots(dir, pid)
    assert.equal(snaps.snapshots.length, 2)

    const cli = JSON.parse((await execFileAsync(process.execPath, [PROJECT_TOOL, 'graph', dir, pid, '--diff', snap1.snapshotId], { encoding: 'utf8' })).stdout)
    assert.equal(cli.ok, true)
    assert.equal(typeof cli.diff.fromTopologyHash, 'string')
    assert.equal(cli.diff.changedEdges.length, 1)
    assert.equal(cli.nodes.length, 2)

    const rpc = rpcHarness(dir)
    const rpcGraph = await rpc.owner('relationshipGraphGet', { projectId: pid })
    assert.equal(rpcGraph.ok, true)
    assert.equal(rpcGraph.value.topologyHash, snap2.topologyHash)
    const rpcStranger = await rpc.stranger('relationshipGraphGet', { projectId: pid })
    assert.equal(rpcStranger.ok, false)
  })
})
