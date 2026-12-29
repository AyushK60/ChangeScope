/**
 * M4 mixed-language real check (JS + Python in ONE repository) — the full
 * ingest-to-session path the UI uses (ingestPublicRepo → saveGraphSnapshot →
 * loadGraphSnapshot → session provenance), driven in-memory with a fake
 * GitHub API. No network. Asserts: both languages in coverage, NO
 * cross-language edges, node counts, and correct session provenance.
 */

import { describe, expect, it } from 'vitest'
import { ingestPublicRepo } from '../ingest/ingest'
import type { FetchLike } from '../ingest/github'
import { saveGraphSnapshot, loadGraphSnapshot, type StorageLike } from '../ingest/cache'
import { buildGraphIndex, validateRepositoryGraph } from '../graph/graphUtils'
import { moduleLabel } from '../graph/graphUtils'
import { isDemoSession, createAnalysisStore } from '../state/analysisStore'
import type { RepositoryGraph } from '../graph/types'

const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

const FILES: Record<string, string> = {
  'app.py': 'from tools import report\nimport json\n',
  'tools/__init__.py': 'from .report import build_report\n',
  'tools/report.py': 'import json\n',
  'src/index.js': "import { run } from './runner'\nimport express from 'express'\n",
  'src/runner.js': "import { run } from './runner'\nexport const run = () => {}\n",
  'scripts/audit.cjs': "const { audit } = require('../src/runner')\n",
}

function fakeGitHubFetch(): FetchLike {
  return async (input) => {
    const json = (body: unknown, status = 200) => ({
      ok: status < 400,
      status,
      headers: { get: () => '42' },
      json: async () => body,
      text: async () => JSON.stringify(body),
    })
    if (input.endsWith('/repos/octo/hybrid')) {
      return json({ full_name: 'octo/hybrid', default_branch: 'main', description: null, stargazers_count: 3 })
    }
    if (input.includes('/commits/')) {
      return json({ sha: 'f'.repeat(40), commit: { author: { date: '2026-05-01T00:00:00Z' } } })
    }
    if (input.includes('/git/trees/')) {
      return json({
        truncated: false,
        tree: Object.keys(FILES).map((path, i) => ({ path, type: 'blob', sha: `blob${i}`, size: FILES[path]!.length })),
      })
    }
    const sha = input.split('/').pop() ?? ''
    const index = Number(sha.replace('blob', ''))
    const path = Object.keys(FILES)[index]
    if (path) return json({ content: encode(FILES[path]!), encoding: 'base64' })
    throw new Error(`unmocked URL: ${input}`)
  }
}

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

describe('mixed JS + Python repository through the ingest-to-session path', () => {
  it('ingests both languages, keeps edges language-pure, saves and reopens honestly', async () => {
    const result = await ingestPublicRepo('octo/hybrid', { fetchLike: fakeGitHubFetch() })
    const graph: RepositoryGraph = result.graph

    // Graph contract holds (no dangling edges, evidence on every edge...).
    expect(validateRepositoryGraph(graph)).toEqual([])

    // Node counts match the code files actually ingested (all 6 are code).
    expect(graph.nodes).toHaveLength(Object.keys(FILES).length)
    expect(new Set(graph.nodes.map((n) => n.id))).toEqual(new Set(Object.keys(FILES)))

    // Both languages appear in coverage, derived from node data.
    expect(graph.repository.languages.sort()).toEqual(['javascript', 'python'])
    expect(graph.coverage.stats?.filesAnalyzedByLanguage).toEqual({ javascript: 3, python: 3 })

    // NO cross-language edges: every edge's endpoints share one language.
    const languageOf = new Map(graph.nodes.map((n) => [n.id, n.language]))
    for (const edge of graph.edges) {
      const sourceLanguage = languageOf.get(edge.source)
      const targetLanguage = languageOf.get(edge.target)
      expect(sourceLanguage, `edge ${edge.id} source language`).toBeDefined()
      expect(targetLanguage, `edge ${edge.id} target language`).toBeDefined()
      expect(sourceLanguage).toBe(targetLanguage)
    }

    // Python semantics survived the real path: relative imports resolve (PEP 328).
    expect(graph.edges.some((e) => e.source === 'tools/__init__.py' && e.target === 'tools/report.py')).toBe(true)
    // Absolute intra-package import resolves to the submodule.
    expect(graph.edges.some((e) => e.source === 'app.py' && e.target === 'tools/report.py')).toBe(true)
    const javascriptEdges = graph.edges.filter((e) => languageOf.get(e.source) === 'javascript')
    expect(javascriptEdges.length).toBeGreaterThan(0)
    expect(javascriptEdges.every((e) => languageOf.get(e.target) === 'javascript')).toBe(true)
    // require() syntax is counted in the structured record.
    expect(graph.coverage.stats?.requireSyntaxImports).toBe(1)

    // Save → reopen through the cache (the UI's revisit path).
    const storage = memoryStorage()
    const save = saveGraphSnapshot(graph, result.notes, storage)
    expect(save.saved).toBe(true)
    const key = `changescope:graph:v1:github:octo/hybrid@${'f'.repeat(40)}`
    const loaded = loadGraphSnapshot(key, storage)
    expect(loaded).not.toBeNull()
    expect(loaded!.graph.nodes).toHaveLength(graph.nodes.length)
    expect(loaded!.graph.coverage.stats?.filesAnalyzedByLanguage).toEqual({ javascript: 3, python: 3 })

    // Session provenance: real GitHub source, pinned revision, not demo.
    const session = {
      key,
      graph: loaded!.graph,
      index: buildGraphIndex(loaded!.graph),
      groupColors: new Map<string, string>(),
      provenance: {
        source: loaded!.graph.repository.source,
        sourceLabel: 'public GitHub repository',
        identity: loaded!.graph.repository.identity,
        revision: loaded!.graph.repository.revision,
        revisionShort: loaded!.graph.repository.revision?.slice(0, 10) ?? null,
        analyzedAt: loaded!.graph.repository.analyzedAt,
        notes: loaded!.notes,
        cached: true,
      },
    }
    expect(isDemoSession(session)).toBe(false)
    expect(session.provenance.revision).toBe('f'.repeat(40))
    expect(session.provenance.cached).toBe(true)
    expect(session.graph.repository.identity).toBe('octo/hybrid')
  })

  it('runs the same cached snapshot through the session store honestly', async () => {
    const result = await ingestPublicRepo('octo/hybrid', { fetchLike: fakeGitHubFetch() })
    const storage = memoryStorage()
    const store = createAnalysisStore({
      storage,
      ingest: () => Promise.resolve(result),
    })
    store.analyze('octo/hybrid')
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe(`snapshot:octo/hybrid@${'f'.repeat(40)}`)
      expect(analysis.session.graph.repository.languages.sort()).toEqual(['javascript', 'python'])
      expect(isDemoSession(analysis.session)).toBe(false)
    }
  })

  it('labels Python package markers readably (no bare __init__ collisions)', () => {
    expect(moduleLabel('tools/__init__.py')).toBe('tools/__init__')
    expect(moduleLabel('tools/report.py')).toBe('report')
    expect(moduleLabel('app.py')).toBe('app')
    // Two packages' __init__ files no longer share one label.
    const labels = new Set([
      moduleLabel('tools/__init__.py'),
      moduleLabel('other/__init__.py'),
    ])
    expect(labels.size).toBe(2)
  })
})
