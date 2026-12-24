/**
 * Local Chinese-friendly full-text search built on MiniSearch (MIT).
 * No model calls, no network access. MiniSearch's default tokenizer splits on
 * whitespace/punctuation only, so we add Unicode word segmentation plus Han
 * unigram/bigram indexing. That keeps Chinese recall usable without a large
 * dictionary dependency and supports prefix/fuzzy queries for ASCII terms.
 */
import MiniSearch from 'minisearch'

const segmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'word' })
  : null

const HAN_RUN = /\p{Script=Han}+/gu
const WORD_RUN = /[\p{L}\p{N}]+/gu

export function tokenizeChinese(textValue) {
  const normalized = String(textValue ?? '').toLowerCase().normalize('NFKC')
  const tokens = new Set()
  if (segmenter) {
    for (const part of segmenter.segment(normalized)) {
      if (!part.isWordLike) continue
      const word = part.segment.trim()
      if (word) tokens.add(word)
    }
  }
  for (const match of normalized.matchAll(HAN_RUN)) {
    const run = Array.from(match[0])
    for (let i = 0; i < run.length; i += 1) {
      tokens.add(run[i])
      if (i + 1 < run.length) tokens.add(run[i] + run[i + 1])
    }
  }
  for (const match of normalized.matchAll(WORD_RUN)) {
    tokens.add(match[0])
  }
  return Array.from(tokens).filter(Boolean)
}

export const SEARCH_FIELDS = [
  { name: 'title', weight: 6 },
  { name: 'type', weight: 2 },
  { name: 'tags', weight: 4 },
  { name: 'stage', weight: 2 },
  { name: 'scope', weight: 3 },
  { name: 'sourceTitle', weight: 1 },
  { name: 'sourceLocation', weight: 1 },
  { name: 'goal', weight: 2 },
  { name: 'obstacle', weight: 2 },
  { name: 'cost', weight: 2 },
  { name: 'informationGap', weight: 2 },
  { name: 'emotionalBeat', weight: 2 },
  { name: 'technique', weight: 3 },
  { name: 'variation', weight: 3 },
  { name: 'excerpt', weight: 1 },
]

const SEARCH_STORE_FIELDS = ['id']

function cardDocument(card) {
  return {
    id: card.id,
    title: card.title || '',
    type: card.type || '',
    tags: Array.isArray(card.tags) ? card.tags.join(' ') : '',
    stage: Array.isArray(card.stage) ? card.stage.join(' ') : '',
    scope: card.scope || '',
    sourceTitle: card.source?.title || '',
    sourceLocation: card.source?.location || '',
    goal: card.breakdown?.goal || '',
    obstacle: card.breakdown?.obstacle || '',
    cost: card.breakdown?.cost || '',
    informationGap: card.breakdown?.informationGap || '',
    emotionalBeat: card.breakdown?.emotionalBeat || '',
    technique: card.breakdown?.technique || '',
    variation: card.variation || '',
    excerpt: card.excerpt || '',
  }
}

export function createCardSearchIndex(cards) {
  const index = new MiniSearch({
    fields: SEARCH_FIELDS.map(field => field.name),
    storeFields: SEARCH_STORE_FIELDS,
    tokenize: tokenizeChinese,
    searchOptions: {
      boost: Object.fromEntries(SEARCH_FIELDS.map(field => [field.name, field.weight])),
      prefix: term => term.length >= 2,
      fuzzy: term => (term.length >= 4 ? 0.2 : false),
    },
  })
  index.addAll((Array.isArray(cards) ? cards : []).filter(card => card && typeof card.id === 'string' && card.id !== '').map(cardDocument))
  return index
}

export function querySearchIndex(index, query, options = {}) {
  const textValue = String(query ?? '').trim()
  if (textValue === '') return []
  const hits = index.search(textValue, {
    prefix: term => term.length >= 2,
    fuzzy: term => (term.length >= 4 ? 0.2 : false),
    boost: Object.fromEntries(SEARCH_FIELDS.map(field => [field.name, field.weight])),
    combineWith: 'OR',
  })
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5000
  return hits.slice(0, limit).map(hit => ({ id: hit.id, score: Math.round((hit.score || 0) * 1000) / 1000, terms: Array.isArray(hit.terms) ? hit.terms : [] }))
}

export function searchCards(cards, query, options = {}) {
  return querySearchIndex(createCardSearchIndex(cards), query, options)
}
