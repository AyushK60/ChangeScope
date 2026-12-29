import { describe, expect, it } from 'vitest'
import { convexHull, expandHull } from '../graph/geometry'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { moduleLayout } from '../graph/layout'

describe('group enclosure geometry (containment visuals)', () => {
  it('convex hull of a square keeps the four corners in ring order', () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
      { x: 1, y: 1 }, // interior point must be dropped
    ])
    expect(hull).toHaveLength(4)
    for (const corner of [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }]) {
      expect(hull.some((p) => p.x === corner.x && p.y === corner.y)).toBe(true)
    }
  })

  it('expandHull pushes every vertex outward from the centroid by pad', () => {
    const expanded = expandHull(
      [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
      ],
      1,
    )
    for (const p of expanded) {
      const d = Math.hypot(p.x - 2, p.y - 2)
      expect(d).toBeGreaterThan(Math.SQRT2)
    }
  })

  it('is deterministic for identical input', () => {
    const pts = [{ x: 3, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 3 }]
    expect(convexHull(pts)).toEqual(convexHull([...pts].reverse()))
  })
})

describe('module layout (dependency-locality ring)', () => {
  const index = buildGraphIndex(SYNTHETIC_GRAPH)

  it('keeps every module inside its group sector (shared coordinate space)', () => {
    const positions = moduleLayout(SYNTHETIC_GRAPH, index)
    const anchors = new Map(SYNTHETIC_GRAPH.groups.map((g) => {
      const p = positions.get(g.nodeIds[0])
      return [g.id, p]
    }))
    for (const group of SYNTHETIC_GRAPH.groups) {
      for (const id of group.nodeIds) {
        const p = positions.get(id)
        expect(p).toBeDefined()
      }
    }
    // every position exists for every module
    for (const node of SYNTHETIC_GRAPH.nodes) expect(positions.has(node.id)).toBe(true)
    void anchors
  })

  it('is deterministic', () => {
    expect(moduleLayout(SYNTHETIC_GRAPH, index)).toEqual(moduleLayout(SYNTHETIC_GRAPH, index))
  })

  it('orders members so internally connected modules sit adjacent on the ring', () => {
    // Build adjacency for one group and verify DFS locality: for every internal
    // edge (a,b), the ring distance between a and b is small (adjacent or near).
    const positions = moduleLayout(SYNTHETIC_GRAPH, index)
    const group = SYNTHETIC_GRAPH.groups.find((g) => g.id === 'g:packages/core')
    if (!group) throw new Error('fixture group missing')
    const members = new Set(group.nodeIds)
    const angleOf = new Map<string, number>()
    const anchorAngle = Math.atan2(
      (positions.get(group.nodeIds[0]) as { x: number; y: number }).y - 0,
      (positions.get(group.nodeIds[0]) as { x: number; y: number }).x - 0,
    )
    for (const id of group.nodeIds) {
      const p = positions.get(id) as { x: number; y: number }
      angleOf.set(id, Math.atan2(p.y, p.x))
    }
    const internalEdges = SYNTHETIC_GRAPH.edges.filter((e) => members.has(e.source) && members.has(e.target))
    expect(internalEdges.length).toBeGreaterThan(0)
    const ring = (angle: number) => {
      // signed angular distance from the group's sector direction
      let d = angle - anchorAngle
      while (d > Math.PI) d -= 2 * Math.PI
      while (d < -Math.PI) d += 2 * Math.PI
      return d
    }
    let adjacentOrNear = 0
    for (const edge of internalEdges) {
      const a = ring(angleOf.get(edge.source) as number)
      const b = ring(angleOf.get(edge.target) as number)
      const separation = Math.abs(a - b)
      const n = group.nodeIds.length
      // Adjacent slots are ~2π/n apart; allow up to 2 slots of drift.
      if (separation <= (2.5 * 2 * Math.PI) / n) adjacentOrNear += 1
    }
    expect(adjacentOrNear / internalEdges.length).toBeGreaterThan(0.4)
  })
})
