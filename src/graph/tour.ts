/**
 * Guided tour model (M5) — a short, deterministic, graph-derived tour.
 * Each sentence is a template filled with numbers
 * computed from the loaded RepositoryGraph. Steps that do not apply (no
 * cycles, no imports at all) are skipped, never faked.
 */

import type { RepositoryGraph } from './types'
import type { GraphIndex } from './graphUtils'
import { moduleLabel } from './graphUtils'
import { degreeCounts, repositoryMetrics } from './metrics'
import { affectedByChanging } from './traversal'
import type { View } from '../state/navigation'
import {
  TOUR_CYCLE_TITLE,
  TOUR_GLANCE_TITLE,
  TOUR_HUB_TITLE,
  TOUR_IMPORTER_TITLE,
  TOUR_NEXT_BODY,
  TOUR_NEXT_TITLE,
  TOUR_REHEARSAL_TITLE,
  tourCoverageCaveat,
  tourCycleBody,
  tourGlanceBody,
  tourHubBody,
  tourImporterBody,
  tourRehearsalBody,
} from './tourCopy'

export interface TourStep {
  id: string
  title: string
  body: string[]
  /** Where the camera/selection should go when this step becomes active. */
  target: View
}

export interface TourModel {
  steps: TourStep[]
  /** Demo sessions label themselves inside the tour. */
  isSynthetic: boolean
}

/**
 * Build the tour for the currently loaded graph. Deterministic: the same
 * graph always yields the same steps in the same order.
 */
export function buildTour(graph: RepositoryGraph, index: GraphIndex): TourModel {
  const steps: TourStep[] = []
  const metrics = repositoryMetrics(graph, index)
  const languages = [...new Set(graph.nodes.map((node) => node.language))].sort()
  const stats = graph.coverage.stats ?? null
  const analyzed = stats ? Object.values(stats.filesAnalyzedByLanguage).reduce((sum, value) => sum + value, 0) : null
  const truncated = stats != null && analyzed != null && analyzed < stats.repositoryCodeFiles

  // (a) the repository at a glance — always applies.
  steps.push({
    id: 'glance',
    title: TOUR_GLANCE_TITLE,
    body: [
      ...tourGlanceBody(graph.repository.identity, graph.nodes.length, graph.edges.length, graph.groups.length, languages),
      ...tourCoverageCaveat(truncated, analyzed, stats?.repositoryCodeFiles ?? null, stats == null, graph.repository.source === 'synthetic'),
    ],
    target: { kind: 'overview' },
  })

  // (b) the most-depended-on module by DIRECT importers — "most imported".
  const hub = metrics.topFanIn[0]
  if (hub && hub.inDegree > 0) {
    steps.push({
      id: 'hub',
      title: TOUR_HUB_TITLE,
      body: tourHubBody(moduleLabel(hub.id), hub.inDegree),
      target: { kind: 'focus', moduleId: hub.id },
    })

    // (e) one example rehearsal on the most-imported module (same condition:
    // a module nobody imports cannot demonstrate dependents).
    const impact = affectedByChanging(index, hub.id)
    if (impact.affected.size > 0) {
      steps.push({
        id: 'rehearsal',
        title: TOUR_REHEARSAL_TITLE,
        body: tourRehearsalBody(moduleLabel(hub.id), impact.affected.size),
        target: { kind: 'focus', moduleId: hub.id },
      })
    }
  }

  // (c) the module with the most direct imports.
  let importer: { id: string; outDegree: number } | null = null
  for (const node of graph.nodes) {
    const outDegree = degreeCounts(index, node.id).outDegree
    if (outDegree === 0) continue
    if (!importer || outDegree > importer.outDegree || (outDegree === importer.outDegree && node.id.localeCompare(importer.id) < 0)) {
      importer = { id: node.id, outDegree }
    }
  }
  if (importer) {
    steps.push({
      id: 'importer',
      title: TOUR_IMPORTER_TITLE,
      body: tourImporterBody(moduleLabel(importer.id), importer.outDegree),
      target: { kind: 'focus', moduleId: importer.id },
    })
  }

  // (d) one cycle cluster, if any exist — members named, no judgement.
  const cycle = metrics.cycles[0]
  if (cycle && cycle.length > 0) {
    const labels = cycle.map((id) => (cycle.length === 1 ? `${moduleLabel(id)} (imports itself)` : moduleLabel(id)))
    steps.push({
      id: 'cycle',
      title: TOUR_CYCLE_TITLE,
      body: tourCycleBody(labels, cycle.length),
      target: { kind: 'focus', moduleId: cycle[0] as string },
    })
  }

  // (f) where to look next — always applies.
  steps.push({
    id: 'next',
    title: TOUR_NEXT_TITLE,
    body: [...TOUR_NEXT_BODY],
    target: { kind: 'overview' },
  })

  return { steps, isSynthetic: graph.repository.source === 'synthetic' }
}
