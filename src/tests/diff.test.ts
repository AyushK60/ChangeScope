/**
 * M6 graph diff tests. Graphs are hand-built; every expected value below was
 * written from the spec BEFORE the engine was run. Edge direction: A -> B
 * means A imports B.
 */

import { describe, expect, it } from 'vitest'
import { diffGraphs, DiffIdentityError } from '../graph/diff'
import type { DependencyEdge, ModuleNode, RelationType, RepositoryGraph } from '../graph/types'

interface NodeSpec { id: string; group?: string; blob?: string }
interface EdgeSpec { from: string; to: string; type?: RelationType; line?: number }

function makeGraph(opts: {
  identity?: string
  revision?: string
  nodes: NodeSpec[]
  edges?: EdgeSpec[]
}): RepositoryGraph {
  const nodes: ModuleNode[] = opts.nodes.map((n) => ({
    id: n.id,
    path: n.id,
    language: 'typescript',
    groupId: n.group ?? 'src',
    kind: 'module',
    ...(n.blob ? { blobSha: n.blob } : {}),
  }))
  const edges: DependencyEdge[] = (opts.edges ?? []).map((e) => {
    const relationType = e.type ?? 'import'
    return {
      id: `dep:${e.from}=>${e.to}:${relationType}`,
      source: e.from,
      target: e.to,
      relationType,
      evidence: [{ file: e.from, line: e.line ?? 1, origin: 'test-fixture' }],
    }
  })
  const groupIds = [...new Set(nodes.map((n) => n.groupId))].sort()
  return {
    schemaVersion: '0.1',
    repository: { source: 'synthetic', identity: opts.identity ?? 'octo/demo', revision: opts.revision ?? null, analyzedAt: '2026-01-01T00:00:00Z', languages: ['typescript'] },
    nodes,
    edges,
    groups: groupIds.map((id) => ({
      id, label: id, parentId: null, method: 'directory' as const,
      nodeIds: nodes.filter((n) => n.groupId === id).map((n) => n.id),
    })),
    unresolved: [],
    coverage: { supportedFiles: nodes.length, skippedFiles: 0, notes: [] },
  }
}

const edgePairs = (list: Array<{ source: string; target: string; relationType: string }>) =>
  list.map((e) => `${e.source} => ${e.target} (${e.relationType})`)

