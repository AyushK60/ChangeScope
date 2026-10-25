/**
 * The architectural universe: ONE persistent node/edge space shared by every
 * semantic level.
 *
 * - Group nodes sit on the overview circle; module nodes sit in their group's
 *   sector (same anchors, so overview group positions and their modules'
 *   positions are spatially consistent).
 * - Navigation (overview -> group -> focus -> back) never rebuilds this space:
 *   `presentUniverse` derives, per level, which nodes/edges are visible,
 *   emphasized or dimmed, and where the camera should travel. Hidden elements
 *   are rendered invisible (background color, ~zero size) rather than removed,
 *   keeping the normalization — and therefore every position — stable.
 * - Pure data only: no React, no Sigma. Unit-tested.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import type { View } from '../state/navigation'
import { groupOverviewLayout, moduleLayout } from './layout'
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

export interface UniverseBuild {
  nodes: UniverseNode[]
  edges: UniverseEdge[]
}

export function buildUniverse(graph: RepositoryGraph, index: GraphIndex): UniverseBuild {
  const groupPositions = groupOverviewLayout(graph, index)
  const modulePositions = moduleLayout(graph, index)

  // Universe extent for normalization (all positions, visible or not — stable).
  // Sigma's own normalization (createNormalizationFunction) maps the graph
  // bbox into [0,1]² aspect-preserving around the center with scale
  // maxSpan = max(spanX, spanY); we replicate it exactly so camera fitting,
  // semantic zoom and hull drawing share Sigma's coordinate space.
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
  const centerX = (maxX + minX) / 2
  const centerY = (maxY + minY) / 2
  const toFramed = (p: Position) => ({
    x: 0.5 + (p.x - centerX) / maxSpan,
    y: 0.5 + (p.y - centerY) / maxSpan,
  })

  const nodes: UniverseNode[] = []
  for (const group of graph.groups) {
    const p = groupPositions.get(group.id) as { x: number; y: number }
    const framed = toFramed(p)
    nodes.push({
      id: group.id,
      kind: 'group',
      label: group.label,
      x: p.x,
      y: p.y,
      nx: framed.x,
      ny: framed.y,
      baseSize: 6 + Math.min(10, group.nodeIds.length * 1.4),
      groupKey: group.id,
    })
  }
  for (const module of graph.nodes) {
    const p = modulePositions.get(module.id) as { x: number; y: number }
    const degree = degreeCounts(index, module.id)
    const framed = toFramed(p)
    nodes.push({
      id: module.id,
      kind: 'module',
      label: moduleLabel(module.id),
      x: p.x,
      y: p.y,
      nx: framed.x,
      ny: framed.y,
      baseSize: 5 + Math.min(9, degree.totalDegree * 1.1),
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

  return { nodes, edges }
}

// ---------- Presentation ----------

export interface NodePresent {
  visible: boolean
  dimmed: boolean
  size: number
  label: string
  /** Module edges get a view-dependent role; group aggregates are cross-group. */
  role?: EdgeRole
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

/**
 * Derive the target presentation for a semantic view. Stateless: the renderer
 * diffs with its previous presentation to create emergence animations.
 */
