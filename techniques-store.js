/**
 * Human creative-technique knowledge base. One Markdown file per technique in
 * the existing workspace folder 人类的创作技巧/. No model calls and no cloud
 * index; existing human notes in that folder are listed and editable.
 */
import { randomUUID } from 'node:crypto'
import { LibraryError, isRecord } from './core.js'
import {
  getSection,
  parseMarkdownSections,
  renderMarkdownSections,
  setSection,
} from './project-format.js'
import { commitFileChangesLocked, recoverTransactionsLocked } from './transaction-store.js'
import { withWorkspaceLock } from './workspace-lock.js'

export const TECHNIQUES_DIR = '人类的创作技巧'
export const TECHNIQUE_SECTIONS = ['适用场景', '方法步骤', '示例', '不适用与风险', '自己的变式']

function clean(value, max = 30000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-field', '字段必须是字符串。')
  const str = value.replace(/\r\n?/g, '\n').trim()
  if (str.length > max) throw new LibraryError('field-too-long', `内容超过 ${max} 个字符。`)
  return str
}

function parseTechnique(fileName, textValue) {
  const parsed = parseMarkdownSections(textValue || '')
  const id = parsed.meta.id || fileName.replace(/\.md$/i, '')
  const tags = String(parsed.meta.tags || '').split(/[,，]/).map(tag => tag.trim()).filter(Boolean).slice(0, 30)
  const scope = String(parsed.meta.scope || '通用').trim() || '通用'
  const known = new Set(TECHNIQUE_SECTIONS)
  return {
    id,
    title: parsed.title || id,
    tags,
    scope,
    source: parsed.meta.source || '',
    createdAt: parsed.meta.createdAt || '',
    updatedAt: parsed.meta.updatedAt || '',
    sections: TECHNIQUE_SECTIONS.map(title => ({ title, content: getSection(parsed.sections, title) })),
    extraSections: parsed.sections.filter(section => !known.has(section.title)).map(section => ({ ...section })),
    preamble: parsed.preamble || '',
    raw: textValue || '',
    fileName,
  }
}

function renderTechnique(tech) {
  const sections = TECHNIQUE_SECTIONS.map(title => ({ title, content: getSection(tech.sections || [], title) }))
  for (const extra of tech.extraSections || []) sections.push({ title: extra.title, content: extra.content })
  return renderMarkdownSections({
    title: tech.title,
    meta: {
      id: tech.id,
      tags: (tech.tags || []).join(', '),
      scope: tech.scope || '通用',
      source: tech.source || '',
      createdAt: tech.createdAt || new Date().toISOString(),
      updatedAt: tech.updatedAt || new Date().toISOString(),
    },
    preamble: tech.preamble || '',
    sections,
  })
}