describe('diffGraphs — basic observations', () => {
  it('identical graphs have no changes', () => {
    const g = makeGraph({ revision: 'r1', nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] })
    const d = diffGraphs(g, g)
    expect(d.hasChanges).toBe(false)
    expect(d.nodes.added).toEqual([])
    expect(d.nodes.removed).toEqual([])
    expect(d.nodes.modified).toEqual([])
    expect(d.nodes.unchanged).toEqual(['a', 'b'])
    expect(d.edges.added).toEqual([])
    expect(d.edges.removed).toEqual([])
    expect(d.edges.unchanged).toHaveLength(1)
    expect(d.cycles.introduced).toEqual([])
    expect(d.cycles.broken).toEqual([])
  })

  it('adding one edge between existing nodes reports exactly that edge', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] })
    const d = diffGraphs(before, after)
    expect(edgePairs(d.edges.added)).toEqual(['a => c (import)'])
    expect(d.edges.removed).toEqual([])
    expect(d.nodes.added).toEqual([])
  })

  it('removing one edge reports exactly that edge as removed', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }] })
    const d = diffGraphs(before, after)
    expect(edgePairs(d.edges.removed)).toEqual(['a => c (import)'])
    expect(d.edges.added).toEqual([])
  })

  it('adding a node with an edge reports the node and its edge', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'd' }], edges: [{ from: 'a', to: 'b' }, { from: 'd', to: 'a' }] })
    const d = diffGraphs(before, after)
    expect(d.nodes.added.map((n) => n.id)).toEqual(['d'])
    expect(edgePairs(d.edges.added)).toEqual(['d => a (import)'])
    expect(d.nodes.removed).toEqual([])
  })

  it('removing a node also removes its edges (they appear in edges.removed)', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'c' }], edges: [] })
    const d = diffGraphs(before, after)
    expect(d.nodes.removed.map((n) => n.id)).toEqual(['b'])
    expect(edgePairs(d.edges.removed)).toEqual(['a => b (import)', 'b => c (import)'])
    expect(d.edges.added).toEqual([])
  })

  it('a content-only change is a modified node with both blob SHAs and no edge change', () => {
    const before = makeGraph({ nodes: [{ id: 'a', blob: 'x1' }, { id: 'b', blob: 'y1' }], edges: [{ from: 'a', to: 'b' }] })
    const after = makeGraph({ nodes: [{ id: 'a', blob: 'x2' }, { id: 'b', blob: 'y1' }], edges: [{ from: 'a', to: 'b' }] })
    const d = diffGraphs(before, after)
    expect(d.nodes.modified.map((m) => [m.id, m.beforeBlobSha, m.afterBlobSha])).toEqual([['a', 'x1', 'x2']])
    expect(d.nodes.unchanged).toEqual(['b'])
    expect(d.edges.added).toEqual([])
    expect(d.edges.removed).toEqual([])
  })

  it('an evidence line that moved keeps the edge unchanged and carries both evidence lists', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', line: 3 }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', line: 9 }] })
    const d = diffGraphs(before, after)
    expect(d.edges.added).toEqual([])
    expect(d.edges.removed).toEqual([])
    expect(d.edges.unchanged).toHaveLength(1)
    expect(d.edges.unchanged[0]?.beforeEvidence[0]?.line).toBe(3)
    expect(d.edges.unchanged[0]?.afterEvidence[0]?.line).toBe(9)
  })

  it('a relationType change counts as one removed plus one added edge', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', type: 'import' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', type: 'type-import' }] })
    const d = diffGraphs(before, after)
    expect(edgePairs(d.edges.removed)).toEqual(['a => b (import)'])
    expect(edgePairs(d.edges.added)).toEqual(['a => b (type-import)'])
  })

  it('reports unresolved relations added and removed by (file, specifier)', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }] })
    after.unresolved = [{ file: 'a', specifier: './gone', reason: 'missing' }]
    const d = diffGraphs(before, after)
    expect(d.unresolved.added.map((u) => `${u.file}|${u.specifier}`)).toEqual(['a|./gone'])
    const back = diffGraphs(after, before)
    expect(back.unresolved.removed.map((u) => `${u.file}|${u.specifier}`)).toEqual(['a|./gone'])
  })

  it('reports language set changes', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }] })
    const after = makeGraph({ nodes: [{ id: 'a' }] })
    after.repository.languages = ['python', 'typescript']
    const d = diffGraphs(before, after)
    expect(d.languages.added).toEqual(['python'])
    expect(d.languages.removed).toEqual([])
  })

  it('reports area membership changes when the set of areas is identical', () => {
    // src/y keeps the 'src' area alive on both sides: membership is only reported when the
    // set of area ids is identical (spec: same group ids), so the area set must not change here.
    const before = makeGraph({ nodes: [{ id: 'a', group: 'src' }, { id: 'lib/x', group: 'lib' }, { id: 'src/y', group: 'src' }] })
    const after = makeGraph({ nodes: [{ id: 'a', group: 'lib' }, { id: 'lib/x', group: 'lib' }, { id: 'src/y', group: 'src' }] })
    const d = diffGraphs(before, after)
    expect(d.groups.groupingDiffers).toBe(false)
    expect(d.groups.membership).toEqual([
      { groupId: 'lib', joined: ['a'], left: [] },
      { groupId: 'src', joined: [], left: ['a'] },
    ])
  })

  it('a different set of area ids sets groupingDiffers and reports no membership', () => {
    const before = makeGraph({ nodes: [{ id: 'a', group: 'src' }] })
    const after = makeGraph({ nodes: [{ id: 'a', group: 'core' }] })
    const d = diffGraphs(before, after)
    expect(d.groups.groupingDiffers).toBe(true)
    expect(d.groups.membership).toEqual([])
    expect(d.groups.groupIdsAdded).toEqual(['core'])
    expect(d.groups.groupIdsRemoved).toEqual(['src'])
    expect(d.groups.note).toContain('not reported')
  })

  it('refuses to compare graphs of different repositories', () => {
    const a = makeGraph({ identity: 'octo/one', nodes: [{ id: 'a' }] })
    const b = makeGraph({ identity: 'octo/two', nodes: [{ id: 'a' }] })
    expect(() => diffGraphs(a, b)).toThrow(DiffIdentityError)
  })
})

