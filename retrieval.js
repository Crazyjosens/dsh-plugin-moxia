/**
 * Workspace-wide local full-text retrieval (P1-1).
 *
 * The index is a rebuildable cache built on Node's built-in SQLite (FTS5).
 * Canonical sources stay the Markdown / JSON / CSV files; deleting the index
 * file and rebuilding yields the same result set. Indexing is local only and
 * never calls a model or the network.
 *
 * Indexed scopes:
 *   - card    material library cards (title / breakdown / variation / excerpt)
 *   - chapter finalized chapter drafts (05_drafts/ch_NNN/vN.md)
 *   - memory  formal memory summaries (04_state/memory/*.md|csv)
 *   - skill   skill references (.dsh/skills/<slug>/references/**\/*.md)
 *
 * Every document carries source_path + anchor + char_start/char_end (the exact
 * span inside the source file). For chapter/memory/skill blocks `body` is the
 * verbatim source slice, so match offsets inside body map 1:1 onto the file.
 * For cards char_start/char_end span the card object inside library.json.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { parseCsv } from './project-format.js'

export const RETRIEVAL_INDEX_RELATIVE = '.dsh/retrieval/index.sqlite'
export const RETRIEVAL_SCOPES = ['card', 'chapter', 'memory', 'skill']

const segmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'word' })
  : null
const HAN_RUN = /\p{Script=Han}+/gu
const WORD_RUN = /[\p{L}\p{N}]+/gu
const ASCII_WORD = /[a-z0-9_]+/g

function sha256(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex')
}

/** Index-side token stream: segmenter words + Han unigram/bigram + word runs. */
export function tokenizeRetrieval(textValue) {
  const normalized = String(textValue ?? '').toLowerCase().normalize('NFKC')
  const tokens = []
  if (segmenter) {
    for (const part of segmenter.segment(normalized)) {
      if (!part.isWordLike) continue
      const word = part.segment.trim()
      if (word) tokens.push(word)
    }
  }
  for (const match of normalized.matchAll(HAN_RUN)) {
    const run = Array.from(match[0])
    for (let i = 0; i < run.length; i += 1) {
      tokens.push(run[i])
      if (i + 1 < run.length) tokens.push(run[i] + run[i + 1])
    }
  }
  for (const match of normalized.matchAll(WORD_RUN)) tokens.push(match[0])
  return tokens.join(' ')
}

/**
 * Query-side terms: Han bigrams (unigram for a single Han char) + ASCII words.
 * Requiring all terms keeps Chinese phrase recall precise; the caller retries
 * with OR when the strict pass returns nothing.
 */
export function retrievalQueryTerms(query) {
  const normalized = String(query ?? '').toLowerCase().normalize('NFKC')
  const terms = []
  for (const match of normalized.matchAll(HAN_RUN)) {
    const run = Array.from(match[0])
    if (run.length === 1) terms.push(run[0])
    else for (let i = 0; i + 1 < run.length; i += 1) terms.push(run[i] + run[i + 1])
  }
  for (const match of normalized.matchAll(ASCII_WORD)) terms.push(match[0])
  return [...new Set(terms)]
}

function ftsExpression(terms, operator) {
  return terms.map(term => `"${term.replace(/"/g, '""')}"`).join(` ${operator} `)
}

export function retrievalIndexPath(workspace) {
  return join(workspace, '.dsh', 'retrieval', 'index.sqlite')
}

async function loadSqlite() {
  try {
    const sqlite = await import('node:sqlite')
    return sqlite.DatabaseSync ? sqlite : null
  } catch {
    return null
  }
}

function stripBom(value) {
  return String(value ?? '').replace(/^\uFEFF/, '')
}

async function readTextOptional(file) {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw error
  }
}

