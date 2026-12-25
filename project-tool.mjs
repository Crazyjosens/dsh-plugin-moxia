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
 *   node project-tool.mjs skills <workspace>
 *   node project-tool.mjs techniques <workspace> [--query "..."]
 *   node project-tool.mjs search <workspace> --query "..." [--scope card,chapter,memory,skill] [--project <id|目录名>] [--limit 10] [--rebuild]
 */
import { readFile } from 'node:fs/promises'
import { LibraryError } from './core.js'
import { listProjects } from './project-store.js'
import { createOutlineBatchProposal, listOutlineBatches } from './project-outline.js'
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
  if (!command || !workspace) throw new LibraryError('usage', '需要命令与工作区路径。支持 list / context / recommend / propose-memory / propose-outline / outline-batches / proposals / skills / techniques / search。')
  if (command === 'list') return { ok: true, projects: await listProjects(workspace) }
  if (command === 'skills') return { ok: true, ...(await listSkills(workspace)) }
  if (command === 'techniques') return { ok: true, techniques: await listTechniques(workspace, { query: option(rest, '--query') }) }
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
  throw new LibraryError('usage', '未知命令。支持 list / context / recommend / propose-memory / propose-outline / outline-batches / proposals / skills / techniques / search。')
}

run().then(result => {
  if (typeof result === 'string') console.log(result)
  else console.log(JSON.stringify(result, null, 2))
}).catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
