/**
 * Rehearsal engine tests (M5) — hand-derived expected results on small
 * hand-built graphs (chain, diamond, cycle, fan-in, island, shared dependent),
 * the synthetic fixture, path-budget truncation, test mapping with caveats,
 * a path-validity property test and a 2,000-node stress test.
 *
 * Direction contract: edge A -> B means A imports B. Every expectation below
 * is written in that direction and would fail if traversal inverted it.
 */

import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import type { DependencyEdge, ModuleKind, ModuleNode, RepositoryGraph, UnresolvedRelation } from '../graph/types'
import { UnknownModuleError, planRehearsal, testNamingMatches } from '../graph/rehearsal'
import type { RehearsalPlan } from '../graph/rehearsal'
import { REHEARSAL_LIMITS_NOTE, REHEARSAL_TESTS_EXCLUDED_NOTE, REHEARSAL_NO_DEPENDENTS } from '../graph/rehearsalCopy'

/** Minimal graph builder: ids are file paths; edges are `importer -> imported`. */
function graphOf(
  edges: Array<[string, string]>,
  overrides: Partial<Record<string, ModuleKind | { kind: ModuleKind; language: string }>> = {},
  options: { unresolved?: UnresolvedRelation[]; coverageNotes?: string[] } = {},
): RepositoryGraph {
  const ids = [...new Set([...edges.flat(), ...Object.keys(overrides)])]
  const nodes: ModuleNode[] = ids.map((id) => ({
    id,
    path: id,
    language: typeof overrides[id] === 'object' ? (overrides[id] as { language: string }).language as ModuleNode['language'] : 'typescript',
    groupId: 'g:all',
    kind: overrides[id] === undefined ? 'module' : typeof overrides[id] === 'object' ? (overrides[id] as { kind: ModuleKind }).kind : (overrides[id] as ModuleKind),
  }))
  const edgeRows: DependencyEdge[] = edges.map(([source, target]) => ({
    id: `e:${source}->${target}`,
    source,
    target,
    relationType: 'import',
    // Line numbers present (real in a real parser); the synthetic fixture omits them.
    evidence: [{ file: source, line: 3, origin: 'test-fixture', note: 'test fixture evidence' }],
  }))
  return {
    schemaVersion: '0.1',
    repository: { source: 'synthetic', identity: 'test/rehearsal-fixture', revision: null, analyzedAt: '2026-11-19T00:00:00.000Z', languages: ['typescript'] },
    nodes,
    edges: edgeRows,
    groups: [{ id: 'g:all', label: 'all', parentId: null, nodeIds: ids, method: 'explicit' }],
    unresolved: options.unresolved ?? [],
    coverage: { supportedFiles: ids.length, skippedFiles: 0, notes: options.coverageNotes ?? [] },
  }
}

const hopNodes = (plan: RehearsalPlan): string[] => plan.candidates.map((c) => c.id)
const pathStrings = (plan: RehearsalPlan, id: string): string[] =>
  (plan.candidates.find((c) => c.id === id)?.paths ?? []).map((p) => p.nodes.join(' -> '))

describe('chain a1->a2->a3->a4 (changed a4)', () => {
  const graph = graphOf([['a1.ts', 'a2.ts'], ['a2.ts', 'a3.ts'], ['a3.ts', 'a4.ts']])
  const plan = planRehearsal(graph, buildGraphIndex(graph), ['a4.ts'])

  it('groups candidates by exact hop distance', () => {
    expect(hopNodes(plan)).toEqual(['a3.ts', 'a2.ts', 'a1.ts'])
    expect(plan.candidatesByHop.hop1.map((c) => c.id)).toEqual(['a3.ts'])
    expect(plan.candidatesByHop.hop2.map((c) => c.id)).toEqual(['a2.ts'])
    expect(plan.candidatesByHop.hop3Plus.map((c) => c.id)).toEqual(['a1.ts'])
  })

  it('carries one shortest path per candidate, ending at the changed module', () => {
    expect(pathStrings(plan, 'a3.ts')).toEqual(['a3.ts -> a4.ts'])
    expect(pathStrings(plan, 'a2.ts')).toEqual(['a2.ts -> a3.ts -> a4.ts'])
    expect(pathStrings(plan, 'a1.ts')).toEqual(['a1.ts -> a2.ts -> a3.ts -> a4.ts'])
  })

  it('every hop carries the stored edge evidence (file, real line, relation, origin)', () => {
    const a2 = plan.candidates.find((c) => c.id === 'a2.ts')!
    expect(a2.paths[0]!.hops).toEqual([
      { from: 'a2.ts', to: 'a3.ts', edgeId: 'e:a2.ts->a3.ts', relationType: 'import', evidence: [{ file: 'a2.ts', line: 3, origin: 'test-fixture', note: 'test fixture evidence' }] },
      { from: 'a3.ts', to: 'a4.ts', edgeId: 'e:a3.ts->a4.ts', relationType: 'import', evidence: [{ file: 'a3.ts', line: 3, origin: 'test-fixture', note: 'test fixture evidence' }] },
    ])
  })

  it('no candidate is flagged cyclic', () => {
    for (const candidate of plan.candidates) expect(candidate.inCycle).toBe(false)
    expect(plan.changed[0]!.onCycle).toBe(false)
  })
})

