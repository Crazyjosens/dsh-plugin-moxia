#!/usr/bin/env node
/**
 * Read-only / proposal CLI for the session AI.
 *
 * It can read project state, assemble writing context, recommend cards and
 * submit candidate memory patches. It deliberately exposes NO command that
 * edits canonical MD/CSV settings, outlines, drafts or memory: those changes
 * go through the owner-only UI RPC and require author confirmation.
 *
 * Usage:
 *   node project-tool.mjs list <workspace>
 *   node project-tool.mjs context <workspace> <projectId> [--chapter ch_001] [--max-chars 36000] [--query "..."] [--json]
 *   node project-tool.mjs recommend <workspace> <projectId> [--chapter ch_001] [--limit 5] [--query "..."] [--emotion "..."] [--include-recent]
 *   node project-tool.mjs propose-memory <workspace> <projectId> <chapterId> --file <payload.json>
 *   node project-tool.mjs propose-outline <workspace> <projectId> --file <payload.json>
 *   node project-tool.mjs outline-batches <workspace> <projectId>
 *   node project-tool.mjs proposals <workspace> <projectId>
 *   node project-tool.mjs references <workspace> <projectId>
 *   node project-tool.mjs forecast <workspace> <projectId> --list
 *   node project-tool.mjs forecast <workspace> <projectId> --show <id>
 *   node project-tool.mjs forecast <workspace> <projectId> --select <id> --branch <branch-1> [--note "..."]
 *   node project-tool.mjs forecast <workspace> <projectId> --create --file <branches.json> [--chapter ch_003] [--count 3] [--horizon 5] [--intent "..."]
 *   node project-tool.mjs volume-plan <workspace> <projectId> [--list | --show <id> | --create --file <pkg.json>]
 *   node project-tool.mjs graph <workspace> <projectId> [--save] [--diff <snapshotId>] [--diff-latest]
 *   node project-tool.mjs skills <workspace>
 *   node project-tool.mjs techniques <workspace> [--query "..."]
 *   node project-tool.mjs genre-examples <workspace> <projectId|genre> [--query "..."]
 *   node project-tool.mjs search <workspace> --query "..." [--scope card,chapter,memory,skill] [--project <id|目录名>] [--limit 10] [--rebuild]
 */
import { readFile } from 'node:fs/promises'
import { LibraryError } from './core.js'
import { getProject, listProjects } from './project-store.js'
import { formatGenreExamplesForWriting, getLivingVoiceChecklistText } from './genre-examples-core.js'
import { createOutlineBatchProposal, listOutlineBatches } from './project-outline.js'
import { createForecastFromBranches, getForecast, listForecasts, selectForecastBranch } from './forecast.js'
import { createVolumePlanCandidate, getVolumePlanCandidate, listVolumePlanCandidates } from './volume-planning.js'
import { getRelationshipGraph, listRelationshipGraphSnapshots } from './relationship-graph.js'
import { annotateReferencesStale, getMemory, listReferenceReport, proposeChapterMemory } from './project-memory.js'
import { assembleWritingContext, recommendCards } from './recommend-core.js'
import { listSkills } from './skill-store.js'
import { listTechniques } from './techniques-store.js'
import { rebuildRetrievalIndex, retrievalIndexStats, searchWorkspace, syncRetrievalIndex } from './retrieval.js'

function option(args, name) {
  const index = args.indexOf(name)
  if (index < 0) return ''
  const value = args[index + 1]
  return value && !value.startsWith('--') ? value : ''
}

function flag(args, name) {
  return args.includes(name)
}

