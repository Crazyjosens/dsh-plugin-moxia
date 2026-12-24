import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { exportBook } from '../export-core.js'

const utf8 = new TextDecoder('utf-8', { fatal: true })

function sampleBook() {
  return {
    title: '长夜行',
    author: '林川',
    intro: '一场发生在雨夜的故事。',
    chapters: [
      {
        id: 'ch_003',
        title: '第三章 雪落无声',
        volume: 'vol_2',
        volumeTitle: '第二卷 归途',
        order: 3,
        status: '草稿',
        content: '雪落在旧城的屋檐上。\n他推开门，看见远处那盏灯还亮着。',
      },
      {
        id: 'ch_001',
        title: '第一章 雨夜来信',
        volume: 'vol_1',
        volumeTitle: '第一卷 风起',
        order: 1,
        status: '已定稿',
        content: '雨下了一整夜。\n信封上只有一行小字。',
      },
      {
        id: 'ch_002',
        title: '第二章 渡口',
        volume: 'vol_1',
        volumeTitle: '第一卷 风起',
        order: 2,
        status: '已验收',
        content: '渡口的雾还没有散。',
      },
      {
        id: 'ch_004',
        title: '番外 旧事',
        order: 4,
        status: '已定稿',
        content: '旧事重提，物是人非。',
      },
    ],
  }
}

function expectedCharCount(chapters) {
  return chapters.reduce(
    (total, chapter) => total + Array.from(String(chapter.content).replace(/\s+/g, '')).length,
    0,
  )
}

function assertExportError(fn, pattern) {
  assert.throws(fn, error => (
    error instanceof Error
    && /[\u3400-\u9fff]/.test(error.message)
    && pattern.test(error.message)
  ))
}

function decodeXmlEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g,
    (_, hex, decimal, name) => {
      if (hex) return String.fromCodePoint(Number.parseInt(hex, 16))
      if (decimal) return String.fromCodePoint(Number(decimal))
      return named[name]
    },
  )
}

/**
 * A compact well-formedness check for the generated XML/XHTML. It verifies a
 * single root, balanced tags, quoted attributes, and that every ampersand starts
 * a recognized XML entity. (It intentionally does not support DOCTYPE subsets.)
 */
function assertWellFormedXml(xml, label = 'XML') {
  let source = String(xml).replace(/^\uFEFF/, '').trimStart()
  if (source.startsWith('<?xml')) {
    const end = source.indexOf('?>')
    assert.ok(end > 0, `${label}: unterminated XML declaration`)
    source = source.slice(end + 2).trimStart()
  }
  if (/^<!DOCTYPE\b/i.test(source)) {
    const end = source.indexOf('>')
    assert.ok(end > 0, `${label}: unterminated DOCTYPE`)
    const doctype = source.slice(0, end + 1)
    assert.ok(!doctype.includes('['), `${label}: unexpected DOCTYPE subset`)
    source = source.slice(end + 1).trimStart()
  }

  const checkEntities = (text, where) => {
    let cursor = 0
    while (cursor < text.length) {
      const amp = text.indexOf('&', cursor)
      if (amp === -1) return
      const semi = text.indexOf(';', amp + 1)
      assert.ok(semi > amp, `${label}: bare & in ${where}`)
      assert.match(
        text.slice(amp + 1, semi),
        /^(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+)$/,
        `${label}: unknown entity in ${where}`,
      )
      cursor = semi + 1
    }
  }

  const stack = []
  let roots = 0
  let cursor = 0
  while (cursor < source.length) {
    if (source[cursor] !== '<') {
      const next = source.indexOf('<', cursor)
      const text = next === -1 ? source.slice(cursor) : source.slice(cursor, next)
      if (stack.length > 0) {
        checkEntities(text, 'text')
        assert.ok(!text.includes(']]>'), `${label}: unexpected CDATA terminator`)
      } else {
        assert.equal(text.trim(), '', `${label}: text outside the root element`)
      }
      cursor = next === -1 ? source.length : next
      continue
    }
    if (source.startsWith('<!--', cursor)) {
      const end = source.indexOf('-->', cursor + 4)
      assert.ok(end !== -1, `${label}: unterminated comment`)
      cursor = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', cursor)) {
      assert.ok(stack.length > 0, `${label}: CDATA outside the root element`)
      const end = source.indexOf(']]>', cursor + 9)
      assert.ok(end !== -1, `${label}: unterminated CDATA`)
      cursor = end + 3
      continue
    }
    if (source.startsWith('<?', cursor)) {
      const end = source.indexOf('?>', cursor + 2)
      assert.ok(end !== -1, `${label}: unterminated processing instruction`)
      cursor = end + 2
      continue
    }

    let quote = null
    let end = cursor + 1
    for (; end < source.length; end += 1) {
      const ch = source[end]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
    }
    assert.ok(end < source.length, `${label}: unterminated tag`)
    const raw = source.slice(cursor + 1, end).trim()
    cursor = end + 1
    assert.ok(raw !== '', `${label}: empty tag`)
    assert.ok(!raw.startsWith('!'), `${label}: unexpected declaration`)

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      assert.match(name, /^[A-Za-z_][\w:.-]*$/, `${label}: invalid closing tag`)
      const opened = stack.pop()
      assert.equal(opened, name, `${label}: mismatched closing tag </${name}>`)
      continue
    }

    const selfClosing = raw.endsWith('/')
    const content = selfClosing ? raw.slice(0, -1).trimEnd() : raw
    const nameMatch = content.match(/^([A-Za-z_][\w:.-]*)/)
    assert.ok(nameMatch, `${label}: invalid opening tag`)
    const name = nameMatch[1]
    const attributes = content.slice(name.length)
    assert.ok(!attributes.includes('<'), `${label}: unescaped < in attributes`)
    checkEntities(attributes, `attributes of <${name}>`)
    let rest = attributes
    let previousLength = -1
    while (rest.length > 0) {
      if (rest.length === previousLength) assert.fail(`${label}: malformed attributes on <${name}>`)
      previousLength = rest.length
      const attribute = rest.match(/^\s+[A-Za-z_][\w:.-]*\s*=\s*"[^"]*"/)
      assert.ok(attribute, `${label}: malformed attributes on <${name}> near ${rest.slice(0, 32)}`)
      rest = rest.slice(attribute[0].length)
    }
    if (stack.length === 0) {
      roots += 1
      assert.equal(roots, 1, `${label}: multiple root elements`)
    }
    if (!selfClosing) stack.push(name)
  }

  assert.equal(stack.length, 0, `${label}: unclosed tags ${stack.join(', ')}`)
  assert.equal(roots, 1, `${label}: expected exactly one root element`)
}