describe('diamond d->x, d->y, x->t, y->t (changed t)', () => {
  const graph = graphOf([['d.ts', 'x.ts'], ['d.ts', 'y.ts'], ['x.ts', 't.ts'], ['y.ts', 't.ts']])
  const plan = planRehearsal(graph, buildGraphIndex(graph), ['t.ts'])

  it('finds both 1-hop importers and the 2-hop source', () => {
    expect(plan.candidatesByHop.hop1.map((c) => c.id).sort()).toEqual(['x.ts', 'y.ts'])
    expect(plan.candidatesByHop.hop2.map((c) => c.id)).toEqual(['d.ts'])
  })

  it('the diamond source has exactly two shortest paths', () => {
    const d = plan.candidates.find((c) => c.id === 'd.ts')!
    expect(d.totalShortestPaths).toBe(2)
    expect(d.pathsTruncated).toBe(false)
    expect(pathStrings(plan, 'd.ts').sort()).toEqual(['d.ts -> x.ts -> t.ts', 'd.ts -> y.ts -> t.ts'])
  })

  it('budget maxPaths:1 truncates with an exact omitted count', () => {
    const tight = planRehearsal(graph, buildGraphIndex(graph), ['t.ts'], { maxPaths: 1 })
    const d = tight.candidates.find((c) => c.id === 'd.ts')!
    expect(d.paths).toHaveLength(1)
    expect(d.totalShortestPaths).toBe(2)
    expect(d.pathsTruncated).toBe(true)
    expect(d.omittedShortestPaths).toBe(1)
    expect(tight.anyPathsTruncated).toBe(true)
  })
})

describe('cycle c1->c2->c3->c1 with importer p->c1 (changed c1)', () => {
  const graph = graphOf([['c1.ts', 'c2.ts'], ['c2.ts', 'c3.ts'], ['c3.ts', 'c1.ts'], ['p.ts', 'c1.ts']])
  const plan = planRehearsal(graph, buildGraphIndex(graph), ['c1.ts'])

  it('cycle members are all candidates and flagged inCycle; the change is onCycle', () => {
    expect(hopNodes(plan).sort()).toEqual(['c2.ts', 'c3.ts', 'p.ts'])
    const byId = new Map(plan.candidates.map((c) => [c.id, c]))
    expect(byId.get('c2.ts')!.inCycle).toBe(true)
    expect(byId.get('c3.ts')!.inCycle).toBe(true)
    expect(byId.get('p.ts')!.inCycle).toBe(false)
    expect(plan.changed[0]!.onCycle).toBe(true)
    expect(plan.changed[0]!.cyclePeers.sort()).toEqual(['c2.ts', 'c3.ts'])
  })

  it('enumerates each cycle member once with finite paths — no loops, no duplicates', () => {
    expect(pathStrings(plan, 'c3.ts')).toEqual(['c3.ts -> c1.ts'])
    expect(pathStrings(plan, 'c2.ts')).toEqual(['c2.ts -> c3.ts -> c1.ts'])
    // c1 itself imports c2 -> c3 -> back to c1, but c1 is the change, not a candidate.
    expect(hopNodes(plan)).not.toContain('c1.ts')
  })
})