async function run() {
  const [command, workspace, projectRef, ...rest] = process.argv.slice(2)
  if (!command || !workspace) throw new LibraryError('usage', '需要命令与工作区路径。支持 list / context / recommend / propose-memory / propose-outline / outline-batches / forecast / volume-plan / graph / proposals / skills / techniques / search。')
  if (command === 'list') return { ok: true, projects: await listProjects(workspace) }
  if (command === 'skills') return { ok: true, ...(await listSkills(workspace)) }
  if (command === 'techniques') return { ok: true, techniques: await listTechniques(workspace, { query: option(rest, '--query') }) }
  if (command === 'genre-examples') {
    const explicitGenre = option([projectRef, ...rest].filter(Boolean), '--genre')
    const ref = explicitGenre ? '' : (projectRef || '')
    const refRest = explicitGenre ? [projectRef, ...rest].filter(Boolean) : rest
    let genre = explicitGenre || option(refRest, '--genre') || ref
    try { if (ref) genre = (await getProject(workspace, ref)).genre || genre } catch {}
    if (!genre) throw new LibraryError('usage', '用法：genre-examples <workspace> <projectId|题材> [--query "场景/情绪"]，或加 --genre "题材"。')
    return {
      ok: true, genre,
      writingReference: formatGenreExamplesForWriting({ genre, contextText: option(refRest, '--query') }),
      reviewChecklist: getLivingVoiceChecklistText(),
      note: '正反例只学方法、不照搬句子；审稿清单为 advisory 参照，不作机械扣分。',
    }
  }
  if (command === 'search') {
    const searchArgs = [projectRef, ...rest]
    if (flag(searchArgs, '--rebuild')) {
      const rebuilt = await rebuildRetrievalIndex(workspace)
      if (!option(searchArgs, '--query')) return { ok: true, rebuilt, index: await retrievalIndexStats(workspace) }
    } else if (flag(searchArgs, '--sync')) {
      return { ok: true, sync: await syncRetrievalIndex(workspace), index: await retrievalIndexStats(workspace) }
    }
    const query = option(searchArgs, '--query')
    if (!query) throw new LibraryError('usage', '用法：search <workspace> --query "关键词" [--scope card,chapter,memory,skill] [--project <id|目录名>] [--limit 10] [--rebuild]')
    const limit = Number(option(searchArgs, '--limit'))
    const result = await searchWorkspace(workspace, query, {
      limit: Number.isFinite(limit) && limit > 0 ? limit : 10,
      scopes: option(searchArgs, '--scope') ? option(searchArgs, '--scope').split(',').map(item => item.trim()).filter(Boolean) : [],
      project: option(searchArgs, '--project'),
    })
    return { ok: true, ...result }
  }
  if (!projectRef) throw new LibraryError('usage', '需要作品 ID 或目录名。')
  if (command === 'context') {
    const maxChars = Number(option(rest, '--max-chars'))
    const result = await assembleWritingContext(workspace, projectRef, {
      chapter: option(rest, '--chapter'),
      maxChars: Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 36000,
      query: option(rest, '--query'),
      emotion: option(rest, '--emotion'),
      goals: option(rest, '--goals'),
      constraints: option(rest, '--constraints'),
    })
    if (flag(rest, '--json')) return { ok: true, ...result }
    return result.text
  }
  if (command === 'recommend') {
    const limit = Number(option(rest, '--limit'))
    const result = await recommendCards(workspace, projectRef, {
      chapter: option(rest, '--chapter'),
      limit: Number.isFinite(limit) && limit > 0 ? limit : 2,
      query: option(rest, '--query'),
      emotion: option(rest, '--emotion'),
      includeRecent: flag(rest, '--include-recent'),
      allowOtherGenre: flag(rest, '--allow-other-genre'),
    })
    return { ok: true, ...result }
  }
  if (command === 'propose-memory') {
    const chapter = rest[0] && !rest[0].startsWith('--') ? rest[0] : ''
    const file = option(rest, '--file')
    if (!chapter || !file) throw new LibraryError('usage', '用法：propose-memory <workspace> <projectId> <chapterId> --file <payload.json>')
    let payload
    try { payload = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch (error) { throw new LibraryError('bad-json', `记忆候选 JSON 读取失败：${error.message || error}`) }
    const result = await proposeChapterMemory(workspace, projectRef, { chapter, payload, createdBy: 'project-tool-ai' })
    return { ok: true, note: '仅保存为候选记忆，未修改正式剧情/状态。只有作者确认定稿并通过界面确认应用后才会进入正式 MD/CSV。', proposal: result }
  }
  if (command === 'propose-outline') {
    const file = option(rest, '--file')
    if (!file) throw new LibraryError('usage', '用法：propose-outline <workspace> <projectId> --file <payload.json>')
    let payload
    try { payload = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch (error) { throw new LibraryError('bad-json', `批量章纲提议 JSON 读取失败：${error.message || error}`) }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new LibraryError('bad-json', '批量章纲提议 JSON 必须是对象。')
    const result = await createOutlineBatchProposal(workspace, projectRef, { ...payload, createdBy: 'project-tool-ai' })
    return {
      ok: true,
      note: '仅保存为批量章纲提议（.novel/proposals/），未修改任何 03_outline/ 正典；只有作者在界面确认应用后才会写入。',
      proposal: result.proposal, fileName: result.fileName,
    }
  }
  if (command === 'outline-batches') return { ok: true, ...(await listOutlineBatches(workspace, projectRef)) }
  if (command === 'proposals') {
    const memory = await getMemory(workspace, projectRef)
    const proposals = []
    for (const item of memory.proposals) {
      const references = item.payload && Array.isArray(item.payload.references)
        ? await annotateReferencesStale(workspace, projectRef, item.payload.references)
        : undefined
      proposals.push({ ...item, payload: undefined, ...(references ? { references } : {}) })
    }
    return { ok: true, pendingProposals: memory.pendingProposals, proposals }
  }
  if (command === 'references') return { ok: true, ...(await listReferenceReport(workspace, projectRef)) }
  if (command === 'forecast') {
    if (flag(rest, '--list') || rest.length === 0) return { ok: true, ...(await listForecasts(workspace, projectRef)) }
    if (flag(rest, '--show')) {
      const id = option(rest, '--show')
      if (!id) throw new LibraryError('usage', '用法：forecast <workspace> <projectId> --show <id>')
      return { ok: true, forecast: await getForecast(workspace, projectRef, { id }) }
    }
    if (flag(rest, '--select')) {
      const id = option(rest, '--select')
      const branchId = option(rest, '--branch')
      if (!id || !branchId) throw new LibraryError('usage', '用法：forecast <workspace> <projectId> --select <id> --branch <branch-1> [--note "..."]')
      const selected = await selectForecastBranch(workspace, projectRef, { id, branchId, note: option(rest, '--note') })
      return {
        ok: true,
        note: '仅写入 .novel/forecasts/<id>/selected-branch-plan.md 候选计划，未修改 03_outline/ 或任何正典；应用到章纲仍需作者确认。',
        selection: selected,
      }
    }
    if (flag(rest, '--create')) {
      const file = option(rest, '--file')
      if (!file) throw new LibraryError('usage', '用法：forecast <workspace> <projectId> --create --file <branches.json> [--chapter ch_003] [--count 3] [--horizon 5] [--intent "..."]')
      let payload
      try { payload = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch (error) { throw new LibraryError('bad-json', `剧情分支 JSON 读取失败：${error.message || error}`) }
      if (!payload || typeof payload !== 'object') throw new LibraryError('bad-json', '剧情分支 JSON 必须是对象或数组。')
      const countRaw = option(rest, '--count')
      const horizonRaw = option(rest, '--horizon')
      const forecast = await createForecastFromBranches(workspace, projectRef, {
        branches: Array.isArray(payload) ? payload : payload.branches,
        forecast: payload,
        chapter: option(rest, '--chapter'),
        count: countRaw ? Number(countRaw) : undefined,
        horizon: horizonRaw ? Number(horizonRaw) : undefined,
        intent: option(rest, '--intent'),
      })
      return {
        ok: true,
        note: '仅保存为隔离推演（.novel/forecasts/<id>/），未修改任何正典；选择分支只生成候选计划。',
        forecast,
      }
    }
    throw new LibraryError('usage', '用法：forecast <workspace> <projectId> --list | --show <id> | --select <id> --branch <branch-1> | --create --file <branches.json>')
  }
  if (command === 'volume-plan') {
    if (flag(rest, '--show')) {
      const id = option(rest, '--show')
      if (!id) throw new LibraryError('usage', '用法：volume-plan <workspace> <projectId> --show <id>')
      return { ok: true, candidate: await getVolumePlanCandidate(workspace, projectRef, { id }) }
    }
    if (flag(rest, '--create')) {
      const file = option(rest, '--file')
      if (!file) throw new LibraryError('usage', '用法：volume-plan <workspace> <projectId> --create --file <pkg.json>')
      let payload
      try { payload = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch (error) { throw new LibraryError('bad-json', `四层规划 JSON 读取失败：${error.message || error}`) }
      const result = await createVolumePlanCandidate(workspace, projectRef, { ...payload, createdBy: 'project-tool-ai' })
      return { ok: true, ...result }
    }
    return { ok: true, ...(await listVolumePlanCandidates(workspace, projectRef)) }
  }
  if (command === 'graph') {
    if (flag(rest, '--snapshots')) return { ok: true, ...(await listRelationshipGraphSnapshots(workspace, projectRef)) }
    const diffId = option(rest, '--diff')
    const result = await getRelationshipGraph(workspace, projectRef, {
      save: flag(rest, '--save'),
      baseSnapshotId: diffId,
      diffFromLatest: flag(rest, '--diff-latest'),
    })
    return { ok: true, ...result }
  }
  throw new LibraryError('usage', '未知命令。支持 list / context / recommend / propose-memory / propose-outline / outline-batches / forecast / volume-plan / graph / proposals / skills / techniques / search。')
}

run().then(result => {
  if (typeof result === 'string') console.log(result)
  else console.log(JSON.stringify(result, null, 2))
}).catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
