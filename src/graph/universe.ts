/**
 * The architectural universe: ONE persistent node/edge space shared by every
 * semantic level.
 *
 * - Overview: a packed archipelago — group hubs with their modules arranged
 *   around them, aggregate imports as trunks and real imports as hairlines.
 * - Group: the entered area is re-composed locally (members close, boundary
 *   modules on an outer ring) instead of reusing far-away global positions,
 *   so the view fills the canvas and cross-area edges stay short.
 * - Focus: the neighborhood is re-composed around the focused module by role
 *   and hop distance.
 *
 * `presentUniverse` derives positions, visibility, emphasis, sizes and camera
 * targets per level. The renderer animates between those positions, so drilling
 * in feels like a constellation re-forming rather than a page swap.
 *
 * Pure data only: no React, no Sigma. Unit-tested.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import type { View } from '../state/navigation'
import {
  focusLayout,
  groupClusterRadius,
  groupLocalLayout,
  groupOverviewLayout,
  moduleLayout,
} from './layout'
import type { Position } from './layout'
import { moduleLabel } from './graphUtils'
import { degreeCounts } from './metrics'
import { affectedByChanging, neighborhood, reachableFrom } from './traversal'
import type { EdgeRole } from './viewModel'

export interface UniverseNode {
  id: string
  kind: 'group' | 'module'
  label: string
  x: number
  y: number
  /** Sigma-normalized [0,1] coordinates (aspect-preserving, centered) — the
   *  framing space the camera and all viewport math share. */
  nx: number
  ny: number
  baseSize: number
  groupKey: string
}

export interface UniverseEdge {
  id: string
  kind: 'aggregate' | 'module'
  source: string
  target: string
  /** Aggregates carry their import count for labels/widths. */
  count: number
}

