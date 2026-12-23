#!/usr/bin/env node
/**
 * Deterministic chapter segmentation and text statistics for an imported TXT.
 *
 * Usage:
 *   node analyze-text.mjs <workspace> <sourceId>
 *
 * Writes:
 *   .dsh/novel-materials/analysis/<sourceId>/stats.json
 *   .dsh/novel-materials/analysis/<sourceId>/chapters.json
 * so the session AI never has to estimate chapter counts or averages by hand.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readSources, sourcesPath } from './core.js'

function nonSpaceLength(value) {
  return value.replace(/\s+/g, '').length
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

const CN_NUM = '零〇一二三四五六七八九十百千万两\\d'
const VOLUME_RE = new RegExp(`^(正文\\s*)?第[${CN_NUM}]{1,12}卷([\\s　·:：—\\-].*)?$`, 'u')
const CHAPTER_RE = new RegExp(
  `^(正文\\s*)?(第[${CN_NUM}]{1,12}[章回节]([\\s　·:：—\\-][^。！？]{0,45}|[\\s　]{0,3}[^。！？]{0,38})?|楔子|序章|序言|序|引子|番外[^。！？]{0,30}|尾声[^。！？]{0,30}|后记|终章|大结局[^。！？]{0,30})$`,
  'u',
)

function classifyLine(rawLine) {
  const line = rawLine.trim().replace(/^#+\s*/, '').trim()
  if (line === '' || line.length > 60) return null
  if (/[。！？!?]$/.test(line)) return null
  if (VOLUME_RE.test(line)) return { kind: 'volume', title: line }
  if (CHAPTER_RE.test(line)) return { kind: 'chapter', title: line }
  return null
}

function segmentChapters(textValue) {
  const lines = textValue.split('\n')
  const volumes = []
  const chapters = []
  let currentVolume = ''
  let pendingVolumeTitle = ''
  let current = null

  const pushCurrent = endLine => {
    if (current === null) return
    current.lineEnd = endLine
    const body = lines.slice(current.lineStart - 1, endLine).join('\n')
    current.charCount = nonSpaceLength(body)
    chapters.push(current)
    current = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1
    const classified = classifyLine(lines[i])
    if (classified !== null && classified.kind === 'volume') {
      pushCurrent(lineNo - 1)
      currentVolume = classified.title
      pendingVolumeTitle = classified.title
      volumes.push({ title: classified.title, startLine: lineNo, chapterCount: 0 })
      continue
    }
    if (classified !== null && classified.kind === 'chapter') {
      pushCurrent(lineNo - 1)
      current = {
        index: chapters.length + 1,
        title: classified.title,
        volume: currentVolume,
        lineStart: lineNo,
        lineEnd: lineNo,
        charCount: 0,
      }
      continue
    }
    if (current !== null) current.lineEnd = lineNo
  }
  pushCurrent(lines.length)

  // If text has content before the first heading, attach it as 第0段/前置内容.
  const firstChapterStart = chapters.length > 0 ? chapters[0].lineStart : lines.length + 1
  if (firstChapterStart > 1) {
    const prefaceLines = lines.slice(0, firstChapterStart - 1)
    const prefaceChars = nonSpaceLength(prefaceLines.join('\n'))
    if (prefaceChars > 0) {
      chapters.unshift({
        index: 0,
        title: '书名/简介/前置内容',
        volume: '',
        lineStart: 1,
        lineEnd: firstChapterStart - 1,
        charCount: prefaceChars,
      })
      chapters.forEach((item, idx) => { item.index = idx })
    }
  }

  for (const ch of chapters) {
    if (ch.volume) {
      const v = volumes.find(item => item.title === ch.volume)
      if (v) v.chapterCount += 1
    }
  }

  if (chapters.length < 3) {
    // Fallback: split by paragraphs into ~4000 non-space-character blocks on line boundaries.
    const blocks = []
    let buf = []
    let chars = 0
    let startLine = 1
    for (let i = 0; i < lines.length; i += 1) {
      const lineChars = nonSpaceLength(lines[i])
      if (chars > 0 && chars + lineChars > 4000) {
        blocks.push({ lines: buf, startLine, endLine: i, chars })
        buf = []
        chars = 0
        startLine = i + 1
      }
      buf.push(lines[i])
      chars += lineChars
    }
    if (buf.length > 0) blocks.push({ lines: buf, startLine, endLine: lines.length, chars })
    return {
      segmentation: 'fixed-size',
      chapters: blocks.map((b, idx) => ({
        index: idx + 1,
        title: `文本块 ${idx + 1}（约第 ${b.startLine} 行）`,
        volume: '',
        lineStart: b.startLine,
        lineEnd: b.endLine,
        charCount: b.chars,
      })),
      volumes: [],
    }
  }

  return { segmentation: 'headings', chapters, volumes }
}

