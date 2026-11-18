/**
 * Details section below the graph: the full statistics and technical breakdown,
 * reachable by scrolling, collapsible, with a plain-English ↔ technical mode.
 * The content itself is the proven Inspector view-model rendering, reorganized.
 */

import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import type { View } from '../state/navigation'
import { Inspector } from './Inspector'
import { CoveragePanel } from './CoveragePanel'
import { TERMS } from '../graph/plainLanguage'

interface DetailsPanelProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  groupColorOf: (id: string) => string
  open: boolean
  onToggleOpen: () => void
  coverageOpen: boolean
  onToggleCoverage: () => void
  technical: boolean
  onToggleTechnical: () => void
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
}

const VIEW_TITLES: Record<View['kind'], string> = {
  overview: 'repository overview',
  group: 'area details',
  focus: 'part details',
}

export function DetailsPanel({
  graph,
  index,
  view,
  groupColorOf,
  open,
  onToggleOpen,
  coverageOpen,
  onToggleCoverage,
  technical,
  onToggleTechnical,
  onOpenModule,
  onOpenGroup,
}: DetailsPanelProps) {
  return (
    <section
      className={`details-panel${open ? ' open' : ''}${technical ? ' technical-mode' : ''}`}
      data-testid="details-panel"
      aria-label="Details and statistics"
    >
      <div className="details-header">
        <button
          type="button"
          className="details-toggle"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-controls="details-content"
          data-testid="details-toggle"
        >
          <span className={`chevron${open ? ' open' : ''}`} aria-hidden>
            ▸
          </span>
          Details — {VIEW_TITLES[view.kind]}
          <span className="details-sub">statistics, lists and explanations ({TERMS.connection.technical}s and more)</span>
        </button>
        <button
          type="button"
          className={`coverage-toggle${coverageOpen ? ' open' : ''}`}
          onClick={onToggleCoverage}
          aria-expanded={coverageOpen}
          aria-controls="coverage-content"
          data-testid="coverage-toggle"
        >
          <span className={`chevron${coverageOpen ? ' open' : ''}`} aria-hidden>
            ▸
          </span>
          Coverage
        </button>
        <label className="technical-switch">
          <input type="checkbox" checked={technical} onChange={onToggleTechnical} data-testid="technical-switch" />
          Technical terms
        </label>
      </div>
      {open && (
        <div className="details-content" id="details-content">
          {coverageOpen && (
            <div id="coverage-content" className="coverage-content" data-testid="coverage-content">
              <CoveragePanel graph={graph} />
            </div>
          )}
          <Inspector
            graph={graph}
            index={index}
            view={view}
            groupColorOf={groupColorOf}
            onOpenModule={onOpenModule}
            onOpenGroup={onOpenGroup}
          />
        </div>
      )}
    </section>
  )
}