export interface UniverseFrame {
  centerX: number
  centerY: number
  maxSpan: number
  /** Raw coordinate bounds of the whole universe (Sigma's custom bbox). */
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface UniverseBuild {
  nodes: UniverseNode[]
  edges: UniverseEdge[]
  /** Fixed normalization used for every view's presentation coordinates. */
  frame: UniverseFrame
  /** Group anchors in raw coordinates (shared by all views). */
  anchors: Map<string, Position>
  /** Territory radius per group (raw units) — drives cartographic rings. */
  territory: Map<string, number>
}

/** Map raw layout coordinates into Sigma's framing space (same math as Sigma). */
export function toFramed(frame: UniverseFrame, point: Position): { x: number; y: number } {
  return {
    x: 0.5 + (point.x - frame.centerX) / frame.maxSpan,
    y: 0.5 + (point.y - frame.centerY) / frame.maxSpan,
  }
}

export function buildUniverse(graph: RepositoryGraph, index: GraphIndex): UniverseBuild {
  const groupPositions = groupOverviewLayout(graph, index)
  const modulePositions = moduleLayout(graph, index, groupPositions)

  // Universe extent for normalization (all positions, visible or not — stable).
  const xs: number[] = []
  const ys: number[] = []
  for (const p of [...groupPositions.values(), ...modulePositions.values()]) {
    xs.push(p.x)
    ys.push(p.y)
  }
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const maxSpan = Math.max(spanX, spanY)
  const frame: UniverseFrame = {
    centerX: (maxX + minX) / 2,
    centerY: (maxY + minY) / 2,
    maxSpan,
    minX,
    maxX,
    minY,
    maxY,
  }

  const nodes: UniverseNode[] = []
  for (const group of graph.groups) {
    const p = groupPositions.get(group.id) as Position
    const framed = toFramed(frame, p)
    nodes.push({
      id: group.id,
      kind: 'group',
      label: group.label,
      x: p.x,
      y: p.y,
      nx: framed.x,
      ny: framed.y,
      baseSize: 9 + Math.min(9, Math.sqrt(group.nodeIds.length) * 3.4),
      groupKey: group.id,
    })
  }
  for (const module of graph.nodes) {
    const p = modulePositions.get(module.id) as Position
    const degree = degreeCounts(index, module.id)
    const framed = toFramed(frame, p)
    nodes.push({
      id: module.id,
      kind: 'module',
      label: moduleLabel(module.id),
      x: p.x,
      y: p.y,
      nx: framed.x,
      ny: framed.y,
      baseSize: 4.8 + Math.min(6.5, Math.sqrt(degree.totalDegree) * 2.8),
      groupKey: module.groupId,
    })
  }

  const groupOf = (id: string) => index.nodeById.get(id)?.groupId
  const aggregate = new Map<string, { count: number; source: string; target: string }>()
  for (const edge of graph.edges) {
    const from = groupOf(edge.source)
    const to = groupOf(edge.target)
    if (from == null || to == null || from === to) continue
    const key = `${from}\u0000${to}`
    const entry = aggregate.get(key) ?? { count: 0, source: from, target: to }
    entry.count += 1
    aggregate.set(key, entry)
  }

  const edges: UniverseEdge[] = [
    ...[...aggregate.values()]
      .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
      .map((entry) => ({
        id: `agg:${entry.source}->${entry.target}`,
        kind: 'aggregate' as const,
        source: entry.source,
        target: entry.target,
        count: entry.count,
      })),
    ...graph.edges.map((edge) => ({
      id: edge.id,
      kind: 'module' as const,
      source: edge.source,
      target: edge.target,
      count: 1,
    })),
  ]

  const territory = new Map(graph.groups.map((group) => [group.id, groupClusterRadius(group.nodeIds.length)]))

  return { nodes, edges, frame, anchors: groupPositions, territory }
}

// ---------- Presentation ----------

export interface NodePresent {
  visible: boolean
  dimmed: boolean
  size: number
  label: string
  /** Target raw position for this view (the renderer animates toward it). */
  x: number
  y: number
  /** Framed position of the target, used by the bounds-aware camera fit. */
  nx: number
  ny: number
  /** Whether the camera should include this node in the composed frame. */
  fit: boolean
}

export interface EdgePresent {
  visible: boolean
  dimmed: boolean
  size: number
  role: EdgeRole
}

export interface UniversePresentation {
  camera: { x: number; y: number; ratio: number }
  nodes: Map<string, NodePresent>
  edges: Map<string, EdgePresent>
}

const CAMERA = {
  overview: { x: 0.5, y: 0.5, ratio: 1.08 },
  group: 0.55,
  focus: 0.5,
}

export type OverviewDensityMode = 'full' | 'selective' | 'aggregate'

export interface OverviewDensityPolicy {
  mode: OverviewDensityMode
  /** Groups at or below this member count keep their internal hairlines. */
  hairlineGroupLimit: number
  /** Whether imports between two areas are drawn as individual hairlines. */
  crossGroupHairlines: boolean
}

/**
 * How much individual ink the overview can carry before it turns into a mat.
 *
 * A readable survey keeps every import. A larger one hides cross-area
 * hairlines (the aggregate trunks already carry that direction and count) and
 * keeps internal hairlines only in areas small enough to read. A very large one
 * falls back to trunks and dots alone. The renderer states which scale is in
 * use, so the missing lines are a declared reduction, never a silent one.
 */
export function overviewDensity(
  moduleCount: number,
  importCount: number,
  largestGroup: number,
): OverviewDensityPolicy {
  const dense = moduleCount > 64 || importCount > 100 || largestGroup > 16
  if (!dense) {
    return { mode: 'full', hairlineGroupLimit: Number.POSITIVE_INFINITY, crossGroupHairlines: true }
  }
  const aggregateOnly = moduleCount > 130 || importCount > 260 || largestGroup > 56
  if (aggregateOnly) {
    return { mode: 'aggregate', hairlineGroupLimit: 0, crossGroupHairlines: false }
  }
  return { mode: 'selective', hairlineGroupLimit: 12, crossGroupHairlines: false }
}

/** Dense areas use finer ink so their files do not fuse into one blob. */
export function overviewModuleScale(memberCount: number): number {
  return Math.max(0.6, 0.92 - Math.max(0, memberCount - 10) * 0.006)
}

/**
 * Derive the target presentation for a semantic view. Stateless: the renderer
 * diffs with its previous presentation to animate positions and emergence.
 */
export function presentUniverse(
  view: View,
  hops: 1 | 2,
  universe: UniverseBuild,
  index: GraphIndex,
): UniversePresentation {
  const nodes = new Map<string, NodePresent>()
  const edges = new Map<string, EdgePresent>()
  const frame = universe.frame
  const byId = new Map(universe.nodes.map((n) => [n.id, n]))

  const put = (
    id: string,
    opts: {
      visible: boolean
      dimmed?: boolean
      size?: number
      label?: string
      pos?: Position
      fit?: boolean
    },
  ) => {
    const node = byId.get(id)
    if (!node) return
    const pos = opts.pos ?? { x: node.x, y: node.y }
    const framed = toFramed(frame, pos)
    nodes.set(id, {
      visible: opts.visible,
      dimmed: opts.dimmed ?? !opts.visible,
      size: opts.visible ? (opts.size ?? node.baseSize) : 0.001,
      label: opts.visible ? (opts.label ?? node.label) : '',
      x: pos.x,
      y: pos.y,
      nx: framed.x,
      ny: framed.y,
      fit: opts.visible && (opts.fit ?? true),
    })
  }

  for (const node of universe.nodes) put(node.id, { visible: false, fit: false })
  for (const edge of universe.edges) {
    edges.set(edge.id, { visible: false, dimmed: true, size: 0.05, role: 'cross-group' })
  }
  const setEdge = (id: string, opts: EdgePresent) => edges.set(id, opts)

  const groupIds = universe.nodes.filter((n) => n.kind === 'group').map((n) => n.id)
  const moduleIds = universe.nodes.filter((n) => n.kind === 'module').map((n) => n.id)

  if (view.kind === 'overview') {
    // The archipelago: hubs + member constellations. Group labels are drawn by
    // the renderer's cartographic layer, so Sigma labels stay empty here.
    let largestGroup = 1
    for (const group of index.groupById.values()) {
      largestGroup = Math.max(largestGroup, group.nodeIds.length)
    }
    const density = overviewDensity(moduleIds.length, index.edgeById.size, largestGroup)
    for (const id of groupIds) {
      put(id, { visible: true, size: (byId.get(id)?.baseSize ?? 12) * 1.08, label: '', fit: true })
    }
    for (const id of moduleIds) {
      const memberCount = index.groupById.get(byId.get(id)?.groupKey ?? '')?.nodeIds.length ?? 0
      put(id, {
        visible: true,
        dimmed: false,
        size: (byId.get(id)?.baseSize ?? 6) * overviewModuleScale(memberCount),
        label: '',
        fit: true,
      })
    }

    for (const edge of universe.edges) {
      if (edge.kind === 'aggregate') {
        setEdge(edge.id, {
          visible: true,
          size: 1.2 + Math.min(1.9, edge.count * 0.3),
          role: 'cross-group',
          dimmed: false,
        })
        continue
      }
      const sourceGroup = index.nodeById.get(edge.source)?.groupId
      const targetGroup = index.nodeById.get(edge.target)?.groupId
      const sameGroup = sourceGroup != null && sourceGroup === targetGroup
      const memberCount = sourceGroup ? (index.groupById.get(sourceGroup)?.nodeIds.length ?? 0) : 0
      const keep =
        density.mode === 'full' ||
        (sameGroup && memberCount <= density.hairlineGroupLimit) ||
        (!sameGroup && density.crossGroupHairlines)
      if (!keep) continue
      setEdge(edge.id, {
        visible: true,
        size: 0.55,
        role: sameGroup ? 'default' : 'cross-group',
        dimmed: false,
      })
    }
    return { camera: CAMERA.overview, nodes, edges }
  }

  if (view.kind === 'group') {
    const groupId = view.groupId
    const group = index.groupById.get(groupId)
    const members = new Set(group?.nodeIds ?? [])
    const anchor = universe.anchors.get(groupId) ?? { x: 0, y: 0 }

    // Boundary modules: outside files that touch this area.
    const boundary = new Set<string>()
    for (const edge of universe.edges) {
      if (edge.kind !== 'module') continue
      const sourceInside = members.has(edge.source)
      const targetInside = members.has(edge.target)
      if (sourceInside !== targetInside) boundary.add(sourceInside ? edge.target : edge.source)
    }
    const local = groupLocalLayout(anchor, [...members], [...boundary], universe.edges, index, universe.anchors)

    put(groupId, { visible: true, size: (byId.get(groupId)?.baseSize ?? 12) * 0.78, label: '', pos: anchor, fit: true })
    // Other areas are not on this plate: their hubs would read as stray
    // targets floating in the margin. The breadcrumb and legend carry them.
    for (const id of groupIds) {
      if (id === groupId) continue
      put(id, { visible: false, dimmed: true, fit: false })
    }
    for (const id of members) {
      put(id, {
        visible: true,
        size: (byId.get(id)?.baseSize ?? 6) * 1.2,
        pos: local.members.get(id),
        fit: true,
      })
    }
    for (const id of boundary) {
      put(id, {
        visible: true,
        dimmed: true,
        size: (byId.get(id)?.baseSize ?? 6) * 0.8,
        pos: local.boundary.get(id),
        // Boundary files are context, but they must be VISIBLE context: keep
        // them inside the fitted frame, on the compass ring just outside the
        // plate. They stay dim and small, so the entered area still leads.
        fit: true,
      })
    }

    for (const edge of universe.edges) {
      if (edge.kind === 'aggregate') continue
      const inside = members.has(edge.source) && members.has(edge.target)
      const touches = members.has(edge.source) || members.has(edge.target)
      if (inside) setEdge(edge.id, { visible: true, size: 1.6, role: 'internal', dimmed: false })
      else if (touches) setEdge(edge.id, { visible: true, size: 0.95, role: 'cross-group', dimmed: true })
    }

    return {
      camera: { x: toFramed(frame, anchor).x, y: toFramed(frame, anchor).y, ratio: CAMERA.group },
      nodes,
      edges,
    }
  }

  // Focus view: re-compose the neighborhood around the focused module.
  const moduleId = view.moduleId
  const nb = neighborhood(index, moduleId, hops)
  const offsets = focusLayout(nb)
  const focusNode = byId.get(moduleId)
  const focusPos = focusNode ? { x: focusNode.x, y: focusNode.y } : { x: 0, y: 0 }
  const impact = affectedByChanging(index, moduleId)
  const downstream = reachableFrom(index, moduleId)
  const visibleModules = new Set<string>([moduleId, ...nb.nodes.keys()])

  for (const id of groupIds) {
    put(id, { visible: true, dimmed: true, size: (byId.get(id)?.baseSize ?? 12) * 0.4, label: '', fit: false })
  }
  for (const id of moduleIds) {
    if (id === moduleId) {
      put(id, { visible: true, size: (byId.get(id)?.baseSize ?? 6) * 1.55, pos: focusPos, fit: true })
    } else if (visibleModules.has(id)) {
      const offset = offsets.get(id) ?? { x: 0, y: 0 }
      put(id, {
        visible: true,
        size: (byId.get(id)?.baseSize ?? 6) * 1.05,
        pos: { x: focusPos.x + offset.x, y: focusPos.y + offset.y },
        fit: true,
      })
    } else {
      // Context files stay faintly on the sheet so the focus plate reads as a
      // zoomed detail of the same map, not a separate page.
      put(id, { visible: true, dimmed: true, size: (byId.get(id)?.baseSize ?? 6) * 0.46, label: '', fit: false })
    }
  }

  const canReachFocus = (id: string) => impact.affected.has(id)
  const reachedFromFocus = (id: string) => downstream.has(id)
  for (const edge of universe.edges) {
    if (edge.kind === 'aggregate') continue
    const bothVisible = visibleModules.has(edge.source) && visibleModules.has(edge.target)
    if (!bothVisible) continue
    const role = classifyUniverseEdgeRole(edge, moduleId, canReachFocus, reachedFromFocus, index)
    const emphasized = role === 'incoming' || role === 'outgoing'
    setEdge(edge.id, { visible: true, size: emphasized ? 2.1 : 0.9, role, dimmed: false })
  }

  const focusFramed = toFramed(frame, focusPos)
  return {
    camera: { x: focusFramed.x, y: focusFramed.y, ratio: CAMERA.focus },
    nodes,
    edges,
  }
}

/** Shared edge-role classification for focus-style views. */
export function classifyUniverseEdgeRole(
  edge: { source: string; target: string },
  moduleId: string,
  canReachFocus: (id: string) => boolean,
  reachedFromFocus: (id: string) => boolean,
  index: GraphIndex,
): EdgeRole {
  if (edge.source === moduleId) return 'outgoing'
  if (edge.target === moduleId) return 'incoming'
  if (canReachFocus(edge.source) && canReachFocus(edge.target)) return 'incoming'
  if (reachedFromFocus(edge.source) && reachedFromFocus(edge.target)) return 'outgoing'
  if (index.nodeById.get(edge.source)?.groupId !== index.nodeById.get(edge.target)?.groupId) return 'cross-group'
  return 'default'
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