async function listFilenames(workspace) {
  const { readdir } = await import('node:fs/promises')
  try {
    const entries = await readdir(`${workspace}/${TECHNIQUES_DIR}`, { withFileTypes: true })
    return entries.filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.md') && entry.name.toLowerCase() !== 'readme.md').map(entry => entry.name)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

export async function listTechniques(workspace, options = {}) {
  return withWorkspaceLock(workspace, { purpose: 'list techniques' }, async () => {
    await recoverTransactionsLocked(workspace)
    const out = []
    for (const fileName of await listFilenames(workspace)) {
      const content = await (await import('node:fs/promises')).readFile(`${workspace}/${TECHNIQUES_DIR}/${fileName}`, 'utf8')
      out.push(parseTechnique(fileName, content))
    }
    const q = String(options.query || '').trim().toLowerCase()
    const scope = options.scope ? String(options.scope) : ''
    return out
      .filter(item => !scope || scope === '通用' || item.scope === scope || item.scope === '通用')
      .filter(item => {
        if (!q) return true
        const haystack = [item.title, item.tags.join(' '), item.scope, item.source, ...item.sections.map(section => section.content)].join('\n').toLowerCase()
        return q.split(/\s+/).every(term => haystack.includes(term))
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.title.localeCompare(b.title, 'zh-CN'))
  })
}

export async function getTechnique(workspace, id) {
  const techniques = await listTechniques(workspace)
  const found = techniques.find(item => item.id === id || item.fileName === `${id}.md`)
  if (!found) throw new LibraryError('not-found', '找不到这条创作技巧。')
  return found
}

export async function saveTechnique(workspace, input = {}) {
  return withWorkspaceLock(workspace, { purpose: 'save technique' }, async lock => {
    await recoverTransactionsLocked(workspace)
    if (input.id !== undefined && input.id !== '' && !/^[A-Za-z0-9_-]{1,80}$/.test(String(input.id))) {
      throw new LibraryError('invalid-id', '创作技巧 ID 只能包含字母、数字、下划线和连字符。')
    }
    const id = input.id ? String(input.id) : `tech_${randomUUID().slice(0, 8)}`
    const fileName = `${id}.md`
    let existing = null
    try { existing = parseTechnique(fileName, await (await import('node:fs/promises')).readFile(`${workspace}/${TECHNIQUES_DIR}/${fileName}`, 'utf8')) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    const tech = existing || { id, title: '', tags: [], scope: '通用', source: '', sections: TECHNIQUE_SECTIONS.map(title => ({ title, content: '' })), extraSections: [], createdAt: new Date().toISOString() }
    if (input.title !== undefined) tech.title = clean(input.title, 200)
    if (!tech.title) throw new LibraryError('invalid-field', '技巧标题不能为空。')
    if (input.tags !== undefined) {
      if (Array.isArray(input.tags)) tech.tags = input.tags.map(tag => clean(String(tag), 40)).filter(Boolean).slice(0, 30)
      else if (typeof input.tags === 'string') tech.tags = input.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean).slice(0, 30)
      else throw new LibraryError('invalid-field', 'tags 必须是数组或逗号分隔字符串。')
    }
    if (input.scope !== undefined) tech.scope = clean(input.scope, 40) || '通用'
    if (input.source !== undefined) tech.source = clean(input.source, 300)
    if (input.sections !== undefined) {
      if (!isRecord(input.sections)) throw new LibraryError('invalid-field', 'sections 必须是对象。')
      for (const [title, content] of Object.entries(input.sections)) {
        if (!TECHNIQUE_SECTIONS.includes(title)) throw new LibraryError('invalid-field', `未知技巧章节：${title}`)
        setSection(tech.sections, title, clean(content, 30000))
      }
    }
    if (input.extraSections !== undefined) {
      if (!Array.isArray(input.extraSections)) throw new LibraryError('invalid-field', 'extraSections 必须是数组。')
      tech.extraSections = input.extraSections.map(section => ({ title: clean(section.title, 120), content: clean(section.content, 30000) })).filter(section => section.title)
    }
    tech.updatedAt = new Date().toISOString()
    const changes = [{ path: `${TECHNIQUES_DIR}/${fileName}`, data: renderTechnique(tech), kind: 'technique' }]
    if (!existing) {
      // Create a small README only when the knowledge base is first populated.
      const readmeAbs = `${workspace}/${TECHNIQUES_DIR}/README.md`
      let hasReadme = true
      try { await (await import('node:fs/promises')).stat(readmeAbs) } catch { hasReadme = false }
      if (!hasReadme) {
        changes.push({ path: `${TECHNIQUES_DIR}/README.md`, kind: 'technique-readme', data: '# 人类的创作技巧\n\n本文件夹是作品创作的人类经验知识库：一个技巧一个 Markdown 文件。\n可直接在右侧栏「作品工作台 → 技巧库」维护，也可用文本编辑器编辑。\n\n每个技巧包含：适用场景、方法步骤、示例、不适用与风险、自己的变式。\n' })
      }
    }
    await commitFileChangesLocked(workspace, changes, { kind: 'save-technique', lock })
    return parseTechnique(fileName, renderTechnique(tech))
  })
}

export async function deleteTechnique(workspace, id) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id))) throw new LibraryError('invalid-id', '创作技巧 ID 无效。')
  return withWorkspaceLock(workspace, { purpose: 'delete technique' }, async lock => {
    await recoverTransactionsLocked(workspace)
    const { readFile, stat } = await import('node:fs/promises')
    const rel = `${TECHNIQUES_DIR}/${id}.md`
    let content
    try { content = await readFile(`${workspace}/${rel}`, 'utf8') } catch (error) { if (error?.code === 'ENOENT') throw new LibraryError('not-found', '找不到这条创作技巧。'); throw error }
    const trashRel = `${TECHNIQUES_DIR}/.trash/${new Date().toISOString().replace(/[:.]/g, '-')}-${id}.md`
    await commitFileChangesLocked(workspace, [
      { path: trashRel, data: content, kind: 'technique-trash' },
      { path: rel, delete: true, kind: 'technique-delete' },
    ], { kind: 'delete-technique', lock })
    return { id, trashedTo: trashRel }
  })
}