/** Split text into blank-line separated blocks with exact source offsets. */
export function splitBlocksWithOffsets(textValue) {
  const text = String(textValue ?? '')
  const blocks = []
  let blockStart = -1
  let blockEnd = -1
  const lineRe = /[^\n]*\n?/g
  let match
  while ((match = lineRe.exec(text)) !== null) {
    if (match[0] === '') break
    const rawLine = match[0]
    const lineStart = match.index
    const content = rawLine.replace(/\r?\n$/, '')
    const trimmed = content.trim()
    if (trimmed === '') {
      if (blockStart >= 0) {
        blocks.push({ start: blockStart, end: blockEnd, text: text.slice(blockStart, blockEnd) })
        blockStart = -1
        blockEnd = -1
      }
      continue
    }
    const lead = content.length - content.trimStart().length
    const trail = content.trimEnd().length
    const lineBlockStart = lineStart + lead
    const lineBlockEnd = lineStart + trail
    if (blockStart < 0) blockStart = lineBlockStart
    blockEnd = lineBlockEnd
  }
  if (blockStart >= 0) blocks.push({ start: blockStart, end: blockEnd, text: text.slice(blockStart, blockEnd) })
  return blocks.filter(block => block.end > block.start)
}

function blockDocs({ scope, idPrefix, sourcePath, anchorPrefix, heading, text }) {
  const docs = []
  const blocks = splitBlocksWithOffsets(text)
  blocks.forEach((block, index) => {
    docs.push({
      id: `${idPrefix}:${index}`,
      scope,
      sourcePath,
      anchor: `${anchorPrefix}#block-${index}`,
      heading,
      charStart: block.start,
      charEnd: block.end,
      title: '',
      body: block.text,
      contentHash: sha256(`block\n${block.text}`),
    })
  })
  return docs
}

function lineDocs({ scope, idPrefix, sourcePath, anchorPrefix, heading, text }) {
  const docs = []
  const raw = String(text ?? '')
  const lineRe = /[^\n]*\n?/g
  let match
  let lineNo = 0
  while ((match = lineRe.exec(raw)) !== null) {
    if (match[0] === '') break
    lineNo += 1
    const content = match[0].replace(/\r?\n$/, '')
    const trimmed = content.trim()
    if (trimmed === '') continue
    const start = match.index + (content.length - content.trimStart().length)
    const end = match.index + content.trimEnd().length
    if (lineNo === 1) continue // header row
    docs.push({
      id: `${idPrefix}:${lineNo}`,
      scope,
      sourcePath,
      anchor: `${anchorPrefix}#line-${lineNo}`,
      heading,
      charStart: start,
      charEnd: end,
      title: '',
      body: raw.slice(start, end),
      contentHash: sha256(`line\n${raw.slice(start, end)}`),
    })
  }
  return docs
}

