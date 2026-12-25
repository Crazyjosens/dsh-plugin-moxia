#!/usr/bin/env node
/**
 * Controlled chat bridge for Moxia canonical writes.
 *
 * All canonical writes reuse the same core modules, cross-process workspace
 * lock, transaction journal, immutable draft versions and daily backup as the
 * owner UI RPC. Unlike the UI, every mutating command requires an explicit
 * author confirmation phrase copied from the chat instruction, and appends an
 * audit record to .novel/chat-bridge/log.jsonl.
 *
 * Usage:
 *   node chat-bridge.mjs <workspace> status <projectId>
 *   node chat-bridge.mjs <workspace> check <projectId> <ch_NNN> --file <txt>
 *   node chat-bridge.mjs <workspace> save-draft <projectId> <ch_NNN> --file <txt> --confirm "保存第NNN章"
 *   node chat-bridge.mjs <workspace> accept <projectId> <ch_NNN> --confirm "验收第NNN章" [--version vN] [--skip-gate --reason "..."]
 *   node chat-bridge.mjs <workspace> apply-memory <projectId> <proposalId> --confirm "应用第NNN章记忆"
 *   node chat-bridge.mjs <workspace> apply-outline <projectId> <proposalId> --item <itemId> --confirm "确认第NNN章章纲"
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { LibraryError } from './core.js'
import { withWorkspaceLock } from './workspace-lock.js'
import { getCharacters, getProject, withProjectRead } from './project-store.js'
import { acceptChapterDraft, applyOutlineBatchItem, getChapterDraft, getOutline, saveChapterDraft } from './project-outline.js'
import { applyMemoryProposal, getMemory } from './project-memory.js'
import { runHardRuleChecks } from './review-core.js'

function optionValue(args, name) {
  const idx = args.indexOf(name)
  if (idx < 0) return ''
  const value = args[idx + 1]
  return value && !String(value).startsWith('--') ? value : ''
}

function hasFlag(args, name) {
  return args.includes(name)
}

function chapterNumber(chapter) {
  const match = /^ch_(\d+)$/.exec(String(chapter || ''))
  return match ? Number(match[1]) : null
}

function phraseTargetsChapter(confirm, chapter) {
  const num = chapterNumber(chapter)
  if (num === null) return false
  const digits = String(num)
  const patterns = [
    new RegExp(`第\\s*0*${digits}\\s*章`),
    new RegExp(`\\bch_0*${digits}\\b`, 'i'),
  ]
  return patterns.some(pattern => pattern.test(confirm))
}

/**
 * Require an unambiguous author confirmation phrase. A bare "是/确认/OK"
 * never qualifies: the phrase must carry both the action verb and the exact
 * target (chapter number or proposal id), so a copied chat instruction cannot
 * be confused with generic assent or a different chapter.
 */
function assertConfirmation({ confirm, verbs, chapter = '', proposalId = '', skipGate = false, action }) {
  const phrase = String(confirm || '').trim()
  if (phrase.length < 2 || phrase.length > 200) {
    throw new LibraryError('confirmation-required', `${action}必须附带作者在聊天中的明确确认口令（--confirm），不能使用泛泛的同意。`)
  }
  if (!verbs.some(verb => phrase.includes(verb))) {
    throw new LibraryError('confirmation-required', `${action}的确认口令必须包含动作词：${verbs.join(' / ')}。`)
  }
  if (!phraseTargetsChapter(phrase, chapter) && !(proposalId && phrase.includes(proposalId))) {
    throw new LibraryError('confirmation-required', `${action}的确认口令必须明确指向目标（第${chapterNumber(chapter) ?? '?'}章 / ${chapter || proposalId}），例如「验收第${chapterNumber(chapter) ?? '?'}章」。`)
  }
  if (skipGate && !phrase.includes('特批')) {
    throw new LibraryError('skip-reason-required', '特批验收的确认口令必须包含「特批」并同时提供 --reason 原因。')
  }
  return phrase
}

function parseArgs(argv) {
  const [workspace, command, ...rest] = argv
  if (!workspace || !command) {
    throw new LibraryError('usage', '用法：node chat-bridge.mjs <workspace> <status|check|save-draft|accept|apply-memory|apply-outline> ...')
  }
  return { workspace, command, rest }
}

async function audit(workspace, entry) {
  const rel = '.novel/chat-bridge/log.jsonl'
  const file = join(workspace, ...rel.split('/'))
  return withWorkspaceLock(workspace, { purpose: 'chat-bridge audit log' }, async () => {
    await mkdir(dirname(file), { recursive: true })
    const line = JSON.stringify({ at: new Date().toISOString(), source: 'chat-bridge', ...entry }) + '\n'
    await appendFile(file, line, 'utf8')
    return rel
  })
}

