#!/usr/bin/env node
/**
 * CLI helper for the session AI to write cards / source statuses safely.
 * Always assigns fresh UUIDs on insert, validates fields with core.js, updates
 * source cardCount, and regenerates 小说素材.md. Never hand-edit library.json.
 *
 * Usage:
 *   node library-tool.mjs add-cards <workspace> <cards.json> [--source <sourceId>] [--replace-source] [--keep-status]
 *   node library-tool.mjs mark-source <workspace> <sourceId> <pending|processing|done|failed> [errorMessage]
 *   node library-tool.mjs use <workspace> --cards <id1,id2> [--chapter "第12章"] [--note "用途"] [--mark-used]
 *   node library-tool.mjs sync-doc <workspace>
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  LibraryError,
  SOURCE_STATUSES,
  bumpUsage,
  isRecord,
  libraryPath,
  normalizeEditable,
  readLibrary,
  readSources,
  sourcesPath,
  syncDoc,
  text,
  writeLibrary,
  writeSources,
} from './core.js'

function flag(args, name) {
  return args.includes(name)
}

function optionValue(args, name) {
  const idx = args.indexOf(name)
  return idx >= 0 ? args[idx + 1] || '' : ''
}

async function addCards(args) {
  const workspace = args[0]
  const jsonFile = args[1]
  if (!workspace || !jsonFile) throw new LibraryError('usage', '用法：add-cards <workspace> <cards.json> [--source id] [--replace-source]')
  const sourceId = optionValue(args, '--source')
  const keepStatus = flag(args, '--keep-status')
  const replaceSource = flag(args, '--replace-source')

  let parsed
  try {
    const rawText = await readFile(jsonFile, 'utf8')
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new LibraryError('bad-json', `卡片 JSON 读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const rawCards = Array.isArray(parsed) ? parsed : (isRecord(parsed) && Array.isArray(parsed.cards) ? parsed.cards : null)
  if (!rawCards || rawCards.length === 0) throw new LibraryError('empty-cards', 'cards.json 里必须是非空数组（或 {cards:[...]}）。')

  const libFile = libraryPath(workspace)
  const srcFile = sourcesPath(workspace)
  const cards = await readLibrary(libFile)
  let removed = 0
  if (replaceSource && sourceId) {
    const before = cards.length
    for (let i = cards.length - 1; i >= 0; i -= 1) {
      if (cards[i].sourceId === sourceId) cards.splice(i, 1)
    }
    removed = before - cards.length
  }

  const now = new Date().toISOString()
  const addedIds = []
  for (const raw of rawCards) {
    const editable = normalizeEditable(raw, 'draft', { ...(isRecord(raw) ? raw : {}), level: raw?.level, sourceId })
    if (!keepStatus) editable.status = 'draft'
    // Preserve extra fields on card payload (e.g. notes added by AI), but never trust input ids.
    const card = {
      ...raw,
      ...editable,
      id: randomUUID(),
      sourceId: sourceId || editable.sourceId || '',
      createdAt: now,
      updatedAt: now,
    }
    cards.push(card)
    addedIds.push(card.id)
  }

  await writeLibrary(libFile, cards)

  const sources = await readSources(srcFile)
  const targetSource = sourceId ? sources.find(item => item.id === sourceId) : undefined
  if (targetSource) {
    targetSource.cardCount = cards.filter(card => card.sourceId === sourceId).length
    targetSource.updatedAt = now
    await writeSources(srcFile, sources)
  }
  const docFile = await syncDoc(workspace, cards, sources)
  console.log(JSON.stringify({ ok: true, added: addedIds.length, removed, totalCards: cards.length, cardIds: addedIds, docFile }, null, 2))
}

async function useCards(args) {
  const workspace = args[0]
  const idsRaw = optionValue(args, '--cards') || optionValue(args, '--ids')
  const ids = idsRaw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  const chapter = optionValue(args, '--chapter')
  const note = optionValue(args, '--note')
  const markUsed = flag(args, '--mark-used')
  if (!workspace || ids.length === 0) {
    throw new LibraryError('usage', '用法：use <workspace> --cards <id1,id2> [--chapter "第12章"] [--note "用途"] [--mark-used]')
  }
  const libFile = libraryPath(workspace)
  const cards = await readLibrary(libFile)
  const updated = []
  const duplicates = []
  const notFound = []
  for (const id of ids) {
    const idx = cards.findIndex(card => card.id === id)
    if (idx === -1) {
      notFound.push(id)
      continue
    }
    const res = bumpUsage(cards[idx], {
      delta: 1,
      label: chapter || '手动记录',
      note,
      markUsed,
      dedupeLabel: chapter !== '',
    })
    cards[idx] = res.card
    if (res.duplicate) duplicates.push(id)
    else if (res.changed) updated.push(id)
  }
  let docFile = '小说素材.md'
  if (updated.length > 0 || duplicates.length > 0) {
    await writeLibrary(libFile, cards)
    const sources = await readSources(sourcesPath(workspace))
    docFile = (await syncDoc(workspace, cards, sources)) || docFile
  }
  console.log(JSON.stringify({ ok: true, updated: updated.length, duplicateSkipped: duplicates.length, notFound, docFile }, null, 2))
}

async function markSource(args) {
  const workspace = args[0]
  const sourceId = args[1]
  const status = args[2]
  const message = args.slice(3).join(' ').trim()
  if (!workspace || !sourceId || !SOURCE_STATUSES.has(status)) {
    throw new LibraryError('usage', '用法：mark-source <workspace> <sourceId> <pending|processing|done|failed> [errorMessage]')
  }
  const srcFile = sourcesPath(workspace)
  const libFile = libraryPath(workspace)
  const sources = await readSources(srcFile)
  const target = sources.find(item => item.id === sourceId)
  if (!target) throw new LibraryError('not-found', `找不到来源记录：${sourceId}`)
  const cards = await readLibrary(libFile)
  const now = new Date().toISOString()
  target.status = status
  target.updatedAt = now
  target.cardCount = cards.filter(card => card.sourceId === sourceId).length
  if (status === 'done') {
    target.processedAt = now
    target.error = ''
    if (target.generateSkill && target.skillSlug && !target.skillPath) {
      target.skillPath = `.dsh/skills/${target.skillSlug}`
    }
  } else if (status === 'failed') {
    target.error = text(message, 1000) || '拆解失败'
  } else {
    target.error = ''
  }
  await writeSources(srcFile, sources)
  const docFile = await syncDoc(workspace, cards, sources)
  console.log(JSON.stringify({ ok: true, status, cardCount: target.cardCount, docFile }, null, 2))
}

async function syncOnly(args) {
  const workspace = args[0]
  if (!workspace) throw new LibraryError('usage', '用法：sync-doc <workspace>')
  const cards = await readLibrary(libraryPath(workspace))
  const sources = await readSources(sourcesPath(workspace))
  const docFile = await syncDoc(workspace, cards, sources)
  console.log(JSON.stringify({ ok: true, docFile }, null, 2))
}

const [command, ...rest] = process.argv.slice(2)
const run = command === 'add-cards'
  ? addCards(rest)
  : command === 'mark-source'
    ? markSource(rest)
    : command === 'use'
      ? useCards(rest)
      : command === 'sync-doc'
        ? syncOnly(rest)
        : Promise.reject(new LibraryError('usage', '未知命令。支持 add-cards / mark-source / use / sync-doc。'))

run.catch(error => {
  console.error(error instanceof LibraryError ? `${error.code}: ${error.message}` : (error?.stack || String(error)))
  process.exit(1)
})
