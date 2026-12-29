import { useQuota } from './useQuota'
import { LocalInput } from './LocalInput'
/**
 * Landing page — "Drafting Table": a survey plate for a codebase.
 *
 * The page is laid out like a technical drawing sheet: masthead, issue line,
 * editorial display type, a drafted figure, a field-instrument import console,
 * and numbered notes. Every functional affordance (URL ingest, progress,
 * failures, cached recents, synthetic demo) is preserved and labelled.
 */

import { useEffect, useRef, useState } from 'react'
import type { AnalysisApi, AnalysisState } from '../state/analysis'
import { CompareForm } from './CompareForm'
import { COMPARE_ENTRY_LANDING, COMPARE_INTRO, COMPARE_PROGRESS_NOTE, COMPARE_TITLE } from '../graph/compareCopy'

interface LandingProps {
  onExplore: () => void
  analysis: AnalysisApi
}

const STEPS = [
  {
    title: 'Fix the revision',
    friendly: 'Paste a public GitHub URL. The exact commit is pinned before a single file is read.',
    technical: 'Bounded fetch: tree + source blobs only; vendored code skipped and counted.',
  },
  {
    title: 'Survey the ground',
    friendly: 'The repository resolves into areas you can recognise, then into the files inside them.',
    technical: 'Directory-clustered modules; semantic zoom from area to file.',
  },
  {
    title: 'Read the arrows',
    friendly: 'Every drawn line means one thing: the file at its tail imports the file at its head.',
    technical: 'Directed import edges with per-edge file and line evidence.',
  },
  {
    title: 'Rehearse the change',
    friendly: 'Choose a file and see which parts may need checking before you touch it.',
    technical: 'Reverse-reachable dependents — candidates, never a guarantee.',
  },
]

const TRUST = [
  {
    index: 'I',
    title: 'Drawn locally',
    body: 'Parsing happens in this browser. Source is read, never executed, never uploaded.',
  },
  {
    index: 'II',
    title: 'Honest limits',
    body: 'Rate limits, skipped vendored code and size caps are reported as they actually happened.',
  },
  {
    index: 'III',
    title: 'Kept on the desk',
    body: 'GitHub snapshots can be cached in this browser. Folder and ZIP surveys stay in memory only.',
  },
]

const TICKER = [
  'PARSE-ONLY',
  'NO REPOSITORY CODE EXECUTED',
  'A → B MEANS A IMPORTS B',
  '60 REQUESTS/HOUR · 5,000 WITH YOUR TOKEN',
  'GITHUB SNAPSHOTS CACHED LOCALLY',
  'SYNTHETIC DEMO LABELLED AS SUCH',
  'SIZE = CONNECTION COUNT, NOT QUALITY',
]

function progressLabel(state: Extract<AnalysisState, { kind: 'loading' }>): string {
  const ratio = state.total ? Math.round((state.done / Math.max(1, state.total)) * 100) : null
  return ratio != null ? `${state.message} (${state.done}/${state.total})` : state.message
}

