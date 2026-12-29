/**
 * Details section below the graph: the full statistics and technical breakdown,
 * reachable by scrolling, collapsible, with a plain-English ↔ technical mode.
 * The content itself is the proven Inspector view-model rendering, reorganized.
 */

import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import type { RehearsalPlan } from '../graph/rehearsal'
import type { View } from '../state/navigation'
import { Insights } from '../graph/insights/Insights'
import { Inspector } from './Inspector'
import { CoveragePanel } from './CoveragePanel'
import { RehearsalPanel } from './RehearsalPanel'
import { ComparePanel } from './ComparePanel'
import { TERMS } from '../graph/plainLanguage'
import type { ComparisonInfo } from '../state/analysis'
import type { GuardrailRuleSet } from '../graph/guardrails'

interface DetailsPanelProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  groupColorOf: (id: string) => string
  /** Non-null while a change rehearsal is active: the panel shows it instead of the level inspector. */
  rehearsalPlan: RehearsalPlan | null
  /** M6: non-null when the loaded session is a revision comparison. */
  comparison: ComparisonInfo | null
  onRehearseChanged: (ids: string[]) => void
  onApplyRules: (rules: GuardrailRuleSet) => void
  open: boolean
  onToggleOpen: () => void
  coverageOpen: boolean
  /** Header toggle (open/close). */
  onToggleCoverage: () => void
  /** Open-only entry used by rehearsal/tour links (chip, Coverage links). */
  onOpenCoverage: () => void
  technical: boolean
  onToggleTechnical: () => void
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
  onRehearse: (id: string) => void
  onAddChanged: (id: string) => void
  onRemoveChanged: (id: string) => void
  onClearRehearsal: () => void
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
  rehearsalPlan,
  comparison,
  onRehearseChanged,
  onApplyRules,
  open,
  onToggleOpen,
  coverageOpen,
  onToggleCoverage,
  onOpenCoverage,
  technical,
  onToggleTechnical,
  onOpenModule,
  onOpenGroup,
  onRehearse,
  onAddChanged,
  onRemoveChanged,
  onClearRehearsal,
}: DetailsPanelProps) {
  const title = comparison ? 'revision comparison' : rehearsalPlan ? 'change rehearsal' : VIEW_TITLES[view.kind]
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
          Details — {title}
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
          <Insights graph={graph} index={index} onOpenModule={onOpenModule} />
          {coverageOpen && (
            <div id="coverage-content" className="coverage-content" data-testid="coverage-content">
              <CoveragePanel graph={graph} />
            </div>
          )}
          {comparison && (
            <ComparePanel
              graph={graph}
              comparison={comparison}
              technical={technical}
              onOpenModule={onOpenModule}
              onRehearseChanged={onRehearseChanged}
              onApplyRules={onApplyRules}
            />
          )}
          {rehearsalPlan ? (
            <RehearsalPanel
              graph={graph}
              index={index}
              plan={rehearsalPlan}
              groupColorOf={groupColorOf}
              technical={technical}
              onOpenModule={onOpenModule}
              onRemoveChanged={onRemoveChanged}
              onAddChanged={onAddChanged}
              onClear={onClearRehearsal}
              onOpenCoverage={onOpenCoverage}
            />
          ) : comparison ? null : (
            <Inspector
              graph={graph}
              index={index}
              view={view}
              groupColorOf={groupColorOf}
              onOpenModule={onOpenModule}
              onOpenGroup={onOpenGroup}
              onRehearse={onRehearse}
            />
          )}
        </div>
      )}
    </section>
  )
}
