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
 *   node project-tool.mjs proposals <workspace> <projectId>
 *   node project-tool.mjs skills <workspace>
 *   node project-tool.mjs techniques <workspace> [--query "..."]
 *   node project-tool.mjs genre-examples <workspace> <projectId|genre> [--query "..."]
 */
import { readFile } from 'node:fs/promises'
import { LibraryError } from './core.js'
import { getProject, listProjects } from './project-store.js'
import { formatGenreExamplesForWriting, getLivingVoiceChecklistText } from './genre-examples-core.js'
import { getMemory, proposeChapterMemory } from './project-memory.js'
import { assembleWritingContext, recommendCards } from './recommend-core.js'
import { listSkills } from './skill-store.js'
import { listTechniques } from './techniques-store.js'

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
  if (!command || !workspace) throw new LibraryError('usage', '需要命令与工作区路径。支持 list / context / recommend / propose-memory / proposals / skills / techniques。')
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
  if (command === 'proposals') {
    const memory = await getMemory(workspace, projectRef)
    return { ok: true, pendingProposals: memory.pendingProposals, proposals: memory.proposals.map(item => ({ ...item, payload: undefined })) }
  }
  throw new LibraryError('usage', '未知命令。支持 list / context / recommend / propose-memory / proposals / skills / techniques。')
}

run().then(result => {
  if (typeof result === 'string') console.log(result)
  else console.log(JSON.stringify(result, null, 2))
}).catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
