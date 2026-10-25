/**
 * Deterministic 3D spatial layout for the observatory prototype.
 *
 * One persistent coordinate space holds every group and module for the whole
 * session (mirroring the 2D persistent universe): navigation moves the camera,
 * never the objects. Pure functions of the graph — identical input always
 * yields identical geometry, so tests and screenshots are reproducible.
 *
 * Composition language:
 * - Group anchors form a degree-weighted ring (hubs near the center) lifted
 *   onto gentle deterministic elevations — a constellation with genuine depth.
 * - Each group's modules orbit their anchor inside a tilted disc: the tilt is
 *   per-group and deterministic, so neighbouring groups read as distinct
 *   spatial objects instead of six identical circles.
 * - Containment is spatial: modules sit inside their group's region; no
 *   fabricated edges connect anchors to members.
 */

import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { groupOverviewLayout, dependencyOrderedMembers } from '../graph/layout'
import type { Position } from '../graph/layout'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface Layout3d {
  /** World positions per node id (group ids and module ids). */
  positions: Map<string, Vec3>
  /** Per-group metadata for shells: anchor, radius of the member orbit, tilt basis. */
  groups: Array<{
    id: string
    anchor: Vec3
    /** Radius of the member orbit (the shell sits just outside it). */
    orbitRadius: number
    /** Orthonormal basis (u, v) of the group's disc plane. */
    u: Vec3
    v: Vec3
    /** Unit normal of the disc plane. */
    normal: Vec3
  }>
}

const GROUP_RING_SCALE = 4.6
const GROUP_ELEVATION_SPREAD = 1.9
const MODULE_ORBIT_BASE = 1.35
const MODULE_ORBIT_PER_MEMBER = 0.14
const MODULE_ORBIT_MAX = 2.3
const MODULE_JITTER = 0.22

/** Deterministic tiny hash to [0,1) — de-overlap / per-group variation only. */
function hash01(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10000) / 10000
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / len, y: v.y / len, z: v.z / len }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

/** Orthonormal basis (u, v, normal) for a disc with the given tilted normal. */
function discBasis(normal: Vec3): { u: Vec3; v: Vec3 } {
  const n = normalize(normal)
  const helper = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
  const u = normalize(cross(helper, n))
  const v = normalize(cross(n, u))
  return { u, v }
}

/**
 * Build the persistent 3D layout from the existing graph data.
 * Group anchors reuse the 2D degree-weighted ring (scaled up, y-up world);
 * each group's member disc is tilted by a deterministic angle around a
 * deterministic axis, so the six regions read as distinct spatial objects.
 */
export function buildLayout3d(graph: RepositoryGraph, index: GraphIndex): Layout3d {
  const anchors2d = groupOverviewLayout(graph, index)
  const positions = new Map<string, Vec3>()
  const groups: Layout3d['groups'] = []

  for (const group of graph.groups) {
    const anchor2d = anchors2d.get(group.id) as Position
    const elevation = (hash01(`elev:${group.id}`) - 0.5) * 2 * GROUP_ELEVATION_SPREAD
    const anchor: Vec3 = { x: anchor2d.x * GROUP_RING_SCALE, y: elevation, z: anchor2d.y * GROUP_RING_SCALE }

    // Deterministic disc tilt: normal starts vertical, then tilts around a
    // per-group axis. Tilt is kept moderate (≤ ~35°) so labels and containment
    // stay readable from the default camera.
    const tiltAxisSeed = hash01(`axis:${group.id}`) * Math.PI * 2
    const tiltAmount = 0.25 + hash01(`tilt:${group.id}`) * 0.36 // radians from vertical
    const normal = normalize({
      x: Math.cos(tiltAxisSeed) * Math.sin(tiltAmount),
      y: Math.cos(tiltAmount),
      z: Math.sin(tiltAxisSeed) * Math.sin(tiltAmount),
    })
    const { u, v } = discBasis(normal)

    const members = dependencyOrderedMembers(group.nodeIds, graph.edges)
    const orbitRadius = Math.min(
      MODULE_ORBIT_MAX,
      MODULE_ORBIT_BASE + MODULE_ORBIT_PER_MEMBER * Math.max(0, members.length - 2),
    )

    members.forEach((id, mi) => {
      const angle = (2 * Math.PI * mi) / Math.max(1, members.length) + hash01(`ph:${id}`) * 0.5
      const radialJitter = (hash01(`r:${id}`) - 0.5) * 0.3
      const r = orbitRadius + radialJitter
      const axialJitter = (hash01(`z:${id}`) - 0.5) * 2 * MODULE_JITTER
      positions.set(id, {
        x: anchor.x + u.x * (r * Math.cos(angle)) + v.x * (r * Math.sin(angle)) + normal.x * axialJitter,
        y: anchor.y + u.y * (r * Math.cos(angle)) + v.y * (r * Math.sin(angle)) + normal.y * axialJitter,
        z: anchor.z + u.z * (r * Math.cos(angle)) + v.z * (r * Math.sin(angle)) + normal.z * axialJitter,
      })
    })

    // Anchor position after members (group nodes are not on a member orbit).
    positions.set(group.id, anchor)
    groups.push({ id: group.id, anchor, orbitRadius, u, v, normal })
  }

  return { positions, groups }
}
