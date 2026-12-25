#!/usr/bin/env node
/**
 * Import your own TXT book as a brand-new project for continuation (P4-3).
 * Default command is read-only `preview`; `apply` creates a NEW project folder
 * and refuses to overwrite or merge into any existing directory.
 *
 * Usage:
 *   node import-project.mjs preview <workspace> (--source-id <id> | --txt <file.txt> | --text-file <path>) [--title "..."] [--dir "..."] [--genre "..."] [--rights-confirmed] [--basis "..."]
 *   node import-project.mjs apply <workspace> (--source-id <id> | --txt <file.txt>) [--title "..."] [--dir "..."] [--rights-confirmed]
 *
 * `--rights-confirmed` is only for direct TXT files without a sources.json
 * record; `--source-id` always requires source.rights.confirmed === true in
 * sources.json and cannot be bypassed by CLI flags.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { LibraryError } from './core.js'
import { importBookAsProject, previewImportAsProject } from './import-project.js'

function option(args, name) {
  const index = args.indexOf(name)
  if (index < 0) return ''
  const value = args[index + 1]
  return value && !value.startsWith('--') ? value : ''
}

async function run() {
  const args = process.argv.slice(2)
  let command = args[0]
  let workspace
  let rest
  if (command === 'preview' || command === 'apply') {
    workspace = args[1]
    rest = args.slice(2)
  } else {
    workspace = command
    command = 'preview'
    rest = args.slice(1)
  }
  if (!workspace) throw new LibraryError('usage', '需要工作区路径。用法：preview|apply <workspace> (--source-id <id> | --txt <file.txt>) [--rights-confirmed]。')
  const sourceId = option(rest, '--source-id')
  const txtPath = option(rest, '--txt')
  const textFile = option(rest, '--text-file')
  const input = {
    sourceId,
    filePath: txtPath ? resolve(txtPath) : '',
    title: option(rest, '--title'),
    directory: option(rest, '--dir'),
    genre: option(rest, '--genre'),
    rightsConfirmed: rest.includes('--rights-confirmed'),
    rightsBasis: option(rest, '--basis'),
  }
  if (textFile) {
    input.text = (await readFile(resolve(textFile), 'utf8')).replace(/^\uFEFF/, '')
  }
  if (command === 'preview') {
    const preview = await previewImportAsProject(workspace, input)
    return { ok: true, mode: 'preview', ...preview, note: '仅预览，未创建或修改任何项目；确认后使用 apply 执行导入。' }
  }
  const result = await importBookAsProject(workspace, input)
  return { ok: true, mode: 'apply', ...result }
}

run().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  if (error instanceof LibraryError) console.error(`${error.code}: ${error.message}`)
  else console.error(error?.stack || String(error))
  process.exit(1)
})