async function localHardRules(workspace, projectRef, project, chapter, text) {
  const outline = await getOutline(workspace, projectRef)
  const plan = outline.chapters.find(item => item.id === chapter)?.plan || {}
  const memory = await getMemory(workspace, projectRef)
  const { characters } = await getCharacters(workspace, projectRef)
  let styleProfile = null
  try {
    const raw = await readFile(join(workspace, ...(project?.directory || projectRef.directory || '').split('/'), '.novel/style/profile.json'), 'utf8')
    styleProfile = JSON.parse(raw)
  } catch {}
  return runHardRuleChecks({
    text, chapterPlan: plan, memory, styleGuide: project?.documents?.styleGuide || '',
    characters: characters || [], detectorOptions: { genre: project?.genre || '' }, styleProfile,
  })
}

async function readTargetFile(pathArg) {
  const file = String(pathArg || '')
  if (!file) throw new LibraryError('usage', '缺少 --file 正文文件。')
  return readFile(file, 'utf8')
}

async function findProposalChapter(workspace, project, proposalId, kind, itemId = '') {
  return withWorkspaceLock(workspace, { purpose: 'read proposal' }, async () => {
    const base = join(workspace, ...String(project.directory || '').split('/'), '.novel/proposals')
    const { readdir } = await import('node:fs/promises')
    let entries = []
    try { entries = await readdir(base) } catch { return '' }
    for (const name of entries) {
      if (!name.endsWith('.json')) continue
      let value = null
      try { value = JSON.parse(await readFile(join(base, name), 'utf8')) } catch { continue }
      if (!value || value.id !== proposalId) continue
      if (kind === 'memory') return String(value.chapter || '')
      if (kind === 'outline') {
        const item = (value.items || []).find(entry => entry.id === itemId)
        if (item?.chapter) return String(item.chapter)
        const start = Number(value.start_chapter)
        return Number.isFinite(start) && start > 0 ? `ch_${String(start).padStart(3, '0')}` : ''
      }
    }
    return ''
  })
}