function inspectFirstZipEntry(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(view.getUint32(0, true), 0x04034b50, 'local file header signature')
  const method = view.getUint16(8, true)
  const compressedSize = view.getUint32(18, true)
  const uncompressedSize = view.getUint32(22, true)
  const nameLength = view.getUint16(26, true)
  const extraLength = view.getUint16(28, true)
  const nameEnd = 30 + nameLength
  const dataStart = nameEnd + extraLength
  const name = utf8.decode(bytes.subarray(30, nameEnd))
  const data = bytes.subarray(dataStart, dataStart + compressedSize)
  return { method, compressedSize, uncompressedSize, extraLength, name, data }
}

function docxParagraphs(documentXml) {
  return [...documentXml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map(match => {
    const inner = match[1]
    const style = inner.match(/<w:pStyle w:val="([^"]+)"\/>/)?.[1] ?? null
    const text = [...inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      .map(part => decodeXmlEntities(part[1]))
      .join('')
    return { style, text }
  })
}

function epubDocumentTitles(epub) {
  const files = unzipSync(epub.buffer)
  const opf = strFromU8(files['OEBPS/content.opf'])
  const items = new Map()
  for (const match of opf.matchAll(/<item\s+([^>]*?)\/>/g)) {
    const attrs = match[1]
    const id = attrs.match(/\bid="([^"]+)"/)?.[1]
    const href = attrs.match(/\bhref="([^"]+)"/)?.[1]
    if (id && href) items.set(id, href)
  }
  const idrefs = [...opf.matchAll(/<itemref\s+idref="([^"]+)"\s*\/>/g)].map(match => match[1])
  return idrefs.map(idref => {
    const href = items.get(idref)
    const xhtml = strFromU8(files[`OEBPS/${href}`])
    return decodeXmlEntities(xhtml.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? '')
  })
}

test('TXT export has UTF-8 BOM, clear title/author/chapter layout, and order sorting', () => {
  const book = sampleBook()
  const result = exportBook(book, { format: 'txt' })
  assert.equal(result.format, 'txt')
  assert.equal(result.mimeType, 'text/plain;charset=utf-8')
  assert.equal(result.fileName, '长夜行.txt')
  assert.equal(result.chapterCount, 4)
  assert.equal(result.charCount, expectedCharCount(book.chapters))
  assert.ok(result.buffer instanceof Uint8Array)
  assert.notEqual(result.buffer.constructor, Buffer)
  assert.deepEqual([...result.buffer.subarray(0, 3)], [0xef, 0xbb, 0xbf])

  const text = utf8.decode(result.buffer)
  assert.ok(text.startsWith('长夜行\n作者：林川\n\n简介：\n一场发生在雨夜的故事。\n\n'))
  assert.ok(text.endsWith('\n'))
  assert.equal(new TextDecoder('utf-8', { ignoreBOM: true }).decode(result.buffer).charCodeAt(0), 0xfeff)
  assert.ok(!text.includes('\uFEFF'))

  const ordered = [
    '第一章 雨夜来信',
    '雨下了一整夜。\n信封上只有一行小字。',
    '第二章 渡口',
    '渡口的雾还没有散。',
    '第三章 雪落无声',
    '雪落在旧城的屋檐上。\n他推开门，看见远处那盏灯还亮着。',
    '番外 旧事',
    '旧事重提，物是人非。',
  ]
  let last = -1
  for (const part of ordered) {
    const index = text.indexOf(part)
    assert.ok(index > last, `TXT should contain in order: ${part}`)
    last = index
  }
  assert.equal(text.indexOf('第一章 雨夜来信') < text.indexOf('第三章 雪落无声'), true)
  assert.ok(text.includes('第一卷 风起'))
  assert.ok(text.includes('第二卷 归途'))
  // Adjacent chapters in the same volume share one volume heading.
  assert.equal(text.split('第一卷 风起').length - 1, 1)
  assert.ok(text.includes(`${'='.repeat(60)}\n第一卷 风起\n${'='.repeat(60)}\n\n`))
  assert.ok(text.includes('\n\n第一章 雨夜来信\n\n雨下了一整夜。'))
})

