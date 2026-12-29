/**
 * M7 independent negative tests — untrusted JSON at every boundary.
 *
 * tsconfig/package.json text, cached snapshots, index metadata, boundary rules
 * and the ref cache are all text a page can be handed from a previous session
 * (or a compromised origin). Contract: invalid input is rejected or dropped
 * with a typed outcome, valid neighbours still load, loading never throws and
 * Object.prototype is never polluted.
 */

import { describe, expect, it } from 'vitest'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import { loadGraphSnapshot, listSnapshotMeta, saveGraphSnapshot, INDEX_KEY } from '../ingest/cache'
import { parseTsconfigAliases } from '../ingest/resolver'
import { loadBoundaryRules, saveBoundaryRules, BOUNDARY_STORAGE_PREFIX } from '../state/boundaryRules'
import { readRefCache, refCacheKey, resolveFromCache } from '../state/compareCache'
import { validateRepositoryGraph } from '../graph/graphUtils'
import { fakeStorage, makeEdge, makeGraph, makeGroup, makeNode } from './helpers/hostile'

function snapshotText(graph: unknown, notes: unknown = []): string {
  return JSON.stringify({
    key: 'changescope:graph:v1:github:acme/widget@' + 'a'.repeat(40),
    savedAt: '2026-01-01T00:00:00.000Z',
    source: 'github',
    identity: 'acme/widget',
    revision: 'a'.repeat(40),
    graph,
    notes,
  })
}

function expectCleanPrototype(): void {
  expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  expect(({} as Record<string, unknown>).injected).toBeUndefined()
  expect(Object.keys(Object.prototype)).toEqual([])
}

describe('tsconfig and package.json text', () => {
  it('parses BOM + comments + trailing commas, and rejects garbage without throwing', () => {
    const good = '\ufeff{ // leading comment\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*",], }, },\n}'
    expect(parseTsconfigAliases(good, '').aliases).toEqual([{ from: '@/*', to: 'src' }])
    for (const text of ['', '{', 'null', '[]', '"text"', '{ "compilerOptions": 5 }', '\u0000\u0001']) {
      expect(() => parseTsconfigAliases(text, '')).not.toThrow()
    }
  })

  it('handles 5 MB, 100k-deep nesting and __proto__ keys inside the bound', () => {
    const big = `{"compilerOptions":{"paths":{"@/*":["src/*"]}},"pad":"${'x'.repeat(5_000_000)}"}`
    const deep = '['.repeat(100_000)
    const proto = '{"compilerOptions":{"paths":{"__proto__":["src/*"],"constructor":["src/*"]}}}'
    const started = performance.now()
    expect(parseTsconfigAliases(big, '').aliases.length).toBe(1)
    expect(() => parseTsconfigAliases(deep, '')).not.toThrow()
    expect(() => {
      const parsed = parseTsconfigAliases(proto, '')
      expect(Array.isArray(parsed.aliases)).toBe(true)
    }).not.toThrow()
    expect(performance.now() - started).toBeLessThan(3000)
    expectCleanPrototype()
  })

  it('builds a graph from hostile package.json/tsconfig text without throwing', () => {
    const files = new Map([
      ['src/a.ts', "import { b } from './b'\nexport const a = b\n"],
      ['src/b.ts', 'export const b = 1\n'],
    ])
    const hostilePackage = `{"name":"__proto__","dependencies":${JSON.stringify(Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`p${i}`, '1.0.0'])))},"pad":"${'x'.repeat(1_000_000)}"}`
    const hostileTs = `${'['.repeat(50_000)}`
    const { graph } = buildRepositoryGraphFromFiles(
      { source: 'github', identity: 'acme/widget', revision: 'b'.repeat(40), analyzedAt: '2026-01-01T00:00:00.000Z', languages: [] },
      files,
      { packageJsonText: hostilePackage, tsconfigText: hostileTs },
    )
    expect(validateRepositoryGraph(graph)).toEqual([])
    expect(graph.nodes.length).toBe(2)
    expectCleanPrototype()
  })
})

