/**
 * M7 independent negative tests — graph engine limits.
 *
 * Contract: traversal is iterative (no stack overflow on 50k-module chains),
 * the engines finish inside generous bounds on adversarial shapes, an unknown
 * edge endpoint is a validation violation, and empty graphs are legal input.
 *
 * Direction: an edge `source -> target` means the source imports the target.
 */

import { describe, expect, it } from 'vitest'
import type { RepositoryGraph } from '../graph/types'
import { buildGraphIndex, validateRepositoryGraph } from '../graph/graphUtils'
import {
  affectedByChanging,
  cyclicModules,
  cycleComponents,
  simplePathsTo,
  stronglyConnectedComponents,
} from '../graph/traversal'
import { planRehearsal, UnknownModuleError } from '../graph/rehearsal'
import { diffGraphs } from '../graph/diff'
import { evaluateGuardrails } from '../graph/guardrails'
import { makeEdge, makeGraph, makeGroup, makeNode } from './helpers/hostile'

const BUDGET_MS = 5000

function chainGraph(length: number): RepositoryGraph {
  const nodes = Array.from({ length }, (_, i) => makeNode(`m${i}.ts`, 'chain'))
  const edges = Array.from({ length: length - 1 }, (_, i) => makeEdge(`m${i}.ts`, `m${i + 1}.ts`))
  return makeGraph({
    nodes,
    edges,
    groups: [makeGroup('chain', nodes.map((n) => n.id))],
    coverage: { supportedFiles: length, skippedFiles: 0, notes: [] },
  })
}

function timed(label: string, run: () => void): void {
  const started = performance.now()
  run()
  const elapsed = performance.now() - started
  expect(elapsed, `${label} took ${elapsed.toFixed(0)}ms`).toBeLessThan(BUDGET_MS)
}

describe('degenerate graphs', () => {
  it('handles an empty graph everywhere', () => {
    const graph = makeGraph({ nodes: [], edges: [], groups: [] })
    expect(validateRepositoryGraph(graph)).toEqual([])
    const index = buildGraphIndex(graph)
    expect(index.nodeById.size).toBe(0)
    expect(stronglyConnectedComponents(index)).toEqual([])
    expect([...cyclicModules(index)]).toEqual([])
    expect(cycleComponents(index)).toEqual([])
    expect(() => planRehearsal(graph, index, ['nope.ts'])).toThrow(UnknownModuleError)
    const diff = diffGraphs(graph, graph)
    expect(diff.nodes.added).toEqual([])
    expect(evaluateGuardrails(diff, graph)).toHaveLength(4)
  })

  it('handles a single node and a self-import as a one-module loop', () => {
    const selfLoop = makeGraph({
      nodes: [makeNode('self.ts', 'src')],
      edges: [makeEdge('self.ts', 'self.ts')],
      groups: [makeGroup('src', ['self.ts'])],
    })
    expect(validateRepositoryGraph(selfLoop)).toEqual([])
    const index = buildGraphIndex(selfLoop)
    expect(stronglyConnectedComponents(index)).toEqual([['self.ts']])
    expect([...cyclicModules(index)]).toEqual(['self.ts'])
    expect(cycleComponents(index)).toEqual([['self.ts']])
    const plan = planRehearsal(selfLoop, index, ['self.ts'])
    expect(plan.changed[0]).toMatchObject({ id: 'self.ts', onCycle: true })
    expect(affectedByChanging(index, 'self.ts').onCycle).toBe(true)

    const withoutLoop = makeGraph({ nodes: [makeNode('self.ts', 'src')], edges: [], groups: [makeGroup('src', ['self.ts'])] })
    expect(diffGraphs(withoutLoop, selfLoop).cycles.introduced).toHaveLength(1)
  })

  it('flags duplicate edges and unknown endpoints instead of silently accepting them', () => {
    const graph = makeGraph({
      edges: [
        makeEdge('src/a.ts', 'src/b.ts'),
        makeEdge('src/a.ts', 'src/b.ts'),
        makeEdge('src/a.ts', 'src/ghost.ts'),
      ],
    })
    const errors = validateRepositoryGraph(graph)
    expect(errors.some((e) => e.includes('duplicate identical edge'))).toBe(true)
    expect(errors.some((e) => e.includes("unknown target 'src/ghost.ts'"))).toBe(true)
    // Indexing a structurally invalid graph must still not throw.
    expect(() => buildGraphIndex(graph)).not.toThrow()
  })

  it('rejects an evidence file that is not the importer', () => {
    const graph = makeGraph({
      edges: [makeEdge('src/a.ts', 'src/b.ts', { evidence: [{ file: 'src/b.ts', line: 1, origin: 'x' }] })],
    })
    expect(validateRepositoryGraph(graph).some((e) => e.includes("does not match importer"))).toBe(true)
  })
})

