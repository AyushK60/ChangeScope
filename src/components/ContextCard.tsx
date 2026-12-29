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
import { REHEARSAL_CONTEXT_BUTTON } from '../graph/rehearsalCopy'
import type { View } from '../state/navigation'

interface ContextCardProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  onOpenDetails: () => void
  /** M5: start a change rehearsal for the focused module. */
  onRehearse?: (id: string) => void
}

export function ContextCard({ graph, index, view, onOpenDetails, onRehearse }: ContextCardProps) {
  if (view.kind === 'overview') {
    const cycles = graph.nodes.filter((n) => {
      const m = moduleMetrics(index, n.id)
      return m.onCycle
    }).length
    // A full 40-character SHA in a 264px card leaves the repository name one
    // character wide. The commit is still available in the top chip and on
    // hover here; the card only needs a legible short revision.
    const revision = graph.repository.revision
    const revisionLabel = revision && /^[0-9a-f]{16,}$/i.test(revision) ? revision.slice(0, 10) : revision
    return (
      <div className="context-card" data-testid="context-card">
        {/* The revision is its own stamp line: inline it squeezed the title and
            an ellipsised hash reads as a broken name. */}
        <p className="card-stamp" title={revision ?? undefined}>
          rev · {revisionLabel ?? 'unpinned'}
        </p>
        <h3 className="card-title card-title--solo">{graph.repository.identity}</h3>
        <p className="card-summary">
          {moduleCount(graph.nodes.length)} · {graph.edges.length}{' '}
          {graph.edges.length === 1 ? 'connection' : 'connections'} · {graph.groups.length}{' '}
          {graph.groups.length === 1 ? 'area' : 'areas'}
          {cycles > 0 && (
            <>
              {' '}· {cycles} {cycles === 1 ? 'part' : 'parts'} in an import loop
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
          {group.nodeIds.length} {group.nodeIds.length === 1 ? 'part' : 'parts'} of the application ·{' '}
          {stats?.internalImports ?? 0} connections inside ·{' '}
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
        {metrics.transitiveDependents > 0 ? (
          <>
            If this changes, <strong>up to {metrics.transitiveDependents}</strong>{' '}
            {metrics.transitiveDependents === 1 ? 'other part may' : 'other parts may'} need checking.
          </>
        ) : (
          <>No other part reaches this one through imports. Changing it is still your call.</>
        )}
      </p>
      {metrics.onCycle && (
        <p className="card-cycle">
          This part sits in an import loop. Review the loop together before changing it.
        </p>
      )}
      {onRehearse && (
        <button type="button" className="card-action rehearse-button" data-testid="rehearse-context" onClick={() => onRehearse(view.moduleId)}>
          {REHEARSAL_CONTEXT_BUTTON}
        </button>
      )}
      <button type="button" className="card-action" onClick={onOpenDetails} data-testid="open-details">
        Open technical details
      </button>
      <p className="card-fineprint">{IMPACT_DISCLAIMER}</p>
    </div>
  )
}
