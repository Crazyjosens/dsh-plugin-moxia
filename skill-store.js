/**
 * Read-mostly catalog for workspace writing Skills. The default preference
 * Skill (novel-creation-preferences) is never modified, disabled, or replaced.
 * "Enable/disable" is scoped to a project binding in .novel/project.json;
 * enabled extra Skills are injected into writing context only for that work.
 */
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { LibraryError, isRecord } from './core.js'
import { getProject, withProjectRead, withProjectTransaction, PROJECT_META_REL } from './project-store.js'
import { getSection, parseMarkdownSections, parseMarkdownTable } from './project-format.js'
import { recoverTransactionsLocked } from './transaction-store.js'
import { withWorkspaceLock } from './workspace-lock.js'

export const DEFAULT_SKILL = 'novel-creation-preferences'
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,79}$/
// Parsed SKILL.md cache keyed by mtime+size. Source files remain canonical;
// invalidating on the file signature avoids repeated full reads/parsing for
// every chapter while still picking up edits immediately.
const skillMainCache = new Map()

function parseFrontmatter(textValue) {
  const normalized = String(textValue ?? '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) return { data: {}, body: normalized }
  const end = normalized.indexOf('\n---', 4)
  if (end < 0) return { data: {}, body: normalized }
  const data = {}
  for (const line of normalized.slice(4, end).split('\n')) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!match) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      try { value = value.startsWith('"') ? JSON.parse(value) : value.slice(1, -1) } catch { value = value.slice(1, -1) }
    }
    data[match[1]] = value
  }
  return { data, body: normalized.slice(end + 4).replace(/^\n/, '') }
}

async function walkFiles(root, rel = '') {
  const out = []
  let entries
  try { entries = await readdir(join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true }) } catch (error) { if (error?.code !== 'ENOENT') throw error; return out }
  for (const entry of entries) {
    const child = rel ? `${rel}/${entry.name}` : entry.name
    const abs = join(root, ...child.split('/'))
    const info = await lstat(abs)
    if (info.isSymbolicLink()) continue
    if (info.isDirectory()) out.push(...await walkFiles(root, child))
    else if (info.isFile()) out.push({ rel: child, abs })
  }
  return out
}

async function skillNamesOnDisk(workspace) {
  const root = join(workspace, '.dsh', 'skills')
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory() && SKILL_NAME_RE.test(entry.name)).map(entry => entry.name).sort()
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function readSkill(workspace, directoryName) {
  const root = join(workspace, '.dsh', 'skills', directoryName)
  const mainPath = join(root, 'SKILL.md')
  const cacheKey = `${workspace}|${directoryName}`
  let info
  try { info = await lstat(mainPath) } catch (error) { if (error?.code === 'ENOENT') { skillMainCache.delete(cacheKey); return null } throw error }
  let cached = skillMainCache.get(cacheKey)
  if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
    const content = await readFile(mainPath, 'utf8')
    const front = parseFrontmatter(content)
    const parsed = parseMarkdownSections(front.body)
    cached = { mtimeMs: info.mtimeMs, size: info.size, content, front, parsed }
    skillMainCache.set(cacheKey, cached)
  }
  const { content, front, parsed } = cached
  const files = await walkFiles(root)
  const metadata = { ...front.data }
  // For UI compatibility, expose only our own name/content; don't execute skills.
  const extra = []
  for (const file of files) {
    if (file.rel === 'SKILL.md') continue
    try { extra.push({ rel: file.rel, size: (await lstat(file.abs)).size }) } catch {}
  }
  return {
    directory: directoryName,
    name: typeof front.data.name === 'string' && front.data.name !== '' ? front.data.name : directoryName,
    title: parsed.title || front.data.name || directoryName,
    description: typeof front.data.description === 'string' ? front.data.description : '',
    whenToUse: typeof front.data.whenToUse === 'string' ? front.data.whenToUse : '',
    scope: typeof front.data.scope === 'string' ? front.data.scope : '',
    version: createHash('sha1').update(content).digest('hex').slice(0, 12),
    path: `.dsh/skills/${directoryName}`,
    files: files.map(file => file.rel).sort(),
    references: extra,
    content,
    updatedAt: info.mtime.toISOString(),
    metadata,
  }
}

