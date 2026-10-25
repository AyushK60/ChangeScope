import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildFocusModel, buildGroupModel, buildOverviewModel, hoverInfoFor } from '../graph/viewModel'

const index = buildGraphIndex(SYNTHETIC_GRAPH)
const RESULT = 'packages/shared/src/result.ts'
const CACHE = 'packages/data/src/cache/cache.ts'

describe('buildOverviewModel', () => {
  const model = buildOverviewModel(SYNTHETIC_GRAPH, index)

  it('shows one node per group, not every file', () => {
    expect(model.nodes).toHaveLength(SYNTHETIC_GRAPH.groups.length)
    expect(model.nodes.every((n) => n.role === 'group')).toBe(true)
  })

  it('aggregates inter-group imports deterministically with counts', () => {
    expect(model.edges).toHaveLength(7)
    expect(model.edges.every((e) => e.role === 'cross-group')).toBe(true)
    const webToShared = model.edges.find((e) => e.source === 'g:apps/web' && e.target === 'g:packages/shared')
    expect(webToShared?.label).toBe('3 imports')
    const apiToData = model.edges.find((e) => e.source === 'g:apps/api' && e.target === 'g:packages/data')
    expect(apiToData?.label).toBe('2 imports')
    // The foundational group imports nothing.
    expect(model.edges.some((e) => e.source === 'g:packages/shared')).toBe(false)
  })

  it('derives group aggregates matching the raw edges', () => {
    const shared = model.groupAggregates.find((g) => g.groupId === 'g:packages/shared')
    expect(shared).toMatchObject({ modules: 4, internalImports: 0, outgoing: 0, incoming: 15 })
  })
})

describe('buildGroupModel', () => {
  const model = buildGroupModel(SYNTHETIC_GRAPH, index, 'g:packages/data')

  it('drills down to true child modules plus boundary modules from other groups', () => {
    expect(model.nodes.filter((n) => n.role === 'module')).toHaveLength(6)
    const externals = model.nodes.filter((n) => n.role === 'external')
    expect(externals).toHaveLength(6)
    expect(model.boundaryCount).toBe(6)
    const externalIds = externals.map((n) => n.id).sort()
    expect(externalIds).toEqual(
      [
        'apps/api/src/handlers/cart.ts',
        'apps/api/src/handlers/orders.ts',
        'packages/shared/src/config.ts',
        'packages/shared/src/logger.ts',
        'packages/shared/src/result.ts',
        'tools/seed.ts',
      ].sort(),
    )
  })

  it('splits internal from crossing edges', () => {
    expect(model.edges.filter((e) => e.role === 'internal')).toHaveLength(7)
    expect(model.edges.filter((e) => e.role === 'cross-group')).toHaveLength(6)
  })
})

describe('buildFocusModel', () => {
  it('1-hop hub focus: all seven direct importers shown as dependents', () => {
    const model = buildFocusModel(SYNTHETIC_GRAPH, index, RESULT, 1)
    expect(model.nodes).toHaveLength(8)
    expect(model.roleCounts).toEqual({ dependent: 7, dependency: 0, both: 0 })
    // Seven edges point at the hub; cart -> inventory is a visible intra-neighborhood edge on an impact chain.
    expect(model.edges).toHaveLength(8)
    expect(model.edges.every((e) => e.role === 'incoming')).toBe(true)
  })

  it('2-hop cycle focus: peers become "both", edges classified by impact vs usage direction', () => {
    const model = buildFocusModel(SYNTHETIC_GRAPH, index, CACHE, 2)
    expect(model.hops).toBe(2)
    expect(model.roleCounts).toEqual({ dependent: 4, dependency: 0, both: 2 })
    expect(model.edges).toHaveLength(7)
    // Focus's own import edge is usage direction (outgoing), the rest are impact (incoming).
    const outgoing = model.edges.filter((e) => e.role === 'outgoing')
    expect(outgoing.map((e) => [e.source, e.target])).toEqual([
      [CACHE, 'packages/data/src/cache/session-store.ts'],
    ])
  })
})

describe('hoverInfoFor', () => {
  it('summarizes modules with direct counts', () => {
    const info = hoverInfoFor(index, RESULT)
    expect(info).toMatchObject({ label: 'result', inDegree: 7, outDegree: 0 })
    expect(info?.path).toBe(RESULT)
    expect(info?.detail).toContain('typescript')
  })

  it('summarizes groups for the overview level', () => {
    const info = hoverInfoFor(index, 'g:packages/data')
    expect(info).toMatchObject({ label: 'packages / data' })
    expect(info?.detail).toContain('group')
  })
})