describe('cached snapshots', () => {
  it('rejects wrong schema versions, dangling edges, duplicates and empty evidence', () => {
    const cases: Array<[string, string]> = []
    const base = makeGraph()
    cases.push(['wrong schema', snapshotText({ ...base, schemaVersion: '9.9' })])
    cases.push(['dangling edge', snapshotText({ ...base, edges: [makeEdge('src/a.ts', 'src/missing.ts')] })])
    cases.push(['duplicate node', snapshotText({ ...base, nodes: [makeNode('src/a.ts'), makeNode('src/a.ts')] })])
    cases.push(['duplicate edge', snapshotText({ ...base, edges: [makeEdge('src/a.ts', 'src/b.ts'), makeEdge('src/a.ts', 'src/b.ts')] })])
    cases.push(['empty evidence', snapshotText({ ...base, edges: [makeEdge('src/a.ts', 'src/b.ts', { evidence: [] })] })])
    for (const [name, text] of cases) {
      const storage = fakeStorage()
      storage.data.set('k', text)
      expect(loadGraphSnapshot('k', storage), name).toBeNull()
      expect(storage.data.has('k'), `${name} should be dropped`).toBe(false)
    }
  })

  it('never throws on malformed shapes, NaN/Infinity or notes of the wrong type', () => {
    const malformed = [
      'null',
      '[]',
      '"text"',
      '{"graph":null,"notes":[]}',
      '{"graph":"x","notes":[]}',
      '{"graph":{},"notes":[]}',
      '{"graph":{"schemaVersion":"0.1","nodes":"nope","edges":{},"groups":5},"notes":[]}',
      '{"graph":{"schemaVersion":"0.1","nodes":[null,5,{"id":5}],"edges":[null,{"id":5}],"groups":[null,{"id":5}]},"notes":[]}',
      snapshotText({ schemaVersion: '0.1', nodes: 'x', edges: [], groups: [], unresolved: [], coverage: {} }),
      snapshotText({ ...makeGraph(), edges: [{ ...makeEdge('src/a.ts', 'src/b.ts'), evidence: 'text' }] }),
      '{"graph":{"schemaVersion":"0.1","nodes":[{"id":"a","groupId":"g"}],"edges":[],"groups":[{"id":"g","nodeIds":"x"}],"unresolved":[],"coverage":{}},"notes":[1,null,{}]}',
      '{"graph":' + snapshotText(makeGraph()) + ',"notes":[]}',
    ]
    for (const text of malformed) {
      const storage = fakeStorage()
      storage.data.set('k', text)
      expect(() => loadGraphSnapshot('k', storage), text.slice(0, 40)).not.toThrow()
    }
    expectCleanPrototype()
  })

  it('loads a valid snapshot whose ids include __proto__ without touching the prototype', () => {
    const nodes = [makeNode('__proto__'), makeNode('src/b.ts')]
    const graph = makeGraph({
      nodes,
      groups: [makeGroup('src', ['__proto__', 'src/b.ts'])],
      edges: [makeEdge('__proto__', 'src/b.ts')],
    })
    expect(validateRepositoryGraph(graph)).toEqual([])
    const storage = fakeStorage()
    storage.data.set('k', snapshotText(graph, ['ok', 5, null]))
    const loaded = loadGraphSnapshot('k', storage)
    expect(loaded?.graph.nodes.length).toBe(2)
    expect(loaded?.notes).toEqual(['ok'])
    expectCleanPrototype()
  })

  it('survives a 100k-node snapshot inside the time bound', () => {
    const count = 100_000
    const nodes = Array.from({ length: count }, (_, i) => `{"id":"n${i}","path":"n${i}.ts","language":"typescript","groupId":"g","kind":"module"}`)
    const graphText = `{"schemaVersion":"0.1","repository":{"source":"github","identity":"acme/widget","revision":"${'a'.repeat(40)}","analyzedAt":"2026-01-01T00:00:00.000Z","languages":["typescript"]},"nodes":[${nodes.join(',')}],"edges":[],"groups":[{"id":"g","label":"g","parentId":null,"nodeIds":[${Array.from({ length: count }, (_, i) => `"n${i}"`).join(',')}],"method":"directory"}],"unresolved":[],"coverage":{"supportedFiles":${count},"skippedFiles":0,"notes":[]}}`
    const storage = fakeStorage()
    storage.data.set('k', snapshotText(JSON.parse(graphText)))
    const started = performance.now()
    const loaded = loadGraphSnapshot('k', storage)
    expect(loaded?.graph.nodes.length).toBe(count)
    expect(performance.now() - started).toBeLessThan(5000)
  })

  it('a damaged index is disposable metadata, not an exception', () => {
    for (const raw of ['{', 'null', '{"a":1}', '[1,null,{"key":5},{"key":"k","identity":"i"}]', '['.repeat(10_000)]) {
      const storage = fakeStorage()
      storage.data.set(INDEX_KEY, raw)
      expect(() => listSnapshotMeta(storage)).not.toThrow()
    }
    const storage = fakeStorage()
    storage.data.set(INDEX_KEY, JSON.stringify([{ key: 'k', identity: 'i' }]))
    expect(listSnapshotMeta(storage)).toEqual([{ key: 'k', identity: 'i' }])
  })

  it('a storage that refuses writes degrades to a typed refusal', () => {
    const storage = fakeStorage({ throwOnWrite: true })
    const result = saveGraphSnapshot(makeGraph(), [], storage)
    expect(result.saved).toBe(false)
    expect(result.reason).toContain('local storage refused')
    expect(() => loadGraphSnapshot('missing', fakeStorage({ throwOnGet: true }))).not.toThrow()
  })
})

