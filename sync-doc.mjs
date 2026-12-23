#!/usr/bin/env node
import { libraryPath, readLibrary, readSources, sourcesPath, syncDoc } from './core.js'

const workspace = process.argv[2] || process.cwd()
const cards = await readLibrary(libraryPath(workspace))
const sources = await readSources(sourcesPath(workspace))
console.log(await syncDoc(workspace, cards, sources))
