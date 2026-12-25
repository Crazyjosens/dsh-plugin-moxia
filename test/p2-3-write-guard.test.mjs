import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyWriteProposal, cancelWriteProposal, createProject, createWriteProposal, getCharacters, getWorld,
  listWriteProposals, previewWriteProposal, rejectWriteProposal, saveCharacter, saveWorldSection,
} from '../project-store.js'
import { analyzeProposalImpact, evaluateWriteGuard, removeDependencyCycles, validateProposalGraph } from '../write-guard.js'
import { apply as applyHost } from '../index.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'novel-p2-3-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function rpcHarness(dir) {
  let handler
  const ctx = {
    get(key) { return key === 'workspaceRegistry' ? { list: () => [{ path: dir, sessionIds: ['s1'], title: '临时测试' }] } : undefined },
    agents: { get: () => undefined }, workingDirectory: { get: () => undefined },
    effect(fn) { fn() },
    connection: { rpc: { handle(channel, fn) { handler = fn; return () => undefined } } },
    systemPrompt: { section: () => () => undefined },
  }
  applyHost(ctx)
  return async (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } })
}

test('P2-3 pure: write guard decisions, normalized comparison, impact preview and DAG checks', () => {
  assert.equal(evaluateWriteGuard({}).action, 'apply')
  assert.equal(evaluateWriteGuard({ sourceVersion: 'v1', currentVersion: 'v2' }).action, 'conflict')
  assert.ok(evaluateWriteGuard({ sourceVersion: 'v1', currentVersion: 'v2' }).reasons.includes('version_switched'))
  assert.equal(evaluateWriteGuard({ manualLocked: true }).action, 'skip')
  assert.equal(evaluateWriteGuard({ expectedValue: '甲\r\n', currentValue: '甲' }).action, 'apply', 'CRLF/outer whitespace are normalized')
  const concurrent = evaluateWriteGuard({ expectedValue: '甲', currentValue: '乙' })
  assert.equal(concurrent.action, 'conflict')
  assert.ok(concurrent.reasons.includes('field_modified_concurrently'))
  assert.equal(evaluateWriteGuard({ relatedContextChanged: true }).action, 'conflict')

  const impact = analyzeProposalImpact({
    before: { name: '林晚', fields: { identity: '书院学生' } },
    after: { name: '林晚', fields: { identity: '书院先生' } },
    resources: [
      { type: 'character', id: 'c1', name: '林晚', fields: { identity: '书院学生' } },
      { type: 'world', id: '书院', name: '书院', text: '林晚在书院读书。' },
      { type: 'character', id: 'c2', name: '顾行', fields: { identity: '捕快' } },
    ],
    names: ['林晚'], semanticFields: ['identity'],
  })
  assert.ok(impact.affectedResources.some(item => item.id === 'c1' && item.reasons.includes('name_hit')))
  assert.ok(impact.affectedResources.some(item => item.id === '书院' && item.reasons.includes('name_hit')))
  assert.equal(impact.affectedResources.some(item => item.id === 'c2'), false)
  assert.equal(impact.requiresManualReview, false)
  const large = analyzeProposalImpact({ before: '甲', after: `甲${'长'.repeat(6001)}`, proseTouched: false })
  assert.equal(large.changedChars > 6000, true)
  assert.equal(large.requiresManualReview, true)
  assert.equal(analyzeProposalImpact({ before: '甲', after: '乙', proseTouched: true }).requiresManualReview, true)

  const cyclic = validateProposalGraph([{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }])
  assert.equal(cyclic.valid, false)
  assert.ok(cyclic.cycles.length > 0)
  const decycled = removeDependencyCycles([{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }])
  assert.equal(decycled.valid, true)
  assert.equal(decycled.removedEdges.length, 1)
  assert.equal(decycled.operations.length, 2)
  const gap = validateProposalGraph([
    { id: 'a', status: 'cancelled' }, { id: 'b', dependsOn: ['a'] },
  ])
  assert.equal(gap.valid, false)
  assert.deepEqual(gap.missingUpstream[0], { operationId: 'b', dependencyId: 'a', status: 'cancelled' })
  const ordered = validateProposalGraph([{ id: 'b', dependsOn: ['a'] }, { id: 'a' }])
  assert.deepEqual(ordered.order, ['a', 'b'])
})

