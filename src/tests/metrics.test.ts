import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { NODE_SIZE_METRIC, degreeCounts, groupStats, moduleMetrics, nodeRadius, repositoryMetrics } from '../graph/metrics'

const index = buildGraphIndex(SYNTHETIC_GRAPH)
const RESULT = 'packages/shared/src/result.ts'
const CACHE = 'packages/data/src/cache/cache.ts'

describe('repositoryMetrics (computed, not hardcoded)', () => {
  const metrics = repositoryMetrics(SYNTHETIC_GRAPH, index)

  it('counts modules, imports, groups and unresolved relations from the fixture', () => {
    expect(metrics.modules).toBe(SYNTHETIC_GRAPH.nodes.length)
    expect(metrics.imports).toBe(SYNTHETIC_GRAPH.edges.length)
    expect(metrics.groups).toBe(SYNTHETIC_GRAPH.groups.length)
    expect(metrics.unresolved).toBe(1)
  })

  it('detects exactly one cyclic SCC of three modules', () => {
    expect(metrics.cyclicSCCs).toBe(1)
    expect(metrics.cyclicModules).toBe(3)
  })

  it('ranks fan-in hubs deterministically', () => {
    expect(metrics.topFanIn[0]).toEqual({ id: RESULT, inDegree: 7 })
    expect(metrics.topFanIn[1]).toEqual({ id: 'packages/shared/src/config.ts', inDegree: 4 })
    expect(metrics.topFanIn.map((m) => m.id)).not.toContain(expect.any(String))
  })
})

describe('moduleMetrics', () => {
  it('combines direct counts with transitive impact for the hub', () => {
    expect(moduleMetrics(index, RESULT)).toEqual({
      id: RESULT,
      inDegree: 7,
      outDegree: 0,
      totalDegree: 7,
      transitiveDependents: 19,
      transitiveDependencies: 0,
      onCycle: false,
    })
  })

  it('flags cycle membership and cycle-aware transitive counts', () => {
    const m = moduleMetrics(index, CACHE)
    expect(m.onCycle).toBe(true)
    expect(m.transitiveDependents).toBe(8)
    expect(m.transitiveDependencies).toBe(4) // session-store, cache-index, result, and itself via the cycle
  })
})

describe('degreeCounts', () => {
  it('isolated leaves have zero degree in both directions', () => {
    expect(degreeCounts(index, 'tools/migrate.ts')).toEqual({ inDegree: 0, outDegree: 0, totalDegree: 0 })
    expect(degreeCounts(index, 'tools/codegen.ts')).toEqual({ inDegree: 0, outDegree: 0, totalDegree: 0 })
  })
})

describe('groupStats', () => {
  const stats = groupStats(SYNTHETIC_GRAPH, index)

  it('separates internal imports from outgoing imports and incoming dependents', () => {
    const web = stats.get('g:apps/web')
    expect(web).toMatchObject({ modules: 6, internalImports: 6, outgoingImports: 5, incomingDependents: 0 })
    expect(web?.importsToGroups).toEqual(['g:packages/core', 'g:packages/shared'])
    expect(web?.importedByGroups).toEqual([])

    const shared = stats.get('g:packages/shared')
    expect(shared).toMatchObject({ internalImports: 0, outgoingImports: 0, incomingDependents: 15 })
    expect(shared?.importedByGroups).toEqual(['g:apps/api', 'g:apps/web', 'g:packages/core', 'g:packages/data'])
  })
})

describe('nodeRadius', () => {
  it('is bounded and monotonic in the named size metric', () => {
    expect(NODE_SIZE_METRIC).toBe('direct degree (imports + importers)')
    expect(nodeRadius(0)).toBe(4)
    expect(nodeRadius(5)).toBeGreaterThan(nodeRadius(1))
    expect(nodeRadius(10000)).toBeLessThanOrEqual(14)
  })
})