describe('fan-in m1..m3 -> hub (changed hub)', () => {
  const graph = graphOf([['m1.ts', 'hub.ts'], ['m2.ts', 'hub.ts'], ['m3.ts', 'hub.ts']])
  const plan = planRehearsal(graph, buildGraphIndex(graph), ['hub.ts'])

  it('all importers are 1-hop candidates with a single shortest path each', () => {
    expect(plan.candidatesByHop.hop1.map((c) => c.id).sort()).toEqual(['m1.ts', 'm2.ts', 'm3.ts'])
    expect(plan.totalCandidates).toBe(3)
    for (const candidate of plan.candidates) {
      expect(candidate.hopDistance).toBe(1)
      expect(candidate.totalShortestPaths).toBe(1)
      expect(candidate.pathsTruncated).toBe(false)
    }
  })
})

describe('disconnected island (changed iso.ts)', () => {
  const graph = graphOf([['other.ts', 'hub.ts'], ['hub.ts', 'leaf.ts']])
  const islandNode: ModuleNode = { id: 'iso.ts', path: 'iso.ts', language: 'typescript', groupId: 'g:all', kind: 'module' }
  // Merge: a graph with an isolated node and an unrelated component.
  const merged: RepositoryGraph = {
    ...graph,
    nodes: [islandNode, ...graph.nodes],
    groups: [{ id: 'g:all', label: 'all', parentId: null, nodeIds: ['iso.ts', ...graph.nodes.map((n) => n.id)], method: 'explicit' }],
  }
  const plan = planRehearsal(merged, buildGraphIndex(merged), ['iso.ts'])

  it('reports zero candidates — never a safety claim', () => {
    expect(plan.totalCandidates).toBe(0)
    expect(plan.candidates).toEqual([])
    expect(plan.candidatesByHop.hop1).toEqual([])
    expect(REHEARSAL_NO_DEPENDENTS).toContain('No static dependents found')
    expect(REHEARSAL_NO_DEPENDENTS).not.toMatch(/\bsafe\b|\bunsafe\b/i)
  })
})

describe('two changed modules sharing a dependent', () => {
  // s imports t1 and t2; u imports s. Changed set = { t1, t2 }.
  const graph = graphOf([['u.ts', 's.ts'], ['s.ts', 't1.ts'], ['s.ts', 't2.ts']])
  const plan = planRehearsal(graph, buildGraphIndex(graph), ['t1.ts', 't2.ts'])

  it('the shared dependent is enumerated once with a path to each changed module', () => {
    expect(plan.totalCandidates).toBe(2)
    const s = plan.candidates.find((c) => c.id === 's.ts')!
    expect(s.hopDistance).toBe(1)
    expect(s.totalShortestPaths).toBe(2)
    expect(pathStrings(plan, 's.ts').sort()).toEqual(['s.ts -> t1.ts', 's.ts -> t2.ts'])
  })

  it('the second-level dependent reaches both changes through s', () => {
    const u = plan.candidates.find((c) => c.id === 'u.ts')!
    expect(u.hopDistance).toBe(2)
    expect(u.totalShortestPaths).toBe(2)
  })
})

describe('unknown module id', () => {
  const graph = graphOf([['a.ts', 'b.ts']])
  it('throws a typed error, never a silent empty result', () => {
    expect(() => planRehearsal(graph, buildGraphIndex(graph), ['ghost.ts'])).toThrow(UnknownModuleError)
    expect(() => planRehearsal(graph, buildGraphIndex(graph), ['a.ts', 'ghost.ts'])).toThrow(UnknownModuleError)
    expect(() => planRehearsal(graph, buildGraphIndex(graph), [])).toThrow(UnknownModuleError)
    try {
      planRehearsal(graph, buildGraphIndex(graph), ['ghost.ts'])
    } catch (error) {
      expect((error as UnknownModuleError).moduleId).toBe('ghost.ts')
    }
  })
})