test('Markdown export uses # title, ## volumes, ### chapters and plain body text', () => {
  const book = sampleBook()
  const result = exportBook(book, { format: 'markdown' })
  assert.equal(result.format, 'markdown')
  assert.equal(result.mimeType, 'text/markdown;charset=utf-8')
  assert.equal(result.fileName, '长夜行.md')
  assert.equal(result.chapterCount, 4)
  assert.equal(result.charCount, expectedCharCount(book.chapters))
  assert.ok(result.buffer instanceof Uint8Array)
  assert.notEqual([...result.buffer.subarray(0, 3)].join(','), [0xef, 0xbb, 0xbf].join(','))

  const text = utf8.decode(result.buffer)
  assert.ok(text.startsWith('# 长夜行\n\n作者：林川\n\n一场发生在雨夜的故事。\n'))
  for (const heading of [
    '## 第一卷 风起',
    '### 第一章 雨夜来信',
    '### 第二章 渡口',
    '## 第二卷 归途',
    '### 第三章 雪落无声',
    '## 番外 旧事',
  ]) {
    assert.ok(text.includes(heading), `missing Markdown heading: ${heading}`)
  }
  const ordered = [
    '# 长夜行',
    '## 第一卷 风起',
    '### 第一章 雨夜来信',
    '雨下了一整夜。\n信封上只有一行小字。',
    '### 第二章 渡口',
    '渡口的雾还没有散。',
    '## 第二卷 归途',
    '### 第三章 雪落无声',
    '他推开门，看见远处那盏灯还亮着。',
    '## 番外 旧事',
    '旧事重提，物是人非。',
  ]
  let last = -1
  for (const part of ordered) {
    const index = text.indexOf(part)
    assert.ok(index > last, `Markdown should contain in order: ${part}`)
    last = index
  }
  assert.equal(text.split('## 第一卷 风起').length - 1, 1)
  assert.match(text, /\n\n### 第一章 雨夜来信\n\n雨下了一整夜。\n/)
  assert.ok(text.endsWith('\n'))
})

test('DOCX export builds a valid OOXML package with styles, paragraphs, and XML escaping', () => {
  const title = '归途 & <远方>'
  const author = '林川 & 伙伴'
  const intro = '简介含 <标记> & 连接'
  const firstTitle = '第一章 <起点> & "引号"'
  const firstContent = '第一段：A & B < C > D。\n"双引号" 与 \'单引号\' & 结束。\n  保留前导空格'
  const secondTitle = '第二章 终章'
  const book = {
    title,
    author,
    intro,
    chapters: [
      {
        id: 'ch_002',
        title: secondTitle,
        order: 2,
        status: '草稿',
        content: '尾段 & 完成。',
      },
      {
        id: 'ch_001',
        title: firstTitle,
        volume: 'vol_1',
        volumeTitle: '第一卷 风起',
        order: 1,
        status: '已定稿',
        content: firstContent,
      },
    ],
  }
  const result = exportBook(book, { format: 'docx' })
  assert.equal(result.format, 'docx')
  assert.equal(result.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(result.fileName, '归途 & 远方.docx')
  assert.equal(result.chapterCount, 2)
  assert.equal(result.charCount, expectedCharCount(book.chapters))
  assert.ok(result.buffer instanceof Uint8Array)
  assert.equal(result.buffer[0], 0x50)
  assert.equal(result.buffer[1], 0x4b)

  const files = unzipSync(result.buffer)
  for (const name of [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/document.xml',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
  ]) {
    assert.ok(files[name] instanceof Uint8Array, `missing DOCX part: ${name}`)
  }
  for (const name of [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/document.xml',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
  ]) {
    assertWellFormedXml(strFromU8(files[name]), name)
  }

  const contentTypes = strFromU8(files['[Content_Types].xml'])
  assert.ok(contentTypes.includes('/word/document.xml'))
  assert.ok(contentTypes.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'))
  assert.ok(contentTypes.includes('wordprocessingml.styles+xml'))
  assert.ok(strFromU8(files['_rels/.rels']).includes('Target="word/document.xml"'))
  assert.ok(strFromU8(files['word/_rels/document.xml.rels']).includes('Target="styles.xml"'))
  const styles = strFromU8(files['word/styles.xml'])
  for (const styleId of ['Normal', 'Title', 'Subtitle', 'Heading1', 'Heading2', 'Quote']) {
    assert.ok(styles.includes(`w:styleId="${styleId}"`), `missing style ${styleId}`)
  }

  const documentXml = strFromU8(files['word/document.xml'])
  assert.ok(documentXml.includes('第一章 &lt;起点&gt; &amp; &quot;引号&quot;'))
  assert.ok(documentXml.includes('第一段：A &amp; B &lt; C &gt; D。'))
  assert.ok(documentXml.includes('&quot;双引号&quot; 与 &apos;单引号&apos; &amp; 结束。'))
  assert.ok(documentXml.includes('尾段 &amp; 完成。'))
  assert.ok(!documentXml.includes('A & B'))
  assert.ok(!documentXml.includes('< C >'))
  assert.ok(!documentXml.includes('<起点>'))
  assert.ok(!documentXml.includes('<标记>'))
  assert.ok(documentXml.includes('<w:t xml:space="preserve">  保留前导空格</w:t>'))

  const paragraphs = docxParagraphs(documentXml)
  assert.deepEqual(
    paragraphs.map(paragraph => paragraph.text),
    [
      title,
      `作者：${author}`,
      '简介',
      intro,
      '第一卷 风起',
      firstTitle,
      '第一段：A & B < C > D。',
      '"双引号" 与 \'单引号\' & 结束。',
      '  保留前导空格',
      secondTitle,
      '尾段 & 完成。',
    ],
  )
  assert.equal(paragraphs[0].style, 'Title')
  assert.equal(paragraphs[1].style, 'Subtitle')
  assert.equal(paragraphs.find(paragraph => paragraph.text === '第一卷 风起').style, 'Heading1')
  const firstHeading = paragraphs.find(paragraph => paragraph.text === firstTitle)
  const secondHeading = paragraphs.find(paragraph => paragraph.text === secondTitle)
  assert.equal(firstHeading.style, 'Heading2')
  assert.equal(secondHeading.style, 'Heading1')
  assert.ok(paragraphs.findIndex(paragraph => paragraph.text === firstTitle) < paragraphs.findIndex(paragraph => paragraph.text === secondTitle))

  // Repeated exports are byte-identical (fixed ZIP timestamps).
  const repeated = exportBook(book, { format: 'docx' })
  assert.deepEqual(result.buffer, repeated.buffer)
})

test('EPUB export is EPUB3: stored mimetype first, container/OPF/nav/chapters, escaping, and clickable TOC', () => {
  const title = '星海 & <归途>'
  const author = '林川 & 伙伴'
  const intro = '简介：A & B < C。'
  const volumeTitle = '第一卷 <风起> & 云涌'
  const firstTitle = '第一章 <启程> & "雨夜"'
  const firstContent = '第一段：A & B < C > D。\n"第二段" 与 \'单引号\'。'
  const secondTitle = '第二章 终章 & 收束'
  const book = {
    title,
    author,
    intro,
    chapters: [
      {
        id: 'ch_002',
        title: secondTitle,
        order: 2,
        status: '草稿',
        content: '终章段落 & 完。',
      },
      {
        id: 'ch_001',
        title: firstTitle,
        volume: 'vol_1',
        volumeTitle,
        order: 1,
        status: '已定稿',
        content: firstContent,
      },
    ],
  }
  const identifier = 'urn:uuid:12345678-1234-4234-8234-123456789abc'
  const metadata = {
    identifier,
    language: 'zh-CN',
    publisher: '示例出版社',
    rights: '版权所有',
    subjects: ['奇幻', '冒险 & 成长'],
    modified: '2026-01-02T03:04:05Z',
  }
  const result = exportBook(book, { format: 'epub', metadata })
  assert.equal(result.format, 'epub')
  assert.equal(result.mimeType, 'application/epub+zip')
  assert.equal(result.fileName, '星海 & 归途.epub')
  assert.equal(result.chapterCount, 2)
  assert.equal(result.charCount, expectedCharCount(book.chapters))
  assert.ok(result.buffer instanceof Uint8Array)

  const firstEntry = inspectFirstZipEntry(result.buffer)
  assert.equal(firstEntry.name, 'mimetype')
  assert.equal(firstEntry.method, 0, 'mimetype must be stored (compression method 0)')
  assert.equal(firstEntry.extraLength, 0)
  assert.equal(firstEntry.compressedSize, 20)
  assert.equal(firstEntry.uncompressedSize, 20)
  assert.equal(utf8.decode(firstEntry.data), 'application/epub+zip')
  assert.equal(firstEntry.data.includes(0x0a), false, 'mimetype must have no trailing newline')

  const files = unzipSync(result.buffer)
  assert.equal(Object.keys(files)[0], 'mimetype')
  assert.equal(strFromU8(files.mimetype), 'application/epub+zip')
  const required = [
    'META-INF/container.xml',
    'OEBPS/content.opf',
    'OEBPS/nav.xhtml',
    'OEBPS/styles.css',
    'OEBPS/chapters/chapter-001.xhtml',
    'OEBPS/chapters/chapter-002.xhtml',
  ]
  for (const name of required) assert.ok(files[name] instanceof Uint8Array, `missing EPUB entry ${name}`)
  const xmlNames = [
    'META-INF/container.xml',
    'OEBPS/content.opf',
    'OEBPS/nav.xhtml',
    'OEBPS/chapters/chapter-001.xhtml',
    'OEBPS/chapters/chapter-002.xhtml',
  ]
  for (const name of xmlNames) assertWellFormedXml(strFromU8(files[name]), name)

  const container = strFromU8(files['META-INF/container.xml'])
  assert.match(container, /<rootfile\s+full-path="OEBPS\/content\.opf"\s+media-type="application\/oebps-package\+xml"\s*\/>/)

  const opf = strFromU8(files['OEBPS/content.opf'])
  assert.match(opf, /<package\b[^>]*\bversion="3\.0"[^>]*\bunique-identifier="pub-id"/)
  assert.ok(opf.includes('<dc:identifier id="pub-id">urn:uuid:12345678-1234-4234-8234-123456789abc</dc:identifier>'))
  assert.ok(opf.includes('<dc:title>星海 &amp; &lt;归途&gt;</dc:title>'))
  assert.ok(opf.includes('<dc:language>zh-CN</dc:language>'))
  assert.ok(opf.includes('<dc:creator>林川 &amp; 伙伴</dc:creator>'))
  assert.ok(opf.includes('<dc:publisher>示例出版社</dc:publisher>'))
  assert.ok(opf.includes('<dc:rights>版权所有</dc:rights>'))
  assert.ok(opf.includes('<dc:subject>冒险 &amp; 成长</dc:subject>'))
  assert.ok(opf.includes('<meta property="dcterms:modified">2026-01-02T03:04:05Z</meta>'))

  const manifest = new Map()
  for (const match of opf.matchAll(/<item\s+([^>]*?)\/>/g)) {
    const attrs = match[1]
    const id = attrs.match(/\bid="([^"]+)"/)?.[1]
    const href = attrs.match(/\bhref="([^"]+)"/)?.[1]
    const mediaType = attrs.match(/\bmedia-type="([^"]+)"/)?.[1]
    const properties = attrs.match(/\bproperties="([^"]+)"/)?.[1] ?? ''
    assert.ok(id && href && mediaType, 'manifest item must have id, href, media-type')
    manifest.set(id, { href, mediaType, properties })
  }
  assert.equal(manifest.get('nav')?.href, 'nav.xhtml')
  assert.equal(manifest.get('nav')?.properties, 'nav')
  assert.equal(manifest.get('nav')?.mediaType, 'application/xhtml+xml')
  for (const item of manifest.values()) {
    assert.ok(files[`OEBPS/${item.href}`] instanceof Uint8Array, `manifest href missing from archive: ${item.href}`)
  }

  const idrefs = [...opf.matchAll(/<itemref\s+idref="([^"]+)"\s*\/>/g)].map(match => match[1])
  assert.deepEqual(idrefs, ['chapter-001', 'chapter-002'])
  assert.deepEqual(
    idrefs.map(idref => manifest.get(idref)?.href),
    ['chapters/chapter-001.xhtml', 'chapters/chapter-002.xhtml'],
  )

  const navHref = manifest.get('nav').href
  const nav = strFromU8(files[`OEBPS/${navHref}`])
  assert.ok(nav.includes('<nav epub:type="toc" id="toc">'))
  assert.ok(nav.includes('xmlns:epub="http://www.idpf.org/2007/ops"'))
  assert.ok(nav.includes('<span>第一卷 &lt;风起&gt; &amp; 云涌</span>'))
  const anchors = [...nav.matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)].map(match => ({
    href: match[1],
    label: decodeXmlEntities(match[2]),
  }))
  assert.deepEqual(anchors, [
    { href: 'chapters/chapter-001.xhtml', label: firstTitle },
    { href: 'chapters/chapter-002.xhtml', label: secondTitle },
  ])
  for (const anchor of anchors) {
    assert.ok(files[`OEBPS/${anchor.href}`] instanceof Uint8Array, `TOC link target missing: ${anchor.href}`)
  }

  const chapter1 = strFromU8(files['OEBPS/chapters/chapter-001.xhtml'])
  assert.ok(chapter1.includes('http://www.w3.org/1999/xhtml'))
  assert.ok(chapter1.includes('xml:lang="zh-CN"'))
  assert.ok(chapter1.includes(`<h1>第一章 &lt;启程&gt; &amp; &quot;雨夜&quot;</h1>`))
  assert.ok(chapter1.includes(`<p class="volume-label">第一卷 &lt;风起&gt; &amp; 云涌</p>`))
  assert.ok(chapter1.includes('<div class="book-intro">'))
  assert.ok(chapter1.includes('<h2>简介</h2>'))
  assert.ok(chapter1.includes('<p>简介：A &amp; B &lt; C。</p>'))
  const chapter1Paragraphs = [...chapter1.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g)]
    .map(match => decodeXmlEntities(match[1]))
  assert.deepEqual(chapter1Paragraphs, [
    intro,
    volumeTitle,
    '第一段：A & B < C > D。',
    '"第二段" 与 \'单引号\'。',
  ])
  assert.ok(chapter1.includes('<p>第一段：A &amp; B &lt; C &gt; D。</p>'))
  assert.ok(chapter1.includes('<p>&quot;第二段&quot; 与 &apos;单引号&apos;。</p>'))
  assert.ok(!chapter1.includes('< C >'))
  assert.ok(!chapter1.includes('A & B'))
  const chapter2 = strFromU8(files['OEBPS/chapters/chapter-002.xhtml'])
  assert.ok(chapter2.includes(`<h1>第二章 终章 &amp; 收束</h1>`))
  assert.ok(chapter2.includes('<p>终章段落 &amp; 完。</p>'))
  assert.ok(chapter2.includes('href="../styles.css"'))

  // Default identifier is a deterministic UUID-shaped URN, and repeated output
  // is byte-identical.
  const defaultResult = exportBook(book, { format: 'epub' })
  const defaultOpf = strFromU8(unzipSync(defaultResult.buffer)['OEBPS/content.opf'])
  const idMatch = defaultOpf.match(/<dc:identifier id="pub-id">([^<]+)<\/dc:identifier>/)
  assert.match(idMatch[1], /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.deepEqual(defaultResult.buffer, exportBook(book, { format: 'epub' }).buffer)
})

