#!/usr/bin/env node
/**
 * Build pinyin-data.json from the Unicode Han Database (Unihan) kMandarin field.
 *
 * Source: https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip
 *         -> Unihan_Readings.txt (property kMandarin)
 * License: Unicode License V3 (see THIRD_PARTY_NOTICES.md)
 *
 * Usage:
 *   1. Download Unihan.zip from unicode.org and extract Unihan_Readings.txt.
 *   2. node scripts/build-pinyin-data.mjs <path-to-Unihan_Readings.txt>
 *
 * Output: a flat JSON object mapping one CJK character to one lowercase ASCII
 * pinyin reading (tone marks removed, ü written as v). When kMandarin lists
 * more than one reading for a character, the first one is kept. The output is
 * only used to transliterate book titles into ASCII skill ids; it is not a
 * general-purpose pronunciation dictionary.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const input = process.argv[2]
if (!input) {
  console.error('Usage: node scripts/build-pinyin-data.mjs <path-to-Unihan_Readings.txt>')
  process.exit(1)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'pinyin-data.json')
const raw = await readFile(input, 'utf8')

/** Convert a tone-marked pinyin syllable to lowercase ASCII. */
function toAscii(syllable) {
  return syllable
    .replace(/[üǖǘǚǜ]/g, 'v')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

const map = {}
let rows = 0
let skipped = 0
for (const line of raw.split(/\r?\n/)) {
  const match = /^U\+([0-9A-F]+)\tkMandarin\t(.+)$/.exec(line)
  if (!match) continue
  rows += 1
  const char = String.fromCodePoint(parseInt(match[1], 16))
  const reading = toAscii(match[2].trim().split(/\s+/)[0])
  if (!reading) {
    skipped += 1
    continue
  }
  map[char] = reading
}

if (rows === 0) {
  console.error('No kMandarin records found. Is this an Unihan_Readings.txt file?')
  process.exit(1)
}

await writeFile(output, JSON.stringify(map) + '\n', 'utf8')
console.log(JSON.stringify({ output: 'pinyin-data.json', rows, mapped: Object.keys(map).length, skipped }))
