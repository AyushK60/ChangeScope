import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildLayout3d } from '../visual3d/layout3d'

const index = buildGraphIndex(SYNTHETIC_GRAPH)

describe('buildLayout3d (deterministic 3D observatory layout)', () => {
  const layout = buildLayout3d(SYNTHETIC_GRAPH, index)

  it('places every group and module exactly once', () => {
    expect(layout.positions.size).toBe(SYNTHETIC_GRAPH.groups.length + SYNTHETIC_GRAPH.nodes.length)
    for (const group of SYNTHETIC_GRAPH.groups) expect(layout.positions.get(group.id)).toBeDefined()
    for (const node of SYNTHETIC_GRAPH.nodes) expect(layout.positions.get(node.id)).toBeDefined()
  })

  it('is deterministic for identical input', () => {
    expect(buildLayout3d(SYNTHETIC_GRAPH, index)).toEqual(layout)
  })

  it('keeps every module inside its group shell (spatial containment)', () => {
    for (const group of layout.groups) {
      const radiusWithJitter = group.orbitRadius + 0.3
      for (const node of SYNTHETIC_GRAPH.nodes.filter((n) => n.groupId === group.id)) {
        const p = layout.positions.get(node.id) as { x: number; y: number; z: number }
        const dx = p.x - group.anchor.x
        const dy = p.y - group.anchor.y
        const dz = p.z - group.anchor.z
        // distance from the anchor projected onto the disc plane stays within the orbit
        const alongU = dx * group.u.x + dy * group.u.y + dz * group.u.z
        const alongV = dx * group.v.x + dy * group.v.y + dz * group.v.z
        expect(Math.hypot(alongU, alongV)).toBeLessThanOrEqual(radiusWithJitter)
      }
    }
  })

  it('tilts group discs apart so groups are distinct spatial objects', () => {
    const normals = layout.groups.map((g) => g.normal)
    for (let i = 0; i < normals.length; i += 1) {
      for (let j = i + 1; j < normals.length; j += 1) {
        const dot = normals[i].x * normals[j].x + normals[i].y * normals[j].y + normals[i].z * normals[j].z
        // identical planes would give dot ≈ ±1 for every pair; fixture of 6 must vary
        expect(Math.abs(dot)).toBeLessThan(0.999)
      }
    }
  })

  it('spreads group anchors with genuine elevation variance (depth)', () => {
    const ys = layout.groups.map((g) => g.anchor.y)
    const spread = Math.max(...ys) - Math.min(...ys)
    expect(spread).toBeGreaterThan(0.5)
  })
})
