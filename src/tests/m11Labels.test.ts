import { describe, expect, it } from 'vitest'
import { intersects, labelBudget, placeLabel } from '../graph/plateLabels'

describe('M11 cartographic labels', () => {
  const frame = { x0: 10, y0: 10, x1: 240, y1: 140 }
  it('prefers the right and flips near an edge', () => {
    expect(placeLabel(50, 70, 8, 50, 16, frame, [])?.x0).toBe(61)
    expect(placeLabel(230, 70, 8, 50, 16, frame, [])?.x1).toBe(219)
  })
  it('clears adjacent plates, including their breathing room', () => {
    const blocked = [{ x0: 12, y0: 60, x1: 238, y1: 80 }]
    const label = placeLabel(120, 70, 18, 90, 16, frame, blocked)!
    expect(label.y1).toBeLessThan(60)
    expect(intersects(label, blocked[0])).toBe(false)
  })
  it('omits unplaceable names and limits dense plates', () => {
    expect(placeLabel(50, 65, 10, 320, 16, frame, [])).toBeUndefined()
    expect(placeLabel(50, 65, 10, 20, 16, frame, [frame])).toBeUndefined()
    expect(labelBudget(8000, 8000)).toBe(48)
    expect(labelBudget(390, 680)).toBeLessThan(labelBudget(1100, 750))
  })
})

import { focusLayout } from '../graph/layout'
import type { Neighborhood } from '../graph/traversal'

it('interleaves dense spokes within their directed hop bands deterministically', () => {
  const nb: Neighborhood = { focus: 'hub', hops: 2, nodes: new Map() }
  for (let i = 0; i < 320; i++) {
    nb.nodes.set(String(i), { id: String(i), role: 'dependent', distance: i < 160 ? 1 : 2 })
  }
  const positions = focusLayout(nb)
  expect(positions).toEqual(focusLayout({ ...nb, nodes: new Map([...nb.nodes].reverse()) }))
  expect(new Set([...positions.values()].map(p => JSON.stringify(p))).size).toBe(321)
  for (const [id, node] of nb.nodes) {
    const { x, y } = positions.get(id)!
    expect(x).toBeLessThan(0)
    expect(Math.hypot(x, y) < 1.1).toBe(node.distance === 1)
  }
})
