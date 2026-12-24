#!/usr/bin/env node
/**
 * CLI helper for the session AI. All mutations go through the same locked,
 * journaled transaction engine as the Host RPC.
 *
 * Usage:
 *   node library-tool.mjs add-cards <workspace> <cards.json> [--source <id>] [--keep-status]
 *   node library-tool.mjs merge-cards <workspace> <cards.json> --source <id> --preview
 *   node library-tool.mjs merge-cards <workspace> --apply <planId> [--accept "0:variation,1:title"]
 *   node library-tool.mjs use <workspace> --cards <id1,id2> [--chapter "第12章"] [--note "用途"] [--mark-used]
 *   node library-tool.mjs mark-source <workspace> <sourceId> <pending|processing|done|failed> [errorMessage]
 *   node library-tool.mjs archive <workspace> <cardId> [--restore]
 *   node library-tool.mjs task <workspace> <sourceId> <start|progress|cancel|finish|fail|reset> [options]
 *   node library-tool.mjs sync-doc <workspace>
 */
import { readFile } from 'node:fs/promises'
import { LibraryError, SOURCE_STATUSES, bumpUsage, syncDoc } from './core.js'
import { addCardsSafe, applyMerge, parseCardsPayload, previewMerge } from './card-merge.js'
import { readStoreSnapshot, withStoreTransaction } from './transaction-store.js'
import { updateTask } from './task-store.js'

function flag(args, name) {
  return args.includes(name)
}

function optionValue(args, name) {
  const idx = args.indexOf(name)
  if (idx < 0) return ''
  const value = args[idx + 1]
  return value && !String(value).startsWith('--') ? value : ''
}