describe('adversarial sizes stay iterative and bounded', () => {
  it('walks a 50,000-node chain for SCC, impact and rehearsal', () => {
    const graph = chainGraph(50_000)
    const index = buildGraphIndex(graph)
    timed('validate 50k chain', () => expect(validateRepositoryGraph(graph)).toEqual([]))
    timed('SCC 50k chain', () => {
      const components = stronglyConnectedComponents(index)
      expect(components).toHaveLength(50_000)
    })
    timed('affectedByChanging head', () => {
      const impact = affectedByChanging(index, 'm49999.ts')
      expect(impact.affected.size).toBe(49_999)
    })
    timed('planRehearsal tail of 50k chain', () => {
      const plan = planRehearsal(graph, index, ['m49999.ts'])
      expect(plan.candidates.length).toBe(49_999)
      expect(plan.candidates[0]?.hopDistance).toBe(1)
    })
    timed('simplePathsTo bounded', () => {
      const result = simplePathsTo(index, 'm0.ts', 'm49999.ts', { maxPaths: 3, maxDepth: 6 })
      expect(result.paths).toEqual([])
    })
  })

  it('diffs and checks guardrails on a 50,000-node chain', () => {
    const graph = chainGraph(50_000)
    const mutated = chainGraph(50_000)
    mutated.edges[0] = makeEdge('m0.ts', 'm2.ts')
    timed('diff 50k chain', () => {
      const diff = diffGraphs(graph, mutated)
      expect(diff.edges.added).toHaveLength(1)
      expect(diff.edges.removed).toHaveLength(1)
    })
    timed('guardrails 50k chain', () => {
      const diff = diffGraphs(graph, mutated)
      const results = evaluateGuardrails(diff, mutated)
      expect(results).toHaveLength(4)
    })
  })

  it('handles a 100k-edge star', () => {
    const leaves = Array.from({ length: 2_000 }, (_, i) => makeNode(`l${i}.ts`, 'star'))
    const hub = makeNode('hub.ts', 'star')
    const edges = Array.from({ length: 100_000 }, (_, i) => makeEdge(`l${i % 2_000}.ts`, 'hub.ts', { id: `e${i}` }))
    const graph = makeGraph({ nodes: [...leaves, hub], edges, groups: [makeGroup('star', [...leaves.map((l) => l.id), 'hub.ts'])] })
    const index = buildGraphIndex(graph)
    timed('SCC 100k-edge star', () => {
      expect(stronglyConnectedComponents(index)).toHaveLength(2_001)
    })
    timed('impact on hub', () => {
      expect(affectedByChanging(index, 'hub.ts').affected.size).toBe(2_000)
    })
    timed('rehearsal on hub', () => {
      expect(planRehearsal(graph, index, ['hub.ts']).candidates.length).toBe(2_000)
    })
    timed('diff of the star against itself', () => {
      expect(diffGraphs(graph, graph).edges.added).toEqual([])
    })
  })

  it('keeps a 50k-width fan-in of paths countable without exploding', () => {
    const nodes = [makeNode('target.ts', 'src'), ...Array.from({ length: 5_000 }, (_, i) => makeNode(`src/s${i}.ts`, 'src'))]
    const edges = nodes.slice(1).map((n) => makeEdge(n.id, 'target.ts'))
    const graph = makeGraph({ nodes, edges, groups: [makeGroup('src', nodes.map((n) => n.id))] })
    const index = buildGraphIndex(graph)
    timed('rehearsal fan-in 5k', () => {
      const plan = planRehearsal(graph, index, ['target.ts'])
      expect(plan.candidates.length).toBe(5_000)
      expect(plan.candidates[0]?.totalShortestPaths).toBe(1)
    })
  })
})
