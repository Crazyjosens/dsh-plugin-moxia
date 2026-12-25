/**
 * P4-3 Import your own TXT book as a NEW novel project for continuation.
 *
 * Distinct from the material-library TXT import (which creates material cards
 * and source records): this flow never writes `sources.json` or `library.json`,
 * never modifies any existing project, and only ever creates a brand-new
 * project directory. Imported chapter bodies become immutable draft v1 files
 * with progress status `草稿` — nothing is finalized or accepted.
 *
 * Rights gate (mirrors sources.json rights confirmation):
 * - `sourceId` from `.dsh/novel-materials/sources.json` requires
 *   `source.rights.confirmed === true`.
 * - Direct TXT text/file requires `rightsConfirmed === true` or
 *   `rights.confirmed === true` (same rule as owner UI TXT import).
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { LibraryError, LIMITS, SOURCES_RELATIVE, decodeText, isRecord, looksLikeBinary } from './core.js'
import { ensureCsvColumns, nonSpaceLength, renderMarkdownSections, stringifyCsv } from './project-format.js'
import { segmentChapters } from './analyzer-core.js'
import {
  PROGRESS_HEADERS,
  PROJECT_META_REL,
  REGISTRY_REL,
  defaultMeta,
  getProject,
  initialFiles,
  safeDirName,
} from './project-store.js'
import { CHAPTER_SECTION_DEFS } from './project-outline.js'
import { commitFileChangesLocked, recoverTransactionsLocked } from './transaction-store.js'
import { ensureDailyAutoBackupLocked } from './backup.js'
import { withWorkspaceLock } from './workspace-lock.js'

function cleanText(value, max = 20000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-field', '字段必须是字符串。')
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function resolveInsideWorkspace(workspace, relOrAbs) {
  const root = resolve(workspace)
  const abs = isAbsolute(relOrAbs) ? resolve(relOrAbs) : resolve(root, relOrAbs)
  if (!isAbsolute(relOrAbs)) {
    const inside = relative(root, abs)
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
      throw new LibraryError('invalid-import-path', `相对文件路径越界，不能读取工作区外路径：${relOrAbs}`)
    }
  }
  return abs
}

async function loadSourcesDocument(workspace) {
  try {
    const raw = await readFile(join(workspace, ...SOURCES_RELATIVE.split('/')), 'utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return isRecord(parsed) && Array.isArray(parsed.sources) ? parsed : { sources: [] }
  } catch (error) {
    if (error?.code === 'ENOENT') return { sources: [] }
    throw new LibraryError('invalid-sources', 'sources.json 读取失败或不是合法 JSON。')
  }
}

async function resolveImportSource(workspace, input) {
  const sourceId = String(input.sourceId || '').trim()
  if (sourceId !== '') {
    const doc = await loadSourcesDocument(workspace)
    const source = doc.sources.find(item => item && item.id === sourceId)
    if (!source) throw new LibraryError('source-not-found', `找不到来源记录：${sourceId}`)
    if (!isRecord(source.rights) || source.rights.confirmed !== true) {
      throw new LibraryError('rights-required', `来源《${source.title || sourceId}》未确认使用权（rights.confirmed），已拒绝导入为项目；请先确认使用权。`)
    }
    const textPath = String(source.textPath || '').trim()
    if (!textPath) throw new LibraryError('import-text-missing', '来源缺少内部 TXT 文本路径 textPath，无法导入为项目。')
    const textAbs = resolveInsideWorkspace(workspace, textPath)
    let buffer
    try { buffer = await readFile(textAbs) } catch { throw new LibraryError('import-text-missing', '来源 TXT 文本文件不存在或不可读。') }
    return {
      text: decodeText(buffer).text,
      fileHash: String(source.fileHash || sha256(buffer)),
      sourceId: source.id,
      sourceTitle: String(source.title || ''),
      defaultTitle: String(source.title || ''),
      rights: {
        confirmed: true,
        confirmedAt: String(source.rights.confirmedAt || ''),
        basis: String(source.rights.basis || ''),
        origin: 'sources.json',
      },
      suggestedDirectory: basename(textPath).replace(/\.txt$/i, ''),
    }
  }

  const rightsInput = isRecord(input.rights) ? input.rights : {}
  if (input.rightsConfirmed !== true && rightsInput.confirmed !== true) {
    throw new LibraryError('rights-required', '导入自己的书为项目前必须确认拥有使用权（rightsConfirmed=true 或 rights.confirmed=true）。')
  }
  let rawText = ''
  let fileHash = ''
  let defaultTitle = ''
  if (typeof input.filePath === 'string' && input.filePath.trim() !== '') {
    const filePath = input.filePath.trim()
    if (filePath.includes('\0') || (basename(filePath).includes('.') && !/\.txt$/i.test(filePath))) {
      throw new LibraryError('invalid-file-type', '导入为项目只支持 .txt 文件。')
    }
    const abs = resolveInsideWorkspace(workspace, filePath)
    let buffer
    try { buffer = await readFile(abs) } catch { throw new LibraryError('import-text-missing', `TXT 文件不存在或不可读：${filePath}`) }
    if (buffer.length > LIMITS.importBytes) throw new LibraryError('too-large', 'TXT 文件超过大小上限。')
    rawText = decodeText(buffer).text
    fileHash = sha256(buffer)
    defaultTitle = basename(filePath).replace(/\.txt$/i, '')
  } else if (typeof input.text === 'string') {
    rawText = input.text
    fileHash = sha256(Buffer.from(input.text, 'utf8'))
  } else {
    throw new LibraryError('usage', '请提供 sourceId（sources.json 已确认来源）、filePath（TXT 路径）或 text（TXT 正文）。')
  }

  return {
    text: rawText,
    fileHash,
    sourceId: '',
    sourceTitle: defaultTitle,
    defaultTitle,
    rights: {
      confirmed: true,
      confirmedAt: new Date().toISOString(),
      basis: cleanText(rightsInput.basis || input.rightsBasis, 500),
      origin: 'explicit-confirmation',
    },
    suggestedDirectory: defaultTitle,
  }
}

function buildChapterList(normalized) {
  const lines = normalized.split('\n')
  const seg = segmentChapters(normalized)
  const hasIndexed = seg.chapters.some(ch => ch.index > 0)
  const selected = seg.chapters.filter(ch => (hasIndexed ? ch.index > 0 : true))
  const chapters = []
  for (const item of selected) {
    const body = lines.slice(Math.max(0, item.bodyStartLine - 1), item.lineEnd).join('\n').trim()
    if (body === '') continue
    const index = chapters.length + 1
    const id = `ch_${String(index).padStart(3, '0')}`
    const rawTitle = cleanText(item.title, 200) || `第${index}章`
    const shortTitle = rawTitle.replace(/^第[0-9一二三四五六七八九十百千零]+章\s*[:：、.\-]?\s*/, '').trim()
    chapters.push({
      id,
      number: index,
      title: rawTitle,
      outlineTitle: shortTitle ? `第${index}章 ${shortTitle}` : `第${index}章`,
      volume: String(item.volume || '').trim(),
      content: `${body}\n`,
      charCount: nonSpaceLength(body),
    })
  }
  if (chapters.length === 0) throw new LibraryError('empty-file', 'TXT 中没有可导入的正文章节内容。')
  return { chapters, segmentation: seg.segmentation, confidence: seg.confidence, warnings: Array.isArray(seg.warnings) ? seg.warnings : [] }
}