function findMatchingBrace(raw, openIndex) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = openIndex; i < raw.length; i += 1) {
    const ch = raw[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function findCardSpan(raw, id) {
  const needle = `"id": ${JSON.stringify(id)}`
  const idIndex = raw.indexOf(needle)
  if (idIndex < 0) return null
  let candidate = raw.lastIndexOf('{', idIndex)
  while (candidate >= 0) {
    const end = findMatchingBrace(raw, candidate)
    if (end >= idIndex) return { start: candidate, end: end + 1 }
    candidate = raw.lastIndexOf('{', candidate - 1)
  }
  return null
}

async function collectCardDocs(workspace) {
  const sourcePath = '.dsh/novel-materials/library.json'
  const raw = await readTextOptional(join(workspace, '.dsh', 'novel-materials', 'library.json'))
  if (raw === null) return []
  let parsed
  try { parsed = JSON.parse(stripBom(raw)) } catch { return [] }
  const cards = Array.isArray(parsed?.cards) ? parsed.cards : []
  const docs = []
  for (const card of cards) {
    if (!card || typeof card.id !== 'string' || card.id === '' || card.deletedAt || card.archivedAt) continue
    const b = card.breakdown && typeof card.breakdown === 'object' ? card.breakdown : {}
    const title = String(card.title || '')
    const bodyParts = [
      title,
      Array.isArray(card.tags) ? card.tags.join(' ') : '',
      b.goal, b.obstacle, b.cost, b.informationGap, b.emotionalBeat, b.technique,
      card.variation, card.excerpt,
    ].map(part => String(part ?? '').trim()).filter(Boolean)
    const body = bodyParts.join('\n')
    const span = findCardSpan(raw, card.id)
    docs.push({
      id: `card:${card.id}`,
      scope: 'card',
      sourcePath,
      anchor: `card:${card.id}`,
      heading: title,
      charStart: span ? span.start : 0,
      charEnd: span ? span.end : raw.length,
      title,
      body,
      contentHash: sha256(`card\n${title}\n${body}`),
    })
  }
  return docs
}

async function listProjectDirs(workspace) {
  const dirs = []
  const seen = new Set()
  const registryRaw = await readTextOptional(join(workspace, '.dsh', 'novel-projects', 'registry.json'))
  if (registryRaw) {
    try {
      const registry = JSON.parse(stripBom(registryRaw))
      for (const entry of Array.isArray(registry?.projects) ? registry.projects : []) {
        const rel = String(entry?.path || '').replace(/[\\/]+$/, '')
        if (!rel || rel.includes('..') || seen.has(rel)) continue
        const meta = await readTextOptional(join(workspace, rel, '.novel', 'project.json'))
        if (meta === null) continue
        seen.add(rel)
        dirs.push(rel)
      }
    } catch { /* registry is rebuildable; fall back to directory scan */ }
  }
  let entries = []
  try { entries = await readdir(workspace, { withFileTypes: true }) } catch { return dirs }
  for (const entry of entries) {
    if (!entry.isDirectory() || seen.has(entry.name) || entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const meta = await readTextOptional(join(workspace, entry.name, '.novel', 'project.json'))
    if (meta === null) continue
    seen.add(entry.name)
    dirs.push(entry.name)
  }
  return dirs.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

async function collectProjectDocs(workspace) {
  const docs = []
  for (const dir of await listProjectDirs(workspace)) {
    const base = `${dir}`
    // Finalized chapter drafts.
    const progressRaw = await readTextOptional(join(workspace, dir, '04_state', 'chapter_progress.csv'))
    if (progressRaw) {
      let rows = []
      try { rows = parseCsv(progressRaw).rows } catch { rows = [] }
      for (const row of rows) {
        const chapterId = String(row.id || '').trim()
        const version = String(row.finalized_version || row.accepted_version || '').trim()
        if (!chapterId || !/^v\d+$/i.test(version)) continue
        const sourcePath = `${base}/05_drafts/${chapterId}/${version}.md`
        const text = await readTextOptional(join(workspace, sourcePath))
        if (text === null) continue
        docs.push(...blockDocs({
          scope: 'chapter',
          idPrefix: `chapter:${base}:${chapterId}:${version}`,
          sourcePath,
          anchorPrefix: `chapter:${chapterId}:${version}`,
          heading: `${chapterId} ${version}`,
          text,
        }))
      }
    }
    // Formal memory summaries.
    const bookPath = `${base}/04_state/memory/book_summary.md`
    const bookText = await readTextOptional(join(workspace, bookPath))
    if (bookText !== null) {
      docs.push(...blockDocs({
        scope: 'memory', idPrefix: `memory:${base}:book_summary`, sourcePath: bookPath,
        anchorPrefix: 'memory:book_summary', heading: '全书摘要', text: bookText,
      }))
    }
    for (const [name, heading] of [['chapter_summaries.csv', '章节摘要'], ['volume_summaries.csv', '卷摘要']]) {
      const sourcePath = `${base}/04_state/memory/${name}`
      const raw = await readTextOptional(join(workspace, sourcePath))
      if (raw === null) continue
      docs.push(...lineDocs({
        scope: 'memory', idPrefix: `memory:${base}:${name}`, sourcePath,
        anchorPrefix: `memory:${name}`, heading, text: raw,
      }))
    }
  }
  return docs
}

async function listFilesRecursive(dirAbs, predicate) {
  const out = []
  let entries = []
  try { entries = await readdir(dirAbs, { withFileTypes: true }) } catch (error) { if (error?.code === 'ENOENT') return out; throw error }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
    const abs = join(dirAbs, entry.name)
    if (entry.isDirectory()) out.push(...await listFilesRecursive(abs, predicate))
    else if (entry.isFile() && predicate(entry.name)) out.push(abs)
  }
  return out
}

async function collectSkillDocs(workspace) {
  const docs = []
  const skillsRoot = join(workspace, '.dsh', 'skills')
  let entries = []
  try { entries = await readdir(skillsRoot, { withFileTypes: true }) } catch (error) { if (error?.code === 'ENOENT') return docs; throw error }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const slug = entry.name
    const refRoot = join(skillsRoot, slug, 'references')
    for (const abs of await listFilesRecursive(refRoot, name => /\.(md|markdown|txt)$/i.test(name))) {
      const rel = relative(workspace, abs).replace(/\\/g, '/')
      const text = await readTextOptional(abs)
      if (text === null) continue
      docs.push(...blockDocs({
        scope: 'skill', idPrefix: `skill:${slug}:${rel}`, sourcePath: rel,
        anchorPrefix: `skill:${slug}:${rel.slice(rel.indexOf('/references/') + 1)}`,
        heading: `${slug} / ${rel.split('/').slice(-2).join('/')}`, text,
      }))
    }
  }
  return docs
}

/** Collect every indexable document from canonical workspace files. */
export async function collectRetrievalDocs(workspace) {
  const docs = [
    ...await collectCardDocs(workspace),
    ...await collectProjectDocs(workspace),
    ...await collectSkillDocs(workspace),
  ]
  return docs
}

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS docs (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    source_path TEXT NOT NULL,
    anchor TEXT NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    char_start INTEGER NOT NULL DEFAULT 0,
    char_end INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    title_tokens TEXT NOT NULL DEFAULT '',
    body_tokens TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS docs_scope_idx ON docs(scope)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    title_tokens, body_tokens, content='docs', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
  )`,
  `CREATE TRIGGER IF NOT EXISTS docs_ai AFTER INSERT ON docs BEGIN
    INSERT INTO docs_fts(rowid, title_tokens, body_tokens) VALUES (new.rowid, new.title_tokens, new.body_tokens);
  END`,
  `CREATE TRIGGER IF NOT EXISTS docs_ad AFTER DELETE ON docs BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title_tokens, body_tokens) VALUES ('delete', old.rowid, old.title_tokens, old.body_tokens);
  END`,
  `CREATE TRIGGER IF NOT EXISTS docs_au AFTER UPDATE ON docs BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title_tokens, body_tokens) VALUES ('delete', old.rowid, old.title_tokens, old.body_tokens);
    INSERT INTO docs_fts(rowid, title_tokens, body_tokens) VALUES (new.rowid, new.title_tokens, new.body_tokens);
  END`,
]

async function openDatabase(workspace) {
  const sqlite = await loadSqlite()
  if (!sqlite) return null
  const file = retrievalIndexPath(workspace)
  await mkdir(join(workspace, '.dsh', 'retrieval'), { recursive: true })
  const db = new sqlite.DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA_SQL.join(';\n'))
  return db
}

function closeDatabase(db) {
  try { db.close() } catch { /* ignore */ }
}

/**
 * Incrementally synchronize the index with canonical files.
 * Only documents whose content_hash changed are inserted/updated/deleted.
 */
export async function syncRetrievalIndex(workspace, options = {}) {
  const db = await openDatabase(workspace)
  if (!db) return { available: false, reason: 'node:sqlite unavailable; requires Node.js >= 22.13 for FTS5, falling back to MiniSearch', engine: 'minisearch' }
  try {
    const docs = await collectRetrievalDocs(workspace)
    const now = new Date().toISOString()
    const stats = { indexed: docs.length, inserted: 0, updated: 0, removed: 0, unchanged: 0, scopes: {} }
    db.exec('BEGIN IMMEDIATE')
    try {
      const existing = new Map()
      for (const row of db.prepare('SELECT id, content_hash FROM docs').all()) existing.set(row.id, row.content_hash)
      const nextIds = new Set()
      const insert = db.prepare(`INSERT INTO docs (id, scope, source_path, anchor, heading, char_start, char_end, content_hash, title, body, title_tokens, body_tokens, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      const update = db.prepare(`UPDATE docs SET scope = ?, source_path = ?, anchor = ?, heading = ?, char_start = ?, char_end = ?, content_hash = ?, title = ?, body = ?, title_tokens = ?, body_tokens = ?, updated_at = ? WHERE id = ?`)
      const remove = db.prepare('DELETE FROM docs WHERE id = ?')
      for (const doc of docs) {
        if (nextIds.has(doc.id)) continue
        nextIds.add(doc.id)
        const previous = existing.get(doc.id)
        if (previous === doc.contentHash) { stats.unchanged += 1; continue }
        const titleTokens = tokenizeRetrieval(doc.title)
        const bodyTokens = tokenizeRetrieval(doc.body)
        if (previous === undefined) {
          insert.run(doc.id, doc.scope, doc.sourcePath, doc.anchor, doc.heading, doc.charStart, doc.charEnd, doc.contentHash, doc.title, doc.body, titleTokens, bodyTokens, now)
          stats.inserted += 1
        } else {
          update.run(doc.scope, doc.sourcePath, doc.anchor, doc.heading, doc.charStart, doc.charEnd, doc.contentHash, doc.title, doc.body, titleTokens, bodyTokens, now, doc.id)
          stats.updated += 1
        }
        stats.scopes[doc.scope] = (stats.scopes[doc.scope] || 0) + 1
      }
      for (const id of existing.keys()) {
        if (!nextIds.has(id)) { remove.run(id); stats.removed += 1 }
      }
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      throw error
    }
    return { available: true, engine: 'sqlite-fts5', ...stats }
  } finally {
    closeDatabase(db)
  }
}

