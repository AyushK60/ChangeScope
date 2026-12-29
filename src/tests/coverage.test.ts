/**
 * M4 structured coverage: buildGraph/ingest must return machine-readable stats,
 * the cache must still load pre-M4 snapshots without them, and the coverage
 * panel model must say "not recorded" — never a fabricated zero.
 */

import { describe, expect, it } from 'vitest'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import { ingestPublicRepo, DEFAULT_MAX_FILES } from '../ingest/ingest'
import type { FetchLike } from '../ingest/github'
import { coverageModel, NOT_RECORDED } from '../graph/coverage'
import { saveGraphSnapshot, loadGraphSnapshot, type StorageLike } from '../ingest/cache'
import type { RepositoryGraph } from '../graph/types'

const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

function memoryStorage(): StorageLike {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) },
    get length() { return items.size },
    key: (index) => [...items.keys()][index] ?? null,
  }
}

describe('buildGraph structured coverage stats', () => {
  it('records per-language file counts, import totals, external reasons and unresolved', () => {
    const repository: RepositoryGraph['repository'] = {
      source: 'github',
      identity: 'octo/mixed',
      revision: 'a'.repeat(40),
      analyzedAt: '2026-03-01T00:00:00.000Z',
      languages: [],
    }
    const files = new Map<string, string>([
      ['src/index.ts', "import { app } from './app'\nimport fs from 'node:fs'\nimport lodash from 'lodash'\nconst lazy = () => import('./lazy')\nconst old = require('./legacy')\n"],
      ['src/app.ts', "export const app = 1\nimport './index'\n"],
      ['src/missing-helper.ts', "import { nope } from './not-here'\n"],
      ['pkg/__init__.py', 'from . import signer\nimport json\nimport notapackage\n'],
      ['pkg/signer.py', 'import json\n'],
    ])
    const result = buildRepositoryGraphFromFiles(repository, files, { packageJsonText: null, tsconfigText: null })
    const stats = result.graph.coverage.stats
    expect(stats).toBeDefined()
    expect(stats!.filesAnalyzedByLanguage).toEqual({ python: 2, typescript: 3 })
    expect(stats!.importsAnalyzed).toBe(11)
    expect(stats!.unresolved).toBe(3)
    expect(stats!.dynamicImports).toBe(1)
    expect(stats!.requireSyntaxImports).toBe(1)
    expect(stats!.repositoryCodeFiles).toBe(5)
    // node:fs is stdlib-ish, lodash/lodash-style names are third-party; both
    // must be grouped by the resolver's stated reason, never merged.
    expect(Object.keys(stats!.externalImportsByReason).length).toBeGreaterThanOrEqual(1)
    const externalTotal = Object.values(stats!.externalImportsByReason).reduce((a, b) => a + b, 0)
    expect(externalTotal).toBe(stats!.externalImports)
    expect(stats!.externalImports).toBe(5) // node:fs, lodash, json, notapackage, json
    expect(stats!.pythonStarImports).toBeDefined()
    // Python limit numbers travel with the record.
    expect(result.graph.coverage.notes.join(' ')).toContain('Python limits')
  })
})

function mixedRepoFetch(): FetchLike {
  const blobOf = new Map<string, string>([
    ['b1', "import x from './x'\nimport vendoredThing from 'left-pad'\n"],
    ['b2', 'import json\nimport thirdparty\nimportlib.import_module(dynamic_name)\n'],
    ['b3', 'import json\n'],
  ])
  return async (input) => {
    const json = (body: unknown, status = 200) => ({
      ok: status < 400,
      status,
      headers: { get: () => '58' },
      json: async () => body,
      text: async () => JSON.stringify(body),
    })
    if (input.endsWith('/repos/octo/mixed')) {
      return json({ full_name: 'octo/mixed', default_branch: 'main', description: null, stargazers_count: 1 })
    }
    if (input.includes('/commits/')) {
      return json({ sha: 'c'.repeat(40), commit: { author: { date: '2026-03-01T00:00:00Z' } } })
    }
    if (input.includes('/git/trees/')) {
      return json({
        truncated: false,
        tree: [
          { path: 'src/index.js', type: 'blob', sha: 'b1', size: 64 },
          { path: 'pkg/__init__.py', type: 'blob', sha: 'b2', size: 64 },
          { path: 'pkg/stdlib_user.py', type: 'blob', sha: 'b3', size: 16 },
          { path: 'vendor/dep.js', type: 'blob', sha: 'b4', size: 10 },
          { path: 'big.py', type: 'blob', sha: 'b5', size: 999999 },
          { path: 'README.md', type: 'blob', sha: 'b6', size: 10 },
        ],
      })
    }
    const sha = input.split('/').pop() ?? ''
    if (blobOf.has(sha)) return json({ content: encode(blobOf.get(sha)!), encoding: 'base64' })
    throw new Error('blob fetch failed on purpose (download-failure coverage)')
  }
}

