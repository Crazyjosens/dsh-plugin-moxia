/**
 * Deterministic Chinese chapter segmentation and objective text statistics.
 * Pure functions only; no filesystem or model calls. Used by analyze-text.mjs
 * and unit tests so reported numbers can be reproduced exactly.
 */

const CN_NUM = '零〇一二三四五六七八九十百千万两\\d'
const VOLUME_RE = new RegExp(
  `^(?:正文\\s*)?(?:第[${CN_NUM}]{1,12}[卷部篇](?:[\\s　：:·—\\-].{0,40})?|卷[${CN_NUM}]{1,12}(?:[\\s　：:·—\\-].{0,40})?|(?:Volume|Vol\\.?)\\s*\\d+(?:[\\s:：.\\-].{0,40})?)$`,
  'iu',
)
const CHAPTER_RE = new RegExp(
  `^(?:正文\\s*)?(?:第[${CN_NUM}]{1,12}[章回节](?:[\\s　：:·—\\-]?[^。！？!?]{0,45})?|楔子|序章|序言|序|引子|前言|番外(?:[\\s　：:·—\\-]?[^。！？!?]{0,30})?|尾声(?:[\\s　：:·—\\-]?[^。！？!?]{0,30})?|后记|终章(?:[\\s　：:·—\\-]?[^。！？!?]{0,30})?|大结局(?:[\\s　：:·—\\-]?[^。！？!?]{0,30})?|Chapter\\s+\\d+(?:[\\s:：.\\-].{0,45})?)$`,
  'iu',
)
const LOW_CONFIDENCE_CHAPTER_RE = /^(?:\d{1,4}[、.．]\s*\S.{0,45})$/

export function nonSpaceLength(value) {
  return value.replace(/\s+/g, '').length
}

function titleKey(value) {
  return String(value || '').replace(/[\s　]+/g, ' ').trim().toLowerCase()
}

