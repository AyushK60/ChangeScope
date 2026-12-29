/**
 * Deterministic layouts. Pure functions of input data — identical input always
 * yields identical geometry, which keeps screenshots and tests reproducible.
 * No randomness: every "organic" arrangement is a fixed iterative relaxation
 * seeded by the graph's own declaration order.
 *
 * Coordinate space: raw graph units (roughly −1.2 … 1.2). src/graph/universe.ts
 * normalizes them once into Sigma's [0,1] framing space.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import type { Neighborhood } from './traversal'

export interface Position {
  x: number
  y: number
}

export type PositionMap = Map<string, Position>

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

/**
 * Overview geography: group anchors are packed by a deterministic force
 * relaxation — related areas attract along cross-group imports, all areas
 * repel and collide by their territory radius, and a weak gravity keeps the
 * archipelago centered. A ring would leave the middle of the canvas empty;
 * relaxation produces an organic, fully-used map instead.
 *
 * Uses the same anchors as moduleLayout so overview group positions and their
 * modules' sector positions share one coordinate space.
 */
export function groupOverviewLayout(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  return computeGroupAnchors(graph, index)
}

/** Territory radius (raw units) that a group's module ring can occupy. */
export function groupClusterRadius(memberCount: number): number {
  return Math.min(0.46, 0.2 + 0.075 * Math.sqrt(Math.max(1, memberCount)))
}

function computeGroupAnchors(graph: RepositoryGraph, index: GraphIndex): PositionMap {
  const positions = new Map<string, Position>()
  const groups = graph.groups
  const n = groups.length
  if (n === 0) return positions
  if (n === 1) {
    positions.set(groups[0].id, { x: 0, y: 0 })
    return positions
  }

  const radii = new Map(groups.map((group) => [group.id, groupClusterRadius(group.nodeIds.length)]))
  const order = groups.map((group) => group.id)
  const indexOf = new Map(order.map((id, i) => [id, i] as const))

  // Deterministic seed: phyllotaxis spiral — even coverage, no random jitter.
  // Plain numeric arrays inside the O(G^2 x 420) relaxation: Map get/set in the
  // inner loop dominated layout time (measured in docs/BENCHMARKS.md).
  const raw = new Map<string, Position>()
  const px = new Float64Array(n)
  const py = new Float64Array(n)
  groups.forEach((group, i) => {
    const angle = i * GOLDEN_ANGLE
    const radius = 0.72 * Math.sqrt(i)
    px[i] = radius * Math.cos(angle)
    py[i] = radius * Math.sin(angle)
    raw.set(group.id, { x: px[i] as number, y: py[i] as number })
  })
  const radiusOf = new Float64Array(n)
  for (let i = 0; i < n; i += 1) radiusOf[i] = radii.get(order[i] as string) ?? 0.3

  // Undirected cross-group import weights (the "gravity" between areas).
  const weights = new Map<string, number>()
  for (const edge of graph.edges) {
    const from = index.nodeById.get(edge.source)?.groupId
    const to = index.nodeById.get(edge.target)?.groupId
    if (!from || !to || from === to) continue
    const [a, b] = from < to ? [from, to] : [to, from]
    const key = `${a}\u0000${b}`
    weights.set(key, (weights.get(key) ?? 0) + 1)
  }
  const links = [...weights.entries()]
    .map(([key, weight]) => {
      const [a, b] = key.split('\u0000')
      return { a: a as string, b: b as string, weight }
    })
    // Same lexicographic order as before the numeric rewrite, so the summed
    // floating-point forces — and therefore the layout — stay identical.
    .sort((l1, l2) => l1.a.localeCompare(l2.a) || l1.b.localeCompare(l2.b))
    .map((link) => ({ a: indexOf.get(link.a) ?? 0, b: indexOf.get(link.b) ?? 0, weight: link.weight }))

  const ITERATIONS = 420
  const dx = new Float64Array(n)
  const dy = new Float64Array(n)
  for (let step = 0; step < ITERATIONS; step += 1) {
    const cooling = 1 - step / ITERATIONS
    const temperature = 0.22 * cooling * cooling + 0.004
    dx.fill(0)
    dy.fill(0)

    // Pairwise repulsion + hard collision between territories.
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let ddx = px[i] - px[j]
        let ddy = py[i] - py[j]
        let distance = Math.hypot(ddx, ddy)
        if (distance < 1e-5) {
          // Deterministic tie-break for coincident seeds.
          ddx = Math.cos((i + 1) * 1.7)
          ddy = Math.sin((i + 1) * 1.7)
          distance = 1e-3
        }
        const ux = ddx / distance
        const uy = ddy / distance
        const minSep = radiusOf[i] + radiusOf[j] + 0.16
        const repulsion = (0.5 * minSep * minSep) / distance
        const overlap = distance < minSep ? (minSep - distance) * 2.6 : 0
        const force = repulsion + overlap
        dx[i] += ux * force
        dy[i] += uy * force
        dx[j] -= ux * force
        dy[j] -= uy * force
      }
    }

    // Spring attraction along real imports, resting just outside the territories.
    for (const link of links) {
      let ddx = px[link.b] - px[link.a]
      let ddy = py[link.b] - py[link.a]
      let distance = Math.hypot(ddx, ddy)
      if (distance < 1e-5) {
        ddx = Math.cos(link.weight)
        ddy = Math.sin(link.weight)
        distance = 1e-3
      }
      const rest = radiusOf[link.a] + radiusOf[link.b] + 0.34
      if (distance <= rest) continue
      const pull = 0.075 * Math.min(3, link.weight) * (distance - rest)
      const ux = ddx / distance
      const uy = ddy / distance
      dx[link.a] += ux * pull
      dy[link.a] += uy * pull
      dx[link.b] -= ux * pull
      dy[link.b] -= uy * pull
    }

    // Weak gravity: keeps the archipelago from drifting apart.
    for (let i = 0; i < n; i += 1) {
      const gx = dx[i] - px[i] * 0.028
      const gy = dy[i] - py[i] * 0.028
      const move = Math.hypot(gx, gy)
      if (move < 1e-6) continue
      const limit = Math.min(move, temperature)
      px[i] += (gx / move) * limit
      py[i] += (gy / move) * limit
    }
  }
  for (let i = 0; i < n; i += 1) raw.set(order[i] as string, { x: px[i] as number, y: py[i] as number })

  // Normalize the archipelago into a landscape survey area. The force
  // relaxation is roughly isotropic, but screens (and the reserved legend rail)
  // are wide: stretching x and compressing y slightly fills the plate without
  // distorting the circular survey rings drawn around each area afterwards.
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of raw.values()) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const scaleX = 2.55 / spanX
  const scaleY = 1.72 / spanY
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  for (const id of order) {
    const p = raw.get(id) as Position
    positions.set(id, { x: (p.x - cx) * scaleX, y: (p.y - cy) * scaleY })
  }
  return positions
}

