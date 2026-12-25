#!/usr/bin/env node
/**
 * Local full-backup CLI. No network access is performed.
 *
 * Usage:
 *   node backup-tool.mjs backup <workspace> [--label "说明"] [--out <outside-dir>]
 *   node backup-tool.mjs list <workspace>
 *   node backup-tool.mjs verify <workspace> <backupIdOrPath>
 *   node backup-tool.mjs preview <workspace> <backupIdOrPath> [--mode merge|replace]
 *   node backup-tool.mjs apply <workspace> <planId>
 *   node backup-tool.mjs preview-project <workspace> <backupIdOrPath> --dir <newDir> [--from <sourceDir>] [--title "书名"]
 *   node backup-tool.mjs restore-project <workspace> <planId>
 */
import { resolve } from 'node:path'
import { LibraryError } from './core.js'
import { applyRestore, applyRestoreProjectAsNew, createFullBackup, listBackups, locateBackup, previewRestore, previewRestoreProjectAsNew, verifyBackup } from './backup.js'

function option(args, name) {
  const index = args.indexOf(name)
  if (index < 0) return ''
  const value = args[index + 1]
  return value && !value.startsWith('--') ? value : ''
}

async function run() {
  const [command, workspace, ...rest] = process.argv.slice(2)
  if (!workspace) throw new LibraryError('usage', '需要工作区路径。支持 backup / list / verify / preview / apply / preview-project / restore-project。')
  if (command === 'backup') {
    const out = option(rest, '--out')
    const manifest = await createFullBackup(workspace, {
      kind: 'manual',
      label: option(rest, '--label'),
      backupDirectory: out ? resolve(out) : undefined,
    })
    return { ok: true, backup: { id: manifest.id, kind: manifest.kind, label: manifest.label, createdAt: manifest.createdAt, fileCount: manifest.fileCount, totalBytes: manifest.totalBytes } }
  }
  if (command === 'list') return { ok: true, backups: await listBackups(workspace) }
  if (command === 'verify') {
    if (!rest[0]) throw new LibraryError('usage', '需要备份 ID 或目录。')
    const verified = await verifyBackup(await locateBackup(workspace, rest[0]))
    return { ok: true, id: verified.manifest.id, fileCount: verified.manifest.fileCount, verified: true, createdAt: verified.manifest.createdAt }
  }
  if (command === 'preview') {
    if (!rest[0]) throw new LibraryError('usage', '需要备份 ID 或目录。')
    return { ok: true, plan: await previewRestore(workspace, rest[0], { mode: option(rest, '--mode') === 'replace' ? 'replace' : 'merge' }) }
  }
  if (command === 'apply') {
    if (!rest[0]) throw new LibraryError('usage', '需要恢复预览计划 ID。')
    return { ok: true, ...(await applyRestore(workspace, rest[0])) }
  }
  if (command === 'preview-project') {
    if (!rest[0]) throw new LibraryError('usage', '需要备份 ID 或目录。')
    return { ok: true, plan: await previewRestoreProjectAsNew(workspace, rest[0], {
      directory: option(rest, '--dir'),
      sourceProject: option(rest, '--from'),
      title: option(rest, '--title'),
    }) }
  }
  if (command === 'restore-project') {
    if (!rest[0]) throw new LibraryError('usage', '需要恢复为新项目预览计划 ID。')
    return { ok: true, ...(await applyRestoreProjectAsNew(workspace, rest[0])) }
  }
  throw new LibraryError('usage', '未知备份命令。支持 backup / list / verify / preview / apply / preview-project / restore-project。')
}

run().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
