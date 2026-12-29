/**
 * Floating legend model + highlight rules.
 *
 * Everything is derived from the current graph data and view model — no
 * hardcoded colors or group names. The legend explains areas (groups) and
 * connection kinds (edge roles), and defines which nodes/edges a legend entry
 * emphasizes (pure functions, unit-tested; the renderer only applies them).
 */

import type { RepositoryGraph } from './types'
import type { EdgeRole } from './viewModel'
import { colorOf } from './groupColors'
export interface GroupLegendEntry {
  id: string
  label: string
  color: string
  modules: number
}

export interface RelationshipLegendEntry {
  key: 'incoming' | 'outgoing' | 'cross-group' | 'other'
  color: string
  friendly: string
  technical: string
  count: number
}

export interface LegendModel {
  groups: GroupLegendEntry[]
  relationships: RelationshipLegendEntry[]
}

export type LegendHighlight =
  | { kind: 'group'; groupId: string }
  | { kind: 'relationship'; key: RelationshipLegendEntry['key'] }
  | null

const RELATIONSHIP_META: Record<
  RelationshipLegendEntry['key'],
  { color: string; friendly: string; technical: string }
> = {
  incoming: {
    color: '#e8a35c',
    friendly: 'Rely on the selection',
    technical: 'incoming edges — modules that import the selected one (candidate impact side)',
  },
  outgoing: {
    color: '#4fb6e8',
    friendly: 'Used by the selection',
    technical: 'outgoing edges — what the selected module imports (usage side)',
  },
  'cross-group': {
    color: '#5d7396',
    friendly: 'Connections between areas',
    technical: 'edges whose endpoints live in different groups',
  },
  other: {
    color: '#33465c',
    friendly: 'Other visible connections',
    technical: 'internal or context edges in the current view',
  },
}

/** Area entries straight from graph data; colors come from the derived palette. */
export function buildGroupLegend(graph: RepositoryGraph, colorMap: Map<string, string>): GroupLegendEntry[] {
  return graph.groups.map((group) => ({
    id: group.id,
    label: group.label,
    color: colorOf(colorMap, group.id),
    modules: group.nodeIds.length,
  }))
}

/** Connection entries with live counts from the current view model or presentation.
 *  Edges hidden by the current presentation are excluded: the legend counts what
 *  the viewer can actually see, never the full universe. */
export function buildRelationshipLegend(model: {
  edges: Array<{ role: EdgeRole; visible?: boolean }>
}): RelationshipLegendEntry[] {
  const counts: Record<RelationshipLegendEntry['key'], number> = {
    incoming: 0,
    outgoing: 0,
    'cross-group': 0,
    other: 0,
  }
  for (const edge of model.edges) {
    if (edge.visible === false) continue
    if (edge.role === 'incoming' || edge.role === 'outgoing' || edge.role === 'cross-group') counts[edge.role] += 1
    else counts.other += 1
  }
  // Keep the legend calm: only show kinds that actually occur in this view.
  const keys: RelationshipLegendEntry['key'][] = ['incoming', 'outgoing', 'cross-group', 'other']
  return keys
    .filter((key) => counts[key] > 0)
    .map((key) => ({ key, ...RELATIONSHIP_META[key], count: counts[key] }))
}

export function buildLegendModel(
  graph: RepositoryGraph,
  model: { edges: Array<{ role: EdgeRole; visible?: boolean }> },
  colorMap: Map<string, string>,
): LegendModel {
  return { groups: buildGroupLegend(graph, colorMap), relationships: buildRelationshipLegend(model) }
}

/** Does a node match a legend highlight? (Nodes carry their group key.) */
export function nodeMatchesHighlight(
  node: { groupKey: string; isFocus?: boolean },
  highlight: LegendHighlight,
): boolean {
  if (highlight == null) return true
  if (highlight.kind === 'group') return node.groupKey === highlight.groupId
  return true // relationship highlights match via edges; nodes stay neutral unless touched
}

/**
 * Does an edge match a legend highlight? Relationship highlights match by role
 * ('other' covers internal/default roles). A group highlight matches edges that
 * touch a node of that group, keeping cross-area context discoverable.
 */
export function edgeMatchesHighlight(
  edge: { role: EdgeRole },
  endpoints: { sourceGroup: string; targetGroup: string },
  highlight: LegendHighlight,
): boolean {
  if (highlight == null) return true
  if (highlight.kind === 'relationship') {
    if (highlight.key === 'other') return edge.role === 'internal' || edge.role === 'default'
    return edge.role === highlight.key
  }
  return endpoints.sourceGroup === highlight.groupId || endpoints.targetGroup === highlight.groupId
}