test('scope.chapterIds preserves project order, not the order of requested IDs', () => {
  const book = sampleBook()
  for (const format of ['txt', 'markdown', 'docx', 'epub']) {
    const result = exportBook(book, { format, scope: { chapterIds: ['ch_003', 'ch_001'] } })
    assert.equal(result.chapterCount, 2, format)
    assert.equal(result.charCount, expectedCharCount(book.chapters.filter(ch => ['ch_003', 'ch_001'].includes(ch.id))), format)
  }
  const txt = utf8.decode(exportBook(book, {
    format: 'txt',
    scope: { chapterIds: ['ch_003', 'ch_001'] },
  }).buffer)
  assert.ok(txt.indexOf('第一章 雨夜来信') < txt.indexOf('第三章 雪落无声'))
  assert.ok(!txt.includes('第二章 渡口'))
  assert.ok(!txt.includes('番外 旧事'))
  assert.ok(txt.includes('第二卷 归途'))
  assert.deepEqual(epubDocumentTitles(exportBook(book, {
    format: 'epub',
    scope: { chapterIds: ['ch_003', 'ch_001'] },
  })), ['第一章 雨夜来信', '第三章 雪落无声'])
})

test('scope.volume matches volume id or volumeTitle and can be combined with chapterIds', () => {
  const book = sampleBook()
  const byId = exportBook(book, { format: 'txt', scope: { volume: 'vol_1' } })
  assert.equal(byId.chapterCount, 2)
  const byIdText = utf8.decode(byId.buffer)
  assert.ok(byIdText.includes('第一章 雨夜来信'))
  assert.ok(byIdText.includes('第二章 渡口'))
  assert.ok(!byIdText.includes('第三章 雪落无声'))
  assert.ok(!byIdText.includes('番外 旧事'))
  assert.equal(byId.charCount, expectedCharCount(book.chapters.slice(1, 3)))

  const byTitle = exportBook(book, { format: 'markdown', scope: { volume: '第二卷 归途' } })
  assert.equal(byTitle.chapterCount, 1)
  const byTitleText = utf8.decode(byTitle.buffer)
  assert.ok(byTitleText.includes('### 第三章 雪落无声'))
  assert.ok(!byTitleText.includes('第一章 雨夜来信'))

  const combined = exportBook(book, {
    format: 'txt',
    scope: { chapterIds: ['ch_002', 'ch_003', 'ch_004'], volume: 'vol_1', includeUnfinalized: true },
  })
  assert.equal(combined.chapterCount, 1)
  assert.ok(utf8.decode(combined.buffer).includes('第二章 渡口'))

  const finalizedInVolume = exportBook(book, {
    format: 'epub',
    scope: { volume: 'vol_1', includeUnfinalized: false },
  })
  assert.equal(finalizedInVolume.chapterCount, 2)
  assert.deepEqual(epubDocumentTitles(finalizedInVolume), ['第一章 雨夜来信', '第二章 渡口'])

  assertExportError(
    () => exportBook(book, { format: 'txt', scope: { volume: '不存在的卷' } }),
    /没有符合导出范围/,
  )
  assertExportError(
    () => exportBook(book, { format: 'txt', scope: { chapterIds: [] } }),
    /没有符合导出范围/,
  )
})