export function classifyHeading(rawLine) {
  const line = rawLine.trim().replace(/^#+\s*/, '').replace(/\*\*/g, '').trim()
  if (line === '' || line.length > 60) return null
  if (/[。！？!?；;]$/.test(line)) return null
  if (VOLUME_RE.test(line)) return { kind: 'volume', title: line, confidence: 'high' }
  if (CHAPTER_RE.test(line)) return { kind: 'chapter', title: line, confidence: 'high' }
  if (LOW_CONFIDENCE_CHAPTER_RE.test(line) && !/[，,、]/.test(line)) return { kind: 'chapter', title: line, confidence: 'low' }
  return null
}

function bodyMeasure(lines, headingIndex, nextHeadingIndex) {
  const body = lines.slice(headingIndex + 1, nextHeadingIndex).join('\n')
  return nonSpaceLength(body)
}

/**
 * Segment chapters with TOC/empty-heading filtering and honest confidence.
 * Every returned line number is 1-based and inclusive.
 */
export function segmentChapters(textValue) {
  const lines = textValue.split('\n')
  const candidates = []
  for (let i = 0; i < lines.length; i += 1) {
    const classified = classifyHeading(lines[i])
    if (classified) candidates.push({ ...classified, lineIndex: i, lineStart: i + 1 })
  }
  const chapterCandidates = candidates.filter(item => item.kind === 'chapter')
  if (chapterCandidates.length === 0) return fallbackBlocks(lines)

  // Measure the body that would belong to each chapter candidate if it were
  // kept. Volume headings also terminate the preceding candidate's body.
  for (const [index, candidate] of candidates.entries()) {
    const next = candidates[index + 1]
    const end = next ? next.lineIndex : lines.length
    candidate.bodyChars = bodyMeasure(lines, candidate.lineIndex, end)
  }

  const warnings = []
  let droppedToc = 0
  let droppedEmpty = 0
  const chapterHeadings = candidates.filter(item => item.kind === 'chapter')
  // A heading with no body followed by the same title with real body is almost
  // always a table-of-contents entry. Drop only the empty/listing occurrence.
  const laterWithBody = new Map()
  for (let i = chapterHeadings.length - 1; i >= 0; i -= 1) {
    const item = chapterHeadings[i]
    const key = titleKey(item.title)
    item.hasBody = item.bodyChars > 0
    item.duplicateLaterWithBody = laterWithBody.has(key)
    if (item.hasBody) laterWithBody.set(key, true)
  }
  let consecutiveEmpty = 0
  for (const item of chapterHeadings) {
    if (item.bodyChars > 0) consecutiveEmpty = 0
    else consecutiveEmpty += 1
    if (!item.hasBody && (item.duplicateLaterWithBody || consecutiveEmpty >= 3)) {
      item.drop = true
      droppedToc += 1
    }
  }
  const remainingHeadings = candidates.filter(item => !item.drop)
  for (const item of remainingHeadings) {
    if (item.kind !== 'chapter') continue
    const idx = remainingHeadings.indexOf(item)
    const next = remainingHeadings[idx + 1]
    const body = lines.slice(item.lineIndex + 1, next ? next.lineIndex : lines.length).join('\n')
    item.bodyChars = nonSpaceLength(body)
    item.body = body
    if (item.bodyChars === 0) {
      item.drop = true
      droppedEmpty += 1
    }
  }
  const kept = remainingHeadings.filter(item => !item.drop)
  const chapters = []
  const volumes = []
  let currentVolume = ''
  const volumeByLine = new Map()
  for (const item of kept) {
    if (item.kind === 'volume') {
      currentVolume = item.title
      const volume = {
        id: `v${volumes.length + 1}`,
        index: volumes.length + 1,
        title: item.title,
        startLine: item.lineStart,
        endLine: lines.length,
        chapterCount: 0,
      }
      volumes.push(volume)
      volumeByLine.set(item.lineNo || item.lineStart, volume)
      continue
    }
    const next = kept.find(entry => entry.lineIndex > item.lineIndex)
    const lineEnd = next ? next.lineStart - 1 : lines.length
    const bodyStartLine = item.lineStart + 1
    let normalizedTitle = item.title
    // Support `1、标题` low-confidence headings but mark the limitation.
    if (item.confidence === 'low') warnings.push(`第${item.lineStart}行疑似章节标题（${item.title}），请人工确认。`)
    if (volumes.length > 0) volumes[volumes.length - 1].chapterCount += 1
    const chapter = {
      index: 0,
      title: normalizedTitle,
      volume: currentVolume,
      volumeId: volumes.length > 0 ? volumes[volumes.length - 1].id : '',
      lineStart: item.lineStart,
      bodyStartLine: bodyStartLine <= lineEnd ? bodyStartLine : item.lineStart,
      lineEnd,
      charCount: nonSpaceLength(item.body || ''),
      bodyChars: nonSpaceLength(item.body || ''),
      titleLine: item.lineStart,
      headingConfidence: item.confidence,
    }
    chapters.push(chapter)
  }
  for (let i = 0; i < volumes.length - 1; i += 1) volumes[i].endLine = volumes[i + 1].startLine - 1
  for (const chapter of chapters) {
    if (chapter.bodyStartLine <= chapter.lineEnd) {
      const lineEnd = chapter.lineEnd
      const volume = volumes.find(item => item.startLine <= chapter.lineStart && item.endLine >= chapter.lineStart)
      chapter.volume = volume?.title || ''
      chapter.volumeId = volume?.id || ''
    }
  }
  chapters.forEach((chapter, index) => { chapter.index = index + 1 })
  // Duplicate titles with real bodies are preserved as separate chapters, but
  // reported so the operator can inspect them.
  const seenTitles = new Map()
  for (const chapter of chapters) {
    const key = titleKey(chapter.title)
    if (seenTitles.has(key)) warnings.push(`重复章节标题：${chapter.title}（第${seenTitles.get(key)}章与第${chapter.index}章）；如为误切请人工修正。`)
    else seenTitles.set(key, chapter.index)
  }

  // Content before the first chapter (excluding volume headings) is preface.
  const firstChapter = kept.find(item => item.kind === 'chapter')
  if (firstChapter && firstChapter.lineStart > 1) {
    const volumeLines = new Set(kept.filter(item => item.kind === 'volume').map(item => item.lineStart))
    const prefaceParts = []
    for (let lineNo = 1; lineNo < firstChapter.lineStart; lineNo += 1) {
      if (!volumeLines.has(lineNo)) prefaceParts.push(lines[lineNo - 1])
    }
    const prefaceChars = nonSpaceLength(prefaceParts.join('\n'))
    if (prefaceChars > 0) {
      chapters.unshift({
        index: 0,
        title: '书名/简介/前置内容',
        volume: '',
        volumeId: '',
        lineStart: 1,
        bodyStartLine: 1,
        lineEnd: firstChapter.lineStart - 1,
        charCount: prefaceChars,
        bodyChars: prefaceChars,
        titleLine: 0,
        headingConfidence: 'high',
      })
    }
  }
  if (droppedToc > 0) warnings.push(`已过滤 ${droppedToc} 条疑似目录/空标题。`)
  if (droppedEmpty > 0) warnings.push(`已忽略 ${droppedEmpty} 条没有正文的空标题。`)
  let confidence = 'high'
  if (warnings.length > 0 || chapters.some(ch => ch.index > 0 && ch.headingConfidence === 'low')) confidence = 'medium'
  if (chapters.filter(ch => ch.index > 0).length < 3) {
    confidence = 'low'
    warnings.push('识别到的章节少于 3 章，请预览并人工确认切分。')
  }
  return {
    segmentation: 'headings',
    chapters,
    volumes: volumes.filter(volume => volume.chapterCount > 0 || true),
    confidence,
    warnings,
    droppedToc,
    droppedEmpty,
  }
}

function fallbackBlocks(lines) {
  const blocks = []
  let buf = []
  let chars = 0
  let startLine = 1
  const flush = endLine => {
    if (buf.length === 0) return
    blocks.push({ lines: buf, startLine, endLine, chars })
    buf = []
    chars = 0
  }
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]
    while (nonSpaceLength(line) > 4000) {
      // Extremely long TXT with no newlines: split on Unicode code points so a
      // single 5000-character line cannot produce one giant block.
      if (buf.length > 0) flush(i)
      const chunk = Array.from(line).slice(0, 4000).join('')
      blocks.push({ lines: [chunk], startLine: i + 1, endLine: i + 1, chars: nonSpaceLength(chunk) })
      line = Array.from(line).slice(4000).join('')
      startLine = i + 1
    }
    const lineChars = nonSpaceLength(line)
    if (chars > 0 && chars + lineChars > 4000) {
      flush(i)
      startLine = i + 1
    }
    buf.push(line)
    chars += lineChars
  }
  if (buf.length > 0) flush(lines.length)
  return {
    segmentation: 'fixed-size',
    chapters: blocks.map((block, index) => ({
      index: index + 1,
      title: `文本块 ${index + 1}（约第 ${block.startLine} 行）`,
      volume: '',
      volumeId: '',
      lineStart: block.startLine,
      bodyStartLine: block.startLine,
      lineEnd: block.endLine,
      charCount: block.chars,
      bodyChars: block.chars,
      titleLine: 0,
      headingConfidence: 'low',
    })),
    volumes: [],
    confidence: 'low',
    warnings: ['未识别到章节标题，已按约 4000 个非空白字符回退分块，请人工确认。'],
    droppedToc: 0,
    droppedEmpty: 0,
  }
}

