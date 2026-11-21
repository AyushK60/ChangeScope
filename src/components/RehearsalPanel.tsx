/**
 * Change Rehearsal UI (M5) — the floating rehearsal card (replaces the
 * selection card while a rehearsal is active) and the full rehearsal panel
 * rendered in the details section.
 *
 * Honesty: every row renders the pure engine result (src/graph/rehearsal.ts)
 * directly — grouped by hop distance, expandable to evidence paths built only
 * from stored edges (importing file, real line, relation type, parser origin),
 * the two labelled test lists with their caveat, the cycle note, and the
 * mandatory limits note with a Coverage link. Candidates are never predictions.
 */

import { useMemo, useRef, useState } from 'react'
import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { moduleLabel } from '../graph/graphUtils'
import type { RehearsalCandidate, RehearsalPlan, RehearsalPath } from '../graph/rehearsal'
import { searchModules } from '../graph/search'
import { buildRehearsalReport } from '../report/model'
import { ExportMenu } from './ExportMenu'
import {
  REHEARSAL_ADD_LABEL,
  REHEARSAL_ALL_PATHS_BUDGET_NOTE,
  REHEARSAL_ADD_SEARCH_LABEL,
  REHEARSAL_CHANGED_LABEL,
  REHEARSAL_CLEAR_HINT,
  REHEARSAL_CLEAR_LABEL,
  REHEARSAL_COVERAGE_LINK,
  REHEARSAL_FOCUS_ROW,
  REHEARSAL_HOP1_HEADING,
  REHEARSAL_HOP1_TECH,
  REHEARSAL_HOP2_HEADING,
  REHEARSAL_HOP2_TECH,
  REHEARSAL_HOP3_HEADING,
  REHEARSAL_HOP3_TECH,
  REHEARSAL_INTRO,
  REHEARSAL_LIMITS_HEADING,
  REHEARSAL_LIMITS_NOTE,
  REHEARSAL_NO_DEPENDENTS,
  REHEARSAL_REMOVE_LABEL,
  REHEARSAL_TEST_CHIP,
  REHEARSAL_TESTS_EMPTY_NAMING,
  REHEARSAL_TESTS_EMPTY_REACHABLE,
  REHEARSAL_TESTS_EXCLUDED_NOTE,
  REHEARSAL_TESTS_HEADING,
  REHEARSAL_TESTS_NAMING_EVIDENCE,
  REHEARSAL_TESTS_NAMING_EXCLUSION,
  REHEARSAL_TESTS_NAMING_LABEL,
  REHEARSAL_TESTS_REACHABLE_EVIDENCE,
  REHEARSAL_TESTS_REACHABLE_LABEL,
  REHEARSAL_TITLE,
  candidatePathCount,
  pathsOmittedNote,
  rehearsalCycleNote,
  rehearsalSummary,
} from '../graph/rehearsalCopy'

export interface RehearsalPanelProps {
  graph: RepositoryGraph
  index: GraphIndex
  plan: RehearsalPlan
  groupColorOf: (id: string) => string
  technical: boolean
  onOpenModule: (id: string) => void
  onRemoveChanged: (id: string) => void
  onAddChanged: (id: string) => void
  onClear: () => void
  onOpenCoverage: () => void
}

/** Floating compact card; replaces the selection card while rehearsing. */
export function RehearsalCard({
  plan,
  onOpenDetails,
  onClear,
}: {
  plan: RehearsalPlan
  onOpenDetails: () => void
  onClear: () => void
}) {
  const changedLabels = plan.changed.map((module_) => moduleLabel(module_.id)).join(' + ')
  return (
    <div className="context-card rehearsal-card" data-testid="rehearsal-card" role="region" aria-label={REHEARSAL_TITLE}>
      <div className="card-title-row">
        <span className="card-title rehearsal-card-title">{REHEARSAL_TITLE}</span>
        <span className="rehearsal-stamp" aria-hidden>REHEARSAL</span>
      </div>
      <p className="card-summary">
        {REHEARSAL_CHANGED_LABEL}: <strong>{changedLabels}</strong>
      </p>
      <p className="card-impact" data-testid="rehearsal-card-counts">
        {plan.totalCandidates > 0
          ? `Up to ${plan.totalCandidates} part${plan.totalCandidates === 1 ? '' : 's'} may need checking — ${plan.candidatesByHop.hop1.length} directly, ${plan.candidatesByHop.hop2.length} at 2 hops, ${plan.candidatesByHop.hop3Plus.length} farther.`
          : 'No candidate dependents in this graph.'}
      </p>
      {plan.totalCandidates === 0 && <p className="card-fineprint">{REHEARSAL_NO_DEPENDENTS}</p>}
      <button type="button" className="card-action rehearsal-primary" data-testid="rehearse-add-open" onClick={onOpenDetails}>
        {REHEARSAL_ADD_LABEL}
      </button>
      <button type="button" className="card-action" data-testid="rehearse-open-details" onClick={onOpenDetails}>
        Open details
      </button>
      <button type="button" className="card-action rehearsal-clear" data-testid="rehearse-clear" onClick={onClear}>
        {REHEARSAL_CLEAR_LABEL}
      </button>
      <p className="card-fineprint">{REHEARSAL_CLEAR_HINT}</p>
    </div>
  )
}

