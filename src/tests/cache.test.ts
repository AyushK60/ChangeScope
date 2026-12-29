import { beforeEach, describe, expect, it } from 'vitest'
import { cacheKeyFor, clearGraphSnapshot, listRecentSnapshots, listSnapshotMeta, loadGraphSnapshot, saveGraphSnapshot, INDEX_KEY, type StorageLike } from '../ingest/cache'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import type { RepositoryGraph } from '../graph/types'

function memoryStorage(): StorageLike & { items: Map<string, string>; failNow: { value: boolean } } {
  const items = new Map<string, string>()
  const failNow = { value: false }
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failNow.value) throw new DOMException('quota', 'QuotaExceededError')
      items.set(key, value)
    },
    removeItem: (key: string) => { items.delete(key) },
    get length() { return items.size },
    key: (index: number) => [...items.keys()][index] ?? null,
    items,
    failNow,
  }
  return storage as StorageLike & { items: Map<string, string>; failNow: { value: boolean } }
}

const files = new Map<string, string>([
  ['src/index.ts', "import './core/app'\nexport { start } from './core/app'\n"],
  ['src/core/app.ts', "export function start() {}\nimport './core/app'"],
])

function makeGraph(identity = 'demo/repo', revision = '11111111'): RepositoryGraph {
  const repository: RepositoryGraph['repository'] = {
    source: 'github',
    identity,
    revision,
    analyzedAt: '2026-02-02T00:00:00.000Z',
    languages: ['javascript', 'typescript'],
  }
  const result = buildRepositoryGraphFromFiles(repository, files, { packageJsonText: '{"name":"demo"}', tsconfigText: null })
  result.graph.coverage.notes.push('fixture coverage note')
  return result.graph
}

describe('graph snapshot cache', () => {
  let storage = memoryStorage()
  beforeEach(() => { storage = memoryStorage() })

  it('saves, lists and reloads a valid snapshot unchanged', () => {
    const graph = makeGraph()
    const result = saveGraphSnapshot(graph, ['note'], storage)
    expect(result.saved).toBe(true)
    const metas = listSnapshotMeta(storage)
    expect(metas.length).toBe(1)
    expect(metas[0]).toMatchObject({ identity: 'demo/repo', revision: '11111111', nodeCount: 2 })
    const snapshot = loadGraphSnapshot(metas[0]!.key, storage)
    expect(snapshot?.graph.edges.length).toBe(graph.edges.length)
    expect(snapshot?.notes).toEqual(['note'])
  })

  it('keys snapshots by pinned revision — different SHAs coexist', () => {
    saveGraphSnapshot(makeGraph('demo/repo', 'aaaaaaaa'), [], storage)
    saveGraphSnapshot(makeGraph('demo/repo', 'bbbbbbbb'), [], storage)
    expect(listSnapshotMeta(storage).map((m) => m.revision).sort()).toEqual(['11111111'.slice(0, 0) + 'aaaaaaaa', 'bbbbbbbb'])
  })

  it('refuses to cache graphs that fail schema validation', () => {
    const bad = makeGraph()
    const broken = { ...bad, edges: [...bad.edges, { ...bad.edges[0]!, id: 'dup', evidence: [] }] as never }
    const result = saveGraphSnapshot(broken, [], storage)
    expect(result.saved).toBe(false)
    expect(result.reason).toContain('rejected')
    expect(listSnapshotMeta(storage)).toEqual([])
  })

  it('survives storage quota errors with an honest reason', () => {
    storage.failNow.value = true
    const result = saveGraphSnapshot(makeGraph(), [], storage)
    expect(result.saved).toBe(false)
    expect(result.reason).toContain('private mode')
  })

  it('drops damaged snapshots instead of rendering them', () => {
    const graph = makeGraph()
    saveGraphSnapshot(graph, [], storage)
    const key = cacheKeyFor({ source: 'github', identity: 'demo/repo', revision: '11111111' })
    storage.setItem(key, '{corrupted-json')
    expect(loadGraphSnapshot(key, storage)).toBeNull()
    expect(storage.getItem(key)).toBeNull()
  })

  it('caps the recent analyses index at eight entries', () => {
    for (let i = 0; i < 12; i += 1) saveGraphSnapshot(makeGraph('demo/repo', `rev${String(i).padStart(8, '0')}`), [], storage)
    expect(listSnapshotMeta(storage).length).toBe(8)
  })

  it('clear removes entry and listing row', () => {
    saveGraphSnapshot(makeGraph(), [], storage)
    const key = listSnapshotMeta(storage)[0]!.key
    clearGraphSnapshot(key, storage)
    expect(loadGraphSnapshot(key, storage)).toBeNull()
    expect(listSnapshotMeta(storage)).toEqual([])
    expect(storage.getItem(INDEX_KEY)).toBe('[]')
  })
})

it('ignores incomplete recent entries and keys outside the snapshot namespace', () => {
  const storage = memoryStorage()
  saveGraphSnapshot(makeGraph(), [], storage)
  const [valid] = listSnapshotMeta(storage)
  storage.setItem(INDEX_KEY, JSON.stringify([
    { ...valid, revision: null }, { ...valid, key: 'other-setting' },
    { ...valid, nodeCount: {} }, valid,
  ]))
  expect(listRecentSnapshots(storage)).toEqual([valid])
})

it('rejects corrupt snapshot metadata and mismatched revision keys before opening the graph', () => {
  const storage = memoryStorage()
  const graph = makeGraph()
  const key = cacheKeyFor({ source: 'github', identity: 'demo/repo', revision: '11111111' })
  for (const patch of [
    { repository: null }, { coverage: {} },
    { coverage: { ...graph.coverage, stats: {} } },
    { coverage: { ...graph.coverage, stats: { ...graph.coverage.stats, filesSkippedByReason: null } } },
    { coverage: { ...graph.coverage, notes: [{}] } },
    { repository: { ...graph.repository, revision: 'other' } },
  ]) {
    storage.setItem(key, JSON.stringify({ graph: { ...graph, ...patch }, notes: [] }))
    expect(loadGraphSnapshot(key, storage)).toBeNull()
  }
})
