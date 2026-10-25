/**
 * Compact contextual card floating on the graph — the manager-friendly summary
 * of the current selection. Rich statistics stay in the details section below
 * the graph; this card carries only what a first-time viewer needs, in plain
 * English with the technical term secondary.
 */

import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { moduleLabel } from '../graph/graphUtils'
import { degreeCounts, moduleMetrics } from '../graph/metrics'
import { groupStats } from '../graph/metrics'
import { IMPACT_DISCLAIMER, NAVIGATION_HINT, SIZE_DISCLAIMER, TERMS, moduleCount } from '../graph/plainLanguage'
import type { View } from '../state/navigation'

interface ContextCardProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  onOpenDetails: () => void
}

export function ContextCard({ graph, index, view, onOpenDetails }: ContextCardProps) {
  if (view.kind === 'overview') {
    const cycles = graph.nodes.filter((n) => {
      const m = moduleMetrics(index, n.id)
      return m.onCycle
    }).length
    return (
      <div className="context-card" data-testid="context-card">
        <div className="card-title-row">
          <span className="card-title">{graph.repository.identity}</span>
          <span className="card-revision">{graph.repository.revision}</span>
        </div>
        <p className="card-summary">
          {moduleCount(graph.nodes.length)} · {graph.edges.length} {TERMS.connection.friendly}s ·{' '}
          {graph.groups.length} areas
          {cycles > 0 && (
            <>
              {' '}· {cycles} {TERMS.cycle.friendly}
            </>
          )}
        </p>
        <p className="card-hint">{NAVIGATION_HINT}</p>
        <p className="card-fineprint">{SIZE_DISCLAIMER}</p>
      </div>
    )
  }

  if (view.kind === 'group') {
    const group = index.groupById.get(view.groupId)
    if (!group) return null
    const stats = groupStats(graph, index).get(group.id)
    return (
      <div className="context-card" data-testid="context-card">
        <div className="card-title-row">
          <span className="card-title">{group.label}</span>
          <span className="card-revision">{TERMS.group.technical}</span>
        </div>
        <p className="card-summary">
          {group.nodeIds.length} {TERMS.module.friendly}s · {stats?.internalImports ?? 0} connections inside ·{' '}
          {stats ? stats.outgoingImports + stats.incomingDependents : 0} to other areas
        </p>
        <button type="button" className="card-action" onClick={onOpenDetails} data-testid="open-details">
          Open details
        </button>
      </div>
    )
  }

  const node = index.nodeById.get(view.moduleId)
  if (!node) return null
  const metrics = moduleMetrics(index, view.moduleId)
  const degree = degreeCounts(index, view.moduleId)
  return (
    <div className="context-card" data-testid="context-card">
      <div className="card-title-row">
        <span className="card-title">{moduleLabel(view.moduleId)}</span>
        <span className="card-revision">{TERMS.module.technical}</span>
      </div>
      <p className="card-summary">
        Uses {degree.outDegree} · relied on by {degree.inDegree}
      </p>
      <p className="card-impact">
        If this changes, <strong>up to {metrics.transitiveDependents}</strong> parts may need checking —{' '}
        {TERMS.impact.friendly} (potential, not certain).
      </p>
      {metrics.onCycle && (
        <p className="card-cycle">
          This part is one of the {TERMS.cycle.friendly}. Review the loop together before changing it.
        </p>
      )}
      <button type="button" className="card-action" onClick={onOpenDetails} data-testid="open-details">
        Open technical details
      </button>
      <p className="card-fineprint">{IMPACT_DISCLAIMER}</p>
    </div>
  )
}
