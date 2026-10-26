import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import {
  affectedByChanging,
  cyclicModules,
  cycleComponents,
  dependencies,
  dependents,
  neighborhood,
  reachableFrom,
  simplePathsTo,
  stronglyConnectedComponents,
} from '../graph/traversal'

const index = buildGraphIndex(SYNTHETIC_GRAPH)

const RESULT = 'packages/shared/src/result.ts'
const CACHE = 'packages/data/src/cache/cache.ts'
const SESSION = 'packages/data/src/cache/session-store.ts'
const CACHE_INDEX = 'packages/data/src/cache/cache-index.ts'
const MAIN = 'apps/web/src/main.tsx'

describe('direction contract: A -> B means A imports B', () => {
  it('dependencies() returns what a module imports', () => {
    expect(dependencies(index, MAIN)).toEqual(['apps/web/src/app.tsx'])
    expect(dependencies(index, 'apps/api/src/server.ts')).toEqual([
      'apps/api/src/router.ts',
      'packages/shared/src/config.ts',
      'packages/shared/src/logger.ts',
    ])
  })

  it('dependents() returns what imports a module (NOT the reverse of dependencies)', () => {
    expect(dependents(index, RESULT)).toEqual([
      'apps/api/src/handlers/cart.ts',
      'apps/api/src/handlers/orders.ts',
      'apps/web/src/lib/api-client.ts',
      'packages/core/src/cart.ts',
      'packages/core/src/inventory.ts',
      'packages/core/src/pricing.ts',
      'packages/data/src/cache/cache-index.ts',
    ])
    // The foundational hub imports nothing itself.
    expect(dependencies(index, RESULT)).toEqual([])
  })

  it('forbidden directions never appear (shared and data never import upward)', () => {
    for (const shared of SYNTHETIC_GRAPH.groups.find((g) => g.id === 'g:packages/shared')?.nodeIds ?? []) {
      expect(dependencies(index, shared)).toEqual([])
    }
    const upward = SYNTHETIC_GRAPH.edges.filter(
      (e) => (e.source.startsWith('packages/shared') || e.source.startsWith('packages/data')) && e.target.startsWith('apps/'),
    )
    expect(upward).toEqual([])
  })
})

describe('affectedByChanging (reverse impact candidates)', () => {
  it('computes the exact transitive dependent set for the foundational hub', () => {
    const impact = affectedByChanging(index, RESULT)
    expect([...impact.affected].sort()).toEqual(
      [
        'apps/api/src/handlers/cart.ts',
        'apps/api/src/handlers/orders.ts',
        'apps/api/src/router.ts',
        'apps/api/src/server.ts',
        'apps/web/src/app.tsx',
        'apps/web/src/components/cart-panel.tsx',
        'apps/web/src/components/checkout.tsx',
        'apps/web/src/lib/api-client.ts',
        'apps/web/src/main.tsx',
        'apps/web/src/routes.tsx',
        'packages/core/src/cart.ts',
        'packages/core/src/index.ts',
        'packages/core/src/inventory.ts',
        'packages/core/src/pricing.ts',
        'packages/data/src/cache/cache-index.ts',
        'packages/data/src/cache/cache.ts',
        'packages/data/src/cache/session-store.ts',
        'packages/data/src/repositories/cart-repo.ts',
        'packages/data/src/repositories/orders-repo.ts',
      ].sort(),
    )
    expect(impact.affected.size).toBe(19)
    expect(impact.onCycle).toBe(false)
  })

  it('never includes modules outside the dependency cone (tools stay isolated)', () => {
    const impact = affectedByChanging(index, RESULT)
    for (const isolated of ['tools/migrate.ts', 'tools/codegen.ts', 'tools/seed.ts', 'packages/data/src/db.ts']) {
      expect(impact.affected.has(isolated)).toBe(false)
    }
  })

  it('handles the directed cycle safely and flags onCycle', () => {
    const impact = affectedByChanging(index, CACHE)
    expect([...impact.affected].sort()).toEqual(
      [
        'apps/api/src/handlers/cart.ts',
        'apps/api/src/handlers/orders.ts',
        'apps/api/src/router.ts',
        'apps/api/src/server.ts',
        'packages/data/src/cache/cache-index.ts',
        'packages/data/src/cache/session-store.ts',
        'packages/data/src/repositories/cart-repo.ts',
        'packages/data/src/repositories/orders-repo.ts',
      ].sort(),
    )
    expect(impact.onCycle).toBe(true)
    // Cycle peers both depend on and are depended on by the cache.
    expect(dependents(index, CACHE)).toContain(CACHE_INDEX)
    expect(dependencies(index, CACHE)).toEqual([SESSION])
  })
})

