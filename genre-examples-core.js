/**
 * Genre-specific positive/negative example pairs and the living-voice review
 * checklist (P3-3). Data is self-built original content in genre-examples.json;
 * injection into writer context and reviewer references is advisory method
 * guidance, never a fixed template or a new scoring blocker.
 */
import { readFileSync } from 'node:fs'

const DATA = JSON.parse(readFileSync(new URL('./genre-examples.json', import.meta.url), 'utf8'))

export const GENRE_EXAMPLE_PROFILES = Object.freeze(DATA.genres || [])
export const LIVING_VOICE_CHECKLIST = Object.freeze(DATA.livingVoiceChecklist || [])
export const GENRE_EXAMPLES_ACKNOWLEDGEMENT = String(DATA.acknowledgement || '')

function compact(text, max = 300) {
  return String(text ?? '').replace(/\s+/gu, ' ').trim().slice(0, max)
}

/** Match one genre profile by keyword overlap with project genre text. */
export function matchGenreProfile(genreText) {
  const text = String(genreText || '').trim().toLowerCase()
  if (!text) return { profile: null, score: 0 }
  let best = null
  let bestScore = 0
  for (const profile of GENRE_EXAMPLE_PROFILES) {
    let score = 0
    if (text.includes(profile.name.toLowerCase())) score += 20
    for (const keyword of profile.keywords || []) {
      const kw = String(keyword).toLowerCase()
      if (kw && text.includes(kw)) score += (kw.length >= 4 ? 10 : 2)
    }
    if (score > bestScore) { best = profile; bestScore = score }
  }
  return { profile: best, score: bestScore }
}

function bigrams(value) {
  const chars = Array.from(String(value || '').replace(/\s+/gu, ''))
  const set = new Set()
  for (let i = 0; i < chars.length - 1; i += 1) set.add(chars[i] + chars[i + 1])
  return set
}

/** Rank pairs by relevance of scene/emotion to chapter context, stable order. */
export function rankGenrePairs(profile, contextText = '', limit = 3) {
  const pairs = Array.isArray(profile?.pairs) ? profile.pairs : []
  if (pairs.length === 0) return []
  const contextBigrams = bigrams(contextText)
  const contextCompact = String(contextText || '').replace(/\s+/gu, '')
  const scored = pairs.map((pair, index) => {
    const label = `${pair.scene || ''} ${pair.emotion || ''}`
    let score = 0
    for (const gram of bigrams(label)) if (contextBigrams.has(gram)) score += 1
    for (const token of [pair.scene, pair.emotion].map(item => String(item || '').slice(0, 4))) {
      if (token.length >= 2 && contextCompact.includes(token)) score += 3
    }
    return { pair, index, score }
  })
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index))
  return scored.slice(0, Math.max(0, limit)).map(item => item.pair)
}

export function getLivingVoiceChecklistText() {
  return LIVING_VOICE_CHECKLIST.map((item, index) => `${index + 1}. ${item}`).join('\n')
}

/** Writer-facing reference block: genre tips + relevant ❌/✅ pairs. */
export function formatGenreExamplesForWriting({ genre = '', contextText = '', maxPairs = 3, maxChars = 1800 } = {}) {
  const { profile } = matchGenreProfile(genre)
  if (!profile) return ''
  const lines = [
    `### ${profile.name}：同场景同情绪 ❌/✅ 对照（方法参考，不是必套模板）`,
    '只学“把抽象直述换成具体动作/物件/边界细节”的思路，不照搬例句或旧桥段，也不要求每章都按同一顺序出现。',
    '写作要点：' + (profile.points || []).slice(0, 4).map((point, index) => `（${index + 1}）${point}`).join(''),
  ]
  for (const pair of rankGenrePairs(profile, contextText, maxPairs)) {
    lines.push(`- 场景「${pair.scene}」/情绪「${pair.emotion}」\n  ❌ ${pair.bad}\n  ✅ ${pair.good}`)
  }
  return lines.join('\n').slice(0, maxChars)
}

/** Reviewer-facing reference: living-voice checklist + optional contrast samples. */
export function formatLivingVoiceReviewReference({ genre = '', contextText = '', maxPairs = 2 } = {}) {
  const lines = [
    '## 活人感正向核对清单（advisory 方法参照，不按条机械扣分）',
    getLivingVoiceChecklistText(),
  ]
  const { profile } = matchGenreProfile(genre)
  if (profile) {
    lines.push('', `## 题材「${profile.name}」正反例参照（判断改写方向用，引用正文证据优先）`)
    for (const pair of rankGenrePairs(profile, contextText, maxPairs)) {
      lines.push(`- ${pair.scene}/${pair.emotion}：❌ ${pair.bad} → ✅ ${pair.good}`)
    }
  }
  return lines.join('\n')
}
