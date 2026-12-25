/**
 * P4-1 Four-level planning (卷 → 弧 → 场景 → 章纲) and downstream impact counts.
 *
 * Generation is candidate-only: files live under `.novel/volume-plans/` and are
 * never applied to `03_outline/` or `04_state/` by this module. Impact counts
 * report both package sizes (arcs/scenes/chapters) and affected existing
 * character-state and foreshadowing rows before a volume start package is
 * confirmed by the author.
 */
import { createHash, randomUUID } from 'node:crypto'
import { LibraryError, isRecord } from './core.js'
import { ensureCsvColumns, parseMarkdownTable } from './project-format.js'
import {
  CHARACTER_STATE_HEADERS,
  FORESHADOW_HEADERS,
  PROGRESS_HEADERS,
  SCENE_HEADERS,
  listCharacters,
  withProjectRead,
  withProjectTransaction,
} from './project-store.js'

const ARC_ID_RE = /^[A-Za-z0-9_-]{1,60}$/
const VOLUME_ID_RE = /^vol_\d+$/
const VOLUME_TEXT_FIELDS = [
  ['goal', '本卷目标'],
  ['conflictEscalation', '阻力升级'],
  ['turningPoints', '关键转折'],
  ['newForeshadowing', '新伏笔'],
  ['emotionalCurve', '情绪曲线'],
  ['volumeEnd', '卷末钩子'],
  ['notes', '备注'],
]
const CHAPTER_TEXT_FIELDS = [
  ['goal', '章节目标'],
  ['pov', '主视角人物'],
  ['conflict', '核心冲突'],
  ['plot', '情节推进'],
  ['relationshipChange', '人物关系变化'],
  ['emotionalBeat', '情绪节拍'],
  ['informationReveal', '信息揭露'],
  ['foreshadowing', '伏笔安排'],
  ['hook', '章末钩子'],
  ['relatedCards', '关联素材'],
]

