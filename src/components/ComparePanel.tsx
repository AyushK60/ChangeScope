/**
 * Compare panel (M6) — the revision comparison rendered in the explorer's
 * details section. The map above it is the AFTER revision; this panel states
 * exactly what differs, with evidence, the pinned SHAs, the coverage of the
 * compared subset, and deterministic guardrail results.
 *
 * Nothing here scores, grades or predicts. Every displayed count is taken from
 * the pure diff/guardrail results; every evidence line comes from a stored edge.
 */

import { useMemo, useState } from 'react'
import type { RepositoryGraph } from '../graph/types'
import type { ComparisonInfo } from '../state/analysis'
import { buildCompareReport } from '../report/model'
import { ExportMenu } from './ExportMenu'
import {
  addedEdgeRows,
  boundaryOptions,
  changedModulesForRehearsal,
  compareCounts,
  compareCoverageLines,
  compareSummaryLines,
  guardrailStatusCounts,
  guardrailViews,
  overlayForDiff,
  removedEdgeRows,
  removedModuleDependents,
} from '../graph/compare'
import {
  ASSUMPTIONS_AND_LIMITS,
  parseRuleSetJson,
  serializeRuleSet,
  validateRuleSet,
  type BoundaryRule,
  type GuardrailRuleSet,
} from '../graph/guardrails'
import {
  COMPARE_ASSUMPTIONS_HEADING,
  COMPARE_AFTER_TAG,
  COMPARE_BEFORE_TAG,
  COMPARE_CACHED_BADGE,
  COMPARE_CHANGES_HEADING,
  COMPARE_COPY_SHA,
  COMPARE_COPY_UNAVAILABLE,
  COMPARE_COPIED_SHA,
  COMPARE_COVERAGE_CACHE_NOTE,
  COMPARE_COVERAGE_HEADING,
  COMPARE_COVERAGE_ZERO_CALLS,
  COMPARE_EDGES_ADDED_HEADING,
  COMPARE_EDGES_REMOVED_HEADING,
  COMPARE_EVIDENCE_HEADING,
  COMPARE_EVIDENCE_SIDE_AFTER,
  COMPARE_EVIDENCE_SIDE_BEFORE,
  COMPARE_GUARDRAIL_COUNTS,
  COMPARE_GUARDRAIL_EVIDENCE_EMPTY,
  COMPARE_GUARDRAIL_HEADING,
  COMPARE_GUARDRAIL_INTRO,
  COMPARE_GUARDRAIL_INFORMATIONAL,
  COMPARE_GUARDRAIL_NA,
  COMPARE_GUARDRAIL_PASS,
  COMPARE_GUARDRAIL_FAIL,
  COMPARE_IDENTICAL_BADGE,
  COMPARE_NO_ADDED_EDGES,
  COMPARE_NO_CHANGED_MODULES,
  COMPARE_NO_REMOVED_EDGES,
  COMPARE_OVERLAY_ADDED,
  COMPARE_OVERLAY_ADDED_EDGE,
  COMPARE_OVERLAY_LEGEND_HEADING,
  COMPARE_OVERLAY_MODIFIED,
  COMPARE_OVERLAY_REMOVED_EDGE,
  COMPARE_OVERLAY_REMOVED_NOTE,
  COMPARE_PINNED_HEADING,
  COMPARE_REHEARSE_BUTTON,
  COMPARE_REHEARSE_EMPTY,
  COMPARE_REHEARSE_HEADING,
  COMPARE_REHEARSE_INTRO,
  COMPARE_REHEARSE_LIMITS,
  COMPARE_REHEARSE_NO_DEPENDENTS,
  COMPARE_REHEARSE_REMOVED_HEADING,
  COMPARE_REHEARSE_REMOVED_NOTE,
  COMPARE_RULES_ADD,
  COMPARE_RULES_EXPORT,
  COMPARE_RULES_FROM,
  COMPARE_RULES_HEADING,
  COMPARE_RULES_ID,
  COMPARE_RULES_IMPORT,
  COMPARE_RULES_INTRO,
  COMPARE_RULES_JSON_APPLIED,
  COMPARE_RULES_JSON_HEADING,
  COMPARE_RULES_JSON_INVALID,
  COMPARE_RULES_KIND,
  COMPARE_RULES_KIND_AREA,
  COMPARE_RULES_KIND_PATH,
  COMPARE_RULES_LIMIT,
  COMPARE_RULES_LOADED_INVALID,
  COMPARE_RULES_NOT_IMPORT,
  COMPARE_RULES_REMOVE,
  COMPARE_RULES_SAVED,
  COMPARE_SUMMARY_HEADING,
  COMPARE_TITLE,
  COMPARE_UNRESOLVED_HEADING,
} from '../graph/compareCopy'