describe('coverage facts for the changed modules', () => {
  const unresolved: UnresolvedRelation[] = [
    { file: 'a.ts', specifier: './missing-helper', reason: 'relative specifier not found in analyzed tree: ./missing-helper' },
    { file: 'unrelated.ts', specifier: './elsewhere', reason: 'not from the changed file' },
  ]
  const graph = graphOf([['b.ts', 'a.ts']], {}, { unresolved })
  const index = buildGraphIndex(graph)
  it('lists unresolved imports FROM the changed file only', () => {
    const plan = planRehearsal(graph, index, ['a.ts'])
    expect(plan.coverageFacts.unresolvedFromChanged).toEqual([unresolved[0]])
    expect(plan.coverageFacts.facts[0]).toContain('1 import statement')
  })

  it('surfaces the structured skip record and truncation facts when present', () => {
    const withStats: RepositoryGraph = {
      ...graph,
      coverage: {
        ...graph.coverage,
        stats: {
          filesAnalyzedByLanguage: { typescript: 160 },
          filesSkippedByReason: { 'beyond max-files cap': 140 },
          repositoryCodeFiles: 300,
          importsAnalyzed: 170,
          externalImports: 2,
          externalImportsByReason: { 'Node.js built-in module': 2 },
          unresolved: 1,
          dynamicImports: 3,
          requireSyntaxImports: 0,
        },
      },
    }
    const plan = planRehearsal(withStats, buildGraphIndex(withStats), ['a.ts'])
    expect(plan.coverageFacts.skippedByReason).toEqual({ 'beyond max-files cap': 140 })
    expect(plan.coverageFacts.analyzedFiles).toBe(160)
    expect(plan.coverageFacts.repositoryCodeFiles).toBe(300)
    expect(plan.coverageFacts.facts.join(' ')).toContain('140 beyond max-files cap')
    expect(plan.coverageFacts.facts.join(' ')).toContain('160 of 300')
  })
})

describe('synthetic fixture rehearsal (changed packages/shared/src/result.ts)', () => {
  const index = buildGraphIndex(SYNTHETIC_GRAPH)
  const plan = planRehearsal(SYNTHETIC_GRAPH, index, ['packages/shared/src/result.ts'])

  it('matches the known reverse-reachable set (19 candidates) and flags the cache cycle members', () => {
    expect(plan.totalCandidates).toBe(19)
    expect(plan.candidatesByHop.hop1).toHaveLength(7)
    // The deliberately cyclic cache layer sits in the impact cone and is flagged;
    // the direct importers of the foundational hub are not on any cycle.
    const byId = new Map(plan.candidates.map((c) => [c.id, c]))
    expect(byId.get('packages/data/src/cache/cache.ts')!.inCycle).toBe(true)
    expect(byId.get('packages/data/src/cache/session-store.ts')!.inCycle).toBe(true)
    expect(byId.get('packages/core/src/cart.ts')!.inCycle).toBe(false)
    expect(plan.changed[0]!.onCycle).toBe(false)
  })

  it('produces evidence-backed paths for a 6-hop candidate (main.tsx)', () => {
    const main = plan.candidates.find((c) => c.id === 'apps/web/src/main.tsx')!
    expect(main.hopDistance).toBeGreaterThanOrEqual(5)
    const path = main.paths[0]!
    expect(path.nodes[0]).toBe('apps/web/src/main.tsx')
    expect(path.nodes[path.nodes.length - 1]).toBe('packages/shared/src/result.ts')
    for (const hop of path.hops) {
      expect(hop.evidence.length).toBeGreaterThan(0)
      expect(hop.evidence[0]!.origin).toBe('synthetic-fixture')
      // The synthetic fixture never fabricates line numbers.
      expect(hop.evidence[0]!.line).toBeUndefined()
    }
  })
})

