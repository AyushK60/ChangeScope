/**
 * Deterministic layouts. Pure functions of input data — identical input always
 * yields identical geometry, which keeps screenshots and tests reproducible.
 * No force simulation, no randomness.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import type { Neighborhood } from './traversal'

export interface Position {
  x: number
  y: number
}

export type PositionMap = Map<string, Position>

/** Groups on a unit circle, ordered by their fixture declaration order. */
export function groupOverviewLayout(graph: RepositoryGraph): PositionMap {
  const positions = new Map<string, Position>()
  const count = graph.groups.length
  graph.groups.forEach((group, i) => {
    const angle = (2 * Math.PI * i) / count + Math.PI / 2
    positions.set(group.id, { x: Math.cos(angle), y: -Math.sin(angle) })
  })
  return positions
}

/**
 * Every module positioned inside its group's sector. Groups sit on a circle of
 * radius GROUP_RADIUS; modules fill up to two concentric rings around the group
 * center, ordered by module id.
 */
export function moduleLayout(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  const positions = new Map<string, Position>()
  const groupCount = graph.groups.length
  const groupAngle = (i: number) => (2 * Math.PI * i) / groupCount + Math.PI / 2

  graph.groups.forEach((group, gi) => {
    const centerAngle = groupAngle(gi)
    const cx = GROUP_RADIUS * Math.cos(centerAngle)
    const cy = -GROUP_RADIUS * Math.sin(centerAngle)
    const ids = [...group.nodeIds].sort()
    ids.forEach((id, mi) => {
      const ring = mi < RING_ONE_CAPACITY ? 0 : 1
      const ringIndex = ring === 0 ? mi : mi - RING_ONE_CAPACITY
      const ringSize = ring === 0 ? Math.min(ids.length, RING_ONE_CAPACITY) : ids.length - RING_ONE_CAPACITY
      const radius = ring === 0 ? RING_ONE_RADIUS : RING_TWO_RADIUS
      const angle = (2 * Math.PI * ringIndex) / Math.max(1, ringSize) + centerAngle + RING_OFFSET
      const node = index.nodeById.get(id)
      // Keep every module unique even in degenerate single-module rings.
      const jitter = node ? ((hash01(id) - 0.5) * 2 * Math.PI) / 48 : 0
      const a = angle + jitter
      positions.set(id, { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) })
    })
  })
  return positions
}

const GROUP_RADIUS = 1.35
const RING_ONE_CAPACITY = 8
const RING_ONE_RADIUS = 0.22
const RING_TWO_RADIUS = 0.38
const RING_OFFSET = Math.PI / 7

/** Deterministic tiny hash to [0,1) — used only to de-overlap coincident points. */
function hash01(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10000) / 10000
}

/**
 * Focus neighborhood layout: focus at the center; hop-1 nodes on an inner ring,
 * hop-2 nodes on an outer ring. Dependents (importers, impact side) on the left
 * half, dependencies (imports) on the right half, dual-role nodes at the top.
 */
export function focusLayout(neighborhood: Neighborhood): PositionMap {
  const positions = new Map<string, Position>([[neighborhood.focus, { x: 0, y: 0 }]])
  for (const distance of [1, 2] as const) {
    const byRole: Record<'dependent' | 'dependency' | 'both', string[]> = {
      dependent: [],
      dependency: [],
      both: [],
    }
    for (const node of neighborhood.nodes.values()) if (node.distance === distance) byRole[node.role].push(node.id)
    for (const role of Object.keys(byRole) as Array<keyof typeof byRole>) byRole[role].sort()

    const radius = distance === 1 ? 0.6 : 1.15
    const arcs: Array<{ role: keyof typeof byRole; from: number; to: number }> = [
      { role: 'dependent', from: Math.PI * 0.6, to: Math.PI * 1.4 },
      { role: 'both', from: Math.PI * 1.45, to: Math.PI * 1.55 },
      { role: 'dependency', from: Math.PI * 1.6, to: Math.PI * 2.4 },
    ]
    for (const arc of arcs) {
      const ids = byRole[arc.role]
      ids.forEach((id, i) => {
        const t = ids.length === 1 ? 0.5 : i / (ids.length - 1)
        const angle = arc.from + (arc.to - arc.from) * t
        positions.set(id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
      })
    }
  }
  return positions
}