test('P2-3 proposals: before snapshot/anchors/impact, author-confirmed apply, guard conflicts, locked skip and manual review', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { title: '写守卫测试', genre: '古言' })
    const pid = project.id
    const char = await saveCharacter(dir, pid, { name: '林晚', fields: { identity: '书院学生', speechHabits: '简短', neverDoes: '不背叛' } })
    await saveWorldSection(dir, pid, { title: '硬性规则', content: '灵力不能凭空产生。', locked: true })
    await saveWorldSection(dir, pid, { title: '地理与地点', content: '书院在青州。' })

    const created = await createWriteProposal(dir, pid, {
      kind: 'character', target: { id: char.id }, after: { fields: { identity: '书院先生' } },
    })
    const proposal = created.proposal
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.before.hash.length, 64)
    assert.ok(proposal.before.text.includes('书院学生'))
    assert.ok(proposal.paragraphAnchors.length > 0)
    assert.ok(proposal.affectedResources.some(item => item.id === char.id))
    assert.equal(proposal.requiresManualReview, false)
    const preview = await previewWriteProposal(dir, pid, { proposalId: proposal.id })
    assert.equal(preview.action, 'apply')
    assert.equal(preview.canApply, true)
    await assert.rejects(applyWriteProposal(dir, pid, { proposalId: proposal.id }), error => error.code === 'confirmation-required')
    const applied = await applyWriteProposal(dir, pid, { proposalId: proposal.id, confirmed: true })
    assert.equal(applied.applied, true)
    assert.equal((await getCharacters(dir, pid)).characters.find(item => item.id === char.id).fields.identity, '书院先生')
    const listed = await listWriteProposals(dir, pid)
    assert.equal(listed.proposals.find(item => item.id === proposal.id).status, 'applied')

    // Concurrent change after proposal creation -> conflict, current canon untouched.
    const concurrent = await createWriteProposal(dir, pid, {
      kind: 'character', target: { id: char.id }, after: { fields: { identity: '学院院长' } },
    })
    await saveCharacter(dir, pid, { id: char.id, fields: { identity: '作者手改身份' } })
    const conflictPreview = await previewWriteProposal(dir, pid, { proposalId: concurrent.proposal.id })
    assert.equal(conflictPreview.action, 'conflict')
    assert.ok(conflictPreview.reasons.includes('version_switched') || conflictPreview.reasons.includes('field_modified_concurrently'))
    const blocked = await applyWriteProposal(dir, pid, { proposalId: concurrent.proposal.id, confirmed: true })
    assert.equal(blocked.applied, false)
    assert.equal(blocked.action, 'conflict')
    assert.equal((await getCharacters(dir, pid)).characters.find(item => item.id === char.id).fields.identity, '作者手改身份')

    // Manual locked core setting -> skip, never overwrite.
    const locked = await createWriteProposal(dir, pid, {
      kind: 'world', target: { section: '硬性规则' }, after: { content: '作者未确认的新硬规则。' },
    })
    const lockedPreview = await previewWriteProposal(dir, pid, { proposalId: locked.proposal.id })
    assert.equal(lockedPreview.action, 'skip')
    assert.ok(lockedPreview.reasons.includes('manual_locked'))
    const skipped = await applyWriteProposal(dir, pid, { proposalId: locked.proposal.id, confirmed: true })
    assert.equal(skipped.applied, false)
    assert.equal(skipped.action, 'skip')
    assert.equal((await getWorld(dir, pid)).sections.find(section => section.title === '硬性规则').content, '灵力不能凭空产生。')

    // >6000 chars forces manual review before apply.
    const longText = `新地点说明：${'长'.repeat(6100)}`
    const large = await createWriteProposal(dir, pid, {
      kind: 'world', target: { section: '地理与地点' }, after: { content: longText },
    })
    assert.equal(large.proposal.requiresManualReview, true)
    const noReview = await applyWriteProposal(dir, pid, { proposalId: large.proposal.id, confirmed: true })
    assert.equal(noReview.applied, false)
    assert.equal(noReview.action, 'manual_review_required')
    assert.equal((await getWorld(dir, pid)).sections.find(section => section.title === '地理与地点').content, '书院在青州。')
    const reviewed = await applyWriteProposal(dir, pid, { proposalId: large.proposal.id, confirmed: true, manualReviewConfirmed: true })
    assert.equal(reviewed.applied, true)
    assert.equal((await getWorld(dir, pid)).sections.find(section => section.title === '地理与地点').content, longText)

    // Cancelled prerequisite surfaces missing_upstream.
    const upstream = await createWriteProposal(dir, pid, {
      kind: 'world', target: { section: '历史背景' }, after: { content: '旧朝之后建立书院。' },
    })
    const downstream = await createWriteProposal(dir, pid, {
      kind: 'character', target: { id: char.id }, after: { fields: { background: '旧朝之后出生。' } },
      dependsOn: [upstream.proposal.id],
    })
    const cancelled = await cancelWriteProposal(dir, pid, { proposalId: upstream.proposal.id })
    assert.equal(cancelled.status, 'cancelled')
    const gapPreview = await previewWriteProposal(dir, pid, { proposalId: downstream.proposal.id })
    assert.equal(gapPreview.action, 'conflict')
    assert.ok(gapPreview.reasons.includes('missing_upstream'))
    assert.equal(gapPreview.missingUpstream[0].dependencyId, upstream.proposal.id)
    const gapApply = await applyWriteProposal(dir, pid, { proposalId: downstream.proposal.id, confirmed: true })
    assert.equal(gapApply.applied, false)
    assert.equal(gapApply.action, 'conflict')
    assert.ok(gapApply.reasons.includes('missing_upstream'))

    // Rejecting a proposal closes it without touching canon.
    const rejected = await rejectWriteProposal(dir, pid, { proposalId: downstream.proposal.id })
    assert.equal(rejected.status, 'rejected')
  })
})

test('P2-3 owner RPC exposes proposal create/list/preview/apply without changing canon before confirmation', async () => {
  await withTempDir(async dir => {
    const project = await createProject(dir, { title: '提议RPC测试', genre: '古言' })
    const char = await saveCharacter(dir, project.id, { name: '林晚', fields: { identity: '学生', speechHabits: '简短', neverDoes: '不背叛' } })
    const rpc = rpcHarness(dir)
    const created = await rpc('writeProposalCreate', {
      projectId: project.id, kind: 'character', target: { id: char.id }, after: { fields: { identity: '书院先生' } },
    })
    assert.equal(created.ok, true)
    const proposalId = created.value.proposal.id
    assert.equal((await getCharacters(dir, project.id)).characters.find(item => item.id === char.id).fields.identity, '学生')
    const listed = await rpc('writeProposalsList', { projectId: project.id })
    assert.equal(listed.value.proposals.some(item => item.id === proposalId), true)
    const preview = await rpc('writeProposalPreview', { projectId: project.id, proposalId })
    assert.equal(preview.value.action, 'apply')
    const applied = await rpc('writeProposalApply', { projectId: project.id, proposalId, confirmed: true })
    assert.equal(applied.value.applied, true)
    assert.equal((await getCharacters(dir, project.id)).characters.find(item => item.id === char.id).fields.identity, '书院先生')
  })
})