describe('path-validity property test', () => {
  const graph = graphOf([
    ['m1.ts', 'hub.ts'], ['m2.ts', 'hub.ts'], ['m3.ts', 'hub.ts'],
    ['d.ts', 'm1.ts'], ['d.ts', 'm2.ts'],
    ['c1.ts', 'c2.ts'], ['c2.ts', 'c3.ts'], ['c3.ts', 'c1.ts'], ['c3.ts', 'hub.ts'],
    ['x.ts', 'd.ts'], ['x.ts', 'c1.ts'],
  ])
  const index = buildGraphIndex(graph)
  const plan = planRehearsal(graph, index, ['hub.ts', 'c1.ts'])

  it('every candidate path: starts at a dependent, ends at a changed module, real directed edges, no repeats', () => {
    const changedSet = new Set(['hub.ts', 'c1.ts'])
    expect(plan.candidates.length).toBeGreaterThan(0)
    for (const candidate of plan.candidates) {
      for (const path of candidate.paths) {
        expect(changedSet.has(path.nodes[0]!)).toBe(false)
        expect(candidate.paths.length).toBeGreaterThan(0)
        expect(path.nodes[0]).toBe(candidate.id)
        expect(changedSet.has(path.nodes[path.nodes.length - 1]!)).toBe(true)
        // No intermediate node is a changed module (a shortest path stops there).
        for (let i = 1; i < path.nodes.length - 1; i += 1) expect(changedSet.has(path.nodes[i]!)).toBe(false)
        // No repeats (simple paths only).
        expect(new Set(path.nodes).size).toBe(path.nodes.length)
        // Each consecutive pair is a real edge in the STATED direction.
        for (let i = 0; i < path.hops.length; i += 1) {
          const hop = path.hops[i]!
          expect(hop.from).toBe(path.nodes[i])
          expect(hop.to).toBe(path.nodes[i + 1])
          const edge = index.edgeById.get(hop.edgeId)
          expect(edge).toBeDefined()
          expect(edge!.source).toBe(hop.from)
          expect(edge!.target).toBe(hop.to)
        }
        expect(path.hops.length).toBe(path.nodes.length - 1)
      }
    }
  })

  it('candidates are never the changed modules themselves', () => {
    for (const candidate of plan.candidates) expect(candidate.id === 'hub.ts' || candidate.id === 'c1.ts').toBe(false)
  })
})

describe('test mapping with caveats', () => {
  // changed hub.ts; helper.ts is a dependent 1 hop away; deep.ts 2 hops away.
  const graph = graphOf(
    [
      ['deep.helper.ts', 'helper.ts'],
      ['helper.ts', 'hub.ts'],
      ['hub.test.ts', 'hub.ts'],        // imports the changed module -> reachable
      ['helper.test.ts', 'helper.ts'],  // imports a dependent two hops... 1 hop from hub? helper is 1 hop -> this test reaches hub at 2 hops
      ['deep.helper.test.ts', 'deep.helper.ts'], // reaches hub at 3 hops
      ['orphan.test.ts', 'util.ts'],    // imports something unrelated to the change
      ['util.ts', 'unrelated.target.ts'],
    ],
    {
      'hub.test.ts': 'test',
      'helper.test.ts': 'test',
      'deep.helper.test.ts': 'test',
      'orphan.test.ts': 'test',
      'hub.spec.ts': 'test', // naming match, NO import edge at all
    },
  )
  const index = buildGraphIndex(graph)
  const plan = planRehearsal(graph, index, ['hub.ts'])

  it('tests importing the changed module or its dependents appear ONLY in the reachable list, with their path', () => {
    const reachableIds = plan.testsReachableThroughImports.map((t) => t.id)
    expect(reachableIds).toContain('hub.test.ts')
    expect(reachableIds).toContain('helper.test.ts')
    expect(reachableIds).toContain('deep.helper.test.ts')
    // The name-matched-but-unconnected spec file is NOT here.
    expect(reachableIds).not.toContain('hub.spec.ts')
    // The unrelated test is not in either list.
    expect(reachableIds).not.toContain('orphan.test.ts')
    expect(plan.testsMatchedByName.map((t) => t.id)).not.toContain('orphan.test.ts')

    const hubTest = plan.testsReachableThroughImports.find((t) => t.id === 'hub.test.ts')!
    expect(hubTest.via?.nodes).toEqual(['hub.test.ts', 'hub.ts'])
    expect(hubTest.via?.hops[0]!.from).toBe('hub.test.ts')
    expect(hubTest.via?.hops[0]!.to).toBe('hub.ts')

    // helper.test.ts reaches hub THROUGH helper (its path ends at the change).
    const helperTest = plan.testsReachableThroughImports.find((t) => t.id === 'helper.test.ts')!
    expect(helperTest.via?.nodes).toEqual(['helper.test.ts', 'helper.ts', 'hub.ts'])
  })

  it('a test matched by name with no import edge appears ONLY in the naming list', () => {
    expect(plan.testsMatchedByName.map((t) => t.id)).toEqual(['hub.spec.ts'])
    const spec = plan.testsMatchedByName[0]!
    expect(spec.via).toBeNull()
    // And it is not a graph candidate at all (no import edge reaches the change).
    expect(plan.candidates.find((c) => c.id === 'hub.spec.ts')).toBeUndefined()
  })

  it('both lists are labelled with their evidence type and the caveat is always present', () => {
    expect(REHEARSAL_TESTS_EXCLUDED_NOTE).toContain('static')
    expect(REHEARSAL_TESTS_EXCLUDED_NOTE).toContain('does not mean a change is untested')
    // The caveat sentence forbids over-claiming.
    expect(REHEARSAL_TESTS_EXCLUDED_NOTE).not.toMatch(/\bwill break\b|breakage|\brisk\b|\bsafe\b|\bunsafe\b|\bscore\b/i)
  })

  it('python naming conventions match without import edges', () => {
    expect(testNamingMatches('pkg/module.py', 'pkg/test_module.py')).toBe(true)
    expect(testNamingMatches('pkg/module.py', 'pkg/module_test.py')).toBe(true)
    expect(testNamingMatches('pkg/module.py', 'tests/pkg/module_test.py')).toBe(true)
    expect(testNamingMatches('pkg/module.py', 'pkg/other_test.py')).toBe(false)
    expect(testNamingMatches('src/app.ts', 'src/__tests__/app.ts')).toBe(true)
    expect(testNamingMatches('src/app.ts', 'src/app.test.ts')).toBe(true)
    expect(testNamingMatches('src/app.ts', 'src/other.test.ts')).toBe(false)
    expect(testNamingMatches('src/app.tsx', 'tests/src/app.test.tsx')).toBe(true)
    // The changed file itself is never its own name match.
    expect(testNamingMatches('src/app.ts', 'src/app.ts')).toBe(false)
  })
})

