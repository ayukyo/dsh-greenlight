// Build the GitHub Release title and notes for one version out of CHANGELOG.md.
//
// The workflow runs this right after `npm publish`, so the Releases page and npm
// can never drift apart again: the notes are the CHANGELOG section of the version
// that was just published, and the title follows the house style
// `Greenlight X.Y.Z · <subtitle>`.
//
// Usage: node .github/scripts/release-notes.mjs <version> <notes.md> <title.txt>

import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const CHANGELOG = fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url))
const [version, notesPath, titlePath] = process.argv.slice(2)

if (version === undefined || notesPath === undefined || titlePath === undefined) {
  console.error('usage: node release-notes.mjs <version> <notes.md> <title.txt>')
  process.exit(2)
}
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`release-notes: "${version}" is not an X.Y.Z version`)
  process.exit(2)
}

const text = await readFile(CHANGELOG, 'utf8')
const lines = text.split(/\r?\n/)

// Collect every "## X.Y.Z" heading so a section runs until the next one.
const heads = []
lines.forEach((line, index) => {
  const match = /^## (\d+\.\d+\.\d+)\s*$/.exec(line)
  if (match !== null) heads.push({ version: match[1], index })
})

const at = heads.findIndex(head => head.version === version)
let title = `Greenlight ${version}`
let notes = `## ${version}\n`

if (at === -1) {
  // A missing section must not turn a finished publish red: the release carries the
  // version alone and the run shows why.
  console.log(`::warning::CHANGELOG.md has no "## ${version}" section; the release only names the version.`)
} else {
  const end = at + 1 < heads.length ? heads[at + 1].index : lines.length
  const chunk = lines.slice(heads[at].index + 1, end)
  // The first bold line is the human title of the release ("**项目复制**").
  const boldAt = chunk.findIndex(line => /^\*\*(.+)\*\*\s*$/.test(line))
  const subtitle = boldAt === -1 ? '' : /^\*\*(.+)\*\*\s*$/.exec(chunk[boldAt])[1]
  const body = chunk.filter((_, index) => index !== boldAt).join('\n').trim()
  if (subtitle !== '') title = `Greenlight ${version} · ${subtitle}`
  notes = (subtitle === '' ? `## ${version}` : `## ${version} · ${subtitle}`) + (body === '' ? '' : `\n\n${body}`)
}

await writeFile(notesPath, notes, 'utf8')
await writeFile(titlePath, title, 'utf8')
console.log(`release-notes: ${version} -> "${title}" (${notes.length} chars)`)