describe('neighborhood', () => {
  it('classifies 1-hop roles relative to the focus', () => {
    const nb = neighborhood(index, RESULT, 1)
    expect([...nb.nodes.values()].filter((n) => n.role === 'dependent')).toHaveLength(7)
    expect([...nb.nodes.values()].filter((n) => n.role === 'dependency')).toHaveLength(0)
    for (const node of nb.nodes.values()) expect(node.distance).toBe(1)
  })

  it('marks cycle peers as "both" at 2 hops', () => {
    const nb = neighborhood(index, CACHE, 2)
    expect(nb.nodes.get(SESSION)?.role).toBe('both')
    expect(nb.nodes.get(CACHE_INDEX)?.role).toBe('both')
    expect(nb.nodes.get('packages/data/src/repositories/orders-repo.ts')).toMatchObject({
      distance: 1,
      role: 'dependent',
    })
    expect(nb.nodes.get('apps/api/src/handlers/orders.ts')).toMatchObject({ distance: 2, role: 'dependent' })
  })
})

describe('simplePathsTo', () => {
  it('enumerates bounded, sorted directed paths along import edges', () => {
    const { paths, truncated } = simplePathsTo(index, MAIN, RESULT)
    expect(truncated).toBe(false)
    expect(paths).toHaveLength(10)
    const shortest = paths[0]
    expect(shortest).toEqual([
      MAIN,
      'apps/web/src/app.tsx',
      'apps/web/src/routes.tsx',
      'apps/web/src/components/cart-panel.tsx',
      'apps/web/src/lib/api-client.ts',
      RESULT,
    ])
    // Nontrivial multi-hop impact path requirement (>= 5 hops).
    expect(shortest.length).toBeGreaterThanOrEqual(6)
  })

  it('respects the budget instead of exploding', () => {
    const { truncated } = simplePathsTo(index, MAIN, RESULT, { maxPaths: 3 })
    expect(truncated).toBe(true)
  })
})

describe('strongly connected components', () => {
  it('finds exactly the deliberate cache cycle and nothing else', () => {
    const components = stronglyConnectedComponents(index)
    const multi = components.filter((c) => c.length > 1)
    expect(multi).toEqual([[CACHE_INDEX, CACHE, SESSION]])
    expect(cyclicModules(index)).toEqual(new Set([CACHE_INDEX, CACHE, SESSION]))
  })

  it('cycleComponents exposes the cycle cluster as a click-through view-model', () => {
    // The fixture has one deliberate cycle: CACHE_INDEX -> CACHE -> SESSION -> CACHE_INDEX.
    expect(cycleComponents(index)).toEqual([[CACHE_INDEX, CACHE, SESSION]])
  })

  it('ignores singleton SCCs that are not self-imports', () => {
    // Sanity: MAIN lives in a singleton SCC but has no import to itself.
    const components = stronglyConnectedComponents(index)
    expect(components.some((c) => c.length === 1 && c.includes(MAIN))).toBe(true)
    expect(cycleComponents(index).flat()).not.toContain(MAIN)
  })
})

describe('reachableFrom', () => {
  it('pulls transitively along imports and includes the cycle return', () => {
    const reachable = reachableFrom(index, CACHE)
    expect([...reachable].sort()).toEqual([CACHE_INDEX, CACHE, SESSION, RESULT].sort())
  })
})
