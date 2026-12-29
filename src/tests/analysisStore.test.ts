/**
 * M4 honesty contracts for the analysis session store, verified headlessly
 * with an injectable ingest (no network, no DOM):
 *   - a failed/invalid/404/rate-limited/too-large analysis leaves the store in
 *     'error' with NO session and NEVER substitutes the synthetic graph;
 *   - a run-token race cannot let an in-flight analysis replace the demo;
 *   - unsaved real graphs carry the honest `live:` key;
 *   - a quota-blocked save still opens the graph, marked not cached;
 *   - the demo is the only session labelled synthetic.
 */

import { describe, expect, it } from 'vitest'
import { createAnalysisStore, isDemoSession, type AnalysisStore } from '../state/analysisStore'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import type { IngestProgress, IngestResult } from '../ingest/ingest'
import { InvalidInputError, RepoTooLargeError } from '../ingest/ingest'
import { GitHubError, GitHubRateLimitError } from '../ingest/github'
import type { RepositoryGraph } from '../graph/types'
import type { StorageLike } from '../ingest/cache'

function memoryStorage(failSetItem = false): StorageLike & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      if (failSetItem) throw new DOMException('quota exceeded', 'QuotaExceededError')
      items.set(key, value)
    },
    removeItem: (key) => { items.delete(key) },
    get length() { return items.size },
    key: (index) => [...items.keys()][index] ?? null,
    items,
  }
}

function realGraph(identity = 'octo/real'): RepositoryGraph {
  const repository: RepositoryGraph['repository'] = {
    source: 'github',
    identity,
    revision: 'd'.repeat(40),
    analyzedAt: '2026-04-01T00:00:00.000Z',
    languages: ['javascript'],
  }
  const files = new Map<string, string>([
    ['src/main.js', "import { helper } from './helper'\n"],
    ['src/helper.js', 'export const helper = 1'],
  ])
  return buildRepositoryGraphFromFiles(repository, files, { packageJsonText: null, tsconfigText: null }).graph
}

function resultOf(graph: RepositoryGraph, fullName = graph.repository.identity): IngestResult {
  return {
    graph,
    notes: ['coverage note'],
    headSha: graph.repository.revision ?? 'e'.repeat(40),
    fullName,
    defaultBranch: 'main',
  }
}

type IngestStub = (url: string, token: string | null, onProgress: (p: IngestProgress) => void) => Promise<IngestResult>

const neverIngest: IngestStub = () => new Promise(() => undefined)

function makeStore(ingest: IngestStub, storage: StorageLike = memoryStorage()): AnalysisStore {
  return createAnalysisStore({ storage, ingest: (url, token, progress) => ingest(url, token, progress) })
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5))

describe('failed analyses never substitute the synthetic graph', () => {
  it.each([
    ['invalid URL', () => Promise.reject(new InvalidInputError('Not a recognized public GitHub URL.'))],
    ['not found (404)', () => Promise.reject(new GitHubError('GitHub API returned 404 for /repos/octo/ghost', 404))],
    ['rate limited', () => Promise.reject(new GitHubRateLimitError('GitHub API rate limit exhausted; analysis aborted (no partial fake data).', '2026-04-01T01:00:00Z'))],
    ['too large', () => Promise.reject(new RepoTooLargeError('Repository tree is too large for bounded analysis.'))],
    ['network failure', () => Promise.reject(new GitHubError('Network request to api.github.com failed: TypeError: offline', 0))],
  ])('%s → error state, no session, no demo graph', async (_name, behavior) => {
    const store = makeStore(behavior)
    store.analyze('https://github.com/octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('error')
    if (analysis.kind === 'error') {
      expect(analysis.message).not.toContain('undefined')
    }
    // The synthetic graph is nowhere in the store: no ready session exists.
    expect(store.getSnapshot().analysis.kind).not.toBe('ready')
    expect(isDemoSession(null)).toBe(false)
  })

  it('a graph-contract violation also refuses to open a session', async () => {
    const bad = realGraph()
    bad.edges.push({ id: 'dep:x=>y:import', source: 'ghost-file.js', target: 'src/helper.js', relationType: 'import', evidence: [{ file: 'ghost-file.js', origin: 'test' }] })
    const store = makeStore(() => Promise.resolve(resultOf(bad)))
    store.analyze('octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('error')
    expect(JSON.stringify(store.getSnapshot())).not.toContain('synthetic-fixture')
  })
})

describe('run-token race — demo click while a GitHub analysis is in flight', () => {
  it('the in-flight result is discarded; the demo stays', async () => {
    let resolveIngest: ((result: IngestResult) => void) | null = null
    const store = makeStore(() => new Promise<IngestResult>((resolve) => { resolveIngest = resolve }))
    store.analyze('octo/real')
    await settle()
    expect(store.getSnapshot().analysis.kind).toBe('loading')

    store.loadDemo()
    expect(store.getSnapshot().analysis.kind).toBe('ready')
    const demoAnalysis = store.getSnapshot().analysis
    expect(demoAnalysis.kind === 'ready' ? demoAnalysis.session.key : 'not-ready').toBe('synthetic-fixture')

    // The analysis finishes late — it must NOT replace the user's demo choice.
    resolveIngest!(resultOf(realGraph()))
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe('synthetic-fixture')
      expect(isDemoSession(analysis.session)).toBe(true)
      expect(analysis.session.graph.repository.identity).toBe('aurora/synthetic-monorepo')
    }
  })

  it('a cached load during an in-flight analysis wins too', async () => {
    let resolveIngest: ((result: IngestResult) => void) | null = null
    const storage = memoryStorage()
    // Seed one cached snapshot through a completed successful analysis.
    const saver = createAnalysisStore({ storage, ingest: () => Promise.resolve(resultOf(realGraph())) })
    saver.analyze('octo/real')
    await settle()
    expect(storage.items.size).toBeGreaterThan(0)
    const cacheKey = [...storage.items.keys()].find((k) => k.startsWith('changescope:graph:'))!
    const emptyStore = createAnalysisStore({ storage, ingest: () => new Promise<IngestResult>((resolve) => { resolveIngest = resolve }) })
    emptyStore.analyze('octo/other')
    await settle()
    emptyStore.loadCached(cacheKey)
    resolveIngest!(resultOf(realGraph('octo/other')))
    await settle()
    const { analysis } = emptyStore.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe(cacheKey)
      expect(analysis.session.provenance.cached).toBe(true)
    }
  })
})

