import { describe, expect, it } from 'vitest'
import { buildGraphIndex, validateRepositoryGraph } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { cyclicModules, simplePathsTo } from '../graph/traversal'
import { degreeCounts } from '../graph/metrics'

/**
 * docs/GRAPH_SCHEMA.md "M1 required fixtures": >= 5 meaningful groups, one shared
 * foundational module, isolated leaf modules, one actual directed cycle, and one
 * nontrivial multi-hop impact path. Tests manually assert known values.
 */
const index = buildGraphIndex(SYNTHETIC_GRAPH)

describe('synthetic fixture satisfies the M1 fixture contract', () => {
  it('is honestly labeled synthetic and validates cleanly', () => {
    expect(SYNTHETIC_GRAPH.repository.source).toBe('synthetic')
    expect(SYNTHETIC_GRAPH.repository.revision).toBe('synthetic-001')
    expect(validateRepositoryGraph(SYNTHETIC_GRAPH)).toEqual([])
    for (const note of SYNTHETIC_GRAPH.coverage.notes) {
      expect(note.toLowerCase()).toContain('synthetic')
    }
  })

  it('has at least five meaningful groups', () => {
    expect(SYNTHETIC_GRAPH.groups.length).toBeGreaterThanOrEqual(5)
    for (const group of SYNTHETIC_GRAPH.groups) {
      expect(group.nodeIds.length).toBeGreaterThan(0)
      expect(group.method).toBe('directory')
      expect(group.note).toBeTruthy()
    }
  })

  it('has a shared foundational module with high fan-in', () => {
    const hub = degreeCounts(index, 'packages/shared/src/result.ts')
    expect(hub.inDegree).toBeGreaterThanOrEqual(5)
    expect(hub.outDegree).toBe(0)
  })

  it('has isolated leaf modules with zero degree', () => {
    expect(degreeCounts(index, 'tools/migrate.ts').totalDegree).toBe(0)
    expect(degreeCounts(index, 'tools/codegen.ts').totalDegree).toBe(0)
  })

  it('contains exactly one deliberate directed cycle', () => {
    expect(cyclicModules(index)).toEqual(
      new Set([
        'packages/data/src/cache/cache-index.ts',
        'packages/data/src/cache/cache.ts',
        'packages/data/src/cache/session-store.ts',
      ]),
    )
  })

  it('contains a nontrivial multi-hop impact path into the hub', () => {
    const { paths } = simplePathsTo(index, 'apps/web/src/main.tsx', 'packages/shared/src/result.ts')
    expect(paths.length).toBeGreaterThanOrEqual(5)
    expect(Math.min(...paths.map((p) => p.length))).toBeGreaterThanOrEqual(6)
  })

  it('keeps evidence honest: synthetic origin, no fabricated line numbers', () => {
    for (const edge of SYNTHETIC_GRAPH.edges) {
      expect(edge.evidence.length).toBeGreaterThan(0)
      for (const evidence of edge.evidence) {
        expect(evidence.origin).toBe('synthetic-fixture')
        expect(evidence.line).toBeUndefined()
      }
    }
  })

  it('records (rather than hides) an unresolved import', () => {
    expect(SYNTHETIC_GRAPH.unresolved).toHaveLength(1)
    expect(SYNTHETIC_GRAPH.unresolved[0].specifier).toBe('legacy/http-utils')
  })
})