async function readSourcesUnsafe(workspace) {
  try {
    const raw = await readFile(join(workspace, '.dsh', 'novel-materials', 'sources.json'), 'utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return isRecord(parsed) && Array.isArray(parsed.sources) ? parsed.sources : []
  } catch { return [] }
}

async function catalogUnsafe(workspace) {
  const sources = await readSourcesUnsafe(workspace)
  const skills = []
  const duplicateNames = []
  const seen = new Set()
  for (const dir of await skillNamesOnDisk(workspace)) {
    const skill = await readSkill(workspace, dir)
    if (!skill) continue
    if (seen.has(skill.name)) duplicateNames.push(skill.name)
    seen.add(skill.name)
    const generated = sources.find(source => source && source.skillSlug === skill.name && source.generateSkill)
    delete skill.content
    skills.push({
      ...skill,
      lockedDefault: skill.name === DEFAULT_SKILL,
      purpose: skill.description || skill.whenToUse || skill.title,
      applicableGenres: skill.scope || '通用（仅点名或按作品绑定启用）',
      generatedFrom: generated ? { sourceId: generated.id, title: generated.title, processedAt: generated.processedAt || '', skillPath: generated.skillPath || '' } : null,
    })
  }
  return { skills, duplicateNames, defaultSkillPresent: skills.some(skill => skill.name === DEFAULT_SKILL) }
}

async function skillContentUnsafe(workspace, name) {
  if (!SKILL_NAME_RE.test(name)) throw new LibraryError('invalid-skill-name', 'Skill 名称无效。')
  const skill = await readSkill(workspace, name)
  if (!skill) throw new LibraryError('skill-not-found', `找不到 Skill：${name}`)
  return skill
}

function evidenceLines(textValue, regex) {
  const lines = String(textValue).split('\n')
  const matches = []
  for (const [index, line] of lines.entries()) {
    if (regex.test(line)) matches.push({ line: index + 1, text: line.trim().slice(0, 160) })
    if (matches.length >= 3) break
  }
  return matches
}

async function conflictsUnsafe(workspace, names) {
  const conflicts = []
  const catalog = await catalogUnsafe(workspace)
  for (const dup of catalog.duplicateNames) conflicts.push({ severity: 'error', code: 'duplicate-skill-name', skill: dup, message: `工作区中有多个 Skill 使用相同调用名：${dup}`, evidence: [] })
  if (!catalog.defaultSkillPresent) conflicts.push({ severity: 'warning', code: 'default-preference-missing', skill: DEFAULT_SKILL, message: '未找到工作区默认偏好 Skill；系统不会自行创建或修改它。', evidence: [] })
  let defaultText = ''
  try { defaultText = (await skillContentUnsafe(workspace, DEFAULT_SKILL)).content } catch {}
  for (const name of names) {
    if (!name || name === DEFAULT_SKILL) continue
    let skill
    try { skill = await skillContentUnsafe(workspace, name) } catch (error) { conflicts.push({ severity: 'error', code: 'skill-not-found', skill: name, message: error.message, evidence: [] }); continue }
    const text = skill.content
    const override = evidenceLines(text, /(?:替换|覆盖|取代|忽略|替代).{0,30}novel-creation-preferences|novel-creation-preferences.{0,30}(?:无效|不需要|不必)/i)
    if (override.length > 0) conflicts.push({ severity: 'error', code: 'overrides-default-preference', skill: name, message: `《${skill.title}》声称替换或忽略默认偏好；按工作区规则必须暂停并由作者裁决，系统不会自动启用它的覆盖条款。`, evidence: override })
    if (/第一人称/.test(text) && /第三人称/.test(defaultText)) conflicts.push({ severity: 'warning', code: 'pov-conflict', skill: name, message: `《${skill.title}》提到“第一人称”，与默认偏好的第三人称冲突；以用户当次明确选择为准，不自动覆盖。`, evidence: evidenceLines(text, /第一人称/) })
    if (/(多男主|多个男主|双男主)/.test(text) && /只有一个男主/.test(defaultText)) conflicts.push({ severity: 'warning', code: 'lead-structure-conflict', skill: name, message: `《${skill.title}》含多男主相关要求，与默认单男主结构冲突；需作者裁决。`, evidence: evidenceLines(text, /多男主|多个男主|双男主/) })
    if (/(露骨性行为|色情化描写|成人内容)/.test(text) && /不写成人内容/.test(defaultText)) conflicts.push({ severity: 'warning', code: 'content-boundary-conflict', skill: name, message: `《${skill.title}》提到成人/露骨内容，与默认边界冲突；不自动采用。`, evidence: evidenceLines(text, /露骨性行为|色情化描写|成人内容/) })
    const workflowLines = text.split('\n').filter(line => {
      const trimmed = line.trim()
      if (!trimmed || /(不要求|无需|不必|避免|禁止|除非|仅在|只在|仅当|不自动|不默认)/.test(trimmed)) return false
      return /(三稿|3\s*稿|多稿|多智能体|多轮审稿|独立终审|重复审稿|全部审稿)/.test(trimmed) && /(必须|应当|一律|每次|每章|默认|固定|始终|都要)/.test(trimmed)
    }).slice(0, 3)
    if (workflowLines.length > 0) {
      conflicts.push({
        severity: 'warning', code: 'workflow-mode-conflict', skill: name,
        message: `《${skill.title}》包含固定多稿/多智能体/重复审稿要求，与快速模式的默认效率规则不一致；按创作模式统一规则处理，专项 Skill 不得自动把日常章节升级为多角色剧组，具体取舍由作者决定。`,
        evidence: workflowLines.map((line, index) => ({ line: index + 1, text: line.trim().slice(0, 160) })),
      })
    }
  }
  // Pairwise obvious narration/POV conflicts among selected special Skills.
  const selected = []
  for (const name of names) {
    if (!name || name === DEFAULT_SKILL) continue
    try { selected.push(await skillContentUnsafe(workspace, name)) } catch {}
  }
  for (let i = 0; i < selected.length; i += 1) {
    for (let j = i + 1; j < selected.length; j += 1) {
      const a = selected[i]; const b = selected[j]
      if ((/第一人称/.test(a.content) && /第三人称/.test(b.content)) || (/第三人称/.test(a.content) && /第一人称/.test(b.content))) {
        conflicts.push({ severity: 'warning', code: 'skill-pair-pov-conflict', skill: a.name, other: b.name, message: `《${a.title}》与《${b.title}》的叙事人称要求互相冲突，请作者选择或补充优先级。`, evidence: [] })
      }
    }
  }
  return conflicts
}

export async function listSkills(workspace) {
  return withWorkspaceLock(workspace, { purpose: 'list skills' }, async () => {
    await recoverTransactionsLocked(workspace)
    const catalog = await catalogUnsafe(workspace)
    const conflicts = await conflictsUnsafe(workspace, catalog.skills.filter(skill => !skill.lockedDefault).map(skill => skill.name))
    return {
      skills: catalog.skills,
      defaultSkill: DEFAULT_SKILL,
      defaultSkillPresent: catalog.defaultSkillPresent,
      conflicts,
      note: '默认创作偏好始终保留，不能停用或替换；专项 Skill 的启停只作用于当前作品绑定。DSH 对 Skill 的自动发现仍按工作区规则。',
    }
  })
}

export async function getSkillContent(workspace, name) {
  return withWorkspaceLock(workspace, { purpose: 'read skill' }, async () => {
    const skill = await skillContentUnsafe(workspace, name)
    return { ...skill, lockedDefault: skill.name === DEFAULT_SKILL }
  })
}

export async function setProjectSkills(workspace, projectRef, input = {}) {
  if (!Array.isArray(input.skills)) throw new LibraryError('invalid-field', 'skills 必须是名称数组。')
  const names = [...new Set(input.skills.map(name => String(name).trim()).filter(Boolean))]
  if (names.includes(DEFAULT_SKILL)) throw new LibraryError('default-skill-locked', 'novel-creation-preferences 是固定默认偏好，不能作为专项绑定或停用。')
  for (const name of names) if (!SKILL_NAME_RE.test(name)) throw new LibraryError('invalid-skill-name', `Skill 名称无效：${name}`)
  // Read access to the catalog is done inside our own lock via raw files.
  return withProjectTransaction(workspace, projectRef, async session => {
    const available = new Set(await skillNamesOnDisk(workspace))
    for (const name of names) if (!available.has(name)) throw new LibraryError('skill-not-found', `找不到 Skill：${name}`)
    const raw = (await session.read(PROJECT_META_REL)) || '{}'
    const meta = JSON.parse(raw)
    meta.skills = names
    meta.updatedAt = new Date().toISOString()
    await session.write(PROJECT_META_REL, JSON.stringify(meta, null, 2) + '\n')
    const conflicts = await conflictsUnsafe(workspace, names)
    return { skills: names, conflicts }
  }, { kind: 'bind-project-skills' })
}

export async function checkSkillConflicts(workspace, names) {
  return withWorkspaceLock(workspace, { purpose: 'check skill conflicts' }, async () => {
    await recoverTransactionsLocked(workspace)
    return conflictsUnsafe(workspace, Array.isArray(names) ? names : [])
  })
}

/** Default Skill content and only the project-bound special Skills. */
export async function getActiveSkillsForProject(workspace, projectRef) {
  const project = await getProject(workspace, projectRef)
  return withWorkspaceLock(workspace, { purpose: 'read project skills' }, async () => {
    const defaultSkill = await skillContentUnsafe(workspace, DEFAULT_SKILL).catch(() => null)
    const special = []
    for (const name of project.skills || []) {
      if (name === DEFAULT_SKILL) continue
      const skill = await skillContentUnsafe(workspace, name).catch(() => null)
      if (skill) special.push(skill)
    }
    const conflicts = await conflictsUnsafe(workspace, project.skills || [])
    return { projectId: project.id, defaultSkill, specialSkills: special, conflicts, note: '默认偏好始终生效；专项 Skill 仅作者绑定后注入；冲突不自动取舍，按工作区规则交作者裁决。' }
  })
}
