/**
 * Compare entry page (M6) — the `#/compare?...` route when no comparison is
 * loaded. It restores the inputs and asks the store for a CACHED comparison
 * only. If both pinned snapshots are not cached it shows a Run button; it
 * never spends GitHub quota on its own.
 */

import { useEffect, useRef } from 'react'
import type { AnalysisApi, CompareRequest } from '../state/analysis'
import { CompareForm } from './CompareForm'
import {
  COMPARE_DEMO_UNAVAILABLE,
  COMPARE_ENTRY_LANDING,
  COMPARE_INTRO,
  COMPARE_PROGRESS_NOTE,
  COMPARE_TITLE,
} from '../graph/compareCopy'

interface CompareLaunchProps {
  analysis: AnalysisApi
  request: CompareRequest | null
}

export function CompareLaunch({ analysis, request }: CompareLaunchProps) {
  const askedRef = useRef<string | null>(null)
  const state = analysis.analysis
  const busy = state.kind === 'loading' && state.mode === 'compare'

  useEffect(() => {
    if (!request) return
    const key = `${request.repo}|${request.before}|${request.after}`
    if (askedRef.current === key) return
    askedRef.current = key
    // Cache-only: if the snapshots are not stored, the store answers with a
    // prompt instead of requesting anything. A ready session WITHOUT a
    // comparison (e.g. a previously loaded demo) still qualifies.
    if (analysis.analysis.kind !== 'loading') {
      analysis.compare(request, { cacheOnly: true })
    }
  }, [analysis, request])

  const prompt = state.kind === 'compare-prompt' ? state : null
  const error = state.kind === 'error' ? state : null
  const loading = state.kind === 'loading' ? state : null

  return (
    <div className="compare-page" data-testid="compare-page">
      <header className="compare-page-head">
        <button type="button" className="brand-home" onClick={() => { window.location.hash = '#/' }} data-testid="compare-back-landing">
          <span className="brand-mark" aria-hidden>◈</span>
          <span className="brand-lock">
            <span className="brand-name">ChangeScope</span>
            <span className="brand-sub">Source cartography</span>
          </span>
        </button>
        <span className="landing-nav-note">Plate 06 · revision comparison</span>
      </header>

      <main className="compare-page-body">
        <h1>{COMPARE_TITLE}</h1>
        <p className="compare-page-intro">{COMPARE_INTRO}</p>

        {prompt && (
          <p className="compare-cache-prompt" role="status" data-testid="compare-cache-prompt">
            {prompt.detail}
          </p>
        )}
        {error && (
          <div className="landing-error" role="alert" data-testid="compare-page-error">
            <strong>{error.title}</strong>
            <p>{error.message}</p>
          </div>
        )}
        {loading && (
          <div className="landing-progress" role="status" data-testid="compare-page-progress">
            <span>{loading.message}</span>
            {loading.apiCalls !== undefined && (
              <span className="compare-progress-counts" data-testid="compare-progress-counts">
                {loading.apiCalls} API calls · {loading.downloads ?? 0} files downloaded
              </span>
            )}
          </div>
        )}

        <CompareForm
          defaultRepo={request?.repo ?? prompt?.request.repo}
          defaultBefore={request?.before ?? prompt?.request.before}
          defaultAfter={request?.after ?? prompt?.request.after}
          busy={busy}
          submitLabel={prompt ? COMPARE_ENTRY_LANDING : undefined}
          onSubmit={(next) => {
            analysis.compare(next, { cacheOnly: false })
            window.location.hash = `#/compare?${new URLSearchParams({ repo: next.repo, before: next.before, after: next.after }).toString()}`
          }}
        />
        <p className="compare-progress-note">{COMPARE_PROGRESS_NOTE}</p>
        <p className="compare-form-hint">{COMPARE_DEMO_UNAVAILABLE}</p>
      </main>
    </div>
  )
}
