/**
 * P4-2 Relationship graph projection (data layer only; force-directed UI is
 * scheduled separately and intentionally has no dependency on a graph library).
 *
 * Projects nodes/edges from character cards (`02_characters/*.md`, 角色关系),
 * optionally merging explicit author-supplied edges. Provides FNV-1a snapshot
 * hashes and topology diffs. Snapshots are stored only under
 * `.novel/graph-snapshots/` when explicitly requested.
 */
import { randomUUID } from 'node:crypto'
import { LibraryError } from './core.js'
import { listCharacters, withProjectRead, withProjectTransaction } from './project-store.js'

/** FNV-1a 32-bit hash over UTF-8 bytes, 8-char hex string. */
export function fnv1aHash(value) {
  let hash = 0x811c9dc5
  for (const byte of Buffer.from(String(value ?? ''), 'utf8')) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function canonicalGraphStringify(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalGraphStringify).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalGraphStringify(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function aliasList(character) {
  const raw = character.fields?.aliases || ''
  const parts = String(raw).split(/[,，、/;；\s]+/).map(s => s.trim()).filter(Boolean)
  return [...new Set([character.name, ...parts].filter(name => name && String(name).trim() !== ''))].map(String).sort((a, b) => b.length - a.length)
}

function cleanRelationLabel(line, mentionedNames) {
  let textValue = String(line || '').replace(/^\s*(?:[-*•]|\d+[.、])\s*/, '').trim()
  const colonIndex = Math.max(textValue.lastIndexOf('：'), textValue.lastIndexOf(':'))
  if (colonIndex >= 0) textValue = textValue.slice(colonIndex + 1).trim()
  for (const name of [...mentionedNames].sort((a, b) => b.length - a.length)) {
    textValue = textValue.split(name).join(' ')
  }
  textValue = textValue
    .replace(/->|→|——|--/g, ' ')
    .replace(/\s+/g, '')
    .replace(/^(?:与|和|跟|同|对|向|是|为|的关系是|的关系为|关系是|关系为)+/, '')
    .replace(/(?:的关系|关系)+$/, '')
    .replace(/^[，、:：,.\-—]+|[，、:：,.\-—]+$/g, '')
  return (textValue || '关联').slice(0, 40)
}

function edgePairKey(source, target, directed) {
  return directed ? `d:${source}->${target}` : `u:${[source, target].sort().join('|')}`
}

/**
 * Project character cards into deterministic nodes/edges. Pure.
 * Input characters: [{ id, name, fields: { roleRank, identity, faction, aliases, relationships } }].
 * Explicit `edges` may use node id or character name for source/target.
 */
export function projectRelationshipGraph(input = {}) {
  const characters = Array.isArray(input.characters) ? input.characters : []
  const manualEdges = Array.isArray(input.edges) ? input.edges : []
  const nodes = characters
    .filter(character => character && String(character.id || '').trim() !== '')
    .map(character => ({
      id: String(character.id).trim(),
      name: String(character.name || character.id).trim(),
      label: String(character.name || character.id).trim(),
      roleRank: String(character.fields?.roleRank || ''),
      identity: String(character.fields?.identity || ''),
      faction: String(character.fields?.faction || ''),
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  const nodeIds = new Set(nodes.map(n => n.id))
  const nameToId = new Map()
  for (const character of characters) {
    if (!character || !character.id) continue
    const id = String(character.id)
    for (const key of aliasList(character)) if (!nameToId.has(key)) nameToId.set(key, id)
  }
  const resolveEndpoint = value => {
    const raw = String(value || '').trim()
    if (nodeIds.has(raw)) return raw
    return nameToId.get(raw) || ''
  }

  const edgeMap = new Map()
  function addEdge(source, target, label, directed, origin) {
    if (!source || !target || source === target || !nodeIds.has(source) || !nodeIds.has(target)) return
    let s = source
    let t = target
    let isDirected = directed === true
    if (!isDirected && s > t) { s = target; t = source }
    const key = edgePairKey(s, t, isDirected)
    const existing = edgeMap.get(key)
    if (existing) {
      if (label && !existing.labels.includes(label)) existing.labels.push(label)
      if (!existing.origins.includes(origin)) existing.origins.push(origin)
    } else {
      edgeMap.set(key, { id: `eg_${fnv1aHash(key)}`, source: s, target: t, directed: isDirected, labels: label ? [label] : [], origins: [origin] })
    }
  }

  for (const character of characters) {
    if (!character || !nodeIds.has(String(character.id || ''))) continue
    const ownerId = String(character.id)
    const relationshipText = String(character.fields?.relationships || '')
    if (relationshipText.trim() === '') continue
    const lines = relationshipText.split(/\r?\n|[;；]+/).map(line => line.trim()).filter(Boolean)
    for (const line of lines) {
      const mentioned = characters.filter(other => {
        if (!other || !other.id || String(other.id) === ownerId) return false
        return aliasList(other).some(name => line.includes(name))
      })
      if (mentioned.length === 0) continue
      const allNames = new Set()
      for (const other of mentioned) for (const name of aliasList(other)) if (line.includes(name)) allNames.add(name)

      const arrowMatch = line.includes('→') ? line.split('→') : (line.includes('->') ? line.split('->') : null)
      if (arrowMatch && arrowMatch.length >= 2) {
        const before = arrowMatch[0]
        const after = arrowMatch.slice(1).join('→')
        const allCharacters = characters.filter(other => other && other.id)
        const targets = allCharacters.filter(other => aliasList(other).some(name => after.includes(name)))
        const sources = allCharacters.filter(other => aliasList(other).some(name => before.includes(name)))
        const label = cleanRelationLabel(line, allNames)
        if (targets.length > 0 && sources.length > 0) {
          for (const target of targets) {
            const src = sources[0]
            if (String(src.id) !== String(target.id)) addEdge(String(src.id), String(target.id), label, true, 'card')
          }
          continue
        }
      }
      const label = cleanRelationLabel(line, allNames)
      for (const other of mentioned) addEdge(ownerId, String(other.id), label, false, 'card')
    }
  }

  for (const raw of manualEdges) {
    if (!raw || typeof raw !== 'object') continue
    const source = resolveEndpoint(raw.source)
    const target = resolveEndpoint(raw.target)
    addEdge(source, target, String(raw.label || '关联').trim().slice(0, 40) || '关联', raw.directed === true, 'manual')
  }

  const edges = [...edgeMap.values()]
    .map(entry => ({
      id: entry.id,
      source: entry.source,
      target: entry.target,
      label: entry.labels.filter(Boolean).join('、') || '关联',
      directed: entry.directed,
      origin: entry.origins.sort().join('+'),
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  return { formatVersion: 1, nodes, edges }
}

/**
 * FNV-1a hashes: `snapshotHash` covers full nodes+edges; `topologyHash` covers
 * node ID set and edge endpoints/directedness only (label edits do not change
 * topology, they appear in `changedEdges` of the diff).
 */
export function hashRelationshipGraph(graph) {
  const normalized = { nodes: graph?.nodes || [], edges: graph?.edges || [] }
  const nodeIds = normalized.nodes.map(node => node.id).sort()
  const links = normalized.edges
    .map(edge => `${edge.source}${edge.directed ? '->' : '--'}${edge.target}`)
    .sort()
  return {
    snapshotHash: fnv1aHash(canonicalGraphStringify(normalized)),
    topologyHash: fnv1aHash(canonicalGraphStringify({ nodeIds, links })),
  }
}

function unwrapGraph(value) {
  if (!value || typeof value !== 'object') return { nodes: [], edges: [] }
  if (Array.isArray(value.nodes) && Array.isArray(value.edges)) return value
  if (value.graph) return unwrapGraph(value.graph)
  if (value.snapshot) return unwrapGraph(value.snapshot)
  return { nodes: [], edges: [] }
}

/** Structural + topology diff between two graph projections or snapshots. */
export function diffRelationshipGraphs(beforeInput, afterInput) {
  const before = unwrapGraph(beforeInput)
  const after = unwrapGraph(afterInput)
  const hashBefore = hashRelationshipGraph(before)
  const hashAfter = hashRelationshipGraph(after)
  const beforeNodes = new Map(before.nodes.map(node => [node.id, node]))
  const afterNodes = new Map(after.nodes.map(node => [node.id, node]))
  const beforeEdges = new Map(before.edges.map(edge => [edge.id, edge]))
  const afterEdges = new Map(after.edges.map(edge => [edge.id, edge]))

  const addedNodes = []
  const removedNodes = []
  const changedNodes = []
  for (const [id, node] of afterNodes) {
    if (!beforeNodes.has(id)) addedNodes.push(node)
    else if (canonicalGraphStringify(beforeNodes.get(id)) !== canonicalGraphStringify(node)) changedNodes.push({ id, before: beforeNodes.get(id), after: node })
  }
  for (const [id, node] of beforeNodes) if (!afterNodes.has(id)) removedNodes.push(node)

  const addedEdges = []
  const removedEdges = []
  const changedEdges = []
  for (const [id, edge] of afterEdges) {
    if (!beforeEdges.has(id)) addedEdges.push(edge)
    else if (canonicalGraphStringify(beforeEdges.get(id)) !== canonicalGraphStringify(edge)) changedEdges.push({ id, before: beforeEdges.get(id), after: edge })
  }
  for (const [id, edge] of beforeEdges) if (!afterEdges.has(id)) removedEdges.push(edge)

  return {
    fromSnapshotHash: hashBefore.snapshotHash,
    toSnapshotHash: hashAfter.snapshotHash,
    fromTopologyHash: hashBefore.topologyHash,
    toTopologyHash: hashAfter.topologyHash,
    topologyChanged: hashBefore.topologyHash !== hashAfter.topologyHash,
    addedNodes, removedNodes, changedNodes,
    addedEdges, removedEdges, changedEdges,
  }
}

function snapshotRel(id) {
  if (!/^gs_[A-Za-z0-9_]+$/.test(String(id || ''))) throw new LibraryError('invalid-graph-snapshot', '图谱快照 ID 无效。')
  return `.novel/graph-snapshots/${id}.json`
}

async function readSnapshot(session, id) {
  const raw = await session.read(snapshotRel(id))
  if (raw === null) throw new LibraryError('graph-snapshot-not-found', '找不到关系图谱快照。')
  try { return JSON.parse(raw) } catch { throw new LibraryError('invalid-graph-snapshot', '关系图谱快照不是合法 JSON。') }
}

async function latestSnapshot(session) {
  const files = (await session.list('.novel/graph-snapshots'))
    .filter(entry => entry.isFile && entry.name.startsWith('gs_') && entry.name.endsWith('.json'))
    .map(entry => entry.name).sort()
  if (files.length === 0) return null
  return JSON.parse((await session.read(`.novel/graph-snapshots/${files[files.length - 1]}`)) || 'null')
}

/** Project current canon character cards (read-only unless saveSnapshot=true). */
export async function getRelationshipGraph(workspace, projectRef, options = {}) {
  const run = async session => {
    const characters = await listCharacters(session)
    const graph = projectRelationshipGraph({ characters, edges: options.edges })
    const hashes = hashRelationshipGraph(graph)
    let baseSnapshot = null
    if (options.baseSnapshotId) baseSnapshot = await readSnapshot(session, options.baseSnapshotId)
    else if (options.baseGraph) baseSnapshot = { graph: options.baseGraph, id: 'inline' }
    else if (options.save === true || options.diffFromLatest === true) baseSnapshot = await latestSnapshot(session)

    let savedPath = ''
    let snapshotId = ''
    if (options.save === true) {
      snapshotId = `gs_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`
      savedPath = snapshotRel(snapshotId)
      await session.write(savedPath, JSON.stringify({
        formatVersion: 1, type: 'relationship-graph-snapshot', id: snapshotId,
        createdAt: new Date().toISOString(), ...hashes, graph,
      }, null, 2) + '\n')
    }
    return {
      ...graph,
      graph,
      ...hashes,
      ...(snapshotId ? { snapshotId, savedPath } : {}),
      ...(baseSnapshot ? { baseSnapshotId: baseSnapshot.id || '', diff: diffRelationshipGraphs(baseSnapshot, graph) } : {}),
    }
  }
  if (options.save === true) return withProjectTransaction(workspace, projectRef, run, { kind: 'save-relationship-graph-snapshot' })
  return withProjectRead(workspace, projectRef, run)
}

export async function listRelationshipGraphSnapshots(workspace, projectRef) {
  return withProjectRead(workspace, projectRef, async session => {
    const snapshots = []
    for (const entry of await session.list('.novel/graph-snapshots')) {
      if (!entry.isFile || !entry.name.startsWith('gs_') || !entry.name.endsWith('.json')) continue
      try {
        const item = JSON.parse((await session.read(`.novel/graph-snapshots/${entry.name}`)) || '{}')
        if (item && item.type === 'relationship-graph-snapshot') {
          snapshots.push({
            id: item.id, createdAt: item.createdAt, snapshotHash: item.snapshotHash, topologyHash: item.topologyHash,
            nodes: item.graph?.nodes?.length || 0, edges: item.graph?.edges?.length || 0,
          })
        }
      } catch {}
    }
    snapshots.sort((a, b) => String(b.id).localeCompare(String(a.id)))
    return { snapshots }
  })
}