async function run({ workspace, command, rest }) {
  if (command === 'status') {
    const projectRef = rest[0]
    if (!projectRef) throw new LibraryError('usage', '用法：status <projectId>')
    const project = await getProject(workspace, projectRef)
    const outline = await getOutline(workspace, projectRef)
    const memory = await getMemory(workspace, projectRef)
    const { readdir } = await import('node:fs/promises')
    const base = join(workspace, ...project.directory.split('/'))
    let proposals = []
    let jobs = []
    try { proposals = (await readdir(join(base, '.novel/proposals'))).filter(name => name.endsWith('.json')) } catch {}
    try { jobs = (await readdir(join(base, '.novel/memory-jobs'))).filter(name => name.endsWith('.json')) } catch {}
    const rows = await withProjectRead(workspace, projectRef, async session => String((await session.read('04_state/chapter_progress.csv')) || ''))
    const byId = new Map(rows.split(/\r?\n/).slice(1).filter(Boolean).map(line => {
      const cells = line.split(',')
      return [cells[0], { status: cells[1], currentVersion: cells[3], acceptedVersion: cells[7] || '', acceptanceMode: cells[9] || '' }]
    }))
    return { command, project: { id: project.id, title: project.title, directory: project.directory }, chapters: outline.chapters.map(item => ({ id: item.id, plannedWords: item.plan?.planned_words, ...(byId.get(item.id) || {}) })), proposals, memoryJobs: jobs, pendingForeshadowing: (memory.foreshadowing || []).filter(row => !['已回收', '已废弃'].includes(row['状态'])).length }
  }

  if (command === 'check') {
    const projectRef = rest[0]
    const chapter = rest[1]
    if (!projectRef || !chapterNumber(chapter)) throw new LibraryError('usage', '用法：check <projectId> <ch_NNN> --file <txt>')
    const project = await getProject(workspace, projectRef)
    const text = await readTargetFile(optionValue(rest, '--file'))
    const hard = await localHardRules(workspace, projectRef, project, chapter, text)
    return { command, chapter, hardScore: hard.score, blockers: hard.blockers.map(item => ({ key: item.key, label: item.label, detail: item.detail })), checks: hard.checks, localDetection: hard.localDetection, dialogueBaseline: hard.dialogueBaseline }
  }

  if (command === 'save-draft') {
    const projectRef = rest[0]
    const chapter = rest[1]
    if (!projectRef || !chapterNumber(chapter)) throw new LibraryError('usage', '用法：save-draft <projectId> <ch_NNN> --file <txt> --confirm "保存第NNN章"')
    const confirm = assertConfirmation({ confirm: optionValue(rest, '--confirm'), verbs: ['保存', '存稿', '写入'], chapter, action: '保存正文版本' })
    const content = await readTargetFile(optionValue(rest, '--file'))
    const result = await saveChapterDraft(workspace, projectRef, { chapter, content })
    const auditFile = await audit(workspace, { command, projectId: String(typeof projectRef === 'string' ? projectRef : projectRef.id), chapter, confirm, version: result.version, created: result.created })
    return { command, ...result, auditFile }
  }

  if (command === 'accept') {
    const projectRef = rest[0]
    const chapter = rest[1]
    if (!projectRef || !chapterNumber(chapter)) throw new LibraryError('usage', '用法：accept <projectId> <ch_NNN> --confirm "验收第NNN章" [--version vN] [--skip-gate --reason "..."]')
    const skipGate = hasFlag(rest, '--skip-gate')
    const reason = optionValue(rest, '--reason')
    const confirm = assertConfirmation({ confirm: optionValue(rest, '--confirm'), verbs: skipGate ? ['验收', '定稿'] : ['验收', '定稿'], chapter, skipGate, action: skipGate ? '特批验收' : '验收定稿' })
    if (skipGate && reason.trim().length < 2) throw new LibraryError('skip-reason-required', '特批验收必须填写 --reason（至少 2 个字符），系统会记入章节验收台账。')
    const project = await getProject(workspace, projectRef)
    const version = optionValue(rest, '--version')
    const draft = await getChapterDraft(workspace, projectRef, chapter, version)
    const text = String(draft?.content || '').trim()
    if (!text) throw new LibraryError('draft-empty', `章节 ${chapter} 没有可验收的正文版本。`)
    const hard = await localHardRules(workspace, projectRef, project, chapter, text)
    if (!skipGate && hard.blockers.length > 0) {
      throw new LibraryError('hard-rule-blocked', '本地确定性硬规则未通过，不能按正常验收定稿；请修正后重试，或由作者显式特批并填写原因。', {
        blockers: hard.blockers.map(item => item.detail),
      })
    }
    const acceptance = skipGate
      ? { mode: 'author-override', skippedGates: ['workbench-quality-gate', 'workbench-proofread'], reason: reason.trim() }
      : { mode: 'normal', gateVerdict: 'local-hard-rules-pass', gateScore: hard.score }
    const result = await acceptChapterDraft(workspace, projectRef, { confirmed: true, chapter, content: text, acceptance })
    const auditFile = await audit(workspace, { command, projectId: project.id, chapter, version: result.version, confirm, skipGate, reason: skipGate ? reason.trim() : '', localHardScore: hard.score })
    return { command, ...result, localHardRules: { score: hard.score, blockers: hard.blockers.map(item => item.detail) }, auditFile }
  }

  if (command === 'apply-memory') {
    const projectRef = rest[0]
    const proposalId = rest[1]
    if (!projectRef || !proposalId) throw new LibraryError('usage', '用法：apply-memory <projectId> <proposalId> --confirm "应用第NNN章记忆"')
    const project = await getProject(workspace, projectRef)
    const chapter = await findProposalChapter(workspace, project, proposalId, 'memory')
    const confirm = assertConfirmation({ confirm: optionValue(rest, '--confirm'), verbs: ['应用', '确认'], chapter, proposalId, action: '应用候选记忆' })
    const result = await applyMemoryProposal(workspace, projectRef, { confirmed: true, proposalId })
    const auditFile = await audit(workspace, { command, projectId: project.id, proposalId, chapter: chapter || result.chapter || '', confirm })
    return { command, ...result, auditFile }
  }

  if (command === 'apply-outline') {
    const projectRef = rest[0]
    const proposalId = rest[1]
    const itemId = optionValue(rest, '--item')
    if (!projectRef || !proposalId || !itemId) throw new LibraryError('usage', '用法：apply-outline <projectId> <proposalId> --item <itemId> --confirm "确认第NNN章章纲"')
    const project = await getProject(workspace, projectRef)
    const chapter = await findProposalChapter(workspace, project, proposalId, 'outline', itemId)
    const confirm = assertConfirmation({ confirm: optionValue(rest, '--confirm'), verbs: ['应用', '确认'], chapter, proposalId, action: '应用章纲提案' })
    const result = await applyOutlineBatchItem(workspace, projectRef, { confirmed: true, proposalId, itemId })
    const auditFile = await audit(workspace, { command, projectId: project.id, proposalId, itemId, chapter: result.chapter || chapter || '', confirm })
    return { command, ...result, auditFile }
  }

  throw new LibraryError('usage', `未知命令：${command}`)
}

try {
  const result = await run(parseArgs(process.argv.slice(2)))
  console.log(JSON.stringify({ ok: true, ...result }, null, 2))
} catch (error) {
  const code = error?.code || 'chat-bridge-error'
  console.log(JSON.stringify({ ok: false, error: { code, message: error?.message || String(error), details: error?.details || undefined } }, null, 2))
  process.exitCode = 1
}
