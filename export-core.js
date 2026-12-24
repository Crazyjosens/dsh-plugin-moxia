/**
 * Local, synchronous book exports for the novel project workflow.
 *
 * exportBook() is a pure function: it performs no filesystem or network I/O
 * and always returns an in-memory Uint8Array. DOCX and EPUB are assembled
 * directly with fflate; no external converter is required.
 */
import { strToU8, zipSync } from 'fflate'

const FORMATS = Object.freeze({
  txt: { extension: '.txt', mimeType: 'text/plain;charset=utf-8' },
  markdown: { extension: '.md', mimeType: 'text/markdown;charset=utf-8' },
  docx: {
    extension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  epub: { extension: '.epub', mimeType: 'application/epub+zip' },
})

const FINALIZED_STATUSES = new Set([
  '已定稿', '已验收', '定稿', '已完成', '已通过', '已发布',
  'finalized', 'final', 'accepted', 'approved', 'done',
])

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>'
const EPUB_MIMETYPE = 'application/epub+zip'
// Fixed ZIP timestamps keep repeated exports byte-for-byte deterministic.
const ZIP_MTIME = new Date(2000, 0, 1, 0, 0, 0)

const FILENAME_FORBIDDEN = /[\u0000-\u001f\u007f<>:"/\\|?*]/g
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const KNOWN_EXTENSION = /\.(?:txt|md|markdown|docx|epub)$/i

function scalarText(value) {
  if (Array.isArray(value)) {
    return value.map(item => scalarText(item)).filter(item => item.trim() !== '').join('、')
  }
  return value === undefined || value === null ? '' : String(value)
}

function pickNonEmpty(...values) {
  for (const value of values) {
    const text = scalarText(value)
    if (text.trim() !== '') return text
  }
  return ''
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function normalizeBody(value) {
  if (value === undefined || value === null) return ''
  return String(value).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
}

function countChars(content) {
  return Array.from(content.replace(/\s+/g, '')).length
}

/**
 * Keep a single safe file name component. Directory components are discarded,
 * forbidden characters are removed rather than encoded, and a safe fallback is
 * used when nothing usable remains.
 */
function safeFileNameBase(input, takeLeaf) {
  let raw = String(input ?? '').normalize('NFC')
  if (takeLeaf) raw = raw.split(/[\\/]/).pop() ?? ''
  let base = raw.replace(FILENAME_FORBIDDEN, '').replace(BIDI_CONTROLS, '')
  base = base.replace(/\s+/g, ' ').trim()
  base = base.replace(/^[.\s]+|[.\s]+$/g, '')
  base = base.replace(KNOWN_EXTENSION, '')
  base = base.replace(/[.\s]+$/g, '')
  if (base === '') return ''
  if (WINDOWS_RESERVED.test(base)) base = `_${base}`
  const chars = Array.from(base)
  if (chars.length > 80) {
    base = chars.slice(0, 80).join('').replace(/[.\s]+$/g, '')
  }
  if (base === '') return ''
  if (WINDOWS_RESERVED.test(base)) base = `_${base}`
  return base
}

function resolveFileName(preferred, fallbackTitle, extension) {
  const base = safeFileNameBase(preferred, true)
    || safeFileNameBase(fallbackTitle)
    || '未命名作品'
  return `${base}${extension}`
}

function buildIdentifier(title, author) {
  let first = 0xcbf29ce484222325n
  let second = 0x84222325cbf29ce4n
  for (const ch of `${title}\n${author}`) {
    const code = BigInt(ch.codePointAt(0))
    first = BigInt.asUintN(64, (first ^ code) * 0x100000001b3n)
    second = BigInt.asUintN(64, (second ^ code) * 0x100000001b3n)
  }
  const digits = [
    ...first.toString(16).padStart(16, '0'),
    ...second.toString(16).padStart(16, '0'),
  ]
  // Shape the deterministic 128-bit digest like an RFC 4122 UUID (version 5
  // layout with the RFC variant bits). It is an identifier, not a security token.
  digits[12] = '5'
  digits[16] = ((Number.parseInt(digits[16], 16) & 3) | 8).toString(16)
  const hex = digits.join('')
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function toList(value) {
  if (Array.isArray(value)) return value.flatMap(item => toList(item))
  const text = singleLine(value)
  return text === '' ? [] : [text]
}

function normalizeMetadata(projectData, options) {
  if (
    options.metadata !== undefined
    && (options.metadata === null || typeof options.metadata !== 'object' || Array.isArray(options.metadata))
  ) {
    throw new Error('导出元数据 metadata 格式无效。')
  }
  const meta = options.metadata ?? {}
  const title = singleLine(pickNonEmpty(meta.title, projectData.title))
  if (title === '') throw new Error('作品标题不能为空，无法导出。')
  const author = singleLine(pickNonEmpty(meta.author, meta.creator, meta.authors, projectData.author))
  const intro = normalizeBody(pickNonEmpty(meta.description, meta.intro, projectData.intro))
  const language = singleLine(pickNonEmpty(meta.language, meta.lang, 'zh-CN')) || 'zh-CN'
  const identifier = singleLine(pickNonEmpty(meta.identifier, meta.id)) || buildIdentifier(title, author)
  const modifiedRaw = singleLine(pickNonEmpty(meta.modified))
  const modified = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(modifiedRaw)
    ? modifiedRaw
    : '2000-01-01T00:00:00Z'
  const subjects = [...new Set([...toList(meta.subjects), ...toList(meta.subject)])]
  return {
    title,
    author,
    intro,
    language,
    identifier,
    modified,
    publisher: singleLine(pickNonEmpty(meta.publisher)),
    rights: singleLine(pickNonEmpty(meta.rights)),
    date: singleLine(pickNonEmpty(meta.date)),
    subjects,
  }
}

function chapterId(chapter) {
  return chapter.id === undefined || chapter.id === null ? '' : String(chapter.id)
}

function isFinalizedStatus(status) {
  const value = singleLine(status)
  return FINALIZED_STATUSES.has(value) || FINALIZED_STATUSES.has(value.toLowerCase())
}

function chapterOrder(chapter) {
  if (typeof chapter.order === 'number') return Number.isFinite(chapter.order) ? chapter.order : null
  if (typeof chapter.order === 'string' && chapter.order.trim() !== '') {
    const number = Number(chapter.order)
    return Number.isFinite(number) ? number : null
  }
  return null
}

function compareChapterEntries(a, b) {
  const ao = chapterOrder(a.chapter)
  const bo = chapterOrder(b.chapter)
  if (ao !== null && bo !== null) return (ao - bo) || (a.index - b.index)
  if (ao !== null) return -1
  if (bo !== null) return 1
  return a.index - b.index
}

function selectChapters(rawChapters, scope) {
  const rawScope = scope ?? {}
  if (rawScope === null || typeof rawScope !== 'object' || Array.isArray(rawScope)) {
    throw new Error('导出范围 scope 格式无效。')
  }
  let entries = rawChapters.map((chapter, index) => {
    if (!chapter || typeof chapter !== 'object' || Array.isArray(chapter)) {
      throw new Error(`第 ${index + 1} 个章节数据格式无效。`)
    }
    return { chapter, index }
  })

  if (rawScope.chapterIds !== undefined) {
    if (!Array.isArray(rawScope.chapterIds)) {
      throw new Error('导出范围的 chapterIds 必须是章节 ID 数组。')
    }
    const requestedIds = rawScope.chapterIds.map(id => String(id))
    const requested = new Set(requestedIds)
    const known = new Set(entries.map(entry => chapterId(entry.chapter)).filter(Boolean))
    const missing = [...requested].filter(id => !known.has(id))
    if (missing.length > 0) {
      throw new Error(`导出范围包含不存在的章节：${missing.join('、')}。`)
    }
    entries = entries.filter(entry => requested.has(chapterId(entry.chapter)))
  }

  if (rawScope.volume !== undefined && rawScope.volume !== null) {
    const target = singleLine(rawScope.volume)
    if (target !== '') {
      entries = entries.filter(entry => (
        singleLine(entry.chapter.volume) === target
        || singleLine(entry.chapter.volumeTitle) === target
      ))
    }
  }

  // By default every supplied chapter is eligible, including drafts. Passing
  // includeUnfinalized: false opts into the finalized/accepted status filter.
  if (rawScope.includeUnfinalized === false) {
    entries = entries.filter(entry => isFinalizedStatus(entry.chapter.status))
  }

  if (entries.length === 0) throw new Error('没有符合导出范围的章节。')
  entries.sort(compareChapterEntries)

  return entries.map(({ chapter, index }) => {
    const title = singleLine(chapter.title)
    if (title === '') throw new Error(`第 ${index + 1} 章缺少章节标题，无法导出。`)
    const content = normalizeBody(chapter.content)
    if (content === '') throw new Error(`章节“${title}”没有正文内容，无法导出。`)
    const volumeId = singleLine(chapter.volume)
    const volumeTitle = singleLine(chapter.volumeTitle)
    const volumeLabel = volumeTitle || volumeId
    const volumeKey = volumeId ? `id:${volumeId}` : (volumeLabel ? `title:${volumeLabel}` : '')
    return { title, content, volumeId, volumeTitle, volumeLabel, volumeKey }
  })
}

function groupChapters(chapters) {
  const groups = []
  for (const chapter of chapters) {
    const last = groups.at(-1)
    if (last && last.key === chapter.volumeKey) last.chapters.push(chapter)
    else groups.push({ key: chapter.volumeKey, title: chapter.volumeLabel, chapters: [chapter] })
  }
  return groups
}

function renderTxt(metadata, chapters) {
  const lines = [metadata.title]
  if (metadata.author) lines.push(`作者：${metadata.author}`)
  if (metadata.intro) lines.push('', '简介：', metadata.intro)
  lines.push('')
  for (const group of groupChapters(chapters)) {
    if (group.title) {
      lines.push('='.repeat(60), group.title, '='.repeat(60), '')
    }
    for (const chapter of group.chapters) {
      lines.push(chapter.title, '', chapter.content, '')
    }
  }
  while (lines.at(-1) === '') lines.pop()
  return `\uFEFF${lines.join('\n')}\n`
}

function renderMarkdown(metadata, chapters) {
  const lines = [`# ${metadata.title}`]
  if (metadata.author) lines.push('', `作者：${metadata.author}`)
  if (metadata.intro) lines.push('', metadata.intro)
  for (const group of groupChapters(chapters)) {
    if (group.title) lines.push('', `## ${group.title}`)
    const chapterLevel = group.title ? '###' : '##'
    for (const chapter of group.chapters) {
      lines.push('', `${chapterLevel} ${chapter.title}`, '', chapter.content)
    }
  }
  return `${lines.join('\n')}\n`
}

const XML_ENTITIES = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
})

/**
 * Drop characters that XML 1.0 cannot represent, replace lone surrogates, and
 * escape markup so arbitrary manuscript text stays well-formed.
 */
function cleanXml(value) {
  let out = ''
  for (const ch of String(value ?? '')) {
    const cp = ch.codePointAt(0)
    if (
      cp === 0x9
      || cp === 0xa
      || cp === 0xd
      || (cp >= 0x20 && cp <= 0xd7ff)
      || (cp >= 0xe000 && cp <= 0xfffd)
      || (cp >= 0x10000 && cp <= 0x10ffff)
    ) {
      out += ch
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      out += '\uFFFD'
    }
  }
  return out
}

function escapeXml(value) {
  return cleanXml(value).replace(/[&<>"']/g, ch => XML_ENTITIES[ch])
}

function escapeXmlAttr(value) {
  return escapeXml(String(value ?? '').replace(/[\r\n\t]+/g, ' '))
}

const DOCX_CONTENT_TYPES_XML = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>
`

const DOCX_PACKAGE_RELS_XML = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
`

const DOCX_DOCUMENT_RELS_XML = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>
`

const DOCX_STYLES_XML = `${XML_HEADER}
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>
        <w:sz w:val="24"/>
        <w:szCs w:val="24"/>
        <w:lang w:val="en-US" w:eastAsia="zh-CN"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="360" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:after="160" w:line="360" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>
      <w:sz w:val="24"/>
      <w:szCs w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="240" w:after="240"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:bCs/>
      <w:sz w:val="44"/>
      <w:szCs w:val="44"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:after="240"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:rPr>
      <w:color w:val="595959"/>
      <w:sz w:val="24"/>
      <w:szCs w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="360" w:after="180"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:bCs/>
      <w:color w:val="1F3864"/>
      <w:sz w:val="36"/>
      <w:szCs w:val="36"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="280" w:after="140"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:bCs/>
      <w:color w:val="2F5597"/>
      <w:sz w:val="28"/>
      <w:szCs w:val="28"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:after="120"/>
      <w:ind w:left="420" w:right="420"/>
    </w:pPr>
    <w:rPr>
      <w:i/>
      <w:iCs/>
      <w:color w:val="595959"/>
    </w:rPr>
  </w:style>
</w:styles>
`

function docxParagraph(text, style) {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''
  return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
}

function buildDocxDocumentXml(metadata, chapters) {
  const paragraphs = [docxParagraph(metadata.title, 'Title')]
  if (metadata.author) paragraphs.push(docxParagraph(`作者：${metadata.author}`, 'Subtitle'))
  if (metadata.intro) {
    paragraphs.push(docxParagraph('简介', 'Subtitle'))
    for (const line of metadata.intro.split('\n')) {
      if (line.trim() !== '') paragraphs.push(docxParagraph(line, 'Quote'))
    }
  }
  for (const group of groupChapters(chapters)) {
    if (group.title) paragraphs.push(docxParagraph(group.title, 'Heading1'))
    const chapterStyle = group.title ? 'Heading2' : 'Heading1'
    for (const chapter of group.chapters) {
      paragraphs.push(docxParagraph(chapter.title, chapterStyle))
      for (const line of chapter.content.split('\n')) {
        if (line.trim() !== '') paragraphs.push(docxParagraph(line))
      }
    }
  }
  return `${XML_HEADER}
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>
`
}

function renderDocx(metadata, chapters) {
  const entries = {
    '[Content_Types].xml': strToU8(DOCX_CONTENT_TYPES_XML),
    '_rels/.rels': strToU8(DOCX_PACKAGE_RELS_XML),
    'word/document.xml': strToU8(buildDocxDocumentXml(metadata, chapters)),
    'word/_rels/document.xml.rels': strToU8(DOCX_DOCUMENT_RELS_XML),
    'word/styles.xml': strToU8(DOCX_STYLES_XML),
  }
  return zipSync(entries, { level: 6, mtime: ZIP_MTIME })
}

const EPUB_CONTAINER_XML = `${XML_HEADER}
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`

const EPUB_STYLES_CSS = `body { margin: 5%; line-height: 1.8; font-family: serif; }
h1 { font-size: 1.5em; text-align: center; margin: 1.2em 0; line-height: 1.4; }
p { margin: 0 0 0.8em; white-space: pre-wrap; }
.volume-label { text-align: center; font-size: 1.1em; font-weight: bold; margin: 1em 0 0.5em; white-space: normal; }
.book-intro { margin: 0 0 2em; padding: 0 0 1em; border-bottom: 1px solid #999; }
.book-intro h2 { font-size: 1.2em; margin: 1em 0 0.6em; }
.book-intro p { color: #333; }
`

function xhtmlPage({ title, language, body, cssHref }) {
  return `${XML_HEADER}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXmlAttr(language)}" lang="${escapeXmlAttr(language)}">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(singleLine(title))}</title>
    <link rel="stylesheet" type="text/css" href="${escapeXmlAttr(cssHref)}"/>
  </head>
  <body>
${body}
  </body>
</html>
`
}

function xhtmlParagraphs(text, indent = '') {
  const paragraphs = []
  for (const line of text.split('\n')) {
    if (line.trim() !== '') paragraphs.push(`${indent}<p>${escapeXml(line)}</p>`)
  }
  return paragraphs
}

function renderNavXhtml(metadata, chapters) {
  const items = []
  for (const group of groupChapters(chapters)) {
    if (group.title) {
      items.push(`      <li><span>${escapeXml(group.title)}</span>`)
      items.push('        <ol>')
      for (const chapter of group.chapters) {
        items.push(`          <li><a href="${escapeXmlAttr(chapter.href)}">${escapeXml(chapter.title)}</a></li>`)
      }
      items.push('        </ol>')
      items.push('      </li>')
    } else {
      for (const chapter of group.chapters) {
        items.push(`      <li><a href="${escapeXmlAttr(chapter.href)}">${escapeXml(chapter.title)}</a></li>`)
      }
    }
  }
  const body = [
    '    <nav epub:type="toc" id="toc">',
    '      <h1>目录</h1>',
    '      <ol>',
    ...items,
    '      </ol>',
    '    </nav>',
  ].join('\n')
  return xhtmlPage({ title: '目录', language: metadata.language, body, cssHref: 'styles.css' })
}

function renderChapterXhtml(metadata, chapter, index) {
  const inner = []
  if (index === 0 && metadata.intro) {
    inner.push('    <div class="book-intro">')
    inner.push('      <h2>简介</h2>')
    inner.push(...xhtmlParagraphs(metadata.intro, '      '))
    inner.push('    </div>')
  }
  inner.push('    <section epub:type="chapter">')
  if (chapter.volumeLabel) {
    inner.push(`      <p class="volume-label">${escapeXml(chapter.volumeLabel)}</p>`)
  }
  inner.push(`      <h1>${escapeXml(chapter.title)}</h1>`)
  inner.push(...xhtmlParagraphs(chapter.content, '      '))
  inner.push('    </section>')
  return xhtmlPage({
    title: chapter.title,
    language: metadata.language,
    body: inner.join('\n'),
    cssHref: '../styles.css',
  })
}

function renderContentOpf(metadata, chapters) {
  const metadataLines = [
    `    <dc:identifier id="pub-id">${escapeXml(metadata.identifier)}</dc:identifier>`,
    `    <dc:title>${escapeXml(metadata.title)}</dc:title>`,
    `    <dc:language>${escapeXml(metadata.language)}</dc:language>`,
  ]
  if (metadata.author) metadataLines.push(`    <dc:creator>${escapeXml(metadata.author)}</dc:creator>`)
  if (metadata.intro) metadataLines.push(`    <dc:description>${escapeXml(metadata.intro)}</dc:description>`)
  if (metadata.publisher) metadataLines.push(`    <dc:publisher>${escapeXml(metadata.publisher)}</dc:publisher>`)
  if (metadata.rights) metadataLines.push(`    <dc:rights>${escapeXml(metadata.rights)}</dc:rights>`)
  for (const subject of metadata.subjects) {
    metadataLines.push(`    <dc:subject>${escapeXml(subject)}</dc:subject>`)
  }
  if (metadata.date) metadataLines.push(`    <dc:date>${escapeXml(metadata.date)}</dc:date>`)
  metadataLines.push(`    <meta property="dcterms:modified">${escapeXml(metadata.modified)}</meta>`)

  const manifestLines = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="styles" href="styles.css" media-type="text/css"/>',
  ]
  const spineLines = []
  for (const chapter of chapters) {
    manifestLines.push(`    <item id="${chapter.itemId}" href="${escapeXmlAttr(chapter.href)}" media-type="application/xhtml+xml"/>`)
    spineLines.push(`    <itemref idref="${chapter.itemId}"/>`)
  }
  return `${XML_HEADER}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXmlAttr(metadata.language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metadataLines.join('\n')}
  </metadata>
  <manifest>
${manifestLines.join('\n')}
  </manifest>
  <spine>
${spineLines.join('\n')}
  </spine>
</package>
`
}

function renderEpub(metadata, chapters) {
  const width = Math.max(3, String(chapters.length).length)
  const exportChapters = chapters.map((chapter, index) => {
    const number = String(index + 1).padStart(width, '0')
    return {
      ...chapter,
      itemId: `chapter-${number}`,
      href: `chapters/chapter-${number}.xhtml`,
    }
  })

  const archive = {
    // EPUB requires the mimetype entry to be first and stored uncompressed.
    mimetype: [strToU8(EPUB_MIMETYPE), { level: 0, mtime: ZIP_MTIME }],
    'META-INF/container.xml': strToU8(EPUB_CONTAINER_XML),
    'OEBPS/content.opf': strToU8(renderContentOpf(metadata, exportChapters)),
    'OEBPS/nav.xhtml': strToU8(renderNavXhtml(metadata, exportChapters)),
    'OEBPS/styles.css': strToU8(EPUB_STYLES_CSS),
  }
  exportChapters.forEach((chapter, index) => {
    archive[`OEBPS/${chapter.href}`] = strToU8(renderChapterXhtml(metadata, chapter, index))
  })
  return zipSync(archive, { level: 6, mtime: ZIP_MTIME })
}

/**
 * Export a book to TXT, Markdown, DOCX, or EPUB entirely in memory.
 *
 * - Chapter selection preserves source order; `order` ascending is applied
 *   afterwards, with ties and chapters without a numeric order kept stable.
 * - `scope.includeUnfinalized` defaults to true (all supplied chapters).
 *   Set it to false to keep only finalized/accepted statuses.
 * - `charCount` counts Unicode code points in the exported chapter bodies,
 *   excluding whitespace, headings, and markup.
 *
 * @param {object} projectData
 * @param {object} options
 * @returns {{buffer: Uint8Array, fileName: string, mimeType: string, format: string, chapterCount: number, charCount: number}}
 */
export function exportBook(projectData, options = {}) {
  if (!projectData || typeof projectData !== 'object' || Array.isArray(projectData)) {
    throw new Error('作品数据格式无效，无法导出。')
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('导出选项格式无效。')
  }
  const spec = Object.hasOwn(FORMATS, options.format) ? FORMATS[options.format] : null
  if (!spec) {
    const requested = singleLine(options.format)
    throw new Error(`不支持的导出格式：${requested || '未指定'}。可选格式为 txt、markdown、docx、epub。`)
  }
  if (!Array.isArray(projectData.chapters)) {
    throw new Error('作品缺少有效的章节列表，无法导出。')
  }
  if (projectData.chapters.length === 0) throw new Error('没有可导出的章节。')

  const metadata = normalizeMetadata(projectData, options)
  const chapters = selectChapters(projectData.chapters, options.scope)

  let buffer
  if (options.format === 'txt') buffer = strToU8(renderTxt(metadata, chapters))
  else if (options.format === 'markdown') buffer = strToU8(renderMarkdown(metadata, chapters))
  else if (options.format === 'docx') buffer = renderDocx(metadata, chapters)
  else buffer = renderEpub(metadata, chapters)

  return {
    buffer,
    fileName: resolveFileName(options.fileName, metadata.title, spec.extension),
    mimeType: spec.mimeType,
    format: options.format,
    chapterCount: chapters.length,
    charCount: chapters.reduce((total, chapter) => total + countChars(chapter.content), 0),
  }
}
