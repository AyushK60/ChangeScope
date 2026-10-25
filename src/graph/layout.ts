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

/** Groups on a circle, ordered by their fixture declaration order.
 *  The ring radius is biased by each group's cross-group connection degree:
 *  the most-connected groups sit slightly closer to the center, which shortens
 *  aggregate edges and balances the overview composition. Deterministic.
 *  Uses the same anchors as moduleLayout so overview group positions and their
 *  modules' sector positions share one coordinate space. */
export function groupOverviewLayout(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  return computeGroupAnchors(graph, index)
}

/** Shared group-anchor computation for the overview ring and module sectors. */
function computeGroupAnchors(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  const positions = new Map<string, Position>()
  const degrees = groupCrossDegrees(graph, index)
  const maxDegree = Math.max(1, ...degrees.values())
  const count = graph.groups.length
  graph.groups.forEach((group, i) => {
    const angle = (2 * Math.PI * i) / count + Math.PI / 2
    const radius = GROUP_RADIUS * (1 - 0.14 * ((degrees.get(group.id) ?? 0) / maxDegree))
    positions.set(group.id, { x: radius * Math.cos(angle), y: -radius * Math.sin(angle) })
  })
  return positions
}

/** Cross-group import count per group (in + out), from the real graph. */
function groupCrossDegrees(graph: RepositoryGraph, index: GraphIndex): Map<string, number> {
  const degrees = new Map<string, number>(graph.groups.map((g) => [g.id, 0]))
  for (const edge of graph.edges) {
    const from = index.nodeById.get(edge.source)?.groupId
    const to = index.nodeById.get(edge.target)?.groupId
    if (!from || !to || from === to) continue
    degrees.set(from, (degrees.get(from) ?? 0) + 1)
    degrees.set(to, (degrees.get(to) ?? 0) + 1)
  }
  return degrees
}

/**
 * Every module positioned inside its group's sector. Groups sit on a circle of
 * radius GROUP_RADIUS; each group's modules spread on a single ring whose
 * radius adapts to the member count. Ring order follows dependency locality:
 * a deterministic DFS over the group's internal import graph from the
 * highest-degree member, so strongly connected modules sit adjacent instead of
 * in arbitrary id order (fewer long internal edges, readable clusters).
 */
export function moduleLayout(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  const positions = new Map<string, Position>()
  const anchors = computeGroupAnchors(graph, index)

  graph.groups.forEach((group) => {
    const anchor = anchors.get(group.id) as Position
    const cx = anchor.x
    const cy = anchor.y
    // Ring positions fan around the group's own sector direction.
    const centerAngle = Math.atan2(-cy, cx)
    const ids = dependencyOrderedMembers(group.nodeIds, graph.edges)
    // Ring grows with member count so labels never collide (sector half-width is ~0.65).
    const radius = Math.max(0.27, 0.11 + 0.043 * ids.length)
    ids.forEach((id, mi) => {
      const node = index.nodeById.get(id)
      // Deterministic tiny jitter de-overlaps coincident points in degenerate cases.
      const jitter = node ? ((hash01(id) - 0.5) * 2 * Math.PI) / 64 : 0
      const angle = (2 * Math.PI * mi) / Math.max(1, ids.length) + centerAngle + Math.PI / 7 + jitter
      positions.set(id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
    })
  })
  return positions
}

/** Members ordered by a deterministic DFS over internal import edges (locality).
 *  Shared by the 2D sector rings and the 3D orbital layout. */
export function dependencyOrderedMembers(nodeIds: readonly string[], edges: RepositoryGraph['edges']): string[] {
  const members = new Set(nodeIds)
  const adjacency = new Map<string, string[]>()
  for (const id of nodeIds) adjacency.set(id, [])
  for (const edge of edges) {
    if (!members.has(edge.source) || !members.has(edge.target) || edge.source === edge.target) continue
    adjacency.get(edge.source)?.push(edge.target)
    adjacency.get(edge.target)?.push(edge.source)
  }
  for (const neighbors of adjacency.values()) neighbors.sort()
  const degree = (id: string) => adjacency.get(id)?.length ?? 0

  const visited = new Set<string>()
  const order: string[] = []
  const roots = [...nodeIds].sort((a, b) => degree(b) - degree(a) || a.localeCompare(b))
  for (const root of roots) {
    if (visited.has(root)) continue
    const stack = [root]
    while (stack.length > 0) {
      const id = stack.pop() as string
      if (visited.has(id)) continue
      visited.add(id)
      order.push(id)
      const neighbors = adjacency.get(id) ?? []
      for (let i = neighbors.length - 1; i >= 0; i -= 1) {
        const n = neighbors[i]
        if (!visited.has(n)) stack.push(n)
      }
    }
  }
  return order
}

// Slightly inside the unit circle so fitted views keep headroom for labels and
// the on-canvas overlays (legend, contextual card, zoom controls).
const GROUP_RADIUS = 1.18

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
 * hop-2 nodes on an outer ring. Semantic geography matches the legend's edge
 * colors: dependents (impact side) on the left arc, dependencies (usage side)
 * on the right arc, dual-role cycle peers at the top pole.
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

    const radius = distance === 1 ? 0.75 : 1.35
    const arcs: Array<{ role: keyof typeof byRole; from: number; to: number }> = [
      // Top pole for cycle peers, left half for impact, right half for usage.
      { role: 'both', from: Math.PI * 0.38, to: Math.PI * 0.62 },
      { role: 'dependent', from: Math.PI * 0.72, to: Math.PI * 1.28 },
      { role: 'dependency', from: Math.PI * 1.72, to: Math.PI * 2.28 },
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
