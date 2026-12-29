/**
 * Graph metrics computed from graph data — the same functions feed the UI and the tests.
 * Node sizing uses a NAMED metric (direct degree); no "risk score" is ever derived.
 */

import type { GraphIndex } from './graphUtils'
import type { RepositoryGraph } from './types'
import { affectedByChanging, cyclicModules, cycleComponents, dependencies, dependents, reachableFrom, stronglyConnectedComponents } from './traversal'

/** Label surfaced in the legend/UI whenever node size is visualized. */
export const NODE_SIZE_METRIC = 'direct degree (imports + importers)'

export interface DegreeCounts {
  inDegree: number
  outDegree: number
  totalDegree: number
}

export function degreeCounts(index: GraphIndex, id: string): DegreeCounts {
  const inDegree = dependents(index, id).length
  const outDegree = dependencies(index, id).length
  return { inDegree, outDegree, totalDegree: inDegree + outDegree }
}

export interface ModuleMetrics extends DegreeCounts {
  id: string
  /** Candidate impact: modules with a directed import path into this one. */
  transitiveDependents: number
  /** Modules this one pulls in transitively. */
  transitiveDependencies: number
  onCycle: boolean
}

export function moduleMetrics(index: GraphIndex, id: string): ModuleMetrics {
  const degree = degreeCounts(index, id)
  const impact = affectedByChanging(index, id)
  return {
    id,
    ...degree,
    transitiveDependents: impact.affected.size,
    transitiveDependencies: reachableFrom(index, id).size,
    onCycle: impact.onCycle,
  }
}

export interface RepositoryMetrics {
  modules: number
  imports: number
  groups: number
  unresolved: number
  cyclicSCCs: number
  cyclicModules: number
  languages: string[]
  /** Top fan-in modules (most direct importers), deterministic top-3. */
  topFanIn: Array<{ id: string; inDegree: number }>
  /** Full cycle clusters via cycleComponents (engine view-model, not a risk measure). */
  cycles: string[][]
}

export function repositoryMetrics(graph: RepositoryGraph, index: GraphIndex): RepositoryMetrics {
  const perModuleIn = graph.nodes
    .map((node) => ({ id: node.id, inDegree: dependents(index, node.id).length }))
    .sort((a, b) => b.inDegree - a.inDegree || a.id.localeCompare(b.id))
  const cyclic = cyclicModules(index)
  const cycles = graph.nodes.length > 0 ? cycleComponents(index) : []
  const cyclicSCCs = graph.nodes.length > 0 ? countCyclicSCCs(index) : 0
  return {
    modules: graph.nodes.length,
    imports: graph.edges.length,
    groups: graph.groups.length,
    unresolved: graph.unresolved.length,
    cyclicSCCs,
    cyclicModules: cyclic.size,
    cycles,
    languages: [...new Set(graph.nodes.map((n) => n.language))].sort(),
    topFanIn: perModuleIn.slice(0, 3),
  }
}

function countCyclicSCCs(index: GraphIndex): number {
  let count = 0
  for (const component of stronglyConnectedComponents(index)) if (component.length > 1) count += 1
  return count
}

export interface GroupStats {
  groupId: string
  modules: number
  /** Imports where both endpoints are inside the group. */
  internalImports: number
  /** Imports leaving the group (group module -> outside). */
  outgoingImports: number
  /** Imports entering the group (outside -> group module). */
  incomingDependents: number
  /** Distinct outside groups this group imports / is imported by. */
  importsToGroups: string[]
  importedByGroups: string[]
}

export function groupStats(graph: RepositoryGraph, index: GraphIndex): Map<string, GroupStats> {
  const stats = new Map<string, GroupStats>()
  for (const group of graph.groups) {
    stats.set(group.id, {
      groupId: group.id,
      modules: group.nodeIds.length,
      internalImports: 0,
      outgoingImports: 0,
      incomingDependents: 0,
      importsToGroups: [],
      importedByGroups: [],
    })
  }
  const groupOf = (id: string): string | undefined => index.nodeById.get(id)?.groupId
  for (const edge of graph.edges) {
    const sourceGroup = groupOf(edge.source)
    const targetGroup = groupOf(edge.target)
    if (sourceGroup == null || targetGroup == null) continue
    if (sourceGroup === targetGroup) {
      const s = stats.get(sourceGroup)
      if (s) s.internalImports += 1
    } else {
      const from = stats.get(sourceGroup)
      const to = stats.get(targetGroup)
      if (from) {
        from.outgoingImports += 1
        if (!from.importsToGroups.includes(targetGroup)) from.importsToGroups.push(targetGroup)
      }
      if (to) {
        to.incomingDependents += 1
        if (!to.importedByGroups.includes(sourceGroup)) to.importedByGroups.push(sourceGroup)
      }
    }
  }
  for (const s of stats.values()) {
    s.importsToGroups.sort()
    s.importedByGroups.sort()
  }
  return stats
}

/** Bounded node radius from the named size metric; deterministic pure function. */
export function nodeRadius(totalDegree: number, options?: { min?: number; max?: number }): number {
  const min = options?.min ?? 4
  const max = options?.max ?? 14
  const raw = min + 2.2 * Math.sqrt(Math.max(0, totalDegree))
  return Math.min(max, Math.max(min, raw))
}
