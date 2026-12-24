#!/usr/bin/env node
/**
 * Deterministic chapter segmentation and text statistics for an imported TXT.
 *
 * Usage:
 *   node analyze-text.mjs <workspace> <sourceId> [--manual <chapters.json>] [--ignore-manual]
 *
 * Writes .dsh/novel-materials/analysis/<sourceId>/{stats.json,chapters.json}.
 * Manual chapter tables are stored as chapters.manual.json and always override
 * automatic segmentation. Reading coverage is recorded separately when the
 * analysis task finishes; this script never claims to have read the book.
 */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJsonAtomic } from './atomic-write.js'
import { applyManualChapters, computeStats, segmentChapters } from './analyzer-core.js'
import { readStoreSnapshot } from './transaction-store.js'
import { LibraryError } from './core.js'

function option(args, name) {
  const index = args.indexOf(name)
  if (index < 0) return ''
  const value = args[index + 1]
  return value && !value.startsWith('--') ? value : ''
}

async function main() {
  const args = process.argv.slice(2)
  const workspace = args[0]
  const sourceId = args[1]
  if (!workspace || !sourceId) {
    console.error('Usage: node analyze-text.mjs <workspace> <sourceId> [--manual <chapters.json>] [--ignore-manual]')
    process.exit(2)
  }
  const snapshot = await readStoreSnapshot(workspace)
  const source = snapshot.sources.sources.find(item => item.id === sourceId)
  if (!source) {
    console.error(`Source not found in sources.json: ${sourceId}`)
    process.exit(1)
  }
  if (source.rights && source.rights.confirmed !== true) {
    throw new LibraryError('rights-required', '该来源的使用权确认记录无效，已拒绝分析。')
  }
  if (source.task?.cancelRequested) throw new LibraryError('task-cancelled', '该来源的拆解任务已请求取消，已停止分析。')
  const textFile = join(workspace, source.textPath || `.dsh/novel-materials/texts/${sourceId}.txt`)
  const textValue = await readFile(textFile, 'utf8')
  const outDir = join(workspace, '.dsh', 'novel-materials', 'analysis', sourceId)
  await mkdir(outDir, { recursive: true })
  const manualPath = join(outDir, 'chapters.manual.json')
  const suppliedManual = option(args, '--manual')
  let manual = null
  if (suppliedManual) {
    let parsed
    try {
      parsed = JSON.parse((await readFile(suppliedManual, 'utf8')).replace(/^\uFEFF/, ''))
    } catch (error) {
      throw new LibraryError('invalid-manual', `人工章节表读取失败：${error.message || error}`)
    }
    // Validate before persisting; an invalid edit never replaces a previous
    // working manual correction.
    applyManualChapters(textValue, parsed)
    await writeJsonAtomic(manualPath, parsed)
    manual = parsed
  } else if (!args.includes('--ignore-manual')) {
    try {
      manual = JSON.parse((await readFile(manualPath, 'utf8')).replace(/^\uFEFF/, ''))
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new LibraryError('invalid-manual', `已保存的人工章节表无法读取：${error.message || error}`)
    }
  }
  const segmented = manual ? applyManualChapters(textValue, manual) : segmentChapters(textValue)
  const stats = computeStats(textValue, segmented)
  const now = new Date().toISOString()
  const payload = {
    sourceId,
    title: source.title || '',
    author: source.author || '',
    textPath: source.textPath,
    generatedAt: now,
    stats,
    volumes: segmented.volumes,
  }
  const chaptersDoc = {
    sourceId,
    generatedAt: now,
    segmentation: stats.segmentation,
    confidence: segmented.confidence || 'low',
    warnings: segmented.warnings || [],
    droppedToc: segmented.droppedToc || 0,
    droppedEmpty: segmented.droppedEmpty || 0,
    manualApplied: Boolean(manual),
    chapters: segmented.chapters,
    volumes: segmented.volumes,
  }
  await writeJsonAtomic(join(outDir, 'stats.json'), payload)
  await writeJsonAtomic(join(outDir, 'chapters.json'), chaptersDoc)
  console.log(JSON.stringify({
    ok: true,
    statsPath: `.dsh/novel-materials/analysis/${sourceId}/stats.json`,
    chaptersPath: `.dsh/novel-materials/analysis/${sourceId}/chapters.json`,
    stats,
    volumes: payload.volumes.length,
    confidence: chaptersDoc.confidence,
    warnings: chaptersDoc.warnings,
    manualApplied: Boolean(manual),
  }, null, 2))
}

main().catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exit(1)
})