function clean(value, max = 30000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('invalid-volume-plan', '规划文本字段必须是字符串。')
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function chapterNumber(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  const match = String(value ?? '').match(/(\d+)/)
  return match ? Number(match[1]) : 0
}

function normalizeChapterId(value) {
  const n = chapterNumber(value)
  return n >= 1 ? `ch_${String(n).padStart(3, '0')}` : ''
}

function textField(source, key, title, max = 30000) {
  return clean(source?.[key] !== undefined ? source[key] : source?.[title], max)
}

function namesFromText(value) {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  return String(value ?? '').split(/[,，、/;；\s]+/).map(item => item.trim()).filter(Boolean)
}

/**
 * Validate and normalize a 卷 → 弧 → 场景 → 章纲 candidate package. Pure.
 */
export function normalizeVolumePlanPackage(input = {}) {
  if (!isRecord(input)) throw new LibraryError('invalid-volume-plan', '四层规划候选必须是对象。')
  const raw = isRecord(input.plan) ? input.plan : (isRecord(input.package) ? input.package : input)
  const rawVolume = isRecord(raw.volume) ? raw.volume : raw
  const volumeId = String(rawVolume.id || raw.volumeId || '').trim()
  if (!VOLUME_ID_RE.test(volumeId)) throw new LibraryError('invalid-volume-plan', '卷 ID 必须是 vol_01 格式。')

  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : []
  if (rawChapters.length === 0) throw new LibraryError('invalid-volume-plan', '四层规划至少需要一章章纲（chapters）。')
  const chapterIdsSeen = new Set()
  const chapters = rawChapters.map((item, index) => {
    if (!isRecord(item)) throw new LibraryError('invalid-volume-plan', `第 ${index + 1} 条章纲必须是对象。`)
    const id = normalizeChapterId(item.id || item.chapter || item.number)
    if (!id) throw new LibraryError('invalid-volume-plan', `章纲缺少有效章节号：${JSON.stringify(item.id ?? item.chapter)}`)
    if (chapterIdsSeen.has(id)) throw new LibraryError('invalid-volume-plan', `章纲 ID 重复：${id}`)
    chapterIdsSeen.add(id)
    const chapter = {
      id,
      volumeId,
      arcId: String(item.arcId || item.arc || '').trim(),
      title: clean(item.title || `第${chapterNumber(id)}章`, 200),
      planned_words: Math.max(0, Math.floor(Number(item.planned_words ?? item.plannedWords) || 0)),
    }
    for (const [key, title] of CHAPTER_TEXT_FIELDS) chapter[key] = textField(item, key, title)
    return chapter
  })
  chapters.sort((a, b) => chapterNumber(a.id) - chapterNumber(b.id))

  const chapterNums = chapters.map(ch => chapterNumber(ch.id))
  const startChapter = Math.max(1, Math.floor(Number(rawVolume.start_chapter ?? rawVolume.startChapter) || Math.min(...chapterNums)))
  const endChapter = Math.floor(Number(rawVolume.end_chapter ?? rawVolume.endChapter) || Math.max(...chapterNums))
  if (endChapter < startChapter) throw new LibraryError('invalid-volume-plan', '卷章区间无效：endChapter 不能小于 startChapter。')
  for (const num of chapterNums) {
    if (num < startChapter || num > endChapter) throw new LibraryError('invalid-volume-plan', `章纲 ch_${num} 超出本卷章区间 ${startChapter}-${endChapter}。`)
  }

  // Arc layer: explicit arcs, derived from chapter arcIds, or a single default arc.
  const rawArcs = Array.isArray(raw.arcs) && raw.arcs.length > 0 ? raw.arcs : null
  const arcIdsSeen = new Set()
  let arcs = []
  if (rawArcs) {
    arcs = rawArcs.map((item, index) => {
      if (!isRecord(item)) throw new LibraryError('invalid-volume-plan', `第 ${index + 1} 个弧必须是对象。`)
      const id = item.id !== undefined && item.id !== '' ? String(item.id).trim() : `arc_${String(index + 1).padStart(2, '0')}`
      if (!ARC_ID_RE.test(id) || arcIdsSeen.has(id)) throw new LibraryError('invalid-volume-plan', `弧 ID 无效或重复：${id}`)
      arcIdsSeen.add(id)
      return {
        id,
        volumeId,
        title: clean(item.title || id, 200),
        goal: clean(item.goal, 20000),
        summary: clean(item.summary ?? item.synopsis, 30000),
        startChapter: Math.max(0, Math.floor(Number(item.startChapter ?? item.start_chapter) || 0)),
        endChapter: Math.max(0, Math.floor(Number(item.endChapter ?? item.end_chapter) || 0)),
        chapterIds: [],
      }
    })
  } else {
    const derived = new Map()
    for (let i = 0; i < chapters.length; i += 1) {
      const chapter = chapters[i]
      chapter.arcId = chapter.arcId || 'arc_01'
      if (!ARC_ID_RE.test(chapter.arcId)) throw new LibraryError('invalid-volume-plan', `弧 ID 只能包含字母、数字、下划线或连字符：${chapter.arcId}`)
      if (!derived.has(chapter.arcId)) derived.set(chapter.arcId, clean(rawChapters[i]?.arcTitle, 200) || `弧${derived.size + 1}`)
    }
    for (const [arcId, title] of derived.entries()) {
      if (!ARC_ID_RE.test(arcId) || arcIdsSeen.has(arcId)) throw new LibraryError('invalid-volume-plan', `推导出的弧 ID 无效：${arcId}`)
      arcIdsSeen.add(arcId)
      arcs.push({ id: arcId, volumeId, title, goal: '', summary: '', startChapter: 0, endChapter: 0, chapterIds: [] })
    }
    arcs.sort((a, b) => a.id.localeCompare(b.id))
  }

  const arcMap = new Map(arcs.map(arc => [arc.id, arc]))
  for (const chapter of chapters) {
    if (!chapter.arcId) {
      const matching = arcs.filter(arc => arc.startChapter > 0 && arc.endChapter >= arc.startChapter
        && chapterNumber(chapter.id) >= arc.startChapter && chapterNumber(chapter.id) <= arc.endChapter)
      if (matching.length === 1) chapter.arcId = matching[0].id
      else if (arcs.length === 1) chapter.arcId = arcs[0].id
    }
    if (!chapter.arcId || !arcMap.has(chapter.arcId)) {
      throw new LibraryError('invalid-volume-plan', `章纲 ${chapter.id} 未关联到本规划中的有效弧（arcId=${chapter.arcId || '空'}）。`)
    }
    arcMap.get(chapter.arcId).chapterIds.push(chapter.id)
  }
  for (const arc of arcs) {
    arc.chapterIds.sort()
    const nums = arc.chapterIds.map(chapterNumber)
    if (nums.length > 0) {
      if (arc.startChapter === 0) arc.startChapter = Math.min(...nums)
      if (arc.endChapter === 0) arc.endChapter = Math.max(...nums)
      if (arc.endChapter < arc.startChapter) throw new LibraryError('invalid-volume-plan', `弧 ${arc.id} 章区间无效。`)
    }
  }

  // Scene layer: top-level scenes and/or chapter.scenes arrays.
  const flatScenes = []
  if (Array.isArray(raw.scenes)) flatScenes.push(...raw.scenes.map(item => ({ item, parentChapter: '' })))
  for (const item of rawChapters) {
    if (isRecord(item) && Array.isArray(item.scenes)) {
      for (const scene of item.scenes) flatScenes.push({ item: scene, parentChapter: normalizeChapterId(item.id || item.chapter || item.number) })
    }
  }
  const chapterById = new Map(chapters.map(ch => [ch.id, ch]))
  const sceneIdsSeen = new Set()
  const orderByChapter = new Map()
  const scenes = flatScenes.map(({ item, parentChapter }, index) => {
    if (!isRecord(item)) throw new LibraryError('invalid-volume-plan', `第 ${index + 1} 个场景必须是对象。`)
    const chapterId = normalizeChapterId(item.chapter || item.chapterId || parentChapter)
    const chapter = chapterById.get(chapterId)
    if (!chapter) throw new LibraryError('invalid-volume-plan', `场景关联的章节不存在于本卷规划中：${chapterId || String(item.chapter)}`)
    const id = item.id !== undefined && item.id !== '' ? String(item.id).trim() : `scene_${String(index + 1).padStart(3, '0')}`
    if (!ARC_ID_RE.test(id) || sceneIdsSeen.has(id)) throw new LibraryError('invalid-volume-plan', `场景 ID 无效或重复：${id}`)
    sceneIdsSeen.add(id)
    const arcId = String(item.arcId || chapter.arcId).trim()
    if (arcId !== chapter.arcId) throw new LibraryError('invalid-volume-plan', `场景 ${id} 的 arcId 与所属章纲 ${chapterId} 不一致。`)
    const nextOrder = (orderByChapter.get(chapterId) || 0) + 1
    orderByChapter.set(chapterId, nextOrder)
    const characters = Array.isArray(item.characters) || Array.isArray(item['人物'])
      ? (item.characters || item['人物']).map(String).join('、')
      : clean(item.characters ?? item['人物'], 2000)
    return {
      id,
      chapter: chapterId,
      arcId,
      order: Math.max(1, Math.floor(Number(item.order ?? item['顺序']) || nextOrder)),
      title: clean(item.title ?? item['标题'], 200),
      location: clean(item.location ?? item['地点'], 500),
      characters,
      goal: clean(item.goal ?? item['目标'], 5000),
      conflict: clean(item.conflict ?? item['冲突'], 5000),
      turn: clean(item.turn ?? item['转折'], 5000),
      notes: clean(item.notes ?? item['备注'], 5000),
    }
  })

  const volume = {
    id: volumeId,
    title: clean(rawVolume.title || volumeId, 200),
    start_chapter: startChapter,
    end_chapter: endChapter,
  }
  for (const [key, title] of VOLUME_TEXT_FIELDS) volume[key] = textField(rawVolume, key, title)

  return {
    formatVersion: 1,
    levels: ['volume', 'arc', 'scene', 'chapter'],
    volume,
    arcs,
    scenes,
    chapters,
    characterIds: Array.isArray(raw.characterIds) ? [...new Set(raw.characterIds.map(String).map(s => s.trim()).filter(Boolean))] : [],
  }
}

/** Build nested 卷 → 弧 → 章纲（含场景） tree for review. Pure. */
export function buildVolumePlanTree(plan) {
  const pkg = plan?.volume ? plan : normalizeVolumePlanPackage(plan)
  return {
    ...pkg.volume,
    levels: pkg.levels,
    arcs: pkg.arcs.map(arc => ({
      ...arc,
      chapters: pkg.chapters.filter(ch => ch.arcId === arc.id).map(ch => ({
        ...ch,
        scenes: pkg.scenes.filter(scene => scene.chapter === ch.id).sort((a, b) => a.order - b.order),
      })),
    })),
  }
}

function corpusForPlan(pkg) {
  const parts = []
  const v = pkg.volume
  for (const key of Object.keys(v)) if (typeof v[key] === 'string') parts.push(v[key])
  for (const arc of pkg.arcs) parts.push(arc.title, arc.goal, arc.summary)
  for (const ch of pkg.chapters) for (const key of ['title', 'pov', 'goal', 'conflict', 'plot', 'relationshipChange', 'emotionalBeat', 'informationReveal', 'foreshadowing']) parts.push(ch[key])
  for (const scene of pkg.scenes) parts.push(scene.title, scene.location, scene.characters, scene.goal, scene.conflict, scene.turn, scene.notes)
  return parts.filter(Boolean).join('\n')
}

function aliasesOf(character) {
  const raw = character.fields?.aliases || ''
  return [...new Set([character.name, ...namesFromText(raw)].filter(name => name && String(name).trim() !== ''))].map(String)
}

/**
 * Compute downstream impact statistics. Pure.
 * `current`: { volumes, chapters, scenes, progressRows, draftChapterIds,
 *              characters, characterStates, foreshadowing }.
 * `counts.characterStates` and `counts.foreshadowing` count affected existing
 * state/foreshadow rows (foreshadow rows with 状态=已废弃 are excluded).
 */
export function computeVolumeDownstreamImpact(current = {}, planInput) {
  const pkg = planInput?.volume && planInput?.levels ? planInput : normalizeVolumePlanPackage(planInput)
  const volumes = Array.isArray(current.volumes) ? current.volumes : []
  const outlineChapters = Array.isArray(current.chapters) ? current.chapters : []
  const existingScenes = Array.isArray(current.scenes) ? current.scenes : []
  const progressRows = Array.isArray(current.progressRows) ? current.progressRows : []
  const draftIds = new Set(Array.isArray(current.draftChapterIds) ? current.draftChapterIds : [])
  const characters = Array.isArray(current.characters) ? current.characters : []
  const characterStates = Array.isArray(current.characterStates) ? current.characterStates : []
  const foreshadowing = Array.isArray(current.foreshadowing) ? current.foreshadowing : []

  const pkgChapterIds = new Set(pkg.chapters.map(ch => ch.id))
  const pkgChapterNums = new Set(pkg.chapters.map(ch => chapterNumber(ch.id)))
  const outlineIds = new Set(outlineChapters.map(ch => ch.id))
  const progressById = new Map(progressRows.map(row => [row.id, row]))
  let newChapters = 0
  let existingChapters = 0
  let writtenChapters = 0
  for (const ch of pkg.chapters) {
    const row = progressById.get(ch.id)
    const exists = outlineIds.has(ch.id) || Boolean(row) || draftIds.has(ch.id)
    if (exists) existingChapters += 1
    else newChapters += 1
    const status = row?.status || ''
    if (draftIds.has(ch.id) || (status !== '' && status !== '待规划' && status !== '待写作') || Number(row?.actual_words || 0) > 0) writtenChapters += 1
  }
  const scenesExistingInRange = existingScenes.filter(row => pkgChapterIds.has(String(row['章节'] || row.chapter || ''))).length

  const corpus = corpusForPlan(pkg)
  const matchedCharIds = new Set(pkg.characterIds.filter(Boolean))
  const involvedNames = new Set()
  for (const character of characters) {
    const names = aliasesOf(character)
    const matched = matchedCharIds.has(character.id) || names.some(name => corpus.includes(name))
    if (matched) {
      matchedCharIds.add(character.id)
      for (const name of names) involvedNames.add(name)
    }
  }

  const affectedStates = []
  const stateSeen = new Set()
  for (const row of characterStates) {
    const key = String(row.character || row['姓名'] || '')
    if (!key || stateSeen.has(key)) continue
    const name = String(row['姓名'] || '').trim()
    if (matchedCharIds.has(String(row.character || '')) || (name && (involvedNames.has(name) || corpus.includes(name)))) {
      stateSeen.add(key)
      affectedStates.push({ character: String(row.character || ''), name, position: row['位置'] || '', status: row['状态'] || '' })
    }
  }

  const affectedForeshadow = []
  for (const row of foreshadowing) {
    if (String(row['状态'] || '') === '已废弃') continue
    const plannedRaw = String(row['计划回收章'] || '')
    const plannedNum = chapterNumber(plannedRaw)
    const plannedMatch = plannedNum > 0 && pkgChapterNums.has(plannedNum)
    const explicitMention = (row.id && corpus.includes(String(row.id)))
      || (row['标题'] && String(row['标题']).length >= 2 && corpus.includes(String(row['标题'])))
    if (plannedMatch || explicitMention) {
      affectedForeshadow.push({ id: String(row.id || ''), title: String(row['标题'] || ''), status: String(row['状态'] || ''), plannedChapter: plannedRaw })
    }
  }

  const existingVolume = volumes.find(v => v.id === pkg.volume.id) || null
  return {
    chapterRange: { start: pkg.volume.start_chapter, end: pkg.volume.end_chapter },
    counts: {
      arcs: pkg.arcs.length,
      scenes: pkg.scenes.length,
      chapters: pkg.chapters.length,
      characterStates: affectedStates.length,
      foreshadowing: affectedForeshadow.length,
    },
    volume: { id: pkg.volume.id, title: pkg.volume.title, exists: Boolean(existingVolume) },
    chapters: { planned: pkg.chapters.length, newCount: newChapters, existingCount: existingChapters, writtenCount: writtenChapters },
    scenes: { planned: pkg.scenes.length, existingInRange: scenesExistingInRange },
    affectedCharacters: [...involvedNames].sort(),
    details: { characterStates: affectedStates, foreshadowing: affectedForeshadow },
  }
}

async function loadImpactContext(session) {
  const volumes = []
  const chapters = []
  const progressRows = ensureCsvColumns((await session.read('04_state/chapter_progress.csv')) || '', PROGRESS_HEADERS).rows
  for (const file of await session.list('03_outline')) {
    if (!file.isFile || !/\.md$/i.test(file.name)) continue
    const textValue = (await session.read(`03_outline/${file.name}`)) || ''
    if (/^vol_\d+\.md$/.test(file.name)) {
      const id = file.name.replace(/\.md$/, '')
      volumes.push({ id, title: id })
    } else if (/^ch_\d+\.md$/.test(file.name)) {
      chapters.push({ id: file.name.replace(/\.md$/, '') })
    }
  }
  const draftChapterIds = []
  for (const dir of await session.list('05_drafts')) {
    if (!dir.isDirectory || !/^ch_\d+$/.test(dir.name)) continue
    const files = await session.list(`05_drafts/${dir.name}`)
    if (files.some(f => f.isFile && /^v\d+\.md$/.test(f.name))) draftChapterIds.push(dir.name)
  }
  const scenes = ensureCsvColumns((await session.read('03_outline/scenes.csv')) || '', SCENE_HEADERS).rows
  const characterStates = parseMarkdownTable((await session.read('04_state/characters_state.md')) || '').rows
  const foreshadowing = ensureCsvColumns((await session.read('04_state/foreshadowing.csv')) || '', FORESHADOW_HEADERS).rows
  return {
    volumes, chapters, progressRows, draftChapterIds, scenes,
    characters: await listCharacters(session),
    characterStates, foreshadowing,
  }
}

async function computePlanningFingerprint(session) {
  const rels = [
    '04_state/chapter_progress.csv',
    '04_state/characters_state.md',
    '04_state/foreshadowing.csv',
    '03_outline/scenes.csv',
  ]
  for (const file of await session.list('03_outline')) if (file.isFile && file.name.endsWith('.md')) rels.push(`03_outline/${file.name}`)
  for (const file of await session.list('02_characters')) if (file.isFile && file.name.endsWith('.md')) rels.push(`02_characters/${file.name}`)
  rels.sort()
  const hash = createHash('sha256')
  for (const rel of rels) {
    const content = await session.read(rel)
    hash.update(`${rel}\0${content ?? ''}\0`)
  }
  return hash.digest('hex')
}

function candidateRel(id) {
  if (!/^vp_[A-Za-z0-9_]+$/.test(String(id || ''))) throw new LibraryError('invalid-volume-plan-id', '卷规划候选 ID 无效。')
  return `.novel/volume-plans/${id}.json`
}

/** Create a candidate volume plan under .novel/volume-plans/ (never canon). */
export async function createVolumePlanCandidate(workspace, projectRef, input = {}) {
  const plan = normalizeVolumePlanPackage(input)
  const id = `vp_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
  return withProjectTransaction(workspace, projectRef, async session => {
    const current = await loadImpactContext(session)
    const impact = computeVolumeDownstreamImpact(current, plan)
    const contextFingerprint = await computePlanningFingerprint(session)
    const candidate = {
      formatVersion: 1,
      type: 'volume-plan-candidate',
      status: 'candidate',
      id,
      projectId: session.projectId,
      createdAt: new Date().toISOString(),
      createdBy: String(input.createdBy || 'candidate-tool'),
      plan,
      tree: buildVolumePlanTree(plan),
      impact,
      contextFingerprint,
    }
    await session.write(candidateRel(id), JSON.stringify(candidate, null, 2) + '\n')
    return {
      candidate,
      note: '仅保存为四层规划候选（.novel/volume-plans/），未修改 03_outline/、04_state/ 或任何正典；卷启动包确认与写入由作者在 UI 门禁另行决定。',
    }
  }, { kind: 'create-volume-plan-candidate' })
}

export async function getVolumePlanCandidate(workspace, projectRef, input = {}) {
  const id = String(input.id || input.planId || '')
  const rel = candidateRel(id)
  return withProjectRead(workspace, projectRef, async session => {
    const raw = await session.read(rel)
    if (raw === null) throw new LibraryError('volume-plan-not-found', '找不到四层规划候选。')
    let candidate
    try { candidate = JSON.parse(raw) } catch { throw new LibraryError('invalid-volume-plan', '四层规划候选不是合法 JSON。') }
    const contextFingerprint = await computePlanningFingerprint(session)
    const currentImpact = computeVolumeDownstreamImpact(await loadImpactContext(session), candidate.plan)
    return {
      ...candidate,
      stale: candidate.contextFingerprint !== contextFingerprint,
      currentFingerprint: contextFingerprint,
      currentImpact,
    }
  })
}

export async function listVolumePlanCandidates(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const contextFingerprint = await computePlanningFingerprint(session)
    const candidates = []
    for (const entry of await session.list('.novel/volume-plans')) {
      if (!entry.isFile || !entry.name.startsWith('vp_') || !entry.name.endsWith('.json')) continue
      try {
        const item = JSON.parse((await session.read(`.novel/volume-plans/${entry.name}`)) || '{}')
        if (item && item.type === 'volume-plan-candidate') {
          candidates.push({
            id: item.id, volume: item.plan?.volume, createdAt: item.createdAt, createdBy: item.createdBy,
            counts: item.impact?.counts || {}, stale: item.contextFingerprint !== contextFingerprint,
            status: item.status,
          })
        }
      } catch {}
    }
    candidates.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { currentFingerprint: contextFingerprint, candidates }
  })
}
