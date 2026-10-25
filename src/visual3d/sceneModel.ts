/**
 * Scene model: adapts the existing typed graph data and the SHARED
 * presentations (`presentUniverse`) into renderable 3D primitives.
 *
 * Semantic parity with the 2D explorer is intentional and total: visibility,
 * emphasis and edge roles per view come from the same pure functions, so the
 * prototype cannot drift from the graph contract (docs/GRAPH_SCHEMA.md).
 * Import links are rendered only from real fixture edges; containment is
 * communicated purely through spatial nesting (no anchor→member links).
 *
 * Pure data — no React, no three.js. Unit-testable.
 */

import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { presentUniverse } from '../graph/universe'
import type { UniverseBuild, UniversePresentation, UniverseNode } from '../graph/universe'
import type { View } from '../state/navigation'
import { buildGroupColorMap, colorOf } from '../graph/groupColors'
import type { Layout3d, Vec3 } from './layout3d'

export interface SceneNode {
  id: string
  kind: 'group' | 'module'
  label: string
  position: Vec3
  color: string
  /** Display radius in world units (drives sphere size + shell sizing). */
  radius: number
  visible: boolean
  dimmed: boolean
  hovered: boolean
  selected: boolean
  path?: string
}

export interface SceneLink {
  id: string
  from: Vec3
  to: Vec3
  color: string
  /** Line width hint in px for Line2 rendering. */
  width: number
  opacity: number
  visible: boolean
  /** 0..1 progress hint for draw-on emphasis (unused for static lines). */
  emphasis: boolean
  role: string
}

export interface SceneShell {
  id: string
  label: string
  center: Vec3
  radius: number
  color: string
  u: Vec3
  v: Vec3
  normal: Vec3
  visible: boolean
  entered: boolean
}

export interface SceneModel {
  nodes: SceneNode[]
  links: SceneLink[]
  shells: SceneShell[]
  /** Camera target + distance hint for the current view. */
  camera: { target: Vec3; distance: number }
  /** Current semantic level (drives shell click-sensitivity). */
  viewKind: View['kind']
}

const PALETTE = {
  bg: '#0a0e13',
  nodeDim: '#1b2433',
  edgeDim: '#141b26',
  edgeInternal: '#3a4f68',
  edgeCrossGroup: '#46597c',
  edgeIncoming: '#e2a25c',
  edgeOutgoing: '#54b6e6',
  edgeDefault: '#2e4056',
  focusNode: '#f2f6fa',
}

const GROUP_RADIUS_SCALE = 0.62
const MODULE_RADIUS_SCALE = 0.2

function edgeColorFor(role: string): string {
  if (role === 'incoming') return PALETTE.edgeIncoming
  if (role === 'outgoing') return PALETTE.edgeOutgoing
  if (role === 'internal') return PALETTE.edgeInternal
  if (role === 'cross-group') return PALETTE.edgeCrossGroup
  return PALETTE.edgeDefault
}

/**
 * Build the scene model for a view. `layout` and `universe` are computed once
 * per graph; the presentation is derived per navigation state by the shared
 * `presentUniverse`, then mapped onto 3D primitives.
 */