async function readJsonFile(file, code, label) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new LibraryError(code, `${label}读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function addCards(args) {
  const workspace = args[0]
  const jsonFile = args[1]
  if (!workspace || !jsonFile) throw new LibraryError('usage', '用法：add-cards <workspace> <cards.json> [--source id] [--keep-status]')
  if (flag(args, '--replace-source')) {
    throw new LibraryError('replace-source-removed', '为保护评分、人工修改和使用历史，--replace-source 已停止破坏性替换。请使用 merge-cards --preview 预览，再由用户确认后 --apply。')
  }
  const parsed = await readJsonFile(jsonFile, 'bad-json', '卡片 JSON')
  const rawCards = parseCardsPayload(parsed)
  if (!rawCards) throw new LibraryError('empty-cards', 'cards.json 里必须是非空数组（或 {cards:[...]}）。')
  const outcome = await addCardsSafe(workspace, rawCards, {
    sourceId: optionValue(args, '--source'),
    keepStatus: flag(args, '--keep-status'),
  })
  const result = outcome.result
  const snapshot = await readStoreSnapshot(workspace)
  const docFile = await syncDoc(workspace, snapshot.library.cards, snapshot.sources.sources)
  console.log(JSON.stringify({ ok: true, added: result.added, removed: 0, totalCards: result.totalCards, cardIds: result.addedIds, docFile }, null, 2))
}

async function mergeCards(args) {
  const workspace = args[0]
  if (!workspace) throw new LibraryError('usage', '用法：merge-cards <workspace> <cards.json> --source <id> --preview，或 merge-cards <workspace> --apply <planId>')
  if (flag(args, '--apply')) {
    const planId = optionValue(args, '--apply')
    if (!planId) throw new LibraryError('usage', '缺少要应用的合并预览 ID。')
    const acceptRaw = optionValue(args, '--accept')
    const acceptConflicts = acceptRaw.split(/[,\s]+/).filter(Boolean).map(item => {
      const [index, path] = item.split(':')
      return { index: Number(index), path }
    }).filter(item => Number.isInteger(item.index) && item.path)
    const result = await applyMerge(workspace, planId, { acceptConflicts })
    const snapshot = await readStoreSnapshot(workspace)
    const docFile = await syncDoc(workspace, snapshot.library.cards, snapshot.sources.sources)
    console.log(JSON.stringify({ ok: true, ...result, docFile }, null, 2))
    return
  }
  const jsonFile = args[1]
  if (!jsonFile || jsonFile.startsWith('--')) throw new LibraryError('usage', '缺少候选卡片 JSON 文件。')
  const parsed = await readJsonFile(jsonFile, 'bad-json', '卡片 JSON')
  const rawCards = parseCardsPayload(parsed)
  if (!rawCards) throw new LibraryError('empty-cards', 'cards.json 里必须是非空数组（或 {cards:[...]}）。')
  if (!flag(args, '--preview')) {
    throw new LibraryError('preview-required', '安全合并必须先运行 --preview 生成差异方案；用户确认后再用 --apply <planId> 应用。')
  }
  const result = await previewMerge(workspace, rawCards, { sourceId: optionValue(args, '--source') })
  console.log(JSON.stringify({ ok: true, ...result }, null, 2))
}

async function useCards(args) {
  const workspace = args[0]
  const idsRaw = optionValue(args, '--cards') || optionValue(args, '--ids')
  const ids = idsRaw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  const chapter = optionValue(args, '--chapter')
  const note = optionValue(args, '--note')
  const projectId = optionValue(args, '--project')
  const volumeId = optionValue(args, '--volume')
  const chapterId = optionValue(args, '--chapter-id')
  const markUsed = flag(args, '--mark-used')
  if (!workspace || ids.length === 0) {
    throw new LibraryError('usage', '用法：use <workspace> --cards <id1,id2> [--chapter "第12章"] [--note "用途"] [--mark-used]')
  }
  const outcome = await withStoreTransaction(workspace, ({ library }) => {
    const updated = []
    const duplicates = []
    const notFound = []
    for (const id of ids) {
      const idx = library.cards.findIndex(card => card.id === id)
      if (idx === -1) {
        notFound.push(id)
        continue
      }
      const res = bumpUsage(library.cards[idx], {
        delta: 1,
        label: chapter || '手动记录',
        note,
        markUsed,
        dedupeLabel: chapter !== '',
        projectId,
        volumeId,
        chapterId,
      })
      if (res.changed) library.cards[idx] = { ...res.card, revision: (res.card.revision || 0) + 1 }
      if (res.duplicate) duplicates.push(id)
      else if (res.changed) updated.push(id)
    }
    return { updated: updated.length, duplicateSkipped: duplicates.length, notFound }
  }, { kind: 'usage', autoBackup: false, purpose: 'record card usage' })
  const docFile = (await syncDoc(workspace, outcome.library.cards, outcome.sources.sources)) || '小说素材.md'
  console.log(JSON.stringify({ ok: true, ...outcome.result, docFile }, null, 2))
}

async function markSource(args) {
  const workspace = args[0]
  const sourceId = args[1]
  const status = args[2]
  const message = args.slice(3).filter(part => !part.startsWith('--')).join(' ').trim()
  if (!workspace || !sourceId || !SOURCE_STATUSES.has(status)) {
    throw new LibraryError('usage', '用法：mark-source <workspace> <sourceId> <pending|processing|done|failed> [errorMessage]')
  }
  const outcome = await withStoreTransaction(workspace, ({ sources }) => {
    const target = sources.sources.find(item => item.id === sourceId)
    if (!target) throw new LibraryError('not-found', `找不到来源记录：${sourceId}`)
    const now = new Date().toISOString()
    target.status = status
    target.updatedAt = now
    if (status === 'done') {
      target.processedAt = now
      target.error = ''
      if (target.generateSkill && target.skillSlug && !target.skillPath) target.skillPath = `.dsh/skills/${target.skillSlug}`
    } else if (status === 'failed') {
      target.error = message.slice(0, 2000) || '拆解失败'
    } else {
      target.error = ''
    }
    return { status, cardCount: target.cardCount }
  }, { kind: 'mark-source', autoBackup: false, purpose: `mark source ${status}` })
  const docFile = await syncDoc(workspace, outcome.library.cards, outcome.sources.sources)
  console.log(JSON.stringify({ ok: true, ...outcome.result, docFile }, null, 2))
}

async function archiveCard(args) {
  const workspace = args[0]
  const cardId = args[1]
  const restore = flag(args, '--restore')
  if (!workspace || !cardId) throw new LibraryError('usage', '用法：archive <workspace> <cardId> [--restore]')
  const outcome = await withStoreTransaction(workspace, ({ library }) => {
    const card = library.cards.find(item => item.id === cardId)
    if (!card) throw new LibraryError('not-found', '这张素材卡已不存在。')
    const now = new Date().toISOString()
    if (restore) delete card.archivedAt
    else card.archivedAt = now
    card.updatedAt = now
    card.revision = (card.revision || 0) + 1
    return { card, restored: restore }
  }, { kind: restore ? 'restore-archive' : 'archive', autoBackup: false })
  const docFile = await syncDoc(workspace, outcome.library.cards, outcome.sources.sources)
  console.log(JSON.stringify({ ok: true, card: outcome.result.card, docFile }, null, 2))
}

async function syncOnly(args) {
  const workspace = args[0]
  if (!workspace) throw new LibraryError('usage', '用法：sync-doc <workspace>')
  const snapshot = await readStoreSnapshot(workspace)
  const docFile = await syncDoc(workspace, snapshot.library.cards, snapshot.sources.sources)
  console.log(JSON.stringify({ ok: true, docFile }, null, 2))
}

async function task(args) {
  const workspace = args[0]
  const sourceId = args[1]
  const action = args[2]
  if (!workspace || !sourceId || !['start', 'progress', 'cancel', 'finish', 'fail', 'reset'].includes(action)) {
    throw new LibraryError('usage', '用法：task <workspace> <sourceId> <start|progress|cancel|finish|fail|reset> [--phase p] [--percent n] [--checkpoint text] [--closely text] [--skimmed text] [--summary text] [--error text] [--fresh]')
  }
  const options = {}
  const percentText = optionValue(args, '--percent')
  if (percentText !== '' && Number.isFinite(Number(percentText))) options.percent = Number(percentText)
  if (optionValue(args, '--phase')) options.phase = optionValue(args, '--phase')
  if (optionValue(args, '--checkpoint')) options.checkpoint = optionValue(args, '--checkpoint')
  if (optionValue(args, '--error')) options.error = optionValue(args, '--error')
  if (optionValue(args, '--summary')) options.summary = optionValue(args, '--summary')
  if (flag(args, '--fresh')) options.fresh = true
  const closely = optionValue(args, '--closely')
  const skimmed = optionValue(args, '--skimmed')
  const summary = optionValue(args, '--summary')
  if (closely || skimmed || summary) {
    options.coverage = { closely: closely ? [closely] : [], skimmed: skimmed ? [skimmed] : [], summary: summary || '' }
  }
  const outcome = await updateTask(workspace, sourceId, action, options)
  let docFile = ''
  if (action === 'cancel' || action === 'finish') {
    const snapshot = await readStoreSnapshot(workspace)
    docFile = await syncDoc(workspace, snapshot.library.cards, snapshot.sources.sources)
  }
  console.log(JSON.stringify({ ok: true, cancelled: outcome.cancelled, status: outcome.source.status, task: outcome.task, docFile }, null, 2))
}

const [command, ...rest] = process.argv.slice(2)
const run = command === 'add-cards'
  ? addCards(rest)
  : command === 'merge-cards'
    ? mergeCards(rest)
    : command === 'use'
      ? useCards(rest)
      : command === 'mark-source'
        ? markSource(rest)
        : command === 'archive'
          ? archiveCard(rest)
          : command === 'task'
            ? task(rest)
          : command === 'sync-doc'
            ? syncOnly(rest)
            : Promise.reject(new LibraryError('usage', '未知命令。支持 add-cards / merge-cards / use / mark-source / archive / task / sync-doc。'))

run.catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