describe('honest session keys for real graphs', () => {
  it('formats a GitHub epoch-seconds rate-limit reset without "Invalid Date"', async () => {
    const store = makeStore(() => Promise.reject(new GitHubRateLimitError('GitHub API rate limit exhausted; analysis aborted (no partial fake data).', '1787038544')))
    store.analyze('octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('error')
    if (analysis.kind === 'error') {
      expect(analysis.title).toBe('GitHub rate limit reached')
      expect(analysis.message).not.toContain('Invalid Date')
      expect(analysis.message).toMatch(/resets \d{1,2}:\d{2}:\d{2}/)
    }
  })

  it('an unsaved real graph keys as live:<fullName>@<sha> and is not demo', async () => {
    const store = makeStore(() => Promise.resolve(resultOf(realGraph())), memoryStorage(true))
    store.analyze('octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe(`live:octo/real@${'d'.repeat(40)}`)
      expect(isDemoSession(analysis.session)).toBe(false)
      expect(analysis.session.key).not.toContain('synthetic')
      expect(analysis.session.provenance.sourceLabel).toBe('public GitHub repository')
    }
  })

  it('a saved real graph keys as snapshot:<fullName>@<sha>', async () => {
    const storage = memoryStorage()
    const store = makeStore(() => Promise.resolve(resultOf(realGraph())), storage)
    store.analyze('octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe(`snapshot:octo/real@${'d'.repeat(40)}`)
      expect(analysis.session.provenance.cached).toBe(true)
    }
  })

  it('a quota-blocked save still opens the graph, labelled not cached', async () => {
    const storage = memoryStorage(true)
    const store = makeStore(() => Promise.resolve(resultOf(realGraph())), storage)
    store.analyze('octo/real')
    await settle()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(analysis.session.key).toBe(`live:octo/real@${'d'.repeat(40)}`)
      expect(analysis.session.provenance.cached).toBe(false)
      expect(store.getSnapshot().recents).toHaveLength(0)
    }
  })
})

describe('demo labelling', () => {
  it('only the demo session is synthetic, and its provenance says so', () => {
    const store = makeStore(neverIngest)
    store.loadDemo()
    const { analysis } = store.getSnapshot()
    expect(analysis.kind).toBe('ready')
    if (analysis.kind === 'ready') {
      expect(isDemoSession(analysis.session)).toBe(true)
      expect(analysis.session.provenance.sourceLabel).toBe('synthetic demo')
      expect(analysis.session.graph.repository.source).toBe('synthetic')
    }
  })

  it('exit clears the session', async () => {
    const store = makeStore(() => Promise.resolve(resultOf(realGraph())))
    store.analyze('octo/real')
    await settle()
    store.exit()
    expect(store.getSnapshot().analysis.kind).toBe('idle')
  })
})
