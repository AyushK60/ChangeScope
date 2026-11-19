/**
 * Compare entry form (M6) — shared by the landing page, the explorer dialog
 * and the compare deep-link page. Accepts owner/repo + two refs, or a
 * github.com/.../compare/<before>...<after> URL through the Part A parser.
 * Parsing is local only: submitting never spends API calls by itself.
 */

import { useState } from 'react'
import { parseRevisionPairInput } from '../ingest/revisionPair'
import type { CompareRequest } from '../state/analysis'
import {
  COMPARE_AFTER_LABEL,
  COMPARE_BEFORE_LABEL,
  COMPARE_ENTRY_HINT,
  COMPARE_REPO_LABEL,
  COMPARE_RUN,
  COMPARE_RUNNING,
  COMPARE_URL_LABEL,
  COMPARE_URL_PLACEHOLDER,
} from '../graph/compareCopy'

interface CompareFormProps {
  defaultRepo?: string
  defaultBefore?: string
  defaultAfter?: string
  busy: boolean
  submitLabel?: string
  onSubmit: (request: CompareRequest) => void
  onCancel?: () => void
}

export function CompareForm({
  defaultRepo,
  defaultBefore,
  defaultAfter,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: CompareFormProps) {
  const [url, setUrl] = useState('')
  const [repo, setRepo] = useState(defaultRepo ?? '')
  const [before, setBefore] = useState(defaultBefore ?? '')
  const [after, setAfter] = useState(defaultAfter ?? '')
  const [error, setError] = useState<string | null>(null)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    if (url.trim() !== '') {
      try {
        const parsed = parseRevisionPairInput(url.trim())
        onSubmit({ repo: `${parsed.owner}/${parsed.repo}`, before: parsed.beforeRef, after: parsed.afterRef })
      } catch (caught) {
        setError((caught as Error).message)
      }
      return
    }
    if (repo.trim() === '' || before.trim() === '' || after.trim() === '') {
      setError('Enter an owner/repo and both revisions, or paste a comparison URL.')
      return
    }
    onSubmit({ repo: repo.trim(), before: before.trim(), after: after.trim() })
  }

  return (
    <form className="compare-form" onSubmit={submit} data-testid="compare-form">
      <p className="compare-form-hint">{COMPARE_ENTRY_HINT}</p>
      <div className="compare-field">
        <label htmlFor="compare-url">{COMPARE_URL_LABEL}</label>
        <input
          id="compare-url"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={COMPARE_URL_PLACEHOLDER}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={busy}
          data-testid="compare-url-input"
        />
      </div>
      <div className="compare-field-grid">
        <div className="compare-field">
          <label htmlFor="compare-repo">{COMPARE_REPO_LABEL}</label>
          <input
            id="compare-repo"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="owner/repo"
            value={repo}
            onChange={(event) => setRepo(event.target.value)}
            disabled={busy}
            data-testid="compare-repo-input"
          />
        </div>
        <div className="compare-field">
          <label htmlFor="compare-before">{COMPARE_BEFORE_LABEL}</label>
          <input
            id="compare-before"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="tag, branch or 40-hex SHA"
            aria-describedby={error !== null ? 'compare-form-error' : undefined}
            value={before}
            onChange={(event) => setBefore(event.target.value)}
            disabled={busy}
            data-testid="compare-before-input"
          />
        </div>
        <div className="compare-field">
          <label htmlFor="compare-after">{COMPARE_AFTER_LABEL}</label>
          <input
            id="compare-after"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="tag, branch or 40-hex SHA"
            aria-describedby={error !== null ? 'compare-form-error' : undefined}
            value={after}
            onChange={(event) => setAfter(event.target.value)}
            disabled={busy}
            data-testid="compare-after-input"
          />
        </div>
      </div>
      {error !== null && (
        <p className="compare-form-error" role="alert" id="compare-form-error" data-testid="compare-form-error">
          {error}
        </p>
      )}
      <div className="compare-form-actions">
        <button type="submit" disabled={busy} data-testid="compare-submit">
          {busy ? COMPARE_RUNNING : submitLabel ?? COMPARE_RUN}
        </button>
        {onCancel && (
          <button type="button" className="ghost-button" onClick={onCancel} disabled={busy} data-testid="compare-cancel">
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
