import { describe, expect, it } from 'vitest'
import { buildGraphIndex, moduleLabel, validateRepositoryGraph } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import type { RepositoryGraph } from '../graph/types'

function cloneGraph(): RepositoryGraph {
  return JSON.parse(JSON.stringify(SYNTHETIC_GRAPH)) as RepositoryGraph
}

describe('validateRepositoryGraph', () => {
  it('accepts the synthetic fixture with zero violations', () => {
    expect(validateRepositoryGraph(SYNTHETIC_GRAPH)).toEqual([])
  })

  it('rejects duplicate node ids', () => {
    const graph = cloneGraph()
    graph.nodes.push({ ...graph.nodes[0] })
    expect(validateRepositoryGraph(graph)).toContainEqual(expect.stringContaining('duplicate node id'))
  })

  it('rejects dangling edge endpoints', () => {
    const graph = cloneGraph()
    graph.edges.push({
      id: 'e:bad',
      source: 'apps/web/src/main.tsx',
      target: 'no/such/module.ts',
      relationType: 'import',
      evidence: [{ file: 'apps/web/src/main.tsx', origin: 'test' }],
    })
    const errors = validateRepositoryGraph(graph)
    expect(errors.some((e) => e.includes("unknown target 'no/such/module.ts'"))).toBe(true)
  })

  it('rejects an identical duplicate edge (same source, target, relation type)', () => {
    const graph = cloneGraph()
    graph.edges.push({ ...graph.edges[0], id: 'e:duplicate-but-new-id' })
    expect(validateRepositoryGraph(graph)).toContainEqual(expect.stringContaining('duplicate identical edge'))
  })

  it('rejects edges without evidence (every visual link must be traceable)', () => {
    const graph = cloneGraph()
    graph.edges[0] = { ...graph.edges[0], evidence: [] }
    expect(validateRepositoryGraph(graph)).toContainEqual(expect.stringContaining('has no evidence'))
  })

  it('rejects evidence whose file is not the importer', () => {
    const graph = cloneGraph()
    graph.edges[0] = {
      ...graph.edges[0],
      evidence: [{ file: 'some/other/file.ts', origin: 'test' }],
    }
    expect(validateRepositoryGraph(graph)).toContainEqual(expect.stringContaining("does not match importer"))
  })

  it('rejects nodes referencing unknown groups and inconsistent group membership', () => {
    const graph = cloneGraph()
    graph.nodes[0] = { ...graph.nodes[0], groupId: 'g:nope' }
    const errors = validateRepositoryGraph(graph)
    expect(errors.some((e) => e.includes("unknown group 'g:nope'"))).toBe(true)
    // The original group still lists the node, so membership inconsistency is reported against it.
    expect(errors.some((e) => e.includes("whose own groupId is 'g:nope'"))).toBe(true)
  })

  it('rejects group parent cycles', () => {
    const graph = cloneGraph()
    const a = graph.groups[0]
    const b = graph.groups[1]
    a.parentId = b.id
    b.parentId = a.id
    expect(validateRepositoryGraph(graph)).toContainEqual(expect.stringContaining('parent cycle'))
  })
})

describe('buildGraphIndex', () => {
  it('indexes nodes, groups and both edge directions deterministically', () => {
    const index = buildGraphIndex(SYNTHETIC_GRAPH)
    expect(index.nodeById.size).toBe(SYNTHETIC_GRAPH.nodes.length)
    expect(index.groupById.size).toBe(SYNTHETIC_GRAPH.groups.length)
    const out = index.edgesOut.get('apps/web/src/main.tsx') ?? []
    expect(out.map((e) => e.target)).toEqual(['apps/web/src/app.tsx'])
    // Sorted by (target, relationType, id) regardless of insertion order.
    const dbOut = index.edgesOut.get('packages/data/src/db.ts') ?? []
    expect(dbOut.map((e) => e.target)).toEqual([
      'packages/shared/src/config.ts',
      'packages/shared/src/logger.ts',
    ])
  })
})

describe('moduleLabel', () => {
  it('derives short labels from paths', () => {
    expect(moduleLabel('packages/shared/src/result.ts')).toBe('result')
    expect(moduleLabel('apps/web/src/main.tsx')).toBe('main')
    expect(moduleLabel('tools/seed.ts')).toBe('seed')
  })

  it('qualifies Python package markers with their package (M4, no collisions)', () => {
    expect(moduleLabel('src/itsdangerous/__init__.py')).toBe('itsdangerous/__init__')
    expect(moduleLabel('src/itsdangerous/signer/__init__.py')).toBe('signer/__init__')
    expect(moduleLabel('pkg/__main__.py')).toBe('pkg/__main__')
    // Root-level marker still reads sensibly.
    expect(moduleLabel('__init__.py')).toBe('__init__')
    // Distinct packages never collapse to the same bare word.
    expect(moduleLabel('a/__init__.py')).not.toBe(moduleLabel('b/__init__.py'))
    // Ordinary files are untouched.
    expect(moduleLabel('src/app.py')).toBe('app')
    expect(moduleLabel('tests/test_scanner.py')).toBe('test_scanner')
  })
})