async function loadPreparedImport(workspace, input) {
  const resolved = await resolveImportSource(workspace, input)
  const normalized = String(resolved.text || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  if (looksLikeBinary(normalized)) throw new LibraryError('binary-file', '文件包含大量控制字符，疑似二进制而非 TXT 正文。')
  if (normalized.trim().length < 20) throw new LibraryError('empty-file', 'TXT 可读文本太短（少于 20 字），不足以导入为项目。')
  const title = cleanText(input.title || resolved.defaultTitle, 200).replace(/\s+/g, ' ')
  if (!title) throw new LibraryError('invalid-title', '请填写作品名称。')
  const dirRel = safeDirName(input.directory || input.dir || title)
  const built = buildChapterList(normalized)
  const totalChars = built.chapters.reduce((sum, ch) => sum + ch.charCount, 0)
  let targetExists = false
  try { await lstat(join(workspace, dirRel)); targetExists = true } catch (error) { if (error?.code !== 'ENOENT') throw error }
  return {
    title,
    dirRel,
    genre: cleanText(input.genre, 80),
    resolved,
    built,
    totalChars,
    targetExists,
  }
}

/** Read-only preview: rights-checked segmentation, target availability and stats. */
export async function previewImportAsProject(workspace, input = {}) {
  const prepared = await loadPreparedImport(workspace, input)
  return {
    title: prepared.title,
    directory: prepared.dirRel,
    genre: prepared.genre,
    sourceId: prepared.resolved.sourceId,
    rights: prepared.resolved.rights,
    chapterCount: prepared.built.chapters.length,
    totalChars: prepared.totalChars,
    segmentation: prepared.built.segmentation,
    confidence: prepared.built.confidence,
    warnings: prepared.built.warnings,
    targetAvailable: !prepared.targetExists,
    chapters: prepared.built.chapters.map(ch => ({ id: ch.id, title: ch.title, volume: ch.volume, charCount: ch.charCount })),
  }
}

/**
 * Create a brand-new project from a TXT book in one journaled transaction.
 * Existing directories (even empty ones) are rejected — never adopted/overwritten.
 */
export async function importBookAsProject(workspace, input = {}) {
  const prepared = await loadPreparedImport(workspace, input)
  if (prepared.targetExists) throw new LibraryError('project-exists', `目录“${prepared.dirRel}”已存在，拒绝覆盖或并入已有作品；请换一个项目目录名。`)

  const imported = await withWorkspaceLock(workspace, { purpose: 'import book as new project' }, async lock => {
    await recoverTransactionsLocked(workspace)
    const dirAbs = join(workspace, prepared.dirRel)
    try {
      await lstat(dirAbs)
      throw new LibraryError('project-exists', `目录“${prepared.dirRel}”已存在，拒绝覆盖。`)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await ensureDailyAutoBackupLocked(workspace)

    const now = new Date().toISOString()
    const id = randomUUID()
    const meta = defaultMeta({ id, title: prepared.title, genre: prepared.genre, status: 'writing' })
    meta.createdAt = now
    meta.updatedAt = now
    const files = initialFiles(meta)

    const progressRows = []
    for (const ch of prepared.built.chapters) {
      files.set(`05_drafts/${ch.id}/v1.md`, ch.content)
      files.set(`03_outline/${ch.id}.md`, renderMarkdownSections({
        title: ch.outlineTitle,
        meta: { id: ch.id, volume: ch.volume || '', title: ch.title, planned_words: 0 },
        sections: CHAPTER_SECTION_DEFS.map(def => ({ title: def.title, content: '' })),
      }))
      progressRows.push({
        id: ch.id, status: '草稿', actual_words: String(ch.charCount), current_version: 'v1', updated_at: now,
        finalized_version: '', finalized_at: '', accepted_version: '', accepted_at: '',
        acceptance_mode: '', skipped_gates: '', acceptance_reason: '',
      })
    }
    const progressCsv = ensureCsvColumns('', PROGRESS_HEADERS)
    files.set('04_state/chapter_progress.csv', stringifyCsv(progressCsv.headers, progressRows))
    files.set(PROJECT_META_REL, JSON.stringify(meta, null, 2) + '\n')

    const importRecord = {
      formatVersion: 1,
      kind: 'import-own-book-as-project',
      importedAt: now,
      sourceId: prepared.resolved.sourceId,
      sourceTitle: prepared.resolved.sourceTitle,
      fileHash: prepared.resolved.fileHash,
      rights: prepared.resolved.rights,
      chapterCount: prepared.built.chapters.length,
      totalChars: prepared.totalChars,
      segmentation: prepared.built.segmentation,
      warnings: prepared.built.warnings,
      draftStatus: '草稿',
      note: '导入文本仅生成各章草稿 v1（未定稿、未验收）；后续续写与定稿仍走作者门禁。',
    }
    files.set('.novel/import-source.json', JSON.stringify(importRecord, null, 2) + '\n')

    let registry = { version: 1, projects: [] }
    try {
      const raw = await readFile(join(workspace, ...REGISTRY_REL.split('/')), 'utf8')
      const parsed = JSON.parse(raw)
      if (isRecord(parsed) && Array.isArray(parsed.projects)) registry = parsed
    } catch {}
    registry.projects = registry.projects.filter(item => item && item.id !== id)
    registry.projects.push({ id, path: prepared.dirRel, title: prepared.title, createdAt: now, updatedAt: now })

    const changes = [...files.entries()].map(([rel, data]) => ({
      path: `${prepared.dirRel}/${rel}`, data, kind: 'project-file',
    }))
    changes.push({ path: REGISTRY_REL, data: JSON.stringify(registry, null, 2) + '\n', kind: 'project-registry' })
    await commitFileChangesLocked(workspace, changes, { kind: 'import-book-as-project', lock, meta: { projectId: id, directory: prepared.dirRel } })
    return importRecord
  })

  const project = await getProject(workspace, prepared.dirRel)
  return {
    project,
    import: imported,
    note: '已导入为全新作品（正文存为各章草稿 v1、状态“草稿”，未定稿未验收）；未改动任何已有作品，也未写入素材库 sources.json/library.json。',
  }
}