export function RehearsalPanel({
  graph,
  index,
  plan,
  groupColorOf,
  technical,
  onOpenModule,
  onRemoveChanged,
  onAddChanged,
  onClear,
  onOpenCoverage,
}: RehearsalPanelProps) {
  const addInputRef = useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = useState('')
  const hits = useMemo(() => searchModules(graph, query, 6), [graph, query])
  const addable = hits.filter((hit) => !plan.changed.some((module_) => module_.id === hit.id))

  const cycleNote = plan.changed
    .filter((module_) => module_.onCycle)
    .map((module_) => rehearsalCycleNote(module_.cyclePeers.map((id) => moduleLabel(id)), module_.cyclePeers.length === 0))
    .join(' ')

  return (
    <section className="inspector-section rehearsal-panel" data-testid="rehearsal-panel" aria-label={REHEARSAL_TITLE}>
      <div className="panel-title-row">
        <h2>{REHEARSAL_TITLE}</h2>
        <ExportMenu build={() => buildRehearsalReport({ graph, plan })} testIdPrefix="rehearsal" />
      </div>
      <p className="fineprint">{REHEARSAL_INTRO}</p>

      <div className="rehearsal-changed" data-testid="rehearsal-changed">
        <span className="rehearsal-changed-label">{REHEARSAL_CHANGED_LABEL}</span>
        {plan.changed.map((module_) => (
          <span key={module_.id} className="rehearsal-changed-chip" style={{ borderColor: 'var(--vermilion)' }}>
            <button type="button" className="rehearsal-changed-name" onClick={() => onOpenModule(module_.id)}>
              {moduleLabel(module_.id)}
            </button>
            <button
              type="button"
              className="rehearsal-changed-remove"
              onClick={() => onRemoveChanged(module_.id)}
              aria-label={`${REHEARSAL_REMOVE_LABEL}: ${moduleLabel(module_.id)}`}
              data-testid={`rehearsal-remove-${module_.id}`}
            >
              ×
            </button>
          </span>
        ))}
      </div>

      <div className="rehearsal-add">
        <input
          ref={addInputRef}
          type="text"
          value={query}
          placeholder={REHEARSAL_ADD_SEARCH_LABEL}
          aria-label={REHEARSAL_ADD_SEARCH_LABEL}
          data-testid="rehearsal-add-input"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && addable[0]) {
              event.preventDefault()
              onAddChanged(addable[0].id)
              setQuery('')
            } else if (event.key === 'Escape') {
              // First Escape clears the query; when it is already empty the
              // next Escape (handled globally) clears the whole rehearsal.
              event.stopPropagation()
              if (query.trim() !== '') setQuery('')
              else addInputRef.current?.blur()
            }
          }}
        />
        {query.trim() !== '' && (
          <ul className="rehearsal-add-results" role="listbox" aria-label={REHEARSAL_ADD_SEARCH_LABEL} data-testid="rehearsal-add-results">
            {addable.length === 0 && <li className="search-empty" role="status">No further modules match</li>}
            {addable.map((hit) => (
              <li key={hit.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="search-hit"
                  data-testid="rehearsal-add-hit"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onAddChanged(hit.id)
                    setQuery('')
                    addInputRef.current?.focus()
                  }}
                >
                  <span className="hit-label">{hit.label}</span>
                  <span className="hit-path">{hit.path}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* The result announcement lives in the accessibility tree as a status. */}
      <p className="rehearsal-summary" role="status" data-testid="rehearsal-summary">
        {rehearsalSummary(plan.totalCandidates, plan.candidatesByHop.hop1.length, plan.candidatesByHop.hop2.length, plan.candidatesByHop.hop3Plus.length)}
      </p>

      {plan.totalCandidates === 0 && (
        <p className="cycle-warning" data-testid="rehearsal-no-dependents">{REHEARSAL_NO_DEPENDENTS}</p>
      )}

      {cycleNote !== '' && (
        <p className="cycle-warning" data-testid="rehearsal-cycle-note">{cycleNote}</p>
      )}

      {plan.totalCandidates > 0 && (
        <>
          <HopGroup
            candidates={plan.candidatesByHop.hop1}
            heading={REHEARSAL_HOP1_HEADING}
            technical={technical}
            techLabel={REHEARSAL_HOP1_TECH}
            testId="rehearsal-hop-1"
            groupColorOf={groupColorOf}
            index={index}
            onOpenModule={onOpenModule}
          />
          <HopGroup
            candidates={plan.candidatesByHop.hop2}
            heading={REHEARSAL_HOP2_HEADING}
            technical={technical}
            techLabel={REHEARSAL_HOP2_TECH}
            testId="rehearsal-hop-2"
            groupColorOf={groupColorOf}
            index={index}
            onOpenModule={onOpenModule}
          />
          <HopGroup
            candidates={plan.candidatesByHop.hop3Plus}
            heading={REHEARSAL_HOP3_HEADING}
            technical={technical}
            techLabel={REHEARSAL_HOP3_TECH}
            testId="rehearsal-hop-3plus"
            groupColorOf={groupColorOf}
            index={index}
            onOpenModule={onOpenModule}
          />
        </>
      )}

      {plan.anyPathsTruncated && (
        <p className="fineprint rehearsal-budget" data-testid="rehearsal-budget-note">
          {REHEARSAL_ALL_PATHS_BUDGET_NOTE}
        </p>
      )}

      <TestMappingSection plan={plan} />

      <h3>{REHEARSAL_LIMITS_HEADING}</h3>
      <p className="fineprint rehearsal-limits" data-testid="rehearsal-limits-note">
        {REHEARSAL_LIMITS_NOTE}
      </p>
      {plan.coverageFacts.facts.length > 0 && (
        <ul className="rehearsal-facts" data-testid="rehearsal-coverage-facts">
          {plan.coverageFacts.facts.map((fact) => (
            <li key={fact} className="fineprint">{fact}</li>
          ))}
        </ul>
      )}
      <button type="button" className="card-action rehearsal-coverage-link" data-testid="rehearsal-coverage-link" onClick={onOpenCoverage}>
        {REHEARSAL_COVERAGE_LINK}
      </button>

      <button type="button" className="card-action rehearsal-clear" data-testid="rehearsal-panel-clear" onClick={onClear}>
        {REHEARSAL_CLEAR_LABEL}
      </button>
    </section>
  )
}

function HopGroup({
  candidates,
  heading,
  techLabel,
  technical,
  testId,
  groupColorOf,
  index,
  onOpenModule,
}: {
  candidates: RehearsalCandidate[]
  heading: string
  techLabel: string
  technical: boolean
  testId: string
  groupColorOf: (id: string) => string
  index: GraphIndex
  onOpenModule: (id: string) => void
}) {
  if (candidates.length === 0) return null
  return (
    <div className="rehearsal-hopgroup" data-testid={testId}>
      <h3>
        {heading} ({candidates.length}) <span className="tech-term">({techLabel})</span>
      </h3>
      <ul className="module-list compact">
        {candidates.map((candidate) => (
          <CandidateRow key={candidate.id} candidate={candidate} groupColorOf={groupColorOf} index={index} onOpenModule={onOpenModule} />
        ))}
      </ul>
      {technical && candidates.length > 0 && (
        <p className="fineprint tech-only">
          {candidates.length} module{candidates.length === 1 ? '' : 's'} at {candidates[0]!.hopDistance === 1 ? '1 hop' : `${candidates[0]!.hopDistance}+ hops`} (reverse-reachable dependents)
        </p>
      )}
    </div>
  )
}

function CandidateRow({
  candidate,
  groupColorOf,
  index,
  onOpenModule,
}: {
  candidate: RehearsalCandidate
  groupColorOf: (id: string) => string
  index: GraphIndex
  onOpenModule: (id: string) => void
}) {
  const group = index.groupById.get(candidate.groupId)
  return (
    <li className="rehearsal-row" data-testid="rehearsal-candidate">
      <div className="rehearsal-row-head">
        <button
          type="button"
          className="list-link"
          onClick={() => onOpenModule(candidate.id)}
          aria-label={`${REHEARSAL_FOCUS_ROW}: ${moduleLabel(candidate.id)}`}
          data-testid="rehearsal-candidate-focus"
        >
          <span className="rehearsal-hop-chip" aria-hidden>{candidate.hopDistance}</span>
          <span className="list-label">
            {moduleLabel(candidate.id)}
            {candidate.kind === 'test' && <span className="chip chip-cycle">{REHEARSAL_TEST_CHIP}</span>}
            {candidate.inCycle && <span className="chip chip-cycle" title="Part of an import cycle">in a loop</span>}
          </span>
        </button>
        <span className="list-count">
          <span className="group-dot" style={{ background: groupColorOf(candidate.groupId) }} aria-hidden />
          {group?.label ?? ''} · {candidatePathCount(candidate.totalShortestPaths, candidate.paths.length)}
        </span>
      </div>
      <details className="rehearsal-paths" data-testid="rehearsal-paths">
        <summary>evidence path{candidate.paths.length === 1 ? '' : 's'} back to the changed part</summary>
        {candidate.paths.map((path, pathIndex) => (
          <PathBlock key={pathIndex} path={path} onOpenModule={onOpenModule} />
        ))}
        {candidate.pathsTruncated && (
          <p className="fineprint rehearsal-omitted">{pathsOmittedNote(candidate.totalShortestPaths, candidate.paths.length)}</p>
        )}
      </details>
    </li>
  )
}

function PathBlock({ path, onOpenModule }: { path: RehearsalPath; onOpenModule: (id: string) => void }) {
  return (
    <div className="rehearsal-path" data-testid="rehearsal-path">
      <ol className="path-chain">
        {path.nodes.map((id, nodeIndex) => (
          <li key={`${id}:${nodeIndex}`}>
            <button type="button" className="path-node" onClick={() => onOpenModule(id)}>
              {moduleLabel(id)}
            </button>
          </li>
        ))}
      </ol>
      <div className="rehearsal-hops">
        {path.hops.map((hop, hopIndex) => (
          <div key={`${hop.edgeId}:${hopIndex}`} className="rehearsal-hop" data-testid="rehearsal-hop">
            <span className="mono rehearsal-hop-rule" aria-hidden>
              {hop.from} → {hop.to}
            </span>
            {hop.evidence.map((item, evidenceIndex) => (
              <p key={evidenceIndex} className="fineprint rehearsal-hop-evidence" data-testid="rehearsal-hop-evidence">
                <span className="mono">{item.file}</span>
                {item.line !== undefined ? ` @L${item.line}` : ''} · relation <span className="mono">{hop.relationType}</span> · parser{' '}
                <span className="mono">{item.origin}</span>
                {item.note ? ` — ${item.note}` : ''}
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function TestMappingSection({ plan }: { plan: RehearsalPlan }) {
  return (
    <div className="rehearsal-tests" data-testid="rehearsal-tests">
      <h3>{REHEARSAL_TESTS_HEADING}</h3>
      <div className="rehearsal-test-list" data-testid="rehearsal-tests-reachable">
        <h4>
          {REHEARSAL_TESTS_REACHABLE_LABEL} <span className="tech-term">({REHEARSAL_TESTS_REACHABLE_EVIDENCE})</span>
        </h4>
        {plan.testsReachableThroughImports.length === 0 ? (
          <p className="fineprint">{REHEARSAL_TESTS_EMPTY_REACHABLE}</p>
        ) : (
          <ul className="module-list compact">
            {plan.testsReachableThroughImports.map((test) => (
              <li key={test.id} data-testid="rehearsal-test-reachable">
                <span className="list-label">{moduleLabel(test.id)}</span>
                <span className="fineprint"> via {test.via ? test.via.nodes.map((id) => moduleLabel(id)).join(' → ') : '—'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="rehearsal-test-list" data-testid="rehearsal-tests-naming">
        <h4>
          {REHEARSAL_TESTS_NAMING_LABEL} <span className="tech-term">({REHEARSAL_TESTS_NAMING_EVIDENCE})</span>
        </h4>
        {plan.testsMatchedByName.length === 0 ? (
          <p className="fineprint">{REHEARSAL_TESTS_EMPTY_NAMING}</p>
        ) : (
          <>
            <ul className="module-list compact">
              {plan.testsMatchedByName.map((test) => (
                <li key={test.id} data-testid="rehearsal-test-naming">
                  <span className="list-label">{moduleLabel(test.id)}</span>
                  <span className="fineprint"> {REHEARSAL_TESTS_NAMING_EXCLUSION}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="fineprint rehearsal-tests-caveat" data-testid="rehearsal-tests-caveat">
        {REHEARSAL_TESTS_EXCLUDED_NOTE}
      </p>
    </div>
  )
}