/** Delete the derived index files and rebuild from canonical sources. */
export async function rebuildRetrievalIndex(workspace) {
  const file = retrievalIndexPath(workspace)
  for (const target of [file, `${file}-wal`, `${file}-shm`]) await rm(target, { force: true })
  return syncRetrievalIndex(workspace, { rebuild: true })
}

function firstMatchOffset(body, query, terms) {
  const haystack = String(body ?? '')
  const lower = haystack.toLowerCase()
  const rawQuery = String(query ?? '').trim().toLowerCase()
  if (rawQuery) {
    const index = lower.indexOf(rawQuery)
    if (index >= 0) return { start: index, end: index + rawQuery.length }
  }
  let best = -1
  let bestTerm = ''
  for (const term of terms) {
    const index = lower.indexOf(term)
    if (index >= 0 && (best < 0 || index < best)) { best = index; bestTerm = term }
  }
  return best >= 0 ? { start: best, end: best + bestTerm.length } : { start: 0, end: 0 }
}

function buildSnippet(body, match, radius = 60) {
  const textValue = String(body ?? '')
  const start = Math.max(0, match.start - radius)
  const end = Math.min(textValue.length, Math.max(match.end, match.start) + radius)
  return `${start > 0 ? '…' : ''}${textValue.slice(start, end).replace(/\s+/g, ' ')}${end < textValue.length ? '…' : ''}`
}