describe('diffGraphs — cycles', () => {
  it('a new cycle introduced by the change is reported with its members and changed edges', () => {
    // before: A -> B -> C (no cycle); after adds C -> A.
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A' }] })
    const d = diffGraphs(before, after)
    expect(d.cycles.introduced.map((c) => c.members)).toEqual([['A', 'B', 'C']])
    expect(edgePairs(d.cycles.introduced[0]?.changedEdges ?? [])).toEqual(['C => A (import)'])
    expect(d.cycles.broken).toEqual([])
  })

  it('a cycle broken by the change is reported; its removed edge is in changedEdges', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }] })
    const d = diffGraphs(before, after)
    expect(d.cycles.broken.map((c) => c.members)).toEqual([['A', 'B']])
    expect(edgePairs(d.cycles.broken[0]?.changedEdges ?? [])).toEqual(['B => A (import)'])
    expect(d.cycles.introduced).toEqual([])
  })

  it('a pre-existing cycle that is unchanged is listed as unchanged, not introduced', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 'X' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 'X' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }, { from: 'X', to: 'A' }] })
    const d = diffGraphs(before, after)
    expect(d.cycles.unchanged).toEqual([['A', 'B']])
    expect(d.cycles.introduced).toEqual([])
    expect(d.cycles.broken).toEqual([])
  })

  it('a self-import is a cycle of one member', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }], edges: [{ from: 'A', to: 'A' }] })
    const d = diffGraphs(before, after)
    expect(d.cycles.introduced.map((c) => c.members)).toEqual([['A']])
  })
})

describe('diffGraphs — symmetry', () => {
  const pairs: Array<[string, RepositoryGraph, RepositoryGraph]> = [
    ['edge added/removed',
      makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] }),
      makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [{ from: 'a', to: 'b' }, { from: 'c', to: 'a' }] })],
    ['node added/removed with edges',
      makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] }),
      makeGraph({ nodes: [{ id: 'a' }], edges: [] })],
    ['cycle appears',
      makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }] }),
      makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })],
    ['relation type flip',
      makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', type: 'import' }] }),
      makeGraph({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', type: 're-export' }] })],
  ]

  it.each(pairs)('swapping before and after exchanges adds and removes exactly (%s)', (_label, a, b) => {
    const forward = diffGraphs(a, b)
    const backward = diffGraphs(b, a)
    expect(backward.edges.added.map((e) => e.id)).toEqual(forward.edges.removed.map((e) => e.id))
    expect(backward.edges.removed.map((e) => e.id)).toEqual(forward.edges.added.map((e) => e.id))
    expect(backward.nodes.added.map((n) => n.id)).toEqual(forward.nodes.removed.map((n) => n.id))
    expect(backward.nodes.removed.map((n) => n.id)).toEqual(forward.nodes.added.map((n) => n.id))
    expect(backward.cycles.introduced.map((c) => c.members)).toEqual(forward.cycles.broken.map((c) => c.members))
  })

  it('diff is deterministic: the same inputs give deep-equal output', () => {
    const [, a, b] = pairs[3]!
    expect(diffGraphs(a, b)).toEqual(diffGraphs(a, b))
  })
})