describe('2,000-node stress: chain and fan-in finish well under a second', () => {
  it('2,000-node import chain plans in < 1000 ms', () => {
    const edges: Array<[string, string]> = []
    for (let i = 0; i < 1999; i += 1) edges.push([`chain/f${String(i).padStart(4, '0')}.ts`, `chain/f${String(i + 1).padStart(4, '0')}.ts`])
    const graph = graphOf(edges)
    const started = performance.now()
    const plan = planRehearsal(graph, buildGraphIndex(graph), ['chain/f1999.ts'])
    const elapsed = performance.now() - started
    expect(plan.totalCandidates).toBe(1999)
    // Hop distances grow up to 1999; all beyond the default depth budget get
    // honest truncation, not fabricated paths.
    const farthest = plan.candidates[plan.candidates.length - 1]!
    expect(farthest.hopDistance).toBe(1999)
    expect(farthest.pathsTruncated).toBe(true)
    expect(farthest.paths).toHaveLength(0)
    expect(elapsed).toBeLessThan(1000)
  })

  it('2,000-module fan-in onto one hub plans in < 1000 ms', () => {
    const edges: Array<[string, string]> = []
    for (let i = 0; i < 1999; i += 1) edges.push([`fan/m${String(i).padStart(4, '0')}.ts`, 'fan/hub.ts'])
    const graph = graphOf(edges)
    const started = performance.now()
    const plan = planRehearsal(graph, buildGraphIndex(graph), ['fan/hub.ts'])
    const elapsed = performance.now() - started
    expect(plan.totalCandidates).toBe(1999)
    expect(plan.candidatesByHop.hop1).toHaveLength(1999)
    // Each candidate has exactly ONE shortest path (the budget is per
    // candidate), so nothing is truncated here.
    for (const candidate of plan.candidates) {
      expect(candidate.totalShortestPaths).toBe(1)
      expect(candidate.pathsTruncated).toBe(false)
    }
    expect(plan.anyPathsTruncated).toBe(false)
    expect(elapsed).toBeLessThan(1000)
  })
})

describe('rehearsal copy keeps the honesty contract', () => {
  it('the limits note names the blind spots and points at Coverage', () => {
    expect(REHEARSAL_LIMITS_NOTE).toContain('static import structure only')
    expect(REHEARSAL_LIMITS_NOTE).toContain('Dynamic imports')
    expect(REHEARSAL_LIMITS_NOTE).toContain('Coverage panel')
  })
})
