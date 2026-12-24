import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic-write.js'

export const MATERIAL_DOC_NAME = '小说素材.md'
export const MATERIAL_DOC_MARKER = '<!-- generated-by: novel-materials -->'

const STATUS_LABELS = { draft: '待整理', ready: '可用', used: '已用' }
const LEVEL_LABELS = { scene: '场景', arc: '卷级套路', book: '全书大纲' }
const LEVEL_ORDER = { book: 0, arc: 1, scene: 2 }
const SOURCE_STATUS_LABELS = {
  pending: '待拆解',
  processing: '拆解中',
  done: '已拆解',
  failed: '失败',
}

function oneLine(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ')
}

function block(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function pushField(lines, label, value) {
  const text = block(value)
  if (text === '') return
  const rows = text.split('\n')
  lines.push(`- **${label}**：${rows[0]}`)
  for (const row of rows.slice(1)) lines.push(`  ${row}`)
}

function formatTime(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return date.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return date.toISOString()
  }
}

function sourceLabel(status) {
  return SOURCE_STATUS_LABELS[status] || status || '待拆解'
}

/**
 * Render a human-readable Markdown companion for the material library.
 * @param {object[]} cards - cards from library.json.
 * @param {object[]} sources - imported TXT records from sources.json.
 * @param {Date} [now] - timestamp shown in the header.
 * @returns {string} Markdown document.
 */
export function renderMaterialDocument(cards, sources, now = new Date()) {
  const cardList = Array.isArray(cards) ? cards : []
  const sourceList = Array.isArray(sources) ? sources : []
  const lines = [
    MATERIAL_DOC_MARKER,
    '',
    '# 小说素材',
    '',
    '> 本文件由「墨匣」自动生成；请勿手工编辑，改动会被覆盖。',
    '> 数据源：`.dsh/novel-materials/library.json`、`.dsh/novel-materials/sources.json`。',
    `> 更新时间：${formatTime(now)}`,
    `> 当前共 ${cardList.length} 张素材卡，${sourceList.length} 个已导入 TXT。`,
    '',
  ]

  if (sourceList.length > 0) {
    lines.push('## 已导入 TXT', '')
    for (const source of sourceList) {
      const title = oneLine(source.title) || oneLine(source.fileName) || '未命名 TXT'
      lines.push(`- **${title}**`)
      if (source.author) lines.push(`  - 作者：${oneLine(source.author)}`)
      if (source.originalPath) lines.push(`  - 原文件：\`${oneLine(source.originalPath)}\``)
      if (source.textPath) lines.push(`  - 文本副本：\`${oneLine(source.textPath)}\``)
      const state = sourceLabel(source.status)
      const count = Number(source.cardCount) > 0 ? ` · 已生成 ${source.cardCount} 张卡` : ''
      lines.push(`  - 状态：${state}${count}`)
      const options = [
        source.generateCards ? '素材卡' : '',
        source.generateSkill ? 'skill' : '',
      ].filter(Boolean).join(' + ')
      if (options) lines.push(`  - 提交时选择：${options}`)
      if (source.skillName) lines.push(`  - Skill：\`${oneLine(source.skillName)}\``)
      if (source.note) lines.push(`  - 备注：${oneLine(source.note)}`)
    }
    lines.push('')
  }

  lines.push('## 素材卡', '')
  if (cardList.length === 0) {
    lines.push('还没有素材卡。导入 TXT 后，AI 拆出的候选卡会出现在这里。', '')
  } else {
    const groups = new Map()
    for (const card of cardList) {
      const key = oneLine(card?.source?.title) || '未分类'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(card)
    }
    for (const [title, group] of groups) {
      lines.push(`### 《${title}》`, '')
        const sortedGroup = group.slice().sort((a, b) =>
          (LEVEL_ORDER[a.level] ?? 2) - (LEVEL_ORDER[b.level] ?? 2))
        sortedGroup.forEach((card, index) => {
          const levelLabel = LEVEL_LABELS[card.level] || '场景'
          lines.push(`#### ${index + 1}. ${oneLine(card.title) || '未命名素材卡'}（${levelLabel}）`, '')
        const meta = [
          `状态：${STATUS_LABELS[card.status] || card.status || '待整理'}`,
          `层级：${levelLabel}`,
          card.type ? `类型：${oneLine(card.type)}` : '',
          `评分：${Number(card.rating) > 0 ? '★'.repeat(Math.min(5, Math.max(1, Math.round(Number(card.rating))))) : '未评分'}`,
          `使用：${Number(card.useCount) > 0 ? Number(card.useCount) + ' 次' : '未用过'}`,
          card.scope ? `适用题材：${oneLine(card.scope)}` : '',
          Array.isArray(card.stage) && card.stage.length > 0
            ? `适用阶段：${card.stage.map(stage => oneLine(stage)).join(' / ')}`
            : '',
          Array.isArray(card.tags) && card.tags.length > 0
            ? `标签：${card.tags.map(tag => `#${oneLine(tag)}`).join(' ')}`
            : '',
        ].filter(Boolean)
        lines.push(`- ${meta.join(' · ')}`)
        const sourceLine = [card?.source?.author, card?.source?.location]
          .filter(Boolean)
          .map(oneLine)
          .join(' · ')
        if (sourceLine) lines.push(`- 来源：${sourceLine}`)
        if (card?.source?.note) lines.push(`- 来源备注：${oneLine(card.source.note)}`)
        pushField(lines, '目标', card?.breakdown?.goal)
        pushField(lines, '阻碍', card?.breakdown?.obstacle)
        pushField(lines, '代价', card?.breakdown?.cost)
        pushField(lines, '信息差', card?.breakdown?.informationGap)
        pushField(lines, '情绪节拍', card?.breakdown?.emotionalBeat)
        pushField(lines, '可借鉴技法', card?.breakdown?.technique)
        pushField(lines, '自己的变体', card?.variation)
        pushField(lines, '短摘句', card?.excerpt)
        lines.push('')
      })
    }
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

/** Strip volatile timestamp line so unchanged bodies don't rewrite the file. */
function withoutTimestamp(markdown) {
  return markdown.replace(/^> 更新时间：.*$/m, '> 更新时间：')
}

export async function writeMaterialDocument(workspacePath, cards, sources) {
  const defaultFile = join(workspacePath, MATERIAL_DOC_NAME)
  let target = defaultFile
  try {
    const existing = await readFile(defaultFile, 'utf8')
    if (!existing.includes(MATERIAL_DOC_MARKER)) {
      target = join(workspacePath, '小说素材_自动生成.md')
    }
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  const content = renderMaterialDocument(cards, sources)
  try {
    const existing = await readFile(target, 'utf8')
    if (withoutTimestamp(existing) === withoutTimestamp(content)) return target
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  await writeFileAtomic(target, content, 'utf8')
  return target
}