test('includeUnfinalized defaults to true; false keeps finalized/accepted chapters only', () => {
  const book = sampleBook()
  const all = exportBook(book, { format: 'txt' })
  const explicitAll = exportBook(book, { format: 'txt', scope: { includeUnfinalized: true } })
  assert.equal(all.chapterCount, 4)
  assert.equal(explicitAll.chapterCount, 4)
  assert.deepEqual(all.buffer, explicitAll.buffer)

  for (const format of ['txt', 'markdown', 'docx', 'epub']) {
    const result = exportBook(book, { format, scope: { includeUnfinalized: false } })
    assert.equal(result.chapterCount, 3, format)
    assert.equal(result.charCount, expectedCharCount(book.chapters.filter(ch => ch.id !== 'ch_003')), format)
  }
  const finalizedText = utf8.decode(exportBook(book, {
    format: 'txt',
    scope: { includeUnfinalized: false },
  }).buffer)
  assert.ok(finalizedText.includes('第一章 雨夜来信'))
  assert.ok(finalizedText.includes('第二章 渡口'))
  assert.ok(finalizedText.includes('番外 旧事'))
  assert.ok(!finalizedText.includes('第三章 雪落无声'))
  assert.ok(!finalizedText.includes('第二卷 归途'))

  // Extra finalized synonyms are accepted; drafts and unknown statuses are not.
  const synonyms = {
    title: '状态测试',
    chapters: [
      { id: 'a', title: '甲', status: '已定稿', content: '甲文' },
      { id: 'b', title: '乙', status: '已验收', content: '乙文' },
      { id: 'c', title: '丙', status: 'final', content: '丙文' },
      { id: 'd', title: '丁', status: 'accepted', content: '丁文' },
      { id: 'e', title: '戊', status: '修改中', content: '戊文' },
      { id: 'f', title: '己', status: '待审稿', content: '己文' },
    ],
  }
  const filtered = utf8.decode(exportBook(synonyms, {
    format: 'txt',
    scope: { includeUnfinalized: false },
  }).buffer)
  assert.equal(exportBook(synonyms, { format: 'txt', scope: { includeUnfinalized: false } }).chapterCount, 4)
  for (const present of ['甲文', '乙文', '丙文', '丁文']) assert.ok(filtered.includes(present))
  for (const absent of ['戊文', '己文']) assert.ok(!filtered.includes(absent))
})

