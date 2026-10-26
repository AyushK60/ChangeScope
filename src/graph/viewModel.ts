/**
 * View models: pure functions turning a RepositoryGraph into renderable
 * node/edge sets for each semantic level (overview -> group -> module focus).
 * The React layer maps roles to colors; this layer decides geometry, sizes
 * (from the named metric) and semantic roles. Deterministic output.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import { moduleLabel } from './graphUtils'
import { degreeCounts, groupStats, NODE_SIZE_METRIC } from './metrics'
import { dependencies, dependents, neighborhood, reachableFrom, affectedByChanging } from './traversal'
import { focusLayout, groupOverviewLayout, moduleLayout } from './layout'

export type NodeRole = 'group' | 'module' | 'external' | 'focus' | 'dependent' | 'dependency' | 'both'

export type EdgeRole = 'default' | 'internal' | 'incoming' | 'outgoing' | 'cross-group'

export interface ViewNode {
  id: string
  label: string
  sublabel?: string
  x: number
  y: number
  size: number
  role: NodeRole
  /** Owning group id (group nodes: their own id) — the UI maps this to a hue. */
  groupColorKey: string
}

export interface ViewEdge {
  id: string
  source: string
  target: string
  size: number
  role: EdgeRole
  label?: string
}

export interface OverviewModel {
  kind: 'overview'
  nodes: ViewNode[]
  edges: ViewEdge[]
  groupAggregates: Array<{
    groupId: string
    modules: number
    internalImports: number
    outgoing: number
    incoming: number
  }>
  sizeMetric: string
}

export interface GroupModel {
  kind: 'group'
  groupId: string
  nodes: ViewNode[]
  edges: ViewEdge[]
  boundaryCount: number
  sizeMetric: string
}

export interface FocusModel {
  kind: 'focus'
  moduleId: string
  hops: 1 | 2
  nodes: ViewNode[]
  edges: ViewEdge[]
  roleCounts: { dependent: number; dependency: number; both: number }
  sizeMetric: string
}

export type ViewModel = OverviewModel | GroupModel | FocusModel

const GROUP_SIZE_METRIC = 'contained modules'
const MODULE_SIZE_METRIC = NODE_SIZE_METRIC

/** Overview: one node per group; inter-group edges aggregated with import counts. */
export function buildOverviewModel(graph: RepositoryGraph, index: GraphIndex): OverviewModel {
  const positions = groupOverviewLayout(graph, index)
  const stats = groupStats(graph, index)
  const nodes: ViewNode[] = graph.groups.map((group) => {
    return {
      id: group.id,
      label: group.label,
      x: positions.get(group.id)?.x ?? 0,
      y: positions.get(group.id)?.y ?? 0,
      size: 6 + Math.min(10, group.nodeIds.length * 1.4),
      role: 'group',
      groupColorKey: group.id,
    }
  })

  const aggregate = new Map<string, { count: number; source: string; target: string }>()
  const groupOf = (id: string): string | undefined => index.nodeById.get(id)?.groupId
  for (const edge of graph.edges) {
    const from = groupOf(edge.source)
    const to = groupOf(edge.target)
    if (from == null || to == null || from === to) continue
    const key = `${from}\u0000${to}`
    const entry = aggregate.get(key) ?? { count: 0, source: from, target: to }
    entry.count += 1
    aggregate.set(key, entry)
  }
  const edges: ViewEdge[] = [...aggregate.values()]
    .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
    .map((entry) => ({
      id: `agg:${entry.source}->${entry.target}`,
      source: entry.source,
      target: entry.target,
      size: 1 + Math.min(1.8, entry.count * 0.26),
      role: 'cross-group',
      label: `${entry.count} import${entry.count === 1 ? '' : 's'}`,
    }))

  const groupAggregates = graph.groups.map((group) => {
    const s = stats.get(group.id)
    return {
      groupId: group.id,
      modules: group.nodeIds.length,
      internalImports: s?.internalImports ?? 0,
      outgoing: s?.outgoingImports ?? 0,
      incoming: s?.incomingDependents ?? 0,
    }
  })

  return { kind: 'overview', nodes, edges, groupAggregates, sizeMetric: GROUP_SIZE_METRIC }
}

/** Group drill-down: all group modules plus boundary modules from other groups. */
export function buildGroupModel(graph: RepositoryGraph, index: GraphIndex, groupId: string): GroupModel {
  const positions = moduleLayout(graph, index)
  const group = index.groupById.get(groupId)
  if (!group) return { kind: 'group', groupId, nodes: [], edges: [], boundaryCount: 0, sizeMetric: MODULE_SIZE_METRIC }

  const memberIds = new Set(group.nodeIds)
  const boundary = new Map<string, string>() // boundary module id -> its group label
  const relevantEdges = graph.edges.filter((edge) => memberIds.has(edge.source) || memberIds.has(edge.target))
  for (const edge of relevantEdges) {
    if (!memberIds.has(edge.source)) {
      const g = index.groupById.get(index.nodeById.get(edge.source)?.groupId ?? '')
      boundary.set(edge.source, g?.label ?? '')
    }
    if (!memberIds.has(edge.target)) {
      const g = index.groupById.get(index.nodeById.get(edge.target)?.groupId ?? '')
      boundary.set(edge.target, g?.label ?? '')
    }
  }

  const nodes: ViewNode[] = []
  for (const id of memberIds) {
    const degree = degreeCounts(index, id).totalDegree
    nodes.push({
      id,
      label: moduleLabel(id),
      x: positions.get(id)?.x ?? 0,
      y: positions.get(id)?.y ?? 0,
      size: 5 + Math.min(9, degree * 1.1),
      role: 'module',
      groupColorKey: groupId,
    })
  }
  for (const [id, groupLabel] of [...boundary.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    nodes.push({
      id,
      label: moduleLabel(id),
      sublabel: groupLabel,
      x: positions.get(id)?.x ?? 0,
      y: positions.get(id)?.y ?? 0,
      size: 4,
      role: 'external',
      groupColorKey: index.nodeById.get(id)?.groupId ?? '',
    })
  }

  const edges: ViewEdge[] = relevantEdges
    .map((edge) => {
      const bothInside = memberIds.has(edge.source) && memberIds.has(edge.target)
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        size: bothInside ? 1.7 : 1.1,
        role: bothInside ? ('internal' as EdgeRole) : ('cross-group' as EdgeRole),
      }
    })
    .sort((a, b) => a.id.localeCompare(b.id))

  return { kind: 'group', groupId, nodes, edges, boundaryCount: boundary.size, sizeMetric: MODULE_SIZE_METRIC }
}