/**
 * Every module positioned inside its group's territory. Groups sit at their
 * relaxed anchors; each group's modules spread on a ring whose radius adapts to
 * the member count. Ring order follows dependency locality: a deterministic DFS
 * over the group's internal import graph from the highest-degree member, so
 * strongly connected modules sit adjacent instead of in arbitrary id order.
 *
 * Small groups (< 9 members) use one readable ring; larger groups switch to a
 * deterministic sunflower pack inside a capped territory so a 200-module
 * directory never explodes the overview bounds.
 */
export function moduleLayout(graph: RepositoryGraph, index: GraphIndex, anchors?: PositionMap): PositionMap {
  const positions = new Map<string, Position>()
  const groupAnchors = anchors ?? computeGroupAnchors(graph, index)

  graph.groups.forEach((group) => {
    const anchor = groupAnchors.get(group.id) as Position
    const cx = anchor.x
    const cy = anchor.y
    const ids = dependencyOrderedMembers(group.nodeIds, graph.edges)
    const centerAngle = Math.atan2(-cy, cx)
    const n = ids.length

    if (n === 0) return
    if (n <= 8) {
      // One fan ring facing away from the map center.
      const radius = Math.max(0.3, 0.16 + 0.045 * n)
      ids.forEach((id, mi) => {
        const jitter = ((hash01(id) - 0.5) * 2 * Math.PI) / 64
        const angle = (2 * Math.PI * mi) / Math.max(1, n) + centerAngle + Math.PI / 7 + jitter
        positions.set(id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
      })
      return
    }

    // Sunflower packing inside the territory — even density, no collisions.
    const radius = Math.min(0.44, 0.18 + 0.052 * Math.sqrt(n))
    ids.forEach((id, mi) => {
      const r = radius * Math.sqrt((mi + 0.5) / n)
      const angle = mi * GOLDEN_ANGLE + centerAngle
      positions.set(id, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    })
  })
  return positions
}

/** Members ordered by a deterministic DFS over internal import edges (locality). */
export function dependencyOrderedMembers(
  nodeIds: readonly string[],
  edges: ReadonlyArray<{ source: string; target: string }>,
): string[] {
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

// ---------------------------------------------------------------------------
// View-local compositions
// ---------------------------------------------------------------------------

/**
 * Group view: members arranged around their hub, with boundary modules (the
 * outside files that import or are imported by this area) on an outer ring,
 * clustered by their home area. This replaces the old "use global positions and
 * hope the camera catches everything" approach, which produced long crossing
 * edges and dead space.
 */
export function groupLocalLayout(
  anchor: Position,
  memberIds: readonly string[],
  boundaryIds: readonly string[],
  edges: ReadonlyArray<{ source: string; target: string }>,
  index: GraphIndex,
  groupAnchors: PositionMap,
): { members: PositionMap; boundary: PositionMap } {
  const members = new Map<string, Position>()
  const boundary = new Map<string, Position>()
  const ordered = dependencyOrderedMembers(memberIds, edges)
  const n = ordered.length
  const centerAngle = Math.atan2(-anchor.y, anchor.x)

  if (n === 1) {
    members.set(ordered[0], { x: anchor.x, y: anchor.y - 0.26 })
  } else if (n > 0) {
    const radius = Math.min(0.72, 0.34 + 0.055 * Math.sqrt(n) * 1.6)
    // Two rings once a single ring would crowd labels.
    const ringOne = n <= 10 ? n : Math.ceil(n * 0.62)
    const ringTwo = n - ringOne
    ordered.forEach((id, i) => {
      const onInner = i < ringOne
      const count = onInner ? ringOne : ringTwo
      const slot = onInner ? i : i - ringOne
      const ringRadius = onInner ? radius : radius + 0.3
      const angle = centerAngle + Math.PI / 7 + (2 * Math.PI * slot) / Math.max(1, count) + (onInner ? 0 : Math.PI / count)
      members.set(id, { x: anchor.x + ringRadius * Math.cos(angle), y: anchor.y + ringRadius * Math.sin(angle) })
    })
  }

  // Boundary modules: one arc per neighbouring area, oriented toward that area.
  const byGroup = new Map<string, string[]>()
  for (const id of boundaryIds) {
    const groupKey = index.nodeById.get(id)?.groupId ?? ''
    const list = byGroup.get(groupKey) ?? []
    list.push(id)
    byGroup.set(groupKey, list)
  }
  const total = boundaryIds.length || 1
  // Boundary files sit just outside the area plate, on a thin compass ring.
  // A wider ring pushed half of them off the frame, so the map promised six
  // neighbours and showed three.
  const outerMemberRadius = n === 1 ? 0.26 : Math.min(0.72, 0.34 + 0.055 * Math.sqrt(n) * 1.6) + (n > 10 ? 0.3 : 0)
  const boundaryRadius = outerMemberRadius + 0.18
  let cursor = 0
  for (const [groupKey, ids] of [...byGroup.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const home = groupAnchors.get(groupKey)
    const angle = home ? Math.atan2(home.y - anchor.y, home.x - anchor.x) : centerAngle
    const span = Math.min(Math.PI * 0.9, (Math.PI * 2 * ids.length) / total * 0.9)
    const start = angle - span / 2
    ids
      .slice()
      .sort()
      .forEach((id, i) => {
        const t = ids.length === 1 ? 0.5 : i / (ids.length - 1)
        const theta = start + span * t + cursor * 0.0001
        boundary.set(id, { x: anchor.x + boundaryRadius * Math.cos(theta), y: anchor.y + boundaryRadius * Math.sin(theta) })
      })
    cursor += 1
  }

  return { members, boundary }
}

/**
 * Focus neighborhood layout: focus at the center; hop-1 nodes on an inner ring,
 * hop-2 nodes on an outer ring. Dependents (impact side) on the left arc,
 * dependencies (usage side) on the right arc, dual-role cycle peers at the top.
 */
export function focusLayout(neighborhood: Neighborhood, scale = 1): PositionMap {
  const positions: PositionMap = new Map([[neighborhood.focus, { x: 0, y: 0 }]])
  for (const distance of [1, 2] as const) {
    const byRole: Record<'dependent' | 'dependency' | 'both', string[]> = {
      dependent: [],
      dependency: [],
      both: [],
    }
    for (const node of neighborhood.nodes.values()) if (node.distance === distance) byRole[node.role].push(node.id)
    for (const role of Object.keys(byRole) as Array<keyof typeof byRole>) byRole[role].sort()

    const radius = (distance === 1 ? 0.78 : 1.42) * scale
    const arcs: Array<{ role: keyof typeof byRole; from: number; to: number }> = [
      { role: 'both', from: Math.PI * 0.36, to: Math.PI * 0.64 },
      { role: 'dependent', from: Math.PI * 0.7, to: Math.PI * 1.3 },
      { role: 'dependency', from: Math.PI * 1.7, to: Math.PI * 2.3 },
    ]
    for (const arc of arcs) {
      const ids = byRole[arc.role]
      ids.forEach((id, i) => {
        const t = ids.length === 1 ? 0.5 : i / (ids.length - 1)
        const angle = arc.from + (arc.to - arc.from) * t
        // Interleave busy arcs. Every spoke retains a distinct angle and
        // the hop bands stay disjoint even at maximum spread.
        const lanes = ids.length <= 16 ? 1 : Math.min(16, Math.ceil(Math.sqrt(ids.length / 3)))
        const offset = lanes === 1 ? 0 : (i % lanes) / (lanes - 1) - 0.5
        const r = radius + scale * offset * 0.48
        positions.set(id, { x: r * Math.cos(angle), y: r * Math.sin(angle) })
      })
    }
  }
  return positions
}

/** Deterministic tiny hash to [0,1) — used only to de-overlap coincident points. */
function hash01(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10000) / 10000
}