export function presentUniverse(
  view: View,
  hops: 1 | 2,
  universe: UniverseBuild,
  index: GraphIndex,
): UniversePresentation {
  const nodes = new Map<string, NodePresent>()
  const edges = new Map<string, EdgePresent>()

  const groupIds = new Set(universe.nodes.filter((n) => n.kind === 'group').map((n) => n.id))
  const moduleIds = new Set(universe.nodes.filter((n) => n.kind === 'module').map((n) => n.id))
  const byId = new Map(universe.nodes.map((n) => [n.id, n]))

  const showGroup = (id: string, opts: { dimmed?: boolean; sizeFactor?: number } = {}) => {
    const node = byId.get(id)
    if (!node) return
    nodes.set(id, {
      visible: true,
      dimmed: opts.dimmed ?? false,
      size: node.baseSize * (opts.sizeFactor ?? 1),
      label: node.label,
    })
  }
  const showModule = (id: string, opts: { dimmed?: boolean; sizeFactor?: number } = {}) => {
    const node = byId.get(id)
    if (!node) return
    nodes.set(id, {
      visible: true,
      dimmed: opts.dimmed ?? false,
      size: node.baseSize * (opts.sizeFactor ?? 1),
      label: opts.dimmed ? '' : node.label,
    })
  }
  const hide = (id: string) => {
    const node = byId.get(id)
    if (!node) return
    nodes.set(id, { visible: false, dimmed: true, size: 0.001, label: '' })
  }

  for (const id of [...groupIds, ...moduleIds]) hide(id)
  for (const edge of universe.edges) {
    edges.set(edge.id, { visible: false, dimmed: true, size: 0.05, role: 'cross-group' })
  }

  const setEdge = (id: string, opts: { visible: boolean; dimmed?: boolean; size: number; role: EdgeRole }) => {
    edges.set(id, { visible: opts.visible, dimmed: opts.dimmed ?? false, size: opts.size, role: opts.role })
  }

  if (view.kind === 'overview') {
    for (const id of groupIds) showGroup(id)
    // Hidden modules would otherwise leave stray zero-size anchors for hover.
    for (const edge of universe.edges) {
      if (edge.kind === 'aggregate') {
        setEdge(edge.id, { visible: true, size: 1 + Math.min(1.8, edge.count * 0.26), role: 'cross-group' })
      }
    }
    return { camera: CAMERA.overview, nodes, edges }
  }

  if (view.kind === 'group') {
    const groupId = view.groupId
    const group = index.groupById.get(groupId)
    const members = new Set(group?.nodeIds ?? [])

    showGroup(groupId, { sizeFactor: 1.6 })
    for (const id of groupIds) if (id !== groupId) showGroup(id, { dimmed: true, sizeFactor: 0.6 })
    for (const id of members) showModule(id)

    // Boundary modules: other-group modules connected to members — visible but dim.
    const boundary = new Set<string>()
    for (const edge of universe.edges) {
      if (edge.kind !== 'module') continue
      const sourceInside = members.has(edge.source)
      const targetInside = members.has(edge.target)
      if (sourceInside !== targetInside) boundary.add(sourceInside ? edge.target : edge.source)
    }
    for (const id of boundary) showModule(id, { dimmed: true, sizeFactor: 0.75 })

    for (const edge of universe.edges) {
      if (edge.kind === 'aggregate') {
        const touches = edge.source === groupId || edge.target === groupId
        setEdge(edge.id, { visible: true, dimmed: !touches, size: touches ? 1 + Math.min(1.8, edge.count * 0.26) : 0.6, role: 'cross-group' })
      } else {
        const inside = members.has(edge.source) && members.has(edge.target)
        const touches = members.has(edge.source) || members.has(edge.target)
        if (inside) setEdge(edge.id, { visible: true, size: 1.7, role: 'internal' })
        else if (touches) setEdge(edge.id, { visible: true, dimmed: true, size: 1.1, role: 'cross-group' })
      }
    }

    const node = byId.get(groupId)
    return {
      camera: node ? { x: node.nx, y: node.ny, ratio: CAMERA.group } : CAMERA.overview,
      nodes,
      edges,
    }
  }

  // Focus view.
  const moduleId = view.moduleId
  const nb = neighborhood(index, moduleId, hops)
  const impact = affectedByChanging(index, moduleId)
  const downstream = reachableFrom(index, moduleId)

  const visibleModules = new Set<string>([moduleId, ...nb.nodes.keys()])
  const focusGroup = index.nodeById.get(moduleId)?.groupId

  for (const id of groupIds) {
    showGroup(id, { dimmed: true, sizeFactor: id === focusGroup ? 0.85 : 0.6 })
  }
  for (const id of moduleIds) {
    if (id === moduleId) showModule(id, { sizeFactor: 1.5 })
    else if (visibleModules.has(id)) showModule(id)
    else showModule(id, { dimmed: true, sizeFactor: 0.5 })
  }

  const canReachFocus = (id: string) => impact.affected.has(id)
  const reachedFromFocus = (id: string) => downstream.has(id)
    for (const edge of universe.edges) {
      if (edge.kind === 'aggregate') {
        const sourceGroup = edge.source
        const targetGroup = edge.target
        const touchesFocusGroup = sourceGroup === focusGroup || targetGroup === focusGroup
        setEdge(edge.id, {
          visible: true,
          dimmed: !touchesFocusGroup,
          size: touchesFocusGroup ? 1.2 : 0.6,
          role: 'cross-group',
        })
        continue
      }
    const bothVisible = visibleModules.has(edge.source) && visibleModules.has(edge.target)
    if (!bothVisible) continue
    const role = classifyUniverseEdgeRole(edge, moduleId, canReachFocus, reachedFromFocus, index)
    const emphasized = role === 'incoming' || role === 'outgoing'
    setEdge(edge.id, { visible: true, size: emphasized ? 2.4 : 1, role })
  }

  const node = byId.get(moduleId)
  return {
    camera: node ? { x: node.nx, y: node.ny, ratio: CAMERA.focus } : CAMERA.overview,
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
