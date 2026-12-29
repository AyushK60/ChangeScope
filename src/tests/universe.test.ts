import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildUniverse, overviewDensity, overviewModuleScale, presentUniverse, classifyUniverseEdgeRole } from '../graph/universe'

const index = buildGraphIndex(SYNTHETIC_GRAPH)
const universe = buildUniverse(SYNTHETIC_GRAPH, index)

describe('buildUniverse (persistent one-space graph)', () => {
  it('contains every group and module exactly once with stable ids', () => {
    expect(universe.nodes.filter((n) => n.kind === 'group')).toHaveLength(SYNTHETIC_GRAPH.groups.length)
    expect(universe.nodes.filter((n) => n.kind === 'module')).toHaveLength(SYNTHETIC_GRAPH.nodes.length)
    const ids = new Set(universe.nodes.map((n) => n.id))
    expect(ids.has('g:packages/data')).toBe(true)
    expect(ids.has('packages/data/src/cache/cache.ts')).toBe(true)
  })

  it('has aggregate plus module edges and no duplicates', () => {
    const aggregates = universe.edges.filter((e) => e.kind === 'aggregate')
    const moduleEdges = universe.edges.filter((e) => e.kind === 'module')
    expect(aggregates).toHaveLength(7)
    expect(moduleEdges).toHaveLength(SYNTHETIC_GRAPH.edges.length)
    expect(new Set(universe.edges.map((e) => e.id)).size).toBe(universe.edges.length)
  })

  it('places each module inside its group sector (shared coordinate space)', () => {
    const byId = new Map(universe.nodes.map((n) => [n.id, n]))
    for (const node of universe.nodes.filter((n) => n.kind === 'module')) {
      const anchor = byId.get(node.groupKey)
      expect(anchor).toBeDefined()
      const dx = node.x - (anchor as { x: number }).x
      const dy = node.y - (anchor as { y: number }).y
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(0.6)
    }
  })

  it('is deterministic', () => {
    const again = buildUniverse(SYNTHETIC_GRAPH, index)
    expect(again).toEqual(universe)
  })

  it('normalizes positions into [0,1] for camera targeting', () => {
    for (const node of universe.nodes) {
      expect(node.nx).toBeGreaterThanOrEqual(0)
      expect(node.nx).toBeLessThanOrEqual(1)
      expect(node.ny).toBeGreaterThanOrEqual(0)
      expect(node.ny).toBeLessThanOrEqual(1)
    }
  })
})

describe('presentUniverse — overview', () => {
  const target = presentUniverse({ kind: 'overview' }, 1, universe, index)

  it('composes an inhabited map: hubs and their member modules, trunks plus hairlines', () => {
    // Product change: a groups-only overview left the canvas nearly empty, so
    // member modules are now drawn inside their area's territory.
    for (const node of universe.nodes) {
      const present = target.nodes.get(node.id)
      expect(present).toBeDefined()
      expect(present?.visible).toBe(true)
      expect(present?.fit).toBe(true)
    }
    for (const edge of universe.edges) {
      // Aggregates are arrowed trunks; readable graphs keep individual imports
      // as faint hairlines underneath them.
      expect(target.edges.get(edge.id)?.visible).toBe(true)
    }
    expect(target.camera).toEqual({ x: 0.5, y: 0.5, ratio: 1.08 })
  })
})

describe('presentUniverse — group view', () => {
  const target = presentUniverse({ kind: 'group', groupId: 'g:packages/data' }, 1, universe, index)
  const members = new Set(SYNTHETIC_GRAPH.groups.find((g) => g.id === 'g:packages/data')?.nodeIds ?? [])

  it('shows member modules plus the selected group enlarged', () => {
    for (const id of members) expect(target.nodes.get(id)?.visible).toBe(true)
    const group = target.nodes.get('g:packages/data')
    expect(group?.visible).toBe(true)
    expect(group?.dimmed).toBe(false)
  })

  it('dims other groups and their non-boundary modules, keeps boundary modules dim', () => {
    expect(target.nodes.get('g:apps/web')?.dimmed).toBe(true)
    // boundary example: tools/seed.ts imports db.ts (a member)
    expect(target.nodes.get('tools/seed.ts')?.visible).toBe(true)
    expect(target.nodes.get('tools/seed.ts')?.dimmed).toBe(true)
    // non-boundary outside module: apps/web/src/main.tsx
    expect(target.nodes.get('apps/web/src/main.tsx')?.visible).toBe(false)
  })

  it('shows internal module edges; aggregates give way to module-level edges', () => {
    // orders-repo imports db — the fixture edge direction (source imports target).
    expect(target.edges.get('e:packages/data/src/repositories/orders-repo.ts->packages/data/src/db.ts(import)')?.visible).toBe(true)
    // Inside an area, real module edges carry direction; a hub-to-hub trunk on
    // top of them would double-draw the same information.
    const dataAgg = universe.edges.find((e) => e.kind === 'aggregate' && (e.source === 'g:packages/data' || e.target === 'g:packages/data'))
    expect(dataAgg).toBeDefined()
    expect(target.edges.get((dataAgg as { id: string }).id)?.visible).toBe(false)
  })

  it('moves the camera toward the selected group', () => {
    const group = universe.nodes.find((n) => n.id === 'g:packages/data')
    expect(target.camera.x).toBeCloseTo((group as { nx: number }).nx, 5)
    expect(target.camera.y).toBeCloseTo((group as { ny: number }).ny, 5)
    expect(target.camera.ratio).toBe(0.55)
  })

  it('assigns live roles to visible edges (no stale cross-group metadata)', () => {
    // M1.6 regression: renderer writes present.role into edge attributes, so the
    // presentation itself must classify internal vs cross-group per view.
    let internal = 0
    let touchingCross = 0
    for (const [, present] of target.edges) {
      if (!present.visible) continue
      if (present.role === 'internal') internal += 1
      if (present.role === 'cross-group') touchingCross += 1
    }
    expect(internal).toBeGreaterThan(0)
    expect(touchingCross).toBeGreaterThan(0)
  })
})