/** Module focus: 1/2-hop neighborhood laid out by semantic role around the focus. */
export function buildFocusModel(
  graph: RepositoryGraph,
  index: GraphIndex,
  moduleId: string,
  hops: 1 | 2,
): FocusModel {
  const nb = neighborhood(index, moduleId, hops)
  const positions = focusLayout(nb)
  const visible = new Set<string>([moduleId, ...nb.nodes.keys()])
  const impact = affectedByChanging(index, moduleId)
  const downstream = reachableFrom(index, moduleId)

  const roleCounts = { dependent: 0, dependency: 0, both: 0 }
  const nodes: ViewNode[] = [
    {
      id: moduleId,
      label: moduleLabel(moduleId),
      x: 0,
      y: 0,
      size: 14,
      role: 'focus',
      groupColorKey: index.nodeById.get(moduleId)?.groupId ?? '',
    },
  ]
  for (const node of [...nb.nodes.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    roleCounts[node.role] += 1
    nodes.push({
      id: node.id,
      label: moduleLabel(node.id),
      x: positions.get(node.id)?.x ?? 0,
      y: positions.get(node.id)?.y ?? 0,
      size: node.distance === 1 ? 8 : 6,
      role: node.role,
      groupColorKey: index.nodeById.get(node.id)?.groupId ?? '',
    })
  }

  const canReachFocus = (id: string): boolean => impact.affected.has(id)
  const reachedFromFocus = (id: string): boolean => downstream.has(id)
  const edges: ViewEdge[] = graph.edges
    .filter((edge) => visible.has(edge.source) && visible.has(edge.target))
    .map((edge) => {
      // Focus's own edges first: what it imports is usage (outgoing), who imports it is impact (incoming).
      // Intermediate edges follow the chain they lie on: impact chains win ties (a cycle through the
      // focus carries impact too, but the focus's direct imports stay visually "usage").
      let role: EdgeRole
      if (edge.source === moduleId) role = 'outgoing'
      else if (edge.target === moduleId) role = 'incoming'
      else if (canReachFocus(edge.source) && canReachFocus(edge.target)) role = 'incoming'
      else if (reachedFromFocus(edge.source) && reachedFromFocus(edge.target)) role = 'outgoing'
      else if (index.nodeById.get(edge.source)?.groupId !== index.nodeById.get(edge.target)?.groupId) role = 'cross-group'
      else role = 'default'
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        size: role === 'default' ? 1 : 2.4,
        role,
      }
    })
    .sort((a, b) => a.id.localeCompare(b.id))

  return { kind: 'focus', moduleId, hops, nodes, edges, roleCounts, sizeMetric: MODULE_SIZE_METRIC }
}

/** Quick hover payload for any node id in any view (counts are direct, cheap, honest). */
export interface HoverInfo {
  id: string
  label: string
  path: string
  detail: string
  inDegree: number
  outDegree: number
}

export function hoverInfoFor(index: GraphIndex, id: string): HoverInfo | null {
  const node = index.nodeById.get(id)
  const group = index.groupById.get(id)
  if (node) {
    const degree = degreeCounts(index, id)
    return {
      id,
      label: moduleLabel(id),
      path: node.path,
      detail: `${node.language} · ${node.kind} · ${index.groupById.get(node.groupId)?.label ?? node.groupId}`,
      inDegree: degree.inDegree,
      outDegree: degree.outDegree,
    }
  }
  if (group) {
    const inDegree = dependentsOfGroup(index, group.id).length
    return {
      id,
      label: group.label,
      path: group.id.replace(/^g:/, ''),
      detail: `group · ${group.nodeIds.length} modules · ${group.method} grouping`,
      inDegree,
      outDegree: dependenciesOfGroup(index, group.id).length,
    }
  }
  return null
}

function dependenciesOfGroup(index: GraphIndex, groupId: string): string[] {
  const ids = new Set<string>()
  for (const nodeId of index.groupById.get(groupId)?.nodeIds ?? []) {
    for (const target of dependencies(index, nodeId)) {
      if (index.nodeById.get(target)?.groupId !== groupId) ids.add(target)
    }
  }
  return [...ids].sort()
}

function dependentsOfGroup(index: GraphIndex, groupId: string): string[] {
  const ids = new Set<string>()
  for (const nodeId of index.groupById.get(groupId)?.nodeIds ?? []) {
    for (const source of dependents(index, nodeId)) {
      if (index.nodeById.get(source)?.groupId !== groupId) ids.add(source)
    }
  }
  return [...ids].sort()
}