describe('ingest extends coverage stats with repository-level skip reasons', () => {
  it('records vendored, oversized, dynamic and failed-download skips plus tree totals', async () => {
    const result = await ingestPublicRepo('octo/mixed', { fetchLike: mixedRepoFetch() })
    const stats = result.graph.coverage.stats
    expect(stats).toBeDefined()
    // 3 analyzed + 1 vendored + 1 oversized = 5 code files the tree listed
    expect(stats!.repositoryCodeFiles).toBe(5)
    expect(stats!.filesSkippedByReason).toMatchObject({ vendored: 1, 'oversized (per-file cap)': 1 })
    expect(stats!.filesAnalyzedByLanguage).toEqual({ javascript: 1, python: 2 })
    expect(stats!.pythonDynamicNonLiteral).toBe(1)
    expect(stats!.externalImportsByReason).toBeDefined()
    const notes = result.graph.coverage.notes.join(' ')
    expect(notes).toContain('vendored')
    expect(notes).toContain('per-file size limit')
  })

  it('states the DEFAULT_MAX_FILES cap honestly when it truncates the survey', async () => {
    const TOTAL = DEFAULT_MAX_FILES + 40 // 200 code files in the tree
    const fetch: FetchLike = async (input) => {
      const json = (body: unknown, status = 200) => ({
        ok: status < 400,
        status,
        headers: { get: () => '58' },
        json: async () => body,
        text: async () => JSON.stringify(body),
      })
      if (input.endsWith('/repos/octo/mixed')) {
        return json({ full_name: 'octo/mixed', default_branch: 'main', description: null, stargazers_count: 1 })
      }
      if (input.includes('/commits/')) {
        return json({ sha: 'c'.repeat(40), commit: { author: { date: '2026-03-01T00:00:00Z' } } })
      }
      if (input.includes('/git/trees/')) {
        return json({
          truncated: false,
          tree: Array.from({ length: TOTAL }, (_, i) => ({
            path: `src/m${String(i).padStart(3, '0')}.js`,
            type: 'blob',
            sha: `s${i}`,
            size: 10,
          })),
        })
      }
      if (/git\/blobs\/s\d+$/.test(input)) {
        return json({ content: encode('export const x = 1\n'), encoding: 'base64' })
      }
      throw new Error(`unmocked URL: ${input}`)
    }
    const result = await ingestPublicRepo('octo/mixed', { fetchLike: fetch, maxFiles: 20 })
    const stats = result.graph.coverage.stats!
    expect(stats.repositoryCodeFiles).toBe(TOTAL)
    expect(stats.filesAnalyzedByLanguage).toEqual({ javascript: 20 })
    expect(stats.filesSkippedByReason['beyond max-files cap']).toBe(TOTAL - 20)
    const model = coverageModel(result.graph)
    expect(model.truncation).toContain(`20 of ${TOTAL} code files`)
    expect(model.truncation).toContain('only part of the repository')
  })
})

describe('coverage back-compat — pre-M4 cached snapshots', () => {
  it('loads a snapshot without stats and renders "not recorded", never zeros', () => {
    const repository: RepositoryGraph['repository'] = {
      source: 'github',
      identity: 'old/repo',
      revision: 'b'.repeat(40),
      analyzedAt: '2025-12-01T00:00:00.000Z',
      languages: ['javascript'],
    }
    const files = new Map<string, string>([['src/a.ts', "import './b'\n"], ['src/b.ts', 'export {}']])
    const graph = buildRepositoryGraphFromFiles(repository, files, { packageJsonText: null, tsconfigText: null }).graph
    const storage = memoryStorage()
    const save = saveGraphSnapshot(graph, ['note'], storage)
    expect(save.saved).toBe(true)

    // Simulate a pre-M4 record: strip the structured stats from stored JSON.
    const entryKey = `changescope:graph:v1:github:old/repo@${'b'.repeat(40)}`
    const stored = JSON.parse(storage.getItem(entryKey)!) as Record<string, unknown>
    const storedGraph = stored.graph as RepositoryGraph
    expect(storedGraph.coverage.stats).toBeDefined() // sanity: newer graphs carry it
    delete storedGraph.coverage.stats
    storage.setItem(entryKey, JSON.stringify(stored))

    const loaded = loadGraphSnapshot(entryKey, storage)
    expect(loaded).not.toBeNull()
    expect(loaded!.graph.coverage.stats).toBeUndefined()
    // Validation still passes on the legacy shape.
    const model = coverageModel(loaded!.graph)
    expect(model.truncation).toBeNull()
    for (const row of model.rows) {
      if (row.label === 'Files analyzed') {
        expect(row.recorded).toBe(true)
        expect(row.value).toBe('2')
      } else if (row.label.startsWith('Files skipped (non-code')) {
        expect(row.recorded).toBe(true)
        expect(row.value).toBe('0')
      } else {
        expect(row.recorded).toBe(false)
        expect(row.value).toBe(NOT_RECORDED)
      }
    }
  })
})