describe('presentUniverse — module focus', () => {
  const CACHE = 'packages/data/src/cache/cache.ts'
  const target = presentUniverse({ kind: 'focus', moduleId: CACHE }, 1, universe, index)

  it('shows the focus enlarged and its neighborhood normal, others dim but visible', () => {
    expect(target.nodes.get(CACHE)?.visible).toBe(true)
    expect(target.nodes.get('packages/data/src/cache/session-store.ts')?.visible).toBe(true)
    expect(target.nodes.get('tools/migrate.ts')?.visible).toBe(true)
    expect(target.nodes.get('tools/migrate.ts')?.dimmed).toBe(true)
    // containing group stays visible for context
    expect(target.nodes.get('g:packages/data')?.visible).toBe(true)
  })

  it('classifies focus edges by direction (usage vs impact)', () => {
    expect(target.edges.get('e:packages/data/src/cache/cache.ts->packages/data/src/cache/session-store.ts(import)')?.role).toBe('outgoing')
    expect(target.edges.get('e:packages/data/src/cache/cache-index.ts->packages/data/src/cache/cache.ts(import)')?.role).toBe('incoming')
  })

  it('2-hop emphasizes more of the neighborhood than 1-hop (context stays visible but dim)', () => {
    const oneHop = target
    const twoHop = presentUniverse({ kind: 'focus', moduleId: CACHE }, 2, universe, index)
    const emphasized = (t: typeof oneHop) =>
      [...t.nodes.entries()].filter(([id, n]) => n.visible && !n.dimmed && !id.startsWith('g:')).length
    // 1-hop: focus + 4 neighbors; 2-hop adds the two API handlers.
    expect(emphasized(oneHop)).toBe(5)
    expect(emphasized(twoHop)).toBe(7)
    // Context (dim modules) remains visible in both — no vanishing.
    const dimContext = [...twoHop.nodes.entries()].filter(([id, n]) => n.visible && n.dimmed && !id.startsWith('g:')).length
    expect(dimContext).toBeGreaterThan(0)
  })

  it('moves the camera toward the focused module', () => {
    const module = universe.nodes.find((n) => n.id === CACHE)
    expect(target.camera.x).toBeCloseTo((module as { nx: number }).nx, 5)
    expect(target.camera.ratio).toBe(0.5)
  })
})

describe('overviewDensity', () => {
  it('keeps the readable demo fully inked', () => {
    const policy = overviewDensity(28, 41, 8)
    expect(policy.mode).toBe('full')
    expect(policy.crossGroupHairlines).toBe(true)
    expect(policy.hairlineGroupLimit).toBe(Number.POSITIVE_INFINITY)
  })

  it('reduces a dense survey to small-area hairlines and aggregate trunks', () => {
    const policy = overviewDensity(57, 86, 40)
    expect(policy.mode).toBe('selective')
    expect(policy.crossGroupHairlines).toBe(false)
    expect(policy.hairlineGroupLimit).toBe(12)
  })

  it('falls back to trunks only when the plate is genuinely large', () => {
    expect(overviewDensity(160, 240, 80).mode).toBe('aggregate')
    expect(overviewDensity(160, 240, 80).crossGroupHairlines).toBe(false)
  })

  it('uses finer module ink as an area grows', () => {
    expect(overviewModuleScale(6)).toBe(0.92)
    expect(overviewModuleScale(40)).toBeLessThan(overviewModuleScale(12))
    expect(overviewModuleScale(160)).toBe(0.6)
  })
})

describe('classifyUniverseEdgeRole', () => {
  const canReach = (id: string) => id.startsWith('packages/core')
  const reached = (id: string) => id === 'packages/shared/src/result.ts'
  it('uses the documented precedence (focus-side first, then impact/usage chains)', () => {
    // a imports b: focusing b shows the edge as incoming (impact side)…
    expect(classifyUniverseEdgeRole({ source: 'a', target: 'b' }, 'b', canReach, reached, index)).toBe('incoming')
    // …focusing a shows it as outgoing (usage side).
    expect(classifyUniverseEdgeRole({ source: 'a', target: 'b' }, 'a', canReach, reached, index)).toBe('outgoing')
    expect(
      classifyUniverseEdgeRole({ source: 'packages/core/src/cart.ts', target: 'packages/core/src/inventory.ts' }, 'x', canReach, reached, index),
    ).toBe('incoming')
    expect(classifyUniverseEdgeRole({ source: 'a', target: 'b' }, 'x', canReach, reached, index)).toBe('default')
    // Real fixture ids on different sides → cross-group.
    expect(
      classifyUniverseEdgeRole(
        { source: 'packages/shared/src/result.ts', target: 'packages/data/src/db.ts' },
        'x',
        canReach,
        reached,
        index,
      ),
    ).toBe('cross-group')
    expect(
      classifyUniverseEdgeRole({ source: 'packages/shared/src/a.ts', target: 'packages/shared/src/b.ts' }, 'x', canReach, reached, index),
    ).toBe('default')
  })
})
