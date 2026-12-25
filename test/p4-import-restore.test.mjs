import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { LibraryError } from '../core.js'
import { apply as applyHost } from '../index.js'
import { createProject, getProject, listProjects, saveCharacter } from '../project-store.js'
import { getChapterDraft, saveChapterDraft, saveChapterPlan } from '../project-outline.js'
import { withStoreTransaction } from '../transaction-store.js'
import { createFullBackup, locateBackup, previewRestoreProjectAsNew, applyRestoreProjectAsNew, verifyBackup } from '../backup.js'
import { importBookAsProject, previewImportAsProject } from '../import-project.js'

const execFileAsync = promisify(execFile)
const IMPORT_CLI = fileURLToPath(new URL('../import-project.mjs', import.meta.url))
const BACKUP_CLI = fileURLToPath(new URL('../backup-tool.mjs', import.meta.url))

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-p4-ir-'))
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
  return {
    owner: (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'owner' } }),
    stranger: (endpoint, payload = {}) => handler(endpoint, { sessionId: 's1', ...payload }, undefined, { principal: { kind: 'user' } }),
  }
}

async function exists(abs) {
  try { await stat(abs); return true } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

const BOOK_TXT = [
  '第一章 雨夜来信',
  '林晚在雨夜推开旧书店的门，桌上放着一封没有署名的信。',
  '第二章 门外脚步',
  '她拆开信纸，门外却传来缓慢而沉重的脚步声。',
  '第三章 朱砂印记',
  '信纸角落有一枚朱砂印，她决定立刻离开书店去查出处。',
].join('\n')

async function seedConfirmedTxtSource(dir) {
  const rpc = rpcHarness(dir)
  const res = await rpc.owner('import', {
    fileName: '原创书稿.txt',
    contentBase64: Buffer.from(BOOK_TXT, 'utf8').toString('base64'),
    title: '雨夜来信',
    rightsConfirmed: true,
    rights: { basis: '作者本人原创' },
  })
  assert.equal(res.ok, true, JSON.stringify(res.error))
  return res.value.source
}

test('P4-3 rights gate: sources.json unconfirmed rights and direct TXT without rights are rejected', async () => {
  await withTempDir(async dir => {
    const source = await seedConfirmedTxtSource(dir)
    await withStoreTransaction(dir, ({ sources }) => {
      const item = sources.sources.find(s => s.id === source.id)
      item.rights = { ...item.rights, confirmed: false }
      return true
    }, { kind: 'test-rights-toggle' })

    await assert.rejects(previewImportAsProject(dir, { sourceId: source.id }), error => error instanceof LibraryError && error.code === 'rights-required')
    await assert.rejects(importBookAsProject(dir, { sourceId: source.id }), error => error instanceof LibraryError && error.code === 'rights-required')
    await assert.rejects(previewImportAsProject(dir, { text: BOOK_TXT }), error => error instanceof LibraryError && error.code === 'rights-required')
    assert.equal((await listProjects(dir)).length, 0, 'rejected imports must not create any project')

    // Re-confirm in sources.json: even a conflicting CLI-style rightsConfirmed flag is irrelevant for sourceId.
    await withStoreTransaction(dir, ({ sources }) => {
      const item = sources.sources.find(s => s.id === source.id)
      item.rights = { ...item.rights, confirmed: true }
      return true
    }, { kind: 'test-rights-toggle' })
    const preview = await previewImportAsProject(dir, { sourceId: source.id, directory: '续写新书目录', title: '雨夜续写' })
    assert.equal(preview.chapterCount, 3)
    assert.equal(preview.totalChars > 50, true)
    assert.equal(preview.targetAvailable, true)
  })
})

test('P4-3 import-as-project: creates new project with draft v1 (草稿), never touches sources/library or existing projects', async () => {
  await withTempDir(async dir => {
    const source = await seedConfirmedTxtSource(dir)
    const sourcesBefore = await readFile(join(dir, '.dsh/novel-materials/sources.json'), 'utf8')
    const libraryBefore = await readFile(join(dir, '.dsh/novel-materials/library.json'), 'utf8')

    const result = await importBookAsProject(dir, { sourceId: source.id, title: '雨夜来信·续', directory: '雨夜来信续写', genre: '悬疑' })
    assert.equal(result.project.progress.chapters, 3)
    assert.equal(result.project.progress.byStatus['草稿'], 3)
    assert.equal(result.project.progress.draftVersions, 3)

    const draft1 = await getChapterDraft(dir, result.project.id, 'ch_001', 'v1')
    assert.match(draft1.content, /林晚在雨夜推开旧书店的门/)
    assert.equal(draft1.content.includes('门外却传来'), false, 'chapter 1 draft must not contain chapter 2 body')
    const draft3 = await getChapterDraft(dir, result.project.id, 'ch_003', 'v1')
    assert.match(draft3.content, /朱砂印/)

    assert.equal(await readFile(join(dir, '.dsh/novel-materials/sources.json'), 'utf8'), sourcesBefore, 'sources.json must not change')
    assert.equal(await readFile(join(dir, '.dsh/novel-materials/library.json'), 'utf8'), libraryBefore, 'library.json must not change')
    const provenance = JSON.parse(await readFile(join(dir, result.project.directory, '.novel/import-source.json'), 'utf8'))
    assert.equal(provenance.rights.confirmed, true)
    assert.equal(provenance.rights.origin, 'sources.json')

    const firstPremise = await readFile(join(dir, result.project.directory, '00_premise.md'), 'utf8')
    await assert.rejects(importBookAsProject(dir, { sourceId: source.id, directory: '雨夜来信续写' }), error => error instanceof LibraryError && error.code === 'project-exists')
    assert.equal(await readFile(join(dir, result.project.directory, '00_premise.md'), 'utf8'), firstPremise)

    // Direct TXT path + explicit rights confirmation; preview CLI is read-only and apply CLI creates new project.
    const txtPath = join(dir, '外部原稿.txt')
    await writeFile(txtPath, BOOK_TXT, 'utf8')
    const cliPreview = JSON.parse((await execFileAsync(process.execPath, [IMPORT_CLI, 'preview', dir, '--txt', txtPath, '--dir', '外部原稿导入', '--rights-confirmed'], { encoding: 'utf8' })).stdout)
    assert.equal(cliPreview.ok, true)
    assert.equal(cliPreview.mode, 'preview')
    assert.equal(await exists(join(dir, '外部原稿导入')), false, 'CLI preview must not create project directory')

    const cliApply = JSON.parse((await execFileAsync(process.execPath, [IMPORT_CLI, 'apply', dir, '--txt', txtPath, '--dir', '外部原稿导入', '--rights-confirmed'], { encoding: 'utf8' })).stdout)
    assert.equal(cliApply.ok, true)
    assert.equal(cliApply.project.progress.byStatus['草稿'], 3)

    // Owner RPC path + non-owner rejection.
    const rpc = rpcHarness(dir)
    assert.equal((await rpc.stranger('importProjectApply', { sourceId: source.id, directory: '不应创建' })).ok, false)
    const rpcPreview = await rpc.owner('importProjectPreview', { sourceId: source.id, directory: 'RPC导入作品', title: 'RPC续写' })
    assert.equal(rpcPreview.ok, true)
    assert.equal(rpcPreview.value.chapterCount, 3)
    const rpcApply = await rpc.owner('importProjectApply', { sourceId: source.id, directory: 'RPC导入作品', title: 'RPC续写' })
    assert.equal(rpcApply.ok, true, JSON.stringify(rpcApply.error))
    assert.equal(rpcApply.value.project.progress.byStatus['草稿'], 3)
  })
})

test('P4-4 restore-as-new-project: staging + validate + rename, duplicate rejection and original untouched', async () => {
  await withTempDir(async dir => {
    const pA = await createProject(dir, { title: '作品甲', genre: '古言' })
    const pB = await createProject(dir, { title: '作品乙', genre: '现言' })
    await saveCharacter(dir, pA.id, { name: '林晚', fields: { speechHabits: '简短' } })
    await saveChapterPlan(dir, pA.id, { id: 'ch_001', title: '开端' })
    await saveChapterPlan(dir, pB.id, { id: 'ch_001', title: '乙开端' })
    await saveChapterDraft(dir, pA.id, { chapter: 'ch_001', content: '第一章正文：林晚在雨夜推门而入。' })
    await saveChapterDraft(dir, pB.id, { chapter: 'ch_001', content: '乙书第一章独有正文内容。' })

    const manifest = await createFullBackup(dir, { kind: 'manual', label: 'p4-test' })
    const backupDir = await locateBackup(dir, manifest.id)
    const beforeAB = await readFile(join(dir, pA.directory, '05_drafts/ch_001/v1.md'), 'utf8')

    // Multi-project backup without sourceProject must be rejected as ambiguous.
    await assert.rejects(previewRestoreProjectAsNew(dir, manifest.id, { directory: '无指定来源' }), error => error instanceof LibraryError && error.code === 'project-ambiguous')

    const plan = await previewRestoreProjectAsNew(dir, manifest.id, { sourceProject: pA.directory, directory: '作品甲恢复版', title: '作品甲·备份新作' })
    assert.equal(plan.sourceDir, pA.directory)
    const applied = await applyRestoreProjectAsNew(dir, plan.id)
    assert.equal(applied.directory, '作品甲恢复版')
    assert.notEqual(applied.projectId, pA.id)
    assert.equal(applied.restoredFiles > 5, true)

    // Original A, original B and backup archive are all unchanged.
    assert.equal(await readFile(join(dir, pA.directory, '05_drafts/ch_001/v1.md'), 'utf8'), beforeAB)
    assert.equal((await verifyBackup(backupDir)).manifest.id, manifest.id)

    const restored = await getProject(dir, applied.projectId)
    assert.equal(restored.title, '作品甲·备份新作')
    assert.equal(restored.directory, '作品甲恢复版')
    assert.equal(restored.id, applied.projectId)
    const restoredDraft = await getChapterDraft(dir, applied.projectId, 'ch_001', 'v1')
    assert.equal(restoredDraft.content, '第一章正文：林晚在雨夜推门而入。')
    assert.notEqual((await getChapterDraft(dir, pB.id, 'ch_001', 'v1')).content, restoredDraft.content, 'must not restore files from another project in the same backup')
    const restoredCharacters = JSON.parse(await readFile(join(dir, '作品甲恢复版/.novel/project.json'), 'utf8'))
    assert.equal(restoredCharacters.id, applied.projectId, 'restored meta must use fresh non-colliding project id')

    // Single-use plan and leftover staging cleanup checks.
    await assert.rejects(applyRestoreProjectAsNew(dir, plan.id), error => error instanceof LibraryError && error.code === 'plan-used')
    assert.equal((await readdir(dir)).filter(name => name.includes('.staging')).length, 0)

    // Duplicate target rejected at preview; target created after preview rejected at apply.
    await assert.rejects(previewRestoreProjectAsNew(dir, manifest.id, { sourceProject: pA.directory, directory: pA.directory }), error => error instanceof LibraryError && error.code === 'project-exists')
    const racePlan = await previewRestoreProjectAsNew(dir, manifest.id, { sourceProject: pB.directory, directory: '预览后新增目录' })
    await mkdir(join(dir, '预览后新增目录'), { recursive: true })
    await writeFile(join(dir, '预览后新增目录/keep.txt'), '别动我', 'utf8')
    await assert.rejects(applyRestoreProjectAsNew(dir, racePlan.id), error => error instanceof LibraryError && error.code === 'project-exists')
    assert.equal(await readFile(join(dir, '预览后新增目录/keep.txt'), 'utf8'), '别动我')
    assert.equal((await readdir(dir)).filter(name => name.includes('.staging')).length, 0)

    // Corrupt project.json (with recomputed manifest hash so verifyBackup passes) must fail loadability validation.
    const corruptDir = join(dir, '.dsh/corrupt-backup-copy')
    await cp(backupDir, corruptDir, { recursive: true })
    const metaRel = `${pA.directory}/.novel/project.json`
    const metaAbs = join(corruptDir, 'files', ...metaRel.split('/'))
    await writeFile(metaAbs, '{ broken json', 'utf8')
    const manifestPath = join(corruptDir, 'manifest.json')
    const m = JSON.parse(await readFile(manifestPath, 'utf8'))
    const entry = m.files.find(f => f.path === metaRel)
    entry.size = Buffer.byteLength('{ broken json')
    entry.sha256 = createHash('sha256').update('{ broken json').digest('hex')
    await writeFile(manifestPath, JSON.stringify(m, null, 2))
    await assert.rejects(previewRestoreProjectAsNew(dir, corruptDir, { sourceProject: pA.directory, directory: '损坏备份不应生成' }), error => error instanceof LibraryError && error.code === 'invalid-project-meta')
    assert.equal(await exists(join(dir, '损坏备份不应生成')), false)

    // CLI preview-project / restore-project and owner RPC endpoints.
    const cliPrev = JSON.parse((await execFileAsync(process.execPath, [BACKUP_CLI, 'preview-project', dir, manifest.id, '--from', pA.directory, '--dir', 'CLI恢复作品'], { encoding: 'utf8' })).stdout)
    assert.equal(cliPrev.ok, true)
    const cliApply = JSON.parse((await execFileAsync(process.execPath, [BACKUP_CLI, 'restore-project', dir, cliPrev.plan.id], { encoding: 'utf8' })).stdout)
    assert.equal(cliApply.ok, true)
    assert.equal((await getProject(dir, cliApply.projectId)).directory, 'CLI恢复作品')

    const rpc = rpcHarness(dir)
    const rpcPrev = await rpc.owner('restoreProjectPreview', { backupId: manifest.id, sourceProject: pB.directory, directory: 'RPC恢复作品' })
    assert.equal(rpcPrev.ok, true, JSON.stringify(rpcPrev.error))
    const rpcApply = await rpc.owner('restoreProjectApply', { planId: rpcPrev.value.plan.id })
    assert.equal(rpcApply.ok, true)
    assert.equal((await getProject(dir, rpcApply.value.projectId)).directory, 'RPC恢复作品')
    assert.equal((await rpc.stranger('restoreProjectApply', { planId: rpcPrev.value.plan.id })).ok, false)
  })
})