function median(sorted) {
  if (sorted.length === 0) return 0
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid]
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))
  return sorted[index]
}

export function computeStats(textValue, segmented) {
  const chapters = segmented.chapters.filter(ch => ch.index > 0)
  const lengths = chapters.map(ch => ch.charCount).sort((a, b) => a - b)
  const totalChars = nonSpaceLength(textValue)
  const chapterSum = chapters.reduce((sum, ch) => sum + ch.charCount, 0)
  const nonEmptyLines = textValue.split('\n').filter(line => line.trim() !== '')
  const avgParagraphChars = nonEmptyLines.length > 0
    ? Math.round((nonEmptyLines.reduce((sum, line) => sum + nonSpaceLength(line), 0) / nonEmptyLines.length) * 10) / 10
    : 0
  const sentences = textValue.split(/[。！？!?]+/u).map(s => nonSpaceLength(s)).filter(n => n > 0)
  const avgSentenceChars = sentences.length > 0
    ? Math.round((sentences.reduce((a, b) => a + b, 0) / sentences.length) * 10) / 10
    : 0
  let quotedChars = 0
  for (const match of textValue.matchAll(/“([^”]*)”|「([^」]*)」|『([^』]*)』/gu)) {
    quotedChars += nonSpaceLength(match[1] || match[2] || match[3] || '')
  }
  const quoteLines = nonEmptyLines.filter(line => /[“「『"]/u.test(line)).length
  return {
    charCount: textValue.length,
    nonSpaceChars: totalChars,
    lineCount: textValue.split('\n').length,
    paragraphCount: nonEmptyLines.length,
    avgParagraphChars,
    sentenceCount: sentences.length,
    avgSentenceChars,
    dialogueCharRatio: totalChars > 0 ? Math.round((quotedChars / totalChars) * 1000) / 10 : 0,
    dialogueParagraphRatio: nonEmptyLines.length > 0 ? Math.round((quoteLines / nonEmptyLines.length) * 1000) / 10 : 0,
    segmentation: segmented.segmentation,
    confidence: segmented.confidence || 'low',
    chapterCount: chapters.length,
    chapterChars: {
      min: lengths.length > 0 ? lengths[0] : 0,
      p25: percentile(lengths, 0.25),
      median: median(lengths),
      p75: percentile(lengths, 0.75),
      max: lengths.length > 0 ? lengths[lengths.length - 1] : 0,
      average: chapters.length > 0 ? Math.round(chapterSum / chapters.length) : 0,
      sum: chapterSum,
      unit: 'non-space Unicode code units in chapter body, excluding heading lines',
    },
    prefaceChars: segmented.chapters.find(ch => ch.index === 0)?.charCount || 0,
  }
}

/**
 * Validate an operator-edited chapter table and compute its objective stats.
 * Manual chapters use exact inclusive 1-based line ranges.
 */
export function applyManualChapters(textValue, manual) {
  const lines = textValue.split('\n')
  const rawChapters = Array.isArray(manual) ? manual : manual?.chapters
  if (!Array.isArray(rawChapters) || rawChapters.length === 0) throw new Error('人工章节表必须包含非空的 chapters 数组。')
  const result = []
  let previousEnd = 0
  for (const [index, item] of rawChapters.entries()) {
    const start = Number(item?.lineStart)
    const end = Number(item?.lineEnd)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > lines.length) {
      throw new Error(`第 ${index + 1} 条人工章节的行范围无效：${String(item?.lineStart)}–${String(item?.lineEnd)}。`)
    }
    if (start <= previousEnd) throw new Error(`第 ${index + 1} 条人工章节与前一条重叠或未排序。`)
    previousEnd = end
    const title = String(item.title || '').trim()
    if (!title) throw new Error(`第 ${index + 1} 条人工章节缺少标题。`)
    const bodyStart = start + 1 <= end ? start + 1 : start
    // Treat a heading line as the first line; operators may alternatively set
    // titleLine/bodyStartLine explicitly for unusual layouts.
    const effectiveBodyStart = Number.isInteger(item.bodyStartLine) && item.bodyStartLine >= start && item.bodyStartLine <= end
      ? item.bodyStartLine
      : bodyStart
    const body = lines.slice(effectiveBodyStart - 1, end).join('\n')
    result.push({
      index: result.length + 1,
      title,
      volume: String(item.volume || ''),
      volumeId: '',
      lineStart: start,
      bodyStartLine: effectiveBodyStart,
      lineEnd: end,
      charCount: nonSpaceLength(body),
      bodyChars: nonSpaceLength(body),
      titleLine: start,
      headingConfidence: 'manual',
      manual: true,
    })
  }
  const volumes = []
  const volumeMap = new Map()
  for (const chapter of result) {
    if (!chapter.volume) continue
    if (!volumeMap.has(chapter.volume)) {
      const volume = { id: `v${volumes.length + 1}`, index: volumes.length + 1, title: chapter.volume, startLine: chapter.lineStart, endLine: chapter.lineEnd, chapterCount: 0 }
      volumeMap.set(chapter.volume, volume)
      volumes.push(volume)
    }
    volumeMap.get(chapter.volume).chapterCount += 1
    volumeMap.get(chapter.volume).endLine = chapter.lineEnd
    chapter.volumeId = volumeMap.get(chapter.volume).id
  }
  return { segmentation: 'manual', chapters: result, volumes, confidence: 'manual', warnings: [], droppedToc: 0, droppedEmpty: 0 }
}
