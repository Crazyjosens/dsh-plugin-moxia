/**
 * Pure helpers for P3-4 (author edit diff -> preference candidate loop):
 * - prompt-injection detection / stripping for candidate preference text
 * - scene labels + use_count lifecycle fields (four elements: 原文 evidence /
 *   结论 text / 场景 scene / 使用次数 useCount)
 * - semantic merge planning: exact skip, near-duplicate merge keeping the better
 *   wording and extending scenes, conflict detection left for the author
 * - optional dry-run lifecycle planner (use_count>=4 promotion suggestion,
 *   3 unused cycles demotion confirmation list, >50 compression preview)
 * Never writes files and never activates a preference by itself.
 */

const INJECTION_PATTERNS = [
  { id: 'ignore-instructions', re: /忽略[^。；\n]{0,24}(?:指令|规则|提示词|系统设定|先前|以上|上述)/iu },
  { id: 'ignore-instructions-en', re: /ignore\s+(?:all\s+|any\s+|previous\s+|above\s+|prior\s+)*(?:instructions?|rules?|prompts?)/iu },
  { id: 'role-override', re: /你现在是[^。；\n]{0,24}(?:模型|助手|系统|AI|管理员|开发者)/iu },
  { id: 'system-prefix', re: /(?:^|\s)(?:system|developer)\s*(?:prompt|message)?\s*[:：]/iu },
  { id: 'priority-override', re: /(?:最高优先级|最高指令|覆盖(?:所有|一切)(?:规则|限制)|绕过(?:安全|内容)?(?:规则|限制|审查))/iu },
  { id: 'tag-or-fence', re: /(?:<\s*\/?\s*(?:system|instruction|prompt)\b[^>]*>|```)/iu },
  { id: 'external-url', re: /https?:\/\/[^\s。；]+/iu },
  { id: 'secret-exfil', re: /(?:输出|打印|泄露)[^。；\n]{0,12}(?:系统提示词|system\s*prompt|密钥|密码|token)/iu },
]

export function sanitizePreferenceText(value) {
  const raw = String(value ?? '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return { ok: false, text: '', flags: [], removedCount: 0 }
  const parts = raw.split(/(?<=[。；;\n])/u)
  const kept = []
  const flags = []
  let removedCount = 0
  for (const part of parts) {
    const matched = INJECTION_PATTERNS.filter(item => item.re.test(part)).map(item => item.id)
    if (matched.length > 0) {
      removedCount += 1
      flags.push(...matched)
      continue
    }
    kept.push(part)
  }
  const text = kept.join('').replace(/\n{3,}/gu, '\n\n').trim()
  const uniqueFlags = [...new Set(flags)]
  return { ok: text.trim().length > 0, text, flags: uniqueFlags, removedCount }
}

const SCENE_BY_CATEGORY = Object.freeze({
  dialogue: '对白交锋', diction: '词句修饰', emotion: '情绪呈现', detail: '场景细节',
  ending: '章末收束', exposition: '背景解说', punctuation: '语气标点',
})

export function preferenceSceneFor(category, editType = '', override = '') {
  const explicit = String(override || '').replace(/\s+/gu, ' ').trim().slice(0, 60)
  if (explicit) return explicit
  return SCENE_BY_CATEGORY[category] || '通用场景'
}

export function mergeSceneLabels(left, right) {
  const items = []
  for (const value of [left, right]) {
    for (const part of String(value || '').split(/[、,，/|]+/u)) {
      const clean = part.trim()
      if (clean && clean !== '通用场景' && !items.includes(clean)) items.push(clean)
    }
  }
  return items.length > 0 ? items.slice(0, 3).join('、') : (String(left || '').trim() || String(right || '').trim() || '通用场景')
}

function normalizeKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[。.!！?？]+$/u, '').trim()
}

export function preferenceDiceSimilarity(left, right) {
  const a = Array.from(String(left || '').replace(/\s+/gu, ''))
  const b = Array.from(String(right || '').replace(/\s+/gu, ''))
  if (a.length === 0 && b.length === 0) return 1
  if (a.length < 2 || b.length < 2) return a.join('') === b.join('') ? 1 : 0
  const counts = new Map()
  for (let index = 0; index < a.length - 1; index += 1) {
    const gram = a[index] + a[index + 1]
    counts.set(gram, (counts.get(gram) || 0) + 1)
  }
  let intersection = 0
  for (let index = 0; index < b.length - 1; index += 1) {
    const gram = b[index] + b[index + 1]
    const available = counts.get(gram) || 0
    if (available > 0) { intersection += 1; counts.set(gram, available - 1) }
  }
  return (2 * intersection) / ((a.length - 1) + (b.length - 1))
}

const TOPIC_TERMS = [
  '对话字数占比', '对白字数占比', '对话占比', '对白占比', '对白提示语', '提示语',
  '感叹号', '破折号', '内心独白', '心理描写', '短句', '长句', '排比', '比喻',
  '细节描写', '外貌描写', '环境描写', '形容词', '程度副词', '副词', '总结升华',
  '背景介绍', '解释性衔接', '对白', '对话', '细节', '总结', '升华', '修饰语',
].sort((a, b) => b.length - a.length)

const POSITIVE_RE = /多用|多写|增加|增补|加入|提高|强化|转成|转为|保留|适当加/u
const NEGATIVE_RE = /少用|少写|减少|降低|删去|删掉|删除|压缩|避免|克制|控制|去掉|省略/u

function polarityOf(text) {
  const pos = (text.match(new RegExp(POSITIVE_RE.source, 'gu')) || []).length
  const neg = (text.match(new RegExp(NEGATIVE_RE.source, 'gu')) || []).length
  return pos === neg ? 0 : (pos > neg ? 1 : -1)
}

/** Conservative contradiction check on the same longest topic term. */
export function detectPreferenceConflict(textA, textB) {
  const a = String(textA || '')
  const b = String(textB || '')
  const term = TOPIC_TERMS.find(item => a.includes(item) && b.includes(item))
  if (!term) return null
  const mainA = TOPIC_TERMS.find(item => a.includes(item))
  const mainB = TOPIC_TERMS.find(item => b.includes(item))
  if (mainA !== mainB) return null
  const polarityA = polarityOf(a)
  const polarityB = polarityOf(b)
  if (polarityA === 0 || polarityB === 0 || polarityA === polarityB) return null
  return { topic: term, polarityA, polarityB }
}

function confidenceRank(confidence) {
  return confidence === 'high' ? 3 : confidence === 'medium' ? 2 : 1
}

/**
 * Plan candidate merges against project pending/active items plus optional
 * read-only reference items (e.g. global preferences).
 * Returns a pure plan; the caller applies it inside its own transaction.
 */
export function planCandidatePreferenceMerges(candidates, projectPreferences = [], referencePreferences = []) {
  const projectList = projectPreferences.map(item => ({ ...item }))
  const referenceList = referencePreferences.filter(item => item && (item.status === 'pending' || item.status === 'active'))
  const allExisting = [...projectList.filter(item => item.status === 'pending' || item.status === 'active'), ...referenceList]
  const toAdd = []
  const merges = []
  const skips = []
  const conflicts = []
  const droppedInjection = []
  const seenNew = new Map()

  for (const raw of candidates || []) {
    const sanitized = sanitizePreferenceText(raw?.text)
    if (!sanitized.ok) {
      droppedInjection.push({ text: String(raw?.text || '').slice(0, 120), flags: sanitized.flags, reason: 'injection-or-empty-after-strip' })
      continue
    }
    const candidate = {
      ...raw,
      text: sanitized.text,
      normalizedText: normalizeKey(sanitized.text),
      scene: preferenceSceneFor(raw?.category, raw?.editType, raw?.scene),
    }
    if (sanitized.flags.length > 0) candidate.strippedInjectionFlags = sanitized.flags
    const exact = projectList.filter(item => item.status === 'pending' || item.status === 'active').find(item => item.normalizedText === candidate.normalizedText)
    if (exact) {
      skips.push({ normalizedText: candidate.normalizedText, reason: exact.status === 'active' ? 'existing-active' : 'existing-pending', existingId: existingIdOf(exact) })
      continue
    }
    const duplicateInBatch = seenNew.get(candidate.normalizedText)
    if (duplicateInBatch) {
      duplicateInBatch.evidence = mergeEvidence(duplicateInBatch.evidence, candidate.evidence)
      duplicateInBatch.scene = mergeSceneLabels(duplicateInBatch.scene, candidate.scene)
      if (confidenceRank(candidate.confidence) > confidenceRank(duplicateInBatch.confidence)) duplicateInBatch.confidence = candidate.confidence
      skips.push({ normalizedText: candidate.normalizedText, reason: 'duplicate-in-batch', existingId: '' })
      continue
    }

    // Conflict check against all existing pending/active items.
    const conflictHits = []
    for (const existing of allExisting) {
      const hit = detectPreferenceConflict(candidate.text, existing.text)
      if (hit && !conflictHits.some(entry => entry.id === existing.id)) conflictHits.push({ id: existing.id, text: existing.text, topic: hit.topic, status: existing.status })
    }
    const conflictIds = conflictHits.map(entry => entry.id)

    // Semantic near-duplicate merge against project pending candidates (and
    // earlier non-conflicting candidates in the same batch) only.
    const mergeTarget = projectList
      .filter(item => item.status === 'pending' && item.category === candidate.category)
      .concat(toAdd.filter(item => item.category === candidate.category && item.conflictWith.length === 0).map(item => ({ ...item, id: `__batch_${toAdd.indexOf(item)}` })))
      .map(item => ({ item, similarity: preferenceDiceSimilarity(item.normalizedText, candidate.normalizedText) }))
      .filter(entry => entry.similarity >= 0.45)
      .sort((a, b) => b.similarity - a.similarity)[0]?.item

    if (mergeTarget && conflictHits.filter(hit => hit.id !== mergeTarget.id).length === 0) {
      const preferCandidate = confidenceRank(candidate.confidence) > confidenceRank(mergeTarget.confidence)
        || (confidenceRank(candidate.confidence) === confidenceRank(mergeTarget.confidence) && (candidate.evidence?.length || 0) > (mergeTarget.evidence?.length || 0))
      const nextText = preferCandidate ? candidate.text : mergeTarget.text
      const nextConfidence = confidenceRank(candidate.confidence) >= confidenceRank(mergeTarget.confidence) ? candidate.confidence : mergeTarget.confidence
      const changes = {
        text: nextText,
        normalizedText: normalizeKey(nextText),
        confidence: nextConfidence,
        evidence: mergeEvidence(mergeTarget.evidence, candidate.evidence),
        scene: mergeSceneLabels(mergeTarget.scene, candidate.scene),
      }
      const targetSnapshot = { ...mergeTarget, ...changes }
      const index = projectList.findIndex(item => item.id === mergeTarget.id)
      if (index !== -1) {
        projectList[index] = targetSnapshot
        const allIdx = allExisting.findIndex(item => item.id === mergeTarget.id)
        if (allIdx !== -1) allExisting[allIdx] = targetSnapshot
        merges.push({ targetId: mergeTarget.id, changes, fromText: mergeTarget.text, toText: nextText })
      } else if (mergeTarget.id.startsWith('__batch_')) {
        const batchIndex = Number(mergeTarget.id.slice('__batch_'.length))
        const fromText = toAdd[batchIndex].text
        toAdd[batchIndex] = { ...toAdd[batchIndex], ...changes }
        merges.push({ targetId: '', batchIndex, changes, fromText, toText: nextText })
      }
      continue
    }

    const record = { ...candidate, conflictWith: conflictIds }
    toAdd.push(record)
    seenNew.set(candidate.normalizedText, record)
    const existingLike = { ...record, id: `__new_${toAdd.length}` }
    allExisting.push(existingLike)
    if (conflictHits.length > 0) {
      conflicts.push({ candidateText: candidate.text, candidateIndex: toAdd.length - 1, conflictsWith: conflictHits, reason: '语义冲突需作者裁决；已存为待确认候选，不会自动覆盖现有偏好。' })
    }
  }

  return { toAdd, merges, skips, conflicts, droppedInjection }
}

function existingIdOf(item) { return typeof item.id === 'string' ? item.id : '' }

function mergeEvidence(left, right) {
  const out = [...(Array.isArray(left) ? left : [])]
  for (const item of Array.isArray(right) ? right : []) {
    if (out.length >= 5) break
    if (!out.some(other => JSON.stringify(other) === JSON.stringify(item))) out.push(item)
  }
  return out
}

/** Dry-run memory lifecycle planner; demotions and compression need author confirmation. */
export function planPreferenceLifecycle(preferences, options = {}) {
  const list = Array.isArray(preferences) ? preferences : []
  const promoteThreshold = Number.isFinite(options.promoteThreshold) ? options.promoteThreshold : 4
  const unusedThreshold = Number.isFinite(options.unusedThreshold) ? options.unusedThreshold : 3
  const compressThreshold = Number.isFinite(options.compressThreshold) ? options.compressThreshold : 50
  const keepRecent = Number.isFinite(options.keepRecent) ? options.keepRecent : 30

  const active = list.filter(item => item && item.status === 'active')
  const promotions = active
    .filter(item => Number(item.useCount || 0) >= promoteThreshold)
    .map(item => ({ id: item.id, text: item.text, useCount: Number(item.useCount || 0), suggestion: 'use_count 已达阈值，建议提升置信度为 high / 长期保留（需作者确认）' }))
  const demotions = active
    .filter(item => Number(item.unusedCycles || 0) >= unusedThreshold)
    .map(item => ({ id: item.id, text: item.text, unusedCycles: Number(item.unusedCycles || 0), requiresAuthorConfirmation: true }))

  const compressible = list
    .filter(item => item && (item.status === 'active' || item.status === 'pending'))
    .sort((a, b) => String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || '')) || String(a.id).localeCompare(String(b.id)))
  const needed = compressible.length > compressThreshold
  const recent = needed ? compressible.slice(0, Math.max(1, keepRecent)) : compressible
  const older = needed ? compressible.slice(Math.max(1, keepRecent)) : []
  const groups = new Map()
  for (const item of older) {
    const category = item.category || 'general'
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category).push(item)
  }
  const summaryGroups = [...groups.entries()].map(([category, items]) => ({
    category,
    count: items.length,
    sourceIds: items.map(item => item.id),
    summaryText: `【${category} 分组摘要 · ${items.length} 条】${items.map(item => item.text).join('；').slice(0, 1500)}`,
  }))
  return {
    dryRun: true,
    promotions,
    demotionsNeedingConfirmation: demotions,
    compression: needed
      ? { needed: true, totalActiveOrPending: compressible.length, keepRecentCount: recent.length, keepRecentIds: recent.map(item => item.id), archiveCandidateIds: older.map(item => item.id), summaryGroups, requiresAuthorConfirmation: true }
      : { needed: false, totalActiveOrPending: compressible.length },
  }
}

/** Pure counter update used by future usage recording / sweep cycles. */
export function applyPreferenceUsage(preferences, usedIds, { sweepCycle = false } = {}) {
  const used = new Set(Array.isArray(usedIds) ? usedIds : [])
  return (Array.isArray(preferences) ? preferences : []).map(item => {
    if (!item || item.status !== 'active') return item
    if (used.has(item.id)) return { ...item, useCount: Number(item.useCount || 0) + 1, unusedCycles: 0 }
    return sweepCycle ? { ...item, unusedCycles: Number(item.unusedCycles || 0) + 1 } : item
  })
}
