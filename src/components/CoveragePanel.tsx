import { LOCAL_FILES } from '../ingest/local/read'
/**
 * Coverage panel (M4) — the honest accounting of what the analysis covered
 * and what it skipped, for REAL sessions. Reachable two ways: the "Coverage"
 * toggle in the details header and the provenance chip in the top bar.
 * Every figure comes from the graph's coverage record or ingest stats; a
 * pre-M4 cached snapshot without the structured record renders "not recorded"
 * rather than zeros. The synthetic demo is labelled instead of measured.
 */

import type { RepositoryGraph } from '../graph/types'
import { coverageModel } from '../graph/coverage'
import { DEFAULT_MAX_FILES, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES } from '../ingest/ingest'
import { buildCoverageReport } from '../report/model'
import { EXPORT_DISABLED_SYNTHETIC, ExportMenu } from './ExportMenu'

interface CoveragePanelProps {
  graph: RepositoryGraph
}

function kb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.round(bytes / 1024)} KB`
}

export function CoveragePanel({ graph }: CoveragePanelProps) {
  const model = coverageModel(graph)

  if (graph.repository.source === 'synthetic') {
    return (
      <section className="coverage-panel" data-testid="coverage-panel">
        <div className="panel-title-row">
          <h3>
            Coverage <span className="tech-term">(what was analyzed)</span>
          </h3>
          <ExportMenu
            build={() => buildCoverageReport({ graph })}
            testIdPrefix="coverage"
            disabled
            disabledReason={EXPORT_DISABLED_SYNTHETIC}
          />
        </div>
        <p className="coverage-demo-note" data-testid="coverage-synthetic-label">
          SYNTHETIC DEMO — this panel describes a hand-built illustrative fixture, not a real repository.
          Analyze a public GitHub repository to see real coverage numbers.
        </p>
      </section>
    )
  }

  return (
    <section className="coverage-panel" data-testid="coverage-panel">
      <div className="panel-title-row">
        <h3>
          Coverage <span className="tech-term">(what was analyzed)</span>
        </h3>
        <ExportMenu build={() => buildCoverageReport({ graph })} testIdPrefix="coverage" />
      </div>
      <p className="fineprint coverage-pinned" data-testid="coverage-pinned">
        {graph.repository.source==='local' ? graph.repository.identity : <>Pinned revision <span className="mono">{graph.repository.revision ?? 'unpinned'}</span></>} · analyzed{' '}
        {new Date(graph.repository.analyzedAt).toLocaleString()} · source{' '}
        <span className="mono">{graph.repository.source}</span>
      </p>

      {model.truncation && (
        <p className="coverage-truncation" data-testid="coverage-truncation" role="status">
          {model.truncation}
        </p>
      )}

      <dl className="coverage-list" data-testid="coverage-rows">
        {model.rows.map((row) => (
          <div key={row.label} className="coverage-row" data-recorded={row.recorded ? 'yes' : 'no'}>
            <dt>{row.label}</dt>
            <dd className={row.recorded ? '' : 'not-recorded'}>{row.recorded ? row.value : `${row.value}`}</dd>
          </div>
        ))}
      </dl>

      <p className="fineprint" data-testid="coverage-limits">
        {graph.repository.source==='local' && graph.repository.revision ? <>Git history · coverage supplied by the imported snapshot. File selection may vary between revisions.</> : graph.repository.source==='local' ? <>Local limits · {LOCAL_FILES} code files, 256 KiB each, 6 MiB total including root manifests, 25,000 import records, 30 seconds. No Git history or persistent cache. Languages resolve independently.</> : <>Honest limits: at most {DEFAULT_MAX_FILES} code files per analysis (DEFAULT_MAX_FILES), {kb(DEFAULT_MAX_FILE_BYTES)}{' '}
        per file, {kb(DEFAULT_MAX_TOTAL_BYTES)} total decoded source; vendored/built directories are skipped by policy;
        the repository tree itself must fit GitHub's untruncated listing. Languages resolve independently — no edge
        crosses between them.</>}
      </p>
      <p className="fineprint tech-only">
        Languages present (from node data): <span className="mono">{model.languages.join(', ') || '—'}</span>
      </p>
    </section>
  )
}