interface ComparePanelProps {
  /** The AFTER revision graph (the one the map shows). */
  graph: RepositoryGraph
  comparison: ComparisonInfo
  technical: boolean
  onOpenModule: (id: string) => void
  onRehearseChanged: (ids: string[]) => void
  onApplyRules: (rules: GuardrailRuleSet) => void
}

export function ComparePanel({ graph, comparison, onOpenModule, onRehearseChanged, onApplyRules }: ComparePanelProps) {
  const counts = useMemo(() => compareCounts(comparison.diff), [comparison.diff])
  const summary = useMemo(() => compareSummaryLines(counts), [counts])
  const addedEdges = useMemo(() => addedEdgeRows(comparison.diff), [comparison.diff])
  const removedEdges = useMemo(() => removedEdgeRows(comparison.diff), [comparison.diff])
  const overlay = useMemo(() => overlayForDiff(comparison.diff), [comparison.diff])
  const coverage = useMemo(
    () => compareCoverageLines(comparison.meta.facts, comparison.meta.counts, comparison.beforeGraph, graph),
    [comparison, graph],
  )
  const statusCounts = useMemo(() => guardrailStatusCounts(comparison.guardrails), [comparison.guardrails])
  const guardrails = useMemo(
    () => guardrailViews(comparison.guardrails, {
      pass: COMPARE_GUARDRAIL_PASS,
      fail: COMPARE_GUARDRAIL_FAIL,
      notApplicable: COMPARE_GUARDRAIL_NA,
    }),
    [comparison.guardrails],
  )
  const changedForRehearsal = useMemo(() => changedModulesForRehearsal(comparison.diff, graph), [comparison.diff, graph])
  const removedWithDependents = useMemo(
    () => removedModuleDependents(comparison.beforeGraph, comparison.diff.nodes.removed),
    [comparison.beforeGraph, comparison.diff.nodes.removed],
  )

  const [copied, setCopied] = useState<string | null>(null)
  const copySha = (label: string, sha: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (!clipboard) {
      setCopied(COMPARE_COPY_UNAVAILABLE)
      return
    }
    void clipboard.writeText(sha).then(
      () => setCopied(`${label}: ${COMPARE_COPIED_SHA}`),
      () => setCopied(COMPARE_COPY_UNAVAILABLE),
    )
  }

  return (
    <section className="compare-panel" data-testid="compare-panel" aria-label={COMPARE_TITLE}>
      <header className="compare-panel-head">
        <div>
          <h2>{COMPARE_TITLE}</h2>
          <p className="compare-repo-line">
            <span className="mono">{comparison.fullName}</span>
            {comparison.meta.reusedFromCache && <span className="compare-badge" data-testid="compare-cached-badge">{COMPARE_CACHED_BADGE}</span>}
            {comparison.meta.identical && <span className="compare-badge" data-testid="compare-identical-badge">{COMPARE_IDENTICAL_BADGE}</span>}
          </p>
        </div>
        <div className="compare-head-actions">
          <ExportMenu
            build={() => buildCompareReport({ comparison, graph })}
            slugParts={[comparison.beforeRef, comparison.afterRef]}
            testIdPrefix="compare"
          />
          <button type="button" className="ghost-button" onClick={() => onRehearseChanged(changedForRehearsal)} data-testid="compare-rehearse-button">
            {COMPARE_REHEARSE_BUTTON}
          </button>
        </div>
      </header>

      <p className="compare-announcer" role="status" aria-live="polite" data-testid="compare-announcer">
        {summary.join(' ')}
      </p>

      {/* Pinned revisions: the full 40-hex SHA is always shown in full. */}
      <section className="compare-block" aria-label={COMPARE_PINNED_HEADING}>
        <h3>{COMPARE_PINNED_HEADING}</h3>
        <dl className="compare-sha-list">
          {[
            { tag: COMPARE_BEFORE_TAG, ref: comparison.beforeRef, sha: comparison.beforeSha, testId: 'before' },
            { tag: COMPARE_AFTER_TAG, ref: comparison.afterRef, sha: comparison.afterSha, testId: 'after' },
          ].map((side) => (
            <div className="compare-sha-row" key={side.testId}>
              <dt>
                <span className="compare-sha-tag">{side.tag}</span> <span className="mono">{side.ref}</span>
              </dt>
              <dd>
                <code className="mono compare-sha-value" data-testid={`compare-sha-${side.testId}`}>{side.sha}</code>
                <button
                  type="button"
                  className="compare-copy"
                  onClick={() => copySha(side.tag, side.sha)}
                  aria-label={`${COMPARE_COPY_SHA} ${side.tag}`}
                  data-testid={`compare-copy-${side.testId}`}
                >
                  {COMPARE_COPY_SHA}
                </button>
              </dd>
            </div>
          ))}
        </dl>
        {copied !== null && <p className="compare-copy-status" role="status" data-testid="compare-copy-status">{copied}</p>}
      </section>

      {/* Plain counts. */}
      <section className="compare-block" aria-label={COMPARE_SUMMARY_HEADING} data-testid="compare-summary">
        <h3>{COMPARE_SUMMARY_HEADING}</h3>
        <ul className="compare-summary-lines">
          {summary.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </section>

      {/* Changed modules. */}
      <section className="compare-block" aria-label={COMPARE_CHANGES_HEADING}>
        <h3>{COMPARE_CHANGES_HEADING}</h3>
        {counts.modulesAdded + counts.modulesRemoved + counts.modulesModified === 0 ? (
          <p className="fineprint">{COMPARE_NO_CHANGED_MODULES}</p>
        ) : (
          <div className="compare-changed-groups">
            {[
              { key: 'added', title: 'Added', ids: overlay.addedNodes },
              { key: 'modified', title: 'Modified content', ids: overlay.modifiedNodes },
              { key: 'removed', title: 'Removed', ids: overlay.removedNodeIds },
            ].map((group) => group.ids.length > 0 && (
              <div className="compare-changed-group" key={group.key} data-testid={`compare-nodes-${group.key}`}>
                <h4>{group.title} <span className="compare-count">{group.ids.length}</span></h4>
                <ul className="compare-id-list">
                  {group.ids.map((id) => (
                    <li key={id}>
                      {group.key === 'removed' ? (
                        <span className="mono compare-removed-id">{id}</span>
                      ) : (
                        <button type="button" className="compare-id-button mono" onClick={() => onOpenModule(id)}>{id}</button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="compare-overlay-legend" data-testid="compare-overlay-legend">
          <h4>{COMPARE_OVERLAY_LEGEND_HEADING}</h4>
          <ul>
            <li><span className="compare-mark compare-mark-added" aria-hidden>+</span> {COMPARE_OVERLAY_ADDED}</li>
            <li><span className="compare-mark compare-mark-modified" aria-hidden>~</span> {COMPARE_OVERLAY_MODIFIED}</li>
            <li><span className="compare-mark compare-mark-added-edge" aria-hidden>→</span> {COMPARE_OVERLAY_ADDED_EDGE}</li>
            <li><span className="compare-mark compare-mark-removed-edge" aria-hidden>⇢</span> {COMPARE_OVERLAY_REMOVED_EDGE}</li>
          </ul>
          <p className="fineprint">{COMPARE_OVERLAY_REMOVED_NOTE}{overlay.removedEdgesUnplaceable > 0 ? ` ${overlay.removedEdgesUnplaceable} removed import(s) touch a module that is absent from the after revision and are not drawn.` : ''}</p>
        </div>
      </section>

      {/* Import edges, both lists expandable to evidence. */}
      <section className="compare-block" aria-label={COMPARE_EDGES_ADDED_HEADING} data-testid="compare-edges-added">
        <h3>{COMPARE_EDGES_ADDED_HEADING} <span className="compare-count">{addedEdges.length}</span></h3>
        {addedEdges.length === 0 ? <p className="fineprint">{COMPARE_NO_ADDED_EDGES}</p> : (
          <ul className="compare-edge-list">
            {addedEdges.map((row) => (
              <li key={row.key}>
                <details className="compare-edge" data-testid="compare-edge-added">
                  <summary>
                    <span className="mono compare-edge-ends">{row.source} → {row.target}</span>
                    <span className="compare-edge-relation">{row.relationType}</span>
                  </summary>
                  <div className="compare-evidence">
                    <h5>{COMPARE_EVIDENCE_HEADING} · {COMPARE_EVIDENCE_SIDE_AFTER}</h5>
                    {row.evidence.map((item, index) => (
                      <p className="compare-evidence-line mono" key={`${row.key}:${index}`}>
                        {item.file}{item.line !== undefined ? ` @L${item.line}` : ' (line not recorded)'} · {row.relationType} · {item.origin}
                      </p>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="compare-block" aria-label={COMPARE_EDGES_REMOVED_HEADING} data-testid="compare-edges-removed">
        <h3>{COMPARE_EDGES_REMOVED_HEADING} <span className="compare-count">{removedEdges.length}</span></h3>
        {removedEdges.length === 0 ? <p className="fineprint">{COMPARE_NO_REMOVED_EDGES}</p> : (
          <ul className="compare-edge-list">
            {removedEdges.map((row) => (
              <li key={row.key}>
                <details className="compare-edge" data-testid="compare-edge-removed">
                  <summary>
                    <span className="mono compare-edge-ends">{row.source} → {row.target}</span>
                    <span className="compare-edge-relation">{row.relationType}</span>
                  </summary>
                  <div className="compare-evidence">
                    <h5>{COMPARE_EVIDENCE_HEADING} · {COMPARE_EVIDENCE_SIDE_BEFORE}</h5>
                    {row.evidence.map((item, index) => (
                      <p className="compare-evidence-line mono" key={`${row.key}:${index}`}>
                        {item.file}{item.line !== undefined ? ` @L${item.line}` : ' (line not recorded)'} · {row.relationType} · {item.origin}
                      </p>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      {(counts.unresolvedAdded > 0 || counts.unresolvedRemoved > 0) && (
        <section className="compare-block" aria-label={COMPARE_UNRESOLVED_HEADING} data-testid="compare-unresolved">
          <h3>{COMPARE_UNRESOLVED_HEADING}</h3>
          {comparison.diff.unresolved.added.length > 0 && (
            <ul className="compare-unresolved-list">
              {comparison.diff.unresolved.added.map((entry) => (
                <li className="mono" key={`added:${entry.file}:${entry.specifier}`}>
                  + {entry.file} → "{entry.specifier}" · {entry.reason}
                </li>
              ))}
            </ul>
          )}
          {comparison.diff.unresolved.removed.length > 0 && (
            <ul className="compare-unresolved-list">
              {comparison.diff.unresolved.removed.map((entry) => (
                <li className="mono" key={`removed:${entry.file}:${entry.specifier}`}>
                  − {entry.file} → "{entry.specifier}" · {entry.reason}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Coverage of the compared subset. */}
      <section className="compare-block" aria-label={COMPARE_COVERAGE_HEADING} data-testid="compare-coverage">
        <h3>{COMPARE_COVERAGE_HEADING}</h3>
        {comparison.meta.reusedFromCache && <p className="fineprint">{COMPARE_COVERAGE_CACHE_NOTE}</p>}
        {comparison.meta.facts?.coverageLabel && (
          <p className="coverage-truncation" data-testid="compare-coverage-truncation">
            This comparison covers {comparison.meta.facts.coverageLabel}; the rest are on neither side's graph.
          </p>
        )}
        <dl className="coverage-list">
          {coverage.map((line) => (
            <div className="coverage-row" key={line.label}>
              <dt>{line.label}</dt>
              <dd className="mono">{line.value}</dd>
            </div>
          ))}
        </dl>
        {comparison.meta.counts?.apiCalls === 0 && <p className="fineprint">{COMPARE_COVERAGE_ZERO_CALLS}</p>}
      </section>

      {/* Guardrails. */}
      <section className="compare-block" aria-label={COMPARE_GUARDRAIL_HEADING} data-testid="compare-guardrails">
        <h3>{COMPARE_GUARDRAIL_HEADING}</h3>
        <p className="fineprint">{COMPARE_GUARDRAIL_INTRO}</p>
        <p className="compare-guardrail-counts mono" data-testid="compare-guardrail-counts">
          {COMPARE_GUARDRAIL_COUNTS(statusCounts.pass, statusCounts.fail, statusCounts.notApplicable, statusCounts.informational)}
        </p>
        {comparison.rulesNote && <p className="fineprint">{COMPARE_RULES_LOADED_INVALID}</p>}
        <ul className="compare-guardrail-list">
          {guardrails.map((view) => (
            <li className="compare-guardrail" key={view.result.ruleId} data-testid={`guardrail-${view.result.ruleId}`} data-status={view.result.status}>
              <div className="compare-guardrail-head">
                <span className={`compare-status compare-status-${view.result.informational ? 'info' : view.result.status}`} data-testid={`guardrail-status-${view.result.ruleId}`}>
                  {view.result.informational ? COMPARE_GUARDRAIL_INFORMATIONAL : view.statusLabel}
                </span>
                <strong>{view.result.title}</strong>
              </div>
              <p className="compare-guardrail-description">{view.result.description}</p>
              {view.result.notes.length > 0 && (
                <ul className="compare-guardrail-notes">
                  {view.result.notes.map((note) => <li key={note}>{note}</li>)}
                </ul>
              )}
              {view.evidence.length === 0 ? (
                <p className="fineprint">{COMPARE_GUARDRAIL_EVIDENCE_EMPTY}</p>
              ) : (
                <details className="compare-guardrail-evidence" data-testid={`guardrail-evidence-${view.result.ruleId}`}>
                  <summary>{view.evidence.length} evidence line{view.evidence.length === 1 ? '' : 's'}</summary>
                  <ul>
                    {view.evidence.map((item) => (
                      <li key={item.key} data-change={item.change ?? 'none'}>
                        <span className="mono">{item.title}</span>
                        <span className="compare-evidence-detail">{item.detail}</span>
                        {item.change && (
                          <span className="compare-change-tag" data-change={item.change}>
                            {item.change === 'introduced' ? 'introduced by this change' : 'pre-existing'}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      </section>

      <RuleEditor comparison={comparison} graph={graph} onApplyRules={onApplyRules} />

      {/* Rehearsal handoff. */}
      <section className="compare-block" aria-label={COMPARE_REHEARSE_HEADING} data-testid="compare-rehearse">
        <h3>{COMPARE_REHEARSE_HEADING}</h3>
        <p className="fineprint">{COMPARE_REHEARSE_INTRO}</p>
        {changedForRehearsal.length === 0 ? (
          <p className="fineprint">{COMPARE_REHEARSE_EMPTY}</p>
        ) : (
          <button type="button" className="rehearse-button" onClick={() => onRehearseChanged(changedForRehearsal)} data-testid="compare-rehearse-changed">
            {COMPARE_REHEARSE_BUTTON} ({changedForRehearsal.length})
          </button>
        )}
        {removedWithDependents.length > 0 && (
          <div className="compare-removed-dependents" data-testid="compare-removed-dependents">
            <h4>{COMPARE_REHEARSE_REMOVED_HEADING}</h4>
            <p className="fineprint">{COMPARE_REHEARSE_REMOVED_NOTE}</p>
            <ul>
              {removedWithDependents.map((entry) => (
                <li key={entry.moduleId}>
                  <span className="mono">{entry.moduleId}</span>{' '}
                  {entry.dependents.length === 0
                    ? <span className="fineprint">{COMPARE_REHEARSE_NO_DEPENDENTS}</span>
                    : <span className="fineprint">← {entry.dependents.join(', ')}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="fineprint">{COMPARE_REHEARSE_LIMITS}</p>
      </section>

      {/* Always visible. */}
      <section className="compare-block compare-assumptions" aria-label={COMPARE_ASSUMPTIONS_HEADING} data-testid="compare-assumptions">
        <h3>{COMPARE_ASSUMPTIONS_HEADING}</h3>
        <pre>{ASSUMPTIONS_AND_LIMITS}</pre>
      </section>
    </section>
  )
}

function RuleEditor({
  comparison,
  graph,
  onApplyRules,
}: {
  comparison: ComparisonInfo
  graph: RepositoryGraph
  onApplyRules: (rules: GuardrailRuleSet) => void
}) {
  const options = useMemo(() => boundaryOptions(graph), [graph])
  const [kind, setKind] = useState<'area' | 'path'>('area')
  const [id, setId] = useState('boundary-1')
  const [from, setFrom] = useState(options.areas[0]?.id ?? '')
  const [notImport, setNotImport] = useState(options.areas[1]?.id ?? options.areas[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [jsonOpen, setJsonOpen] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const boundaries = comparison.boundaries.boundaries

  const apply = (next: BoundaryRule[]) => {
    try {
      const validated = validateRuleSet({ version: 1, boundaries: next }, graph)
      onApplyRules(validated)
      setError(null)
      setNote(COMPARE_RULES_SAVED)
    } catch (caught) {
      setError((caught as Error).message)
      setNote(null)
    }
  }

  const add = (event: React.FormEvent) => {
    event.preventDefault()
    const rule: BoundaryRule = { id: id.trim(), kind, from: from.trim(), notImport: notImport.trim() }
    apply([...boundaries.map(stripRule), rule])
  }

  const exportJson = () => {
    setJsonText(serializeRuleSet(comparison.boundaries))
    setJsonOpen(true)
    setError(null)
  }

  const importJson = () => {
    try {
      const parsed = parseRuleSetJson(jsonText, graph)
      onApplyRules(parsed)
      setError(null)
      setNote(COMPARE_RULES_JSON_APPLIED)
    } catch {
      setError(COMPARE_RULES_JSON_INVALID)
      setNote(null)
    }
  }

  return (
    <section className="compare-block compare-rules" aria-label={COMPARE_RULES_HEADING} data-testid="compare-rules">
      <h3>{COMPARE_RULES_HEADING}</h3>
      <p className="fineprint">{COMPARE_RULES_INTRO}</p>

      <ul className="compare-rules-list" data-testid="compare-rules-list">
        {boundaries.length === 0 && <li className="fineprint">No user-defined boundaries yet.</li>}
        {boundaries.map((rule) => (
          <li key={rule.id} data-testid={`compare-rule-${rule.id}`}>
            <span className="mono">{rule.id}</span> · {rule.kind} · {rule.from} ⊄ {rule.notImport}
            <button
              type="button"
              className="compare-copy"
              onClick={() => apply(boundaries.filter((item) => item.id !== rule.id).map(stripRule))}
              aria-label={`${COMPARE_RULES_REMOVE} ${rule.id}`}
              data-testid={`compare-rule-remove-${rule.id}`}
            >
              {COMPARE_RULES_REMOVE}
            </button>
          </li>
        ))}
      </ul>

      <form className="compare-rule-form" onSubmit={add}>
        <div className="compare-field">
          <label htmlFor="rule-kind">{COMPARE_RULES_KIND}</label>
          <select id="rule-kind" value={kind} onChange={(event) => setKind(event.target.value === 'path' ? 'path' : 'area')} data-testid="compare-rule-kind">
            <option value="area">{COMPARE_RULES_KIND_AREA}</option>
            <option value="path">{COMPARE_RULES_KIND_PATH}</option>
          </select>
        </div>
        <div className="compare-field">
          <label htmlFor="rule-id">{COMPARE_RULES_ID}</label>
          <input id="rule-id" type="text" value={id} onChange={(event) => setId(event.target.value)} aria-describedby={error !== null ? 'compare-rule-error' : undefined} data-testid="compare-rule-id" />
        </div>
        <div className="compare-field-with-suffix">
          <div className="compare-field">
            <label htmlFor="rule-from">{COMPARE_RULES_FROM}</label>
            {kind === 'area' ? (
              <select id="rule-from" value={from} onChange={(event) => setFrom(event.target.value)} data-testid="compare-rule-from">
                {options.areas.map((area) => <option key={area.id} value={area.id}>{area.label} ({area.count})</option>)}
              </select>
            ) : (
              <input id="rule-from" type="text" list="compare-prefixes" value={from} onChange={(event) => setFrom(event.target.value)} data-testid="compare-rule-from" />
            )}
          </div>
          <span className="compare-field-suffix">{COMPARE_RULES_NOT_IMPORT}</span>
          <div className="compare-field">
            <label htmlFor="rule-not-import">{COMPARE_RULES_NOT_IMPORT}</label>
            {kind === 'area' ? (
              <select id="rule-not-import" value={notImport} onChange={(event) => setNotImport(event.target.value)} data-testid="compare-rule-not-import">
                {options.areas.map((area) => <option key={area.id} value={area.id}>{area.label} ({area.count})</option>)}
              </select>
            ) : (
              <input id="rule-not-import" type="text" list="compare-prefixes" value={notImport} onChange={(event) => setNotImport(event.target.value)} data-testid="compare-rule-not-import" />
            )}
          </div>
        </div>
        <datalist id="compare-prefixes">
          {options.prefixes.map((prefix) => <option key={prefix} value={prefix} />)}
        </datalist>
        <button type="submit" data-testid="compare-rule-add">{COMPARE_RULES_ADD}</button>
      </form>

      {error !== null && <p className="compare-form-error" role="alert" id="compare-rule-error" data-testid="compare-rule-error">{error}</p>}
      {note !== null && <p className="fineprint" role="status" data-testid="compare-rule-note">{note}</p>}

      <div className="compare-rules-json">
        <button type="button" className="ghost-button" onClick={exportJson} data-testid="compare-rules-export">{COMPARE_RULES_EXPORT}</button>
        <button type="button" className="ghost-button" onClick={() => setJsonOpen((open) => !open)} data-testid="compare-rules-json-toggle">
          {COMPARE_RULES_JSON_HEADING}
        </button>
        {jsonOpen && (
          <div className="compare-json">
            <label htmlFor="compare-rules-json">{COMPARE_RULES_JSON_HEADING}</label>
            <textarea
              id="compare-rules-json"
              rows={6}
              value={jsonText}
              onChange={(event) => setJsonText(event.target.value)}
              spellCheck={false}
              data-testid="compare-rules-json"
            />
            <button type="button" onClick={importJson} data-testid="compare-rules-import">{COMPARE_RULES_IMPORT}</button>
          </div>
        )}
        <p className="fineprint">{COMPARE_RULES_LIMIT}</p>
      </div>
    </section>
  )
}

function stripRule(rule: BoundaryRule): BoundaryRule {
  return { id: rule.id, kind: rule.kind, from: rule.from, notImport: rule.notImport }
}