describe('boundary rules and ref cache', () => {
  it('ignores hostile stored boundary JSON with a note and never throws', () => {
    const graph = makeGraph()
    const hostile = [
      '{',
      '[]',
      '{"version":2,"boundaries":[]}',
      '{"version":1,"boundaries":{},"__proto__":{"injected":true}}',
      `{"version":1,"boundaries":${JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: `b${i}`, kind: 'path', from: 'src', notImport: 'lib' })))} }`,
      '{"version":1,"boundaries":[{"id":"x","kind":"path","from":"../../etc","notImport":"lib"}]}',
      '{"version":1,"boundaries":[{"id":"x","kind":"path","from":"src","notImport":"lib","__proto__":{"polluted":true}}]}',
      '{"version":1,"boundaries":[{"id":"x","kind":"area","from":"nope","notImport":"also-nope"}]}',
      `{"version":1,"boundaries":[],"pad":"${'x'.repeat(5_000_000)}"}`,
    ]
    for (const raw of hostile) {
      const storage = fakeStorage()
      storage.data.set(BOUNDARY_STORAGE_PREFIX + 'acme/widget', raw)
      const loaded = loadBoundaryRules(storage, 'acme/widget', graph)
      expect(loaded.rules.boundaries).toEqual([])
      expect(loaded.note, raw.slice(0, 30)).not.toBeNull()
    }
    expectCleanPrototype()
  })

  it('keeps valid rules next to invalid storage and reports refused writes', () => {
    const graph = makeGraph()
    const storage = fakeStorage()
    storage.data.set(
      BOUNDARY_STORAGE_PREFIX + 'acme/widget',
      '{"version":1,"boundaries":[{"id":"ui-no-core","kind":"path","from":"src","notImport":"lib"}]}',
    )
    const loaded = loadBoundaryRules(storage, 'acme/widget', graph)
    expect(loaded.note).toBeNull()
    expect(loaded.rules.boundaries).toEqual([{ id: 'ui-no-core', kind: 'path', from: 'src', notImport: 'lib' }])
    const refused = saveBoundaryRules(fakeStorage({ throwOnWrite: true }), 'acme/widget', loaded.rules)
    expect(refused.saved).toBe(false)
    expect(refused.reason).toContain('refused')
  })

  it('ref cache accepts only full SHAs and survives hostile records', () => {
    const hostile = [
      '{',
      'null',
      '[]',
      '{"refs":[]}',
      '{"refs":null}',
      '{"refs":{"main":"not-a-sha","ok":"' + 'A'.repeat(40) + '","__proto__":"' + 'b'.repeat(40) + '"}}',
      '{"refs":{"x":5,"y":null,"z":"' + 'c'.repeat(39) + '"}}',
      '{"refs":' + JSON.stringify(Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`r${i}`, 'd'.repeat(40)]))) + '}',
    ]
    for (const raw of hostile) {
      const storage = fakeStorage()
      storage.data.set(refCacheKey('acme/widget'), raw)
      expect(() => readRefCache(storage, 'acme/widget')).not.toThrow()
    }
    const storage = fakeStorage()
    storage.data.set(refCacheKey('acme/widget'), hostile[5] as string)
    expect(readRefCache(storage, 'acme/widget').refs).toEqual({ ok: 'a'.repeat(40) })
    expect(() => resolveFromCache(storage, 'acme/widget', '../../etc', 'x')).not.toThrow()
    expect(resolveFromCache(storage, 'acme/widget', '../../etc', 'x')).toBeNull()
    expectCleanPrototype()
  })
})
