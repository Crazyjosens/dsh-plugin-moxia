/**
 * Small, dependency-free parsers for the canonical Markdown and CSV project
 * files described in Chuangzuo.md. Markdown stays human-editable; structured
 * helpers only read/write the exact headings, metadata bullets and tables the
 * plugin owns. Unknown headings and user prose are preserved.
 */
import { createHash } from 'node:crypto'

export const CHAPTER_STATUSES = ['待规划', '待写作', '草稿', '待审稿', '修改中', '已定稿']
export const FORESHADOW_STATUSES = ['待埋设', '已埋设', '推进中', '待回收', '已回收', '已废弃']

export function sha1(value) {
  return createHash('sha1').update(String(value)).digest('hex')
}

export function nonSpaceLength(value) {
  return String(value ?? '').replace(/\s+/g, '').length
}

export function parseCsv(input) {
  const raw = String(input ?? '').replace(/^\uFEFF/, '')
  if (raw.trim() === '') return { headers: [], rows: [] }
  const records = []
  let record = []
  let field = ''
  let quoted = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (quoted) {
      if (ch === '"') {
        if (raw[i + 1] === '"') { field += '"'; i += 1 }
        else quoted = false
      } else field += ch
    } else if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      record.push(field); field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1
      record.push(field); field = ''
      records.push(record); record = []
    } else field += ch
  }
  if (quoted) throw new Error('CSV 包含未闭合的引号。')
  if (field !== '' || record.length > 0) {
    record.push(field)
    records.push(record)
  }
  const nonEmpty = records.filter(row => !(row.length === 1 && row[0].trim() === ''))
  if (nonEmpty.length === 0) return { headers: [], rows: [] }
  const headers = nonEmpty[0].map(item => item.trim())
  if (new Set(headers).size !== headers.length) throw new Error('CSV 表头包含重复列名。')
  const rows = nonEmpty.slice(1).map((cells, index) => {
    if (cells.length > headers.length && cells.slice(headers.length).some(cell => cell.trim() !== '')) {
      throw new Error(`CSV 第 ${index + 2} 行的列数多于表头。`)
    }
    const row = {}
    headers.forEach((header, i) => { row[header] = cells[i] ?? '' })
    return row
  })
  return { headers, rows }
}

function csvCell(value) {
  const str = String(value ?? '')
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

export function stringifyCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')]
  for (const row of rows) lines.push(headers.map(header => csvCell(row?.[header] ?? '')).join(','))
  return `${lines.join('\r\n')}\r\n`
}

export function ensureCsvColumns(textValue, defaultHeaders) {
  if (!textValue || textValue.trim() === '') return { headers: defaultHeaders.slice(), rows: [] }
  const parsed = parseCsv(textValue)
  const headers = parsed.headers.length > 0 ? parsed.headers.slice() : defaultHeaders.slice()
  for (const header of defaultHeaders) if (!headers.includes(header)) headers.push(header)
  return { headers, rows: parsed.rows }
}

export function parseMarkdownSections(textValue) {
  const normalized = String(textValue ?? '').replace(/\r\n?/g, '\n')
  const sections = []
  let title = ''
  let meta = {}
  let current = null
  const metaLines = []
  const preambleLines = []
  let inMeta = true
  for (const line of normalized.split('\n')) {
    const h1 = line.match(/^#\s+(.+?)\s*$/)
    const h2 = line.match(/^##\s+(.+?)\s*$/)
    if (h1 && title === '' && current === null) {
      title = h1[1].trim()
      continue
    }
    if (h2) {
      inMeta = false
      current = { title: h2[1].trim(), lines: [] }
      sections.push(current)
      continue
    }
    if (current !== null) current.lines.push(line)
    else if (inMeta) metaLines.push(line)
  }
  for (const line of metaLines) {
    const match = line.match(/^- ([A-Za-z0-9_]+):(.*)$/)
    if (match) meta[match[1]] = match[2].trim()
    else if (line.trim() !== '') preambleLines.push(line)
  }
  return {
    title,
    meta,
    preamble: preambleLines.join('\n').trim(),
    sections: sections.map(section => ({ title: section.title, content: section.lines.join('\n').trim() })),
  }
}

export function renderMarkdownSections({ title, meta = {}, preamble = '', sections = [] }) {
  const lines = []
  if (title) lines.push(`# ${title}`, '')
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined || value === null) continue
    const textValue = Array.isArray(value) ? value.join(', ') : String(value).replace(/\r?\n/g, ' ')
    lines.push(`- ${key}: ${textValue}`)
  }
  if (Object.keys(meta).length > 0) lines.push('')
  if (preamble && String(preamble).trim() !== '') lines.push(String(preamble).trimEnd(), '')
  for (const section of sections) {
    lines.push(`## ${section.title}`, '')
    if (section.content && String(section.content).trim() !== '') lines.push(String(section.content).trimEnd())
    lines.push('')
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

export function getSection(sections, title) {
  return sections.find(section => section.title === title)?.content || ''
}

export function setSection(sections, title, content) {
  const existing = sections.find(section => section.title === title)
  if (existing) existing.content = String(content ?? '').trim()
  else sections.push({ title, content: String(content ?? '').trim() })
  return sections
}

function tableCell(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}

function splitTableRow(line) {
  const cells = []
  let current = ''
  let escaped = false
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  for (const ch of body) {
    if (escaped) { current += ch; escaped = false; continue }
    if (ch === '\\') { escaped = true; continue }
    if (ch === '|') { cells.push(current.trim()); current = ''; continue }
    current += ch
  }
  cells.push(current.trim())
  return cells.map(cell => cell.replace(/<br>/g, '\n'))
}

export function parseMarkdownTable(textValue) {
  const lines = String(textValue ?? '').replace(/\r\n?/g, '\n').split('\n')
  const start = lines.findIndex(line => /^\s*\|.*\|\s*$/.test(line))
  if (start < 0) return { headers: [], rows: [] }
  const headers = splitTableRow(lines[start])
  const rows = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!/^\s*\|.*\|\s*$/.test(line)) break
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue
    const cells = splitTableRow(line)
    const row = {}
    headers.forEach((header, index) => { row[header] = cells[index] ?? '' })
    rows.push(row)
  }
  return { headers, rows }
}

export function renderMarkdownTable(headers, rows) {
  const lines = [
    `| ${headers.map(header => tableCell(header)).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ]
  for (const row of rows) lines.push(`| ${headers.map(header => tableCell(row?.[header] ?? '')).join(' | ')} |`)
  return `${lines.join('\n')}\n`
}

export function parseMetaNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

export function chineseToNumber(value) {
  let total = 0
  let section = 0
  let number = 0
  for (const ch of String(value)) {
    if (ch in CN_DIGITS) number = CN_DIGITS[ch]
    else if (ch === '十' || ch === '百' || ch === '千') {
      const unit = ch === '十' ? 10 : ch === '百' ? 100 : 1000
      section += (number || 1) * unit
      number = 0
    } else if (ch === '万') {
      total += (section + number || 1) * 10000
      section = 0
      number = 0
    } else if (/\d/.test(ch)) {
      const match = String(value).match(/\d+/)
      return match ? Number(match[0]) : 0
    } else return 0
  }
  return total + section + number
}

export function chapterNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const str = String(value ?? '').trim()
  if (str === '') return 0
  const digit = str.match(/\d+/)
  if (digit) return Number(digit[0])
  const cn = str.match(/[零〇一二三四五六七八九十百千万两]+/)
  return cn ? chineseToNumber(cn[0]) : 0
}
