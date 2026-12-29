// List paths only. Never import a candidate to decide whether it is a test.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const expected = readdirSync(join(root, 'src/tests'), { withFileTypes: true })
  .filter(entry => entry.isFile() && /\.test\.(ts|mjs)$/.test(entry.name))
  .map(entry => 'src/tests/' + entry.name).sort()
assert(expected.length > 0, 'No ChangeScope tests found')

mkdirSync(join(root, 'tmp'), { recursive: true })
const probe = mkdtempSync(join(root, 'tmp', 'discovery-'))
const sentinels = ['outside.test.ts', 'outside.test.mjs'].map(name => join(probe, name))
try {
  for (const path of sentinels) writeFileSync(path, '// Discovery sentinel only\n')
  const listing = execFileSync(process.execPath, [
    join(root, 'node_modules/vitest/vitest.mjs'), 'list', '--filesOnly',
  ], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } })
  const actual = listing.trim().split(/\r?\n/).map(file => file.replaceAll('\\', '/')).sort()
  assert.deepEqual(actual, expected, 'Unexpected Vitest discovery. Inspect paths before running tests.')
  console.log('Verified', actual.length, 'test files directly under src/tests')
} finally {
  for (const path of sentinels) unlinkSync(path)
  rmdirSync(probe)
}