export function Landing({ onExplore, analysis }: LandingProps) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const zip = useRef<HTMLInputElement>(null)
  const credential = advancedOpen ? token.trim() : ''
  const quota = useQuota(credential)
  const parallaxRef = useRef<HTMLDivElement | null>(null)
  const reducedMotion = useRef(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const loading = analysis.analysis.kind === 'loading'
  const error = analysis.analysis.kind === 'error' ? analysis.analysis : null

  // Scroll-driven settle of the plate (skipped for reduced motion).
  useEffect(() => {
    if (reducedMotion.current) return
    const onScroll = () => {
      const el = parallaxRef.current
      if (!el) return
      const y = Math.min(240, window.scrollY)
      el.style.transform = `translateY(${y * -0.05}px)`
      el.style.opacity = String(Math.max(0.3, 1 - y / 900))
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault()
    if (loading || quota.checking || quota.blocked) return
    analysis.analyze(url, credential, quota.observer())
  }

  // When the session becomes ready while the user is still HERE (analyze just
  // finished, a cached chip or the demo was opened), follow them into the
  // explorer. On mount with an already-loaded session (user returning from the
  // explorer) do nothing — they are leaving, not entering. Object-identity
  // comparison makes this immune to React StrictMode double effect runs.
  const prevAnalysisRef = useRef<AnalysisState | 'unset'>('unset')
  useEffect(() => {
    if (prevAnalysisRef.current === analysis.analysis) return
    const prev = prevAnalysisRef.current
    prevAnalysisRef.current = analysis.analysis
    if (prev !== 'unset' && analysis.analysis.kind === 'ready') {
      const loaded = analysis.analysis.session
      window.location.hash = loaded.comparison == null
        ? '#/demo'
        : `#/compare?${new URLSearchParams({ repo: loaded.comparison.fullName, before: loaded.comparison.beforeRef, after: loaded.comparison.afterRef }).toString()}`
    }
  }, [analysis.analysis])

  const RATE_LIMIT_HINT =
    'Optional. Your own GitHub token raises the public limit from 60 to 5,000 requests/hour. It is held in memory for this session only.'

  return (
    <div className="landing" data-testid="landing">
      <header className="landing-nav">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-lock">
            <span className="brand-name">ChangeScope</span>
            <span className="brand-sub">Source cartography</span>
          </span>
        </div>
        <div className="landing-nav-meta">
          <a className="landing-nav-action tm-link" href="#/history">Time Machine</a>
          <button type="button" className="landing-nav-action" onClick={onExplore} data-testid="landing-nav-demo">
            Open the demo <span aria-hidden>→</span>
          </button>
        </div>
      </header>

      <main className="landing-main">
      <section className="landing-hero">
        <div className="landing-hero-copy">
          <span className="landing-eyebrow" role="status">
            <i aria-hidden />
            Survey No. 01 — local-first, parse-only
          </span>
          <h1>
            Architecture,
            <br />
            <em>
              drawn before you <span className="hero-mark">break it.</span>
            </em>
          </h1>
          <p className="landing-sub">
            ChangeScope surveys local files or a public repository into a directed map of areas, files and imports — then shows the
            parts that may need checking if you change one of them. It works backwards through the arrows, so impact is
            always a candidate, never a promise.
          </p>

          <div className="hero-console">
            <div className="hero-console-bar">
              <span className="console-instrument">Field instrument</span>
              <div className="console-scale">
                <span data-testid="github-quota">{quota.label}</span>
                <button type="button" onClick={quota.check} disabled={loading || quota.checking || quota.blocked}
                  title="Ask GitHub for the current request allowance">Check quota</button>
              </div>
            </div>
            <div className="hero-console-body">
              <form className="landing-url" onSubmit={submitUrl} data-testid="landing-url-form">
                <label className="field-label" htmlFor="repo-url">
                  Repository
                </label>
                <div className="landing-url-row">
                  <input
                    id="repo-url"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="github.com/owner/repository"
                    aria-label="Public GitHub repository URL"
                    aria-describedby={error && error.title!=='Local survey stopped' ? 'landing-url-error' : undefined}
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    disabled={loading}
                    data-testid="landing-url-input"
                  />
                  <button type="submit" disabled={loading || quota.checking || quota.blocked || url.trim().length === 0} data-testid="landing-url-submit">
                    {loading ? 'Surveying…' : 'Survey'}
                  </button>
                </div>
              </form>
              {loading && analysis.analysis.kind === 'loading' && (
                <div className="landing-progress" role="status" data-testid="landing-progress">
                  <span>{progressLabel(analysis.analysis)}</span>
                  {analysis.analysis.total != null && (
                    <div className="landing-progress-bar" aria-hidden>
                      <span
                        style={{
                          width: `${Math.min(100, (analysis.analysis.done / Math.max(1, analysis.analysis.total)) * 100)}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
              {error && (
                <div className="landing-error" role="alert" id="landing-url-error" data-testid="landing-error">
                  <strong>{error.title}</strong>
                  <p>{error.message}</p>
                  {(error.title === 'GitHub rate limit reached' || error.title === 'Not enough GitHub requests') && (
                    <div className="quota-fallback">
                      <p>On GitHub, choose Code → Download ZIP. Open it here without using API requests.</p>
                      <button type="button" onClick={() => zip.current?.click()}>Open local ZIP</button>
                    </div>
                  )}
                </div>
              )}
              {!error && quota.blocked && <p className="landing-url-hint">GitHub requests are paused. Open a local ZIP, a cached survey or use a different token.</p>}
              <LocalInput api={analysis} zip={zip} />
              <div className="landing-advanced">
                <button
                  type="button"
                  className="landing-advanced-toggle"
                  disabled={loading}
                  onClick={() => {
                    quota.switchAccount(advancedOpen ? '' : token)
                    setAdvancedOpen(!advancedOpen)
                  }}
                  aria-expanded={advancedOpen}
                  data-testid="landing-advanced-toggle"
                >
                  <span aria-hidden>{advancedOpen ? '−' : '+'}</span> Advanced — supply a GitHub token
                </button>
                {advancedOpen && (
                  <div className="landing-advanced-body">
                    <input
                      type="password"
                      placeholder="ghp_… (optional)"
                      aria-label="GitHub API token (optional)"
                      value={token}
                      disabled={loading}
                      onChange={(event) => {
                        quota.switchAccount(event.target.value)
                        setToken(event.target.value)
                      }}
                      autoComplete="off"
                      data-testid="landing-token-input"
                    />
                    <p className="landing-url-hint">{RATE_LIMIT_HINT}</p>
                  </div>
                )}
              </div>
              {analysis.recents.length > 0 && (
                <div className="landing-recents" data-testid="landing-recents">
                  <span className="landing-recents-label">On the desk — cached locally, no requests</span>
                  <ul>
                    {analysis.recents.map((recent) => (
                      <li key={recent.key}>
                        <button
                          type="button"
                          className="landing-recent"
                          onClick={() => analysis.loadCached(recent.key)}
                          data-testid={`landing-recent-${recent.identity}`}
                        >
                          <strong>{recent.identity}</strong>
                          <span className="recent-meta">
                            {recent.nodeCount} modules · {recent.revision.slice(0, 8)}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="landing-recent-clear"
                          onClick={() => analysis.clearRecent(recent.key)}
                          aria-label={`Forget ${recent.identity}`}
                          data-testid={`landing-recent-clear-${recent.identity}`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div className="landing-actions-row">
            <button type="button" className="landing-cta ghost" onClick={onExplore} data-testid="explore-demo">
              Explore the demo <span aria-hidden>→</span>
            </button>
            <p className="landing-url-hint">
              Local files stay in your browser. GitHub URLs use the public API. Source code is never executed.
            </p>
          </div>

          <section className="landing-compare" data-testid="landing-compare">
            <h2 className="landing-compare-title">{COMPARE_ENTRY_LANDING}</h2>
            <p className="landing-compare-intro">{COMPARE_INTRO}</p>
            <CompareForm
              busy={loading}
              submitLabel={COMPARE_TITLE}
              onSubmit={(request) => {
                analysis.compare(request, { token: advancedOpen ? token : undefined })
                window.location.hash = `#/compare?${new URLSearchParams({ repo: request.repo, before: request.before, after: request.after }).toString()}`
              }}
            />
            <p className="landing-url-hint">{COMPARE_PROGRESS_NOTE}</p>
          </section>
        </div>

        <figure className="landing-hero-visual" ref={parallaxRef} data-testid="landing-visual">
          <svg viewBox="0 0 440 360" role="img" aria-label="Drafted survey plate of an illustrative module architecture">
            <defs>
              <marker id="plate-arrow" viewBox="0 0 8 8" refX="6.4" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L8 4 L0 8 Z" fill="#1D1A15" />
              </marker>
              <marker id="plate-arrow-signal" viewBox="0 0 8 8" refX="6.4" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L8 4 L0 8 Z" fill="#C8451D" />
              </marker>
            </defs>

            {/* Sheet registration marks (stroked only — an open path with the
                default black fill would render as a solid corner triangle). */}
            <g fill="none" stroke="#1D1A15" strokeOpacity="0.34" strokeWidth="1">
              <path d="M18 34 V18 H34" />
              <path d="M422 34 V18 H406" />
              <path d="M18 326 V342 H34" />
              <path d="M422 326 V342 H406" />
            </g>

            {/* Survey rings + ticks */}
            <circle cx="220" cy="178" r="138" fill="none" stroke="#1D1A15" strokeOpacity="0.24" strokeWidth="1" strokeDasharray="2 6" />
            <circle cx="220" cy="178" r="112" fill="#1F4E79" fillOpacity="0.035" stroke="#1F4E79" strokeOpacity="0.16" strokeWidth="1" />
            <circle cx="220" cy="178" r="74" fill="#C8451D" fillOpacity="0.028" stroke="#C8451D" strokeOpacity="0.14" strokeWidth="1" strokeDasharray="1 5" />
            <g stroke="#1D1A15" strokeOpacity="0.3" strokeWidth="1">
              {Array.from({ length: 48 }, (_, i) => {
                const angle = (i / 48) * Math.PI * 2
                const long = i % 4 === 0
                const inner = 138
                const outer = 138 + (long ? 9 : 5)
                return (
                  <line
                    key={i}
                    x1={220 + Math.cos(angle) * inner}
                    y1={178 + Math.sin(angle) * inner}
                    x2={220 + Math.cos(angle) * outer}
                    y2={178 + Math.sin(angle) * outer}
                  />
                )
              })}
            </g>
            <circle
              className="illu-sweep"
              cx="220"
              cy="178"
              r="138"
              fill="none"
              stroke="#C8451D"
              strokeOpacity="0.5"
              strokeWidth="1"
              strokeDasharray="30 838"
              strokeLinecap="round"
            />

            {/* Dimension line */}
            <g stroke="#1D1A15" strokeOpacity="0.4" strokeWidth="1">
              <line x1="52" y1="78" x2="52" y2="282" />
              <line x1="46" y1="78" x2="58" y2="78" />
              <line x1="46" y1="282" x2="58" y2="282" />
            </g>
            <text transform="rotate(-90 40 180)" x="40" y="180" textAnchor="middle" className="illu-dim">
              28 MODULES · 41 IMPORTS
            </text>

            {/* Imports. Arrowheads make direction explicit, as in the product. */}
            {EDGES.map(([from, to]) => {
              const a = NODES.find((n) => n.id === from)!
              const b = NODES.find((n) => n.id === to)!
              const signal = from === 'core' || to === 'core'
              return (
                <line
                  key={`${from}-${to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={signal ? 'illu-edge illu-edge-strong' : 'illu-edge'}
                  stroke={signal ? '#C8451D' : '#1D1A15'}
                  strokeOpacity={signal ? 0.65 : 0.32}
                  strokeWidth={signal ? 1.5 : 1}
                  markerEnd={`url(#${signal ? 'plate-arrow-signal' : 'plate-arrow'})`}
                />
              )
            })}

            {/* A bead travels each highlighted import, tail to head: the plate
                is a live instrument, not a still diagram. Decorative only. */}
            <g aria-hidden>
              {EDGES.map(([from, to], i) => {
                if (from !== 'core' && to !== 'core') return null
                const a = NODES.find((n) => n.id === from)!
                const b = NODES.find((n) => n.id === to)!
                return (
                  <circle key={`bead-${from}-${to}`} className="illu-bead" r="1.9" fill="#C8451D" fillOpacity="0.9">
                    <animateMotion
                      dur={`${3.8 + (i % 3) * 0.55}s`}
                      begin={`${(i % 4) * 0.75}s`}
                      repeatCount="indefinite"
                      path={`M${a.x} ${a.y} L${b.x} ${b.y}`}
                    />
                  </circle>
                )
              })}
            </g>

            {NODES.map((node, i) => (
              <g key={node.id} className="illu-node" style={{ animationDelay: `${i * 0.18}s` }}>
                {node.selected && (
                  <>
                    <circle cx={node.x} cy={node.y} r={node.r + 7} fill="none" stroke="#C8451D" strokeOpacity="0.85" strokeWidth="1.3" />
                    <circle
                      className="illu-orbit"
                      cx={node.x}
                      cy={node.y}
                      r={node.r + 15}
                      fill="none"
                      stroke="#C8451D"
                      strokeOpacity="0.3"
                      strokeWidth="1"
                      strokeDasharray="2 5"
                      style={{ transformOrigin: `${node.x}px ${node.y}px` }}
                    />
                    <g stroke="#C8451D" strokeOpacity="0.55" strokeWidth="1">
                      <line x1={node.x - node.r - 22} y1={node.y} x2={node.x - node.r - 7} y2={node.y} />
                      <line x1={node.x + node.r + 7} y1={node.y} x2={node.x + node.r + 22} y2={node.y} />
                    </g>
                  </>
                )}
                <circle cx={node.x} cy={node.y} r={node.r} fill={node.color} stroke="#F4EFE4" strokeWidth="2" />
                <text
                  x={node.x}
                  y={node.y - node.r - 10}
                  textAnchor="middle"
                  className={node.selected ? 'illu-label illu-label-signal' : 'illu-label'}
                >
                  {node.label}
                </text>
              </g>
            ))}

            <path d="M212 232 V302" stroke="#C8451D" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="2 3" />
            <text x="212" y="322" textAnchor="middle" className="illu-callout">
              CHANGE CANDIDATE
            </text>

            <text x="24" y="30" className="illu-plate-id">
              FIG. 1
            </text>
            <text x="416" y="30" textAnchor="end" className="illu-plate-id">
              SURVEY PLATE
            </text>
            <text x="24" y="354" className="illu-plate-meta">
              ILLUSTRATIVE ARCHITECTURE — NOT A REAL REPOSITORY
            </text>
            <text x="416" y="354" textAnchor="end" className="illu-plate-meta">
              SCALE — NOT TO SCALE
            </text>
          </svg>
          <figcaption className="illu-caption">
            A repository as ground. Areas hold files; arrows run from importer to imported.
          </figcaption>
        </figure>
      </section>

      <div className="landing-ticker" aria-hidden>
        <div className="ticker-track">
          {[0, 1].map((pass) => (
            <span key={pass} className="ticker-run">
              {TICKER.map((item) => (
                <span key={item} className="ticker-item">
                  {item}
                  <i>✳</i>
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>

      <section className="landing-trust" aria-label="Why ChangeScope is trustworthy">
        {TRUST.map((item) => (
          <article className="trust-item" key={item.title}>
            <span className="trust-glyph" aria-hidden>
              {item.index}
            </span>
            <span className="trust-copy">
              <strong>{item.title}</strong>
              {item.body}
            </span>
          </article>
        ))}
      </section>

      <section className="landing-steps" aria-label="How ChangeScope works">
        <header className="landing-section-head">
          <span className="landing-section-kicker">Method</span>
          <h2>Four passes over the same map.</h2>
        </header>
        {STEPS.map((step, i) => (
          <article className="landing-step" key={step.title}>
            <span className="step-index" aria-hidden>
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3>{step.title}</h3>
            <p>{step.friendly}</p>
            <p className="step-technical">{step.technical}</p>
          </article>
        ))}
      </section>

      <section className="landing-final">
        <div className="landing-final-card">
          <div className="landing-final-copy">
            <span className="landing-section-kicker">Plate 00 — ready to read</span>
            <h2>See your architecture as ground, not a list of files.</h2>
            <p>
              Prefer to look first? The demo is a clearly-labelled synthetic repository — 28 modules, 41 imports, one
              deliberate cycle — carrying the complete navigation and impact experience. No GitHub account, no requests.
            </p>
            <div className="landing-final-actions">
              <button type="button" className="landing-cta" onClick={onExplore} data-testid="explore-demo-final">
                Explore the demo <span aria-hidden>→</span>
              </button>
              <span className="landing-url-hint">Synthetic fixture · not a real repository</span>
            </div>
          </div>

          <aside className="landing-final-key" aria-label="How to read the map">
            <span className="final-key-title">Reading the plate</span>
            <ul className="final-key-list">
              <li className="final-key-row">
                <span className="final-key-glyph key-file" aria-hidden />
                <span>
                  <span className="final-key-term">File</span>
                  <span className="final-key-desc">One parsed module.</span>
                </span>
              </li>
              <li className="final-key-row">
                <span className="final-key-glyph key-area" aria-hidden />
                <span>
                  <span className="final-key-term">Area</span>
                  <span className="final-key-desc">A folder, drawn as a hub.</span>
                </span>
              </li>
              <li className="final-key-row">
                <span className="final-key-glyph key-import" aria-hidden />
                <span>
                  <span className="final-key-term">Import</span>
                  <span className="final-key-desc">A → B means A imports B.</span>
                </span>
              </li>
              <li className="final-key-row">
                <span className="final-key-glyph key-impact" aria-hidden />
                <span>
                  <span className="final-key-term">Candidate</span>
                  <span className="final-key-desc">May need checking — never a guarantee.</span>
                </span>
              </li>
            </ul>
            <p className="final-key-note">
              Dot size encodes connection count only. It is not a rating for quality or importance.
            </p>
          </aside>
        </div>
      </section>
      </main>

      <footer className="landing-footer">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-lock">
            <span className="brand-name">ChangeScope</span>
            <span className="brand-sub">Source cartography</span>
          </span>
        </div>
        <span className="landing-footer-note">
          Static analysis of JS/TS and Python import graphs · parse-only and intentionally bounded · your source
          stays in your browser
        </span>
        <span className="landing-footer-meta">PLATE 00 · REV. 0.1</span>
      </footer>
    </div>
  )
}

const NODES = [
  { id: 'web', label: 'apps/web', x: 138, y: 116, r: 12, color: '#2F5F86' },
  { id: 'api', label: 'services/api', x: 300, y: 128, r: 10, color: '#3F6B46' },
  { id: 'core', label: 'packages/core', x: 212, y: 196, r: 15, color: '#C8451D', selected: true },
  { id: 'shared', label: 'packages/shared', x: 338, y: 218, r: 11, color: '#9A6A12' },
  { id: 'data', label: 'packages/data', x: 144, y: 262, r: 11, color: '#2F5F86' },
  { id: 'tools', label: 'tools', x: 296, y: 286, r: 8, color: '#7A7162' },
]

const EDGES: Array<[string, string]> = [
  ['web', 'core'],
  ['web', 'shared'],
  ['api', 'shared'],
  ['core', 'shared'],
  ['data', 'core'],
  ['api', 'data'],
  ['tools', 'data'],
]