async function searchMiniSearchFallback(workspace, query, options) {
  const { searchCards } = await import('./search-core.js')
  const raw = await readTextOptional(join(workspace, '.dsh', 'novel-materials', 'library.json'))
  let cards = []
  try { cards = JSON.parse(stripBom(raw || '{}')).cards || [] } catch { cards = [] }
  const hits = searchCards(cards, query, { limit: options.limit || 20 })
  const byId = new Map(cards.map(card => [card.id, card]))
  return {
    engine: 'minisearch-fallback',
    available: false,
    query,
    results: hits.map(hit => {
      const card = byId.get(hit.id) || {}
      return {
        id: `card:${hit.id}`, scope: 'card', sourcePath: '.dsh/novel-materials/library.json',
        anchor: `card:${hit.id}`, heading: card.title || '', charStart: 0, charEnd: 0,
        title: card.title || '', snippet: String(card.excerpt || card.variation || '').slice(0, 160),
        matchStart: 0, matchEnd: 0, score: hit.score,
      }
    }),
  }
}

/**
 * Search the workspace index. Sources are synchronized first so edits to
 * canonical files are reflected without a manual rebuild.
 */
export async function searchWorkspace(workspace, query, options = {}) {
  const textValue = String(query ?? '').trim()
  if (!textValue) return { engine: 'sqlite-fts5', available: true, query: '', results: [] }
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 200) : 10
  const scopes = (Array.isArray(options.scopes) ? options.scopes : [])
    .map(scope => String(scope).trim()).filter(scope => RETRIEVAL_SCOPES.includes(scope))
  const sync = options.sync === false ? null : await syncRetrievalIndex(workspace)
  if (sync && sync.available === false) return searchMiniSearchFallback(workspace, textValue, { limit })
  const db = await openDatabase(workspace)
  if (!db) return searchMiniSearchFallback(workspace, textValue, { limit })
  try {
    const terms = retrievalQueryTerms(textValue)
    if (terms.length === 0) return { engine: 'sqlite-fts5', available: true, query: textValue, results: [] }
    const filters = []
    const params = []
    if (scopes.length > 0) { filters.push(`d.scope IN (${scopes.map(() => '?').join(',')})`); params.push(...scopes) }
    if (options.project) {
      filters.push(`(d.source_path LIKE ? OR d.source_path LIKE ?)`)
      const project = String(options.project).replace(/[\\/]+$/, '')
      params.push(`${project}/%`, `${project}\\%`)
    }
    const where = filters.length > 0 ? ` AND ${filters.join(' AND ')}` : ''
    const runQuery = operator => {
      const sql = `SELECT d.id, d.scope, d.source_path, d.anchor, d.heading, d.char_start, d.char_end, d.title, d.body,
          bm25(docs_fts, 5.0, 1.0) AS rank
        FROM docs_fts JOIN docs d ON d.rowid = docs_fts.rowid
        WHERE docs_fts MATCH ?${where}
        ORDER BY rank, d.id LIMIT ?`
      return db.prepare(sql).all(ftsExpression(terms, operator), ...params, limit)
    }
    let rows = runQuery('AND')
    if (rows.length === 0) rows = runQuery('OR')
    const results = rows.map(row => {
      const match = firstMatchOffset(row.body, textValue, terms)
      return {
        id: row.id,
        scope: row.scope,
        sourcePath: row.source_path,
        source: `${row.source_path}#${row.anchor}`,
        anchor: row.anchor,
        heading: row.heading || '',
        title: row.title || '',
        charStart: row.char_start,
        charEnd: row.char_end,
        matchStart: match.start,
        matchEnd: match.end,
        snippet: buildSnippet(row.body, match),
        score: Math.round((-row.rank || 0) * 10000) / 10000,
      }
    })
    return { engine: 'sqlite-fts5', available: true, query: textValue, terms, results, sync }
  } finally {
    closeDatabase(db)
  }
}

export async function retrievalIndexStats(workspace) {
  const file = retrievalIndexPath(workspace)
  let exists = false
  let bytes = 0
  try { const info = await stat(file); exists = true; bytes = info.size } catch { /* missing */ }
  const db = await openDatabase(workspace)
  if (!db) return { available: false, exists, bytes, engine: 'minisearch-fallback' }
  try {
    const byScope = {}
    for (const row of db.prepare('SELECT scope, COUNT(*) AS count FROM docs GROUP BY scope').all()) byScope[row.scope] = row.count
    return { available: true, engine: 'sqlite-fts5', exists, bytes, total: Object.values(byScope).reduce((sum, n) => sum + n, 0), byScope }
  } finally {
    closeDatabase(db)
  }
}