export function buildSceneModel(
  graph: RepositoryGraph,
  index: GraphIndex,
  layout: Layout3d,
  universe: UniverseBuild,
  view: View,
  hops: 1 | 2,
  hoveredId: string | null,
): SceneModel {
  const presentation: UniversePresentation = presentUniverse(view, hops, universe, index)

  const nodeById = new Map<string, UniverseNode>(universe.nodes.map((n) => [n.id, n]))
  const selectedId = view.kind === 'focus' ? view.moduleId : view.kind === 'group' ? view.groupId : null

  const nodes: SceneNode[] = universe.nodes.map((node) => {
    const present = presentation.nodes.get(node.id)
    const position = layout.positions.get(node.id) as Vec3
    const color = node.kind === 'group' ? groupColor(graph, index, node.id) : groupColor(graph, index, node.groupKey)
    // The entered group's anchor shrinks to a center marker: the shell + ring
    // become the group's body, so the region never reads as an opaque ball.
    const enteredHere = view.kind === 'group' && view.groupId === node.id
    const focusGroupHere =
      view.kind === 'focus' && node.kind === 'group' && index.nodeById.get(view.moduleId)?.groupId === node.id
    const baseRadius =
      node.kind === 'group'
        ? Math.max(0.34, (node.baseSize / 16) * GROUP_RADIUS_SCALE) * (enteredHere ? 0.32 : focusGroupHere ? 0.6 : 1)
        : Math.max(0.11, (node.baseSize / 16) * MODULE_RADIUS_SCALE * 2.0)
    const dimmed = present?.dimmed ?? true
    return {
      id: node.id,
      kind: node.kind,
      label: node.label,
      position,
      color: dimmed ? PALETTE.nodeDim : node.id === selectedId && node.kind === 'module' ? PALETTE.focusNode : color,
      radius: present?.visible ? baseRadius * (node.id === selectedId ? 1.35 : 1) : 0.001,
      visible: present?.visible ?? false,
      dimmed,
      hovered: node.id === hoveredId,
      selected: node.id === selectedId,
      path: node.kind === 'module' ? index.nodeById.get(node.id)?.path : undefined,
    }
  })

  const links: SceneLink[] = universe.edges.map((edge) => {
    const present = presentation.edges.get(edge.id)
    const role = present?.role ?? 'default'
    const from = layout.positions.get(edge.source) as Vec3
    const to = layout.positions.get(edge.target) as Vec3
    const visible = present?.visible ?? false
    const dimmed = present?.dimmed ?? true
    const emphasized = visible && !dimmed && (role === 'incoming' || role === 'outgoing' || role === 'internal')
    return {
      id: edge.id,
      from,
      to,
      color: visible ? (dimmed ? PALETTE.edgeDim : edgeColorFor(role)) : PALETTE.edgeDim,
      width: emphasized ? 2.2 : edge.kind === 'aggregate' ? 1.4 : 1,
      opacity: !visible ? 0 : dimmed ? 0.16 : 0.85,
      visible,
      emphasis: emphasized,
      role,
    }
  })

  const shells: SceneShell[] = layout.groups.map((group) => {
    const present = presentation.nodes.get(group.id)
    return {
      id: group.id,
      label: nodeById.get(group.id)?.label ?? group.id,
      center: group.anchor,
      radius: group.orbitRadius + 0.55,
      color: groupColor(graph, index, group.id),
      u: group.u,
      v: group.v,
      normal: group.normal,
      // The shell IS the group's 3D body: visible whenever the group is.
      visible: present?.visible ?? false,
      entered: view.kind === 'group' && view.groupId === group.id,
    }
  })

  // Camera: frame the level's undimmed content with a gentle offset.
  const focusPoints = universe.nodes
    .filter((n) => {
      const present = presentation.nodes.get(n.id)
      return present?.visible && !present.dimmed
    })
    .map((n) => layout.positions.get(n.id) as Vec3)
  const target = centroid(focusPoints.length > 0 ? focusPoints : [layout.positions.get('g:packages/core') as Vec3])
  const spread = focusPoints.reduce((max, p) => Math.max(max, distanceBetween(p, target)), 0)
  const distance = view.kind === 'overview' ? 13 : Math.max(4.4, Math.min(10, spread * 2.35 + 2.6))

  return { nodes, links, shells, camera: { target, distance }, viewKind: view.kind }
}

function centroid(points: Vec3[]): Vec3 {
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y, z: acc.z + p.z }), { x: 0, y: 0, z: 0 })
  return { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length }
}

function distanceBetween(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// Group colors come from the derived palette (same as the 2D explorer).
let colorMapCache: { ids: string[]; map: Map<string, string> } | null = null
function groupColor(graph: RepositoryGraph, _index: GraphIndex, groupId: string): string {
  const ids = graph.groups.map((g) => g.id)
  if (!colorMapCache || colorMapCache.ids.join('|') !== ids.join('|')) {
    colorMapCache = { ids, map: buildGroupColorMap(ids) }
  }
  return colorOf(colorMapCache.map, groupId)
}