test('order sorting is ascending and stable, with unordered chapters kept in input order afterwards', () => {
  const book = {
    title: '排序测试',
    chapters: [
      { id: 'a', title: '甲', order: 10, content: '甲文。' },
      { id: 'b', title: '乙', content: '乙文。' },
      { id: 'c', title: '丙', order: 2, content: '丙文。' },
      { id: 'd', title: '丁', order: 2, content: '丁文。' },
      { id: 'e', title: '戊', order: '3', content: '戊文。' },
      { id: 'f', title: '己', content: '己文。' },
    ],
  }
  const txt = utf8.decode(exportBook(book, { format: 'txt' }).buffer)
  let last = -1
  for (const title of ['丙', '丁', '戊', '甲', '乙', '己']) {
    const index = txt.indexOf(`\n${title}\n`)
    assert.ok(index > last, `wrong order at ${title}`)
    last = index
  }
  assert.deepEqual(
    epubDocumentTitles(exportBook(book, { format: 'epub' })),
    ['丙', '丁', '戊', '甲', '乙', '己'],
  )
  const scoped = utf8.decode(exportBook(book, {
    format: 'txt',
    scope: { chapterIds: ['a', 'd', 'f'] },
  }).buffer)
  // D (order 2) comes before A (order 10), while F (no order) stays last.
  assert.ok(scoped.indexOf('\n丁\n') < scoped.indexOf('\n甲\n'))
  assert.ok(scoped.indexOf('\n甲\n') < scoped.indexOf('\n己\n'))
})