function computeStats(textValue, segmented) {
  const chapters = segmented.chapters.filter(ch => ch.index > 0)
  const lengths = chapters.map(ch => ch.charCount).sort((a, b) => a - b)
  const totalChars = nonSpaceLength(textValue)
  const nonEmptyLines = textValue.split('\n').filter(line => line.trim() !== '')
  const avgParagraphChars = nonEmptyLines.length > 0
    ? Math.round((nonEmptyLines.reduce((sum, line) => sum + nonSpaceLength(line), 0) / nonEmptyLines.length) * 10) / 10
    : 0

  const sentences = textValue.split(/[。！？!?]+/u).map(s => nonSpaceLength(s)).filter(n => n > 0)
  const avgSentenceChars = sentences.length > 0
    ? Math.round((sentences.reduce((a, b) => a + b, 0) / sentences.length) * 10) / 10
    : 0

  // Dialogue ratio: characters inside Chinese double quotes “...”, plus lines with quotes.
  let quotedChars = 0
  for (const match of textValue.matchAll(/“([^”]{1,500})”/g)) {
    quotedChars += nonSpaceLength(match[1])
  }
  const quoteParagraphs = nonEmptyLines.filter(line => /[“「『"]/u.test(line)).length

  return {
    charCount: textValue.length,
    nonSpaceChars: totalChars,
    lineCount: textValue.split('\n').length,
    paragraphCount: nonEmptyLines.length,
    avgParagraphChars,
    sentenceCount: sentences.length,
    avgSentenceChars: avgSentenceChars,
    dialogueCharRatio: totalChars > 0 ? Math.round((quotedChars / totalChars) * 1000) / 10 : 0,
    dialogueParagraphRatio: nonEmptyLines.length > 0 ? Math.round((quoteParagraphs / nonEmptyLines.length) * 1000) / 10 : 0,
    segmentation: segmented.segmentation,
    chapterCount: chapters.length,
    chapterChars: {
      min: lengths.length > 0 ? lengths[0] : 0,
      p25: percentile(lengths, 0.25),
      median: median(lengths),
      p75: percentile(lengths, 0.75),
      max: lengths.length > 0 ? lengths[lengths.length - 1] : 0,
      average: chapters.length > 0 ? Math.round(totalChars / chapters.length) : 0,
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const workspace = args[0]
  const sourceId = args[1]
  if (!workspace || !sourceId) {
    console.error('Usage: node analyze-text.mjs <workspace> <sourceId>')
    process.exit(2)
  }
  const sources = await readSources(sourcesPath(workspace))
  const source = sources.find(item => item.id === sourceId)
  if (!source) {
    console.error(`Source not found in sources.json: ${sourceId}`)
    process.exit(1)
  }
  const textFile = join(workspace, source.textPath || `.dsh/novel-materials/texts/${sourceId}.txt`)
  const textValue = await readFile(textFile, 'utf8')
  const segmented = segmentChapters(textValue)
  const stats = computeStats(textValue, segmented)
  const outDir = join(workspace, '.dsh', 'novel-materials', 'analysis', sourceId)
  await mkdir(outDir, { recursive: true })
  const payload = {
    sourceId,
    title: source.title || '',
    author: source.author || '',
    textPath: source.textPath,
    generatedAt: new Date().toISOString(),
    stats,
    volumes: segmented.volumes.map(v => ({ title: v.title, chapterCount: v.chapterCount })),
  }
  await writeFile(join(outDir, 'stats.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8')
  await writeFile(
    join(outDir, 'chapters.json'),
    JSON.stringify({ segmentation: stats.segmentation, chapters: segmented.chapters }, null, 2) + '\n',
    'utf8',
  )
  console.log(JSON.stringify({
    ok: true,
    statsPath: `.dsh/novel-materials/analysis/${sourceId}/stats.json`,
    chaptersPath: `.dsh/novel-materials/analysis/${sourceId}/chapters.json`,
    stats,
    volumes: payload.volumes.length,
  }, null, 2))
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exit(1)
})