test('file names are safe single components with format extension, and fall back cleanly', () => {
  const book = sampleBook()
  const cases = [
    { format: 'txt', fileName: '../../危险:名字?.epub', expected: '危险名字.txt' },
    { format: 'markdown', fileName: '..\\..\\报告*.txt', expected: '报告.md' },
    { format: 'docx', fileName: 'a/b/书名.DOCX', expected: '书名.docx' },
    { format: 'epub', fileName: 'CON', expected: '_CON.epub' },
    { format: 'txt', fileName: '  .hidden..  ', expected: 'hidden.txt' },
    { format: 'txt', fileName: '///', expected: '长夜行.txt' },
    { format: 'markdown', fileName: '', expected: '长夜行.md' },
    { format: 'epub', fileName: 'report.final', expected: 'report.final.epub' },
    { format: 'docx', fileName: 'c:d*e?f"g<h>i|j.txt', expected: 'cdefghij.docx' },
    { format: 'txt', fileName: '书/名?', expected: '名.txt' },
  ]
  const extensionByFormat = { txt: '.txt', markdown: '.md', docx: '.docx', epub: '.epub' }
  for (const item of cases) {
    const result = exportBook(book, { format: item.format, fileName: item.fileName })
    assert.equal(result.fileName, item.expected, `${item.format}: ${item.fileName}`)
    assert.ok(result.fileName.endsWith(extensionByFormat[item.format]))
    assert.ok(!/[\\/:*?"<>|\u0000-\u001f]/.test(result.fileName), `unsafe file name: ${result.fileName}`)
    assert.equal(result.fileName.includes('/'), false)
    assert.equal(result.fileName.includes('\\'), false)
    assert.notEqual(result.fileName, '.')
    assert.notEqual(result.fileName, '..')
  }

  // The default file name sanitizes unsafe title characters without losing the
  // parts of the title on either side of a slash.
  const unsafeTitle = exportBook({ ...book, title: '我的:书/名?' }, { format: 'txt' })
  assert.equal(unsafeTitle.fileName, '我的书名.txt')
  const slashOnlyTitle = exportBook({ ...book, title: '///' }, { format: 'docx' })
  assert.equal(slashOnlyTitle.fileName, '未命名作品.docx')
  const reservedTitle = exportBook({ ...book, title: 'NUL' }, { format: 'epub' })
  assert.equal(reservedTitle.fileName, '_NUL.epub')
  const longTitle = exportBook({ ...book, title: '长'.repeat(100) }, { format: 'txt' })
  assert.equal(Array.from(longTitle.fileName.replace(/\.txt$/, '')).length, 80)
})

test('invalid input throws clear Chinese Error messages', () => {
  const book = sampleBook()
  assertExportError(() => exportBook(null, { format: 'txt' }), /作品数据/)
  assertExportError(() => exportBook([], { format: 'txt' }), /作品数据/)
  assertExportError(() => exportBook(book, null), /导出选项/)
  assertExportError(() => exportBook(book, { format: 'pdf' }), /不支持的导出格式.*pdf/)
  assertExportError(() => exportBook(book, {}), /不支持的导出格式.*未指定/)
  assertExportError(() => exportBook({ ...book, chapters: 'not-an-array' }, { format: 'txt' }), /章节列表/)
  assertExportError(() => exportBook({ ...book, chapters: [] }, { format: 'txt' }), /没有可导出/)
  assertExportError(() => exportBook({ ...book, title: '   ' }, { format: 'txt' }), /作品标题/)
  assertExportError(() => exportBook(book, { format: 'txt', metadata: 'bad' }), /metadata/)
  assertExportError(() => exportBook(book, { format: 'txt', metadata: [] }), /metadata/)
  assertExportError(() => exportBook(book, { format: 'txt', scope: 'bad' }), /scope/)
  assertExportError(() => exportBook(book, { format: 'txt', scope: { chapterIds: 'ch_001' } }), /chapterIds/)
  assertExportError(
    () => exportBook(book, { format: 'txt', scope: { chapterIds: ['ch_404'] } }),
    /不存在的章节.*ch_404/,
  )
  assertExportError(
    () => exportBook(book, { format: 'txt', scope: { chapterIds: ['ch_001', 'ch_404', 'ch_405'] } }),
    /ch_404、ch_405/,
  )

  const emptyBook = {
    title: '空章测试',
    chapters: [
      { id: 'empty', title: '空白的章节', status: '草稿', content: '  \n\t \r\n  ' },
      { id: 'filled', title: '有内容的章节', status: '已定稿', content: '这里有正文。' },
    ],
  }
  for (const format of ['txt', 'markdown', 'docx', 'epub']) {
    assertExportError(() => exportBook(emptyBook, { format }), /空白的章节.*没有正文内容/)
  }
  assertExportError(
    () => exportBook({ title: '空章测试', chapters: [{ id: 'x', title: '无内容', content: undefined }] }, { format: 'txt' }),
    /没有正文内容/,
  )
  assertExportError(
    () => exportBook({ title: '空章测试', chapters: [{ id: 'x', title: '   ', content: '正文' }] }, { format: 'txt' }),
    /缺少章节标题/,
  )
  assertExportError(
    () => exportBook({ title: '空章测试', chapters: [null] }, { format: 'txt' }),
    /章节数据格式无效/,
  )

  // Chapters outside the selected scope are not validated or exported.
  const partial = exportBook(emptyBook, { format: 'txt', scope: { chapterIds: ['filled'] } })
  assert.equal(partial.chapterCount, 1)
  assert.equal(utf8.decode(partial.buffer).includes('这里有正文。'), true)
  assert.equal(utf8.decode(partial.buffer).includes('空白的章节'), false)
  // The finalized-only filter can empty the result even when a draft has text.
  assertExportError(
    () => exportBook({
      title: '筛选为空',
      chapters: [{ id: 'draft', title: '草稿', status: '草稿', content: '正文' }],
    }, { format: 'txt', scope: { includeUnfinalized: false } }),
    /没有符合导出范围/,
  )
})

test('CRLF is normalized, XML-invalid control characters are removed, and metadata overrides are honored', () => {
  const book = {
    title: '边界测试',
    author: '原署名',
    intro: '\r\n简介第一行\r\n简介第二行\r\n',
    chapters: [
      {
        id: 'ch_001',
        title: '第一章 边界',
        status: '已定稿',
        content: '第一行\r\n第二行\r\n\r\n第三行\u0001\u0008结束。',
      },
    ],
  }
  const txtResult = exportBook(book, { format: 'txt' })
  const txt = utf8.decode(txtResult.buffer)
  assert.ok(!txt.includes('\r'))
  assert.ok(txt.includes('第一行\n第二行\n\n第三行'))
  assert.ok(txt.startsWith('边界测试\n作者：原署名\n\n简介：\n简介第一行\n简介第二行\n\n'))

  const md = utf8.decode(exportBook(book, { format: 'markdown' }).buffer)
  assert.ok(!md.includes('\r'))
  assert.ok(md.includes('第一行\n第二行\n\n第三行'))

  for (const format of ['docx', 'epub']) {
    const result = exportBook(book, { format })
    const files = unzipSync(result.buffer)
    if (format === 'docx') {
      const xml = strFromU8(files['word/document.xml'])
      assertWellFormedXml(xml, 'edge DOCX')
      assert.ok(!xml.includes('\r'))
      assert.ok(!xml.includes('\u0001'))
      assert.ok(!xml.includes('\u0008'))
      assert.ok(docxParagraphs(xml).some(paragraph => paragraph.text === '第三行结束。'))
    } else {
      const chapter = strFromU8(files['OEBPS/chapters/chapter-001.xhtml'])
      assertWellFormedXml(chapter, 'edge EPUB chapter')
      assert.ok(!chapter.includes('\r'))
      assert.ok(!chapter.includes('\u0001'))
      assert.ok(!chapter.includes('\u0008'))
      const texts = [...chapter.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(match => decodeXmlEntities(match[1]))
      assert.deepEqual(texts, ['简介第一行', '简介第二行', '第一行', '第二行', '第三行结束。'])
      const opf = strFromU8(files['OEBPS/content.opf'])
      assertWellFormedXml(opf, 'edge EPUB OPF')
    }
  }

  // metadata overrides title/author/description; charCount counts code points
  // in the body, ignoring whitespace and headings.
  const emojiBook = {
    title: '原书名',
    author: '原作者',
    intro: '原简介',
    chapters: [
      { id: 'a', title: '标题不算字数', content: '天地😀\n 玄黄。' },
    ],
  }
  const overridden = exportBook(emojiBook, {
    format: 'markdown',
    metadata: {
      title: '新书名',
      author: '新作者',
      description: '新简介',
      language: 'zh-Hans',
      identifier: 'urn:uuid:00000000-0000-4000-8000-000000000001',
    },
  })
  const overriddenText = utf8.decode(overridden.buffer)
  assert.ok(overriddenText.startsWith('# 新书名\n\n作者：新作者\n\n新简介\n'))
  assert.ok(!overriddenText.includes('原书名'))
  assert.equal(overridden.fileName, '新书名.md')
  assert.equal(overridden.charCount, Array.from('天地😀玄黄。').length)
  assert.equal(overridden.charCount, 6)

  const metaOpf = strFromU8(unzipSync(exportBook(emojiBook, {
    format: 'epub',
    metadata: {
      title: '新书名',
      author: '新作者',
      language: 'zh-Hans',
      identifier: 'urn:uuid:00000000-0000-4000-8000-000000000001',
    },
  }).buffer)['OEBPS/content.opf'])
  assert.ok(metaOpf.includes('<dc:title>新书名</dc:title>'))
  assert.ok(metaOpf.includes('<dc:language>zh-Hans</dc:language>'))
  assert.ok(metaOpf.includes('<dc:creator>新作者</dc:creator>'))
  assert.ok(metaOpf.includes('urn:uuid:00000000-0000-4000-8000-000000000001'))
  assert.ok(metaOpf.includes('xml:lang="zh-Hans"'))
  assert.ok(!metaOpf.includes('原书名'))
})
