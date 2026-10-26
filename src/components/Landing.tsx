/**
 * Landing page — "Mission Control Atlas": one continuous scene from aurora
 * sky to the import console.
 * - URL form triggers bounded GitHub ingestion with visible progress.
 * - Errors surface exactly what went wrong (rate limits, private repos,
 *   oversized trees) — no silent downgrades.
 * - Recent analyses (cached graphs) can be reopened offline and cost no
 *   rate limits.
 * - The synthetic demo stays available and clearly labeled.
 */

import { useEffect, useRef, useState } from 'react'
import { TERMS } from '../graph/plainLanguage'
import type { AnalysisApi, AnalysisState } from '../state/analysis'

interface LandingProps {
  onExplore: () => void
  analysis: AnalysisApi
}

const STEPS = [
  {
    title: 'Import a repository',
    friendly: 'Paste a public GitHub URL — the exact revision is pinned before anything else happens.',
    technical: 'Bounded fetch: tree + source blobs only, vendored code skipped.',
  },
  {
    title: 'Explore the architecture',
    friendly: 'See the major areas of the codebase and travel into the parts that interest you.',
    technical: 'Directory-clustered module graph with semantic zoom.',
  },
  {
    title: 'Follow dependency paths',
    friendly: 'Trace what uses what — direction is always explicit and inspectable.',
    technical: 'Directed import edges with per-edge file/line evidence.',
  },
  {
    title: 'Rehearse a change',
    friendly: 'Select a file and see which parts may need checking before you change it.',
    technical: 'Reverse-reachable dependents (candidates, not certainty).',
  },
]

const TRUST = [
  {
    glyph: '◈',
    title: 'Local-first by construction',
    body: 'Analysis runs in this browser. Source is parsed, never executed, and never uploaded.',
  },
  {
    glyph: '⌁',
    title: 'Honest about limits',
    body: 'Rate limits, skipped vendored code and size caps are reported exactly as they happened.',
  },
  {
    glyph: '⌘',
    title: 'Cached for revisits',
    body: 'Parsed graphs are stored locally — reopening them costs nothing and works offline.',
  },
]

function progressLabel(state: Extract<AnalysisState, { kind: 'loading' }>): string {
  const ratio = state.total ? Math.round((state.done / Math.max(1, state.total)) * 100) : null
  return ratio != null ? `${state.message} (${state.done}/${state.total})` : state.message
}

export function Landing({ onExplore, analysis }: LandingProps) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const parallaxRef = useRef<HTMLDivElement | null>(null)
  const reducedMotion = useRef(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const loading = analysis.analysis.kind === 'loading'
  const error = analysis.analysis.kind === 'error' ? analysis.analysis : null

  // Subtle scroll-driven parallax on the illustration (skipped for reduced motion).
  useEffect(() => {
    if (reducedMotion.current) return
    const onScroll = () => {
      const el = parallaxRef.current
      if (!el) return
      const y = Math.min(240, window.scrollY)
      el.style.transform = `translateY(${y * -0.08}px)`
      el.style.opacity = String(Math.max(0.25, 1 - y / 700))
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault()
    if (loading) return
    analysis.analyze(url, advancedOpen ? token : undefined)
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
      window.location.hash = '#/demo'
    }
  }, [analysis.analysis])

  const RATE_LIMIT_HINT = 'Optional: your own GitHub token raises the public rate limit from 60 to 5,000 requests/hour. It stays in your browser only.'

  return (
    <div className="landing" data-testid="landing">
      <header className="landing-nav">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-name">ChangeScope</span>
        </div>
        <button type="button" className="landing-nav-action" onClick={onExplore} data-testid="landing-nav-demo">
          Open demo
        </button>
      </header>

      <section className="landing-hero">
        <div className="landing-hero-copy">
          <span className="landing-eyebrow" role="status">
            Local-first · nothing leaves your machine
          </span>
          <h1>
            Understand the architecture
            <br />
            <em>before you change the code.</em>
          </h1>
          <p className="landing-sub">
            Explore real dependency graphs, navigate interconnected modules, and preview{' '}
            {TERMS.impact.friendly} — clearly labeled as potential, never certainty.
          </p>

          <div className="hero-console">
            <div className="hero-console-bar" aria-hidden>
              <span className="console-dots">
                <i />
                <i />
                <i />
              </span>
              Import console
            </div>
            <div className="hero-console-body">
              <form className="landing-url" onSubmit={submitUrl} data-testid="landing-url-form">
                <input
                  type="url"
                  placeholder="github.com/owner/repository"
                  aria-label="Public GitHub repository URL"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  disabled={loading}
                  data-testid="landing-url-input"
                />
                <button type="submit" disabled={loading || url.trim().length === 0} data-testid="landing-url-submit">
                  {loading ? 'Analyzing…' : 'Analyze'}
                </button>
              </form>
              {loading && analysis.analysis.kind === 'loading' && (
                <div className="landing-progress" role="status" data-testid="landing-progress">
                  <span>{progressLabel(analysis.analysis)}</span>
                  {analysis.analysis.total != null && (
                    <div className="landing-progress-bar" aria-hidden>
                      <span style={{ width: `${Math.min(100, (analysis.analysis.done / Math.max(1, analysis.analysis.total)) * 100)}%` }} />
                    </div>
                  )}
                </div>
              )}
              {error && (
                <div className="landing-error" role="alert" data-testid="landing-error">
                  <strong>{error.title}</strong>
                  <p>{error.message}</p>
                </div>
              )}
              <div className="landing-advanced">
                <button
                  type="button"
                  className="landing-advanced-toggle"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  aria-expanded={advancedOpen}
                  data-testid="landing-advanced-toggle"
                >
                  {advancedOpen ? '▾' : '▸'} Advanced — GitHub token
                </button>
                {advancedOpen && (
                  <div>
                    <input
                      type="password"
                      placeholder="ghp_… (optional)"
                      aria-label="GitHub API token (optional)"
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                      autoComplete="off"
                      data-testid="landing-token-input"
                    />
                    <p className="landing-url-hint">{RATE_LIMIT_HINT}</p>
                  </div>
                )}
              </div>
              {analysis.recents.length > 0 && (
                <div className="landing-recents" data-testid="landing-recents">
                  <span className="landing-recents-label">Recent analyses (cached locally):</span>
                  <ul>
                    {analysis.recents.map((recent) => (
                      <li key={recent.key}>
                        <button type="button" className="landing-recent" onClick={() => analysis.loadCached(recent.key)} data-testid={`landing-recent-${recent.identity}`}>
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
              Explore the demo (no account needed)
            </button>
            <p className="landing-url-hint">
              Against the public GitHub API. Parsed graphs are cached for offline revisits.
            </p>
          </div>
        </div>

        <div className="landing-hero-visual" ref={parallaxRef} data-testid="landing-visual">
          <svg viewBox="0 0 320 260" role="img" aria-label="Illustrative module architecture graph">
            <defs>
              <radialGradient id="illu-region" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#4fd4ff" stopOpacity="0.14" />
                <stop offset="78%" stopColor="#4fd4ff" stopOpacity="0.05" />
                <stop offset="100%" stopColor="#4fd4ff" stopOpacity="0" />
              </radialGradient>
            </defs>
            <ellipse
              cx={148}
              cy={122}
              rx={74}
              ry={62}
              fill="url(#illu-region)"
              stroke="#4fd4ff"
              strokeOpacity="0.42"
              strokeWidth="1"
              className="illu-region"
            />
            <ellipse cx={148} cy={122} rx={81} ry={69} fill="none" stroke="#4fd4ff" strokeOpacity="0.25" strokeWidth="1" strokeDasharray="2 6" className="illu-region" />
            {[
              ['web', 'core'],
              ['web', 'shared'],
              ['api', 'shared'],
              ['core', 'shared'],
              ['data', 'core'],
              ['api', 'data'],
              ['tools', 'data'],
            ].map(([from, to]) => {
              const a = NODES.find((n) => n.id === from)!
              const b = NODES.find((n) => n.id === to)!
              const highlighted = a.id === 'core' || b.id === 'core'
              return (
                <line
                  key={`${from}-${to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={highlighted ? 'illu-edge illu-edge-strong' : 'illu-edge'}
                  stroke={highlighted ? '#4fd4ff' : '#33465f'}
                  strokeWidth={highlighted ? 1.6 : 1.1}
                />
              )
            })}
            {NODES.map((node, i) => (
              <g key={node.id} className="illu-node" style={{ animationDelay: `${i * 0.28}s` }}>
                {node.selected && (
                  <>
                    <circle cx={node.x} cy={node.y} r={node.r + 5} fill="none" stroke={node.color} strokeOpacity="0.85" strokeWidth="1.4" />
                    <circle cx={node.x} cy={node.y} r={node.r + 10} fill="none" stroke={node.color} strokeOpacity="0.25" strokeWidth="1" />
                  </>
                )}
                <circle cx={node.x} cy={node.y} r={node.r} fill={node.color} opacity={0.92} />
                <text x={node.x} y={node.y - node.r - 8} textAnchor="middle" className="illu-label">
                  {node.label}
                </text>
              </g>
            ))}
          </svg>
          <p className="illu-caption">Illustrative view — real graphs are fully interactive.</p>
        </div>
      </section>

      <section className="landing-trust" aria-label="Why ChangeScope is trustworthy">
        {TRUST.map((item) => (
          <article className="trust-item" key={item.title}>
            <span className="trust-glyph" aria-hidden>
              {item.glyph}
            </span>
            <span>
              <strong>{item.title}</strong>
              {item.body}
            </span>
          </article>
        ))}
      </section>

      <section className="landing-steps" aria-label="How ChangeScope works">
        {STEPS.map((step, i) => (
          <article className="landing-step" key={step.title}>
            <span className="step-index">{i + 1}</span>
            <h2>{step.title}</h2>
            <p>{step.friendly}</p>
            <p className="step-technical">{step.technical}</p>
          </article>
        ))}
      </section>

      <section className="landing-final">
        <div className="landing-final-card">
          <h2>See your architecture as a place, not a list of files.</h2>
          <p>
            Prefer to look first? The demo runs on a clearly-labeled synthetic repository — 28 modules, 41 imports,
            one deliberate cycle — with the complete navigation and impact experience, no GitHub needed.
          </p>
          <button type="button" className="landing-cta" onClick={onExplore} data-testid="explore-demo-final">
            Explore Demo
          </button>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-name">ChangeScope</span>
        </div>
        <span>Static analysis of JS/TS import graphs · parse-only, intentionally bounded · your data stays local</span>
      </footer>
    </div>
  )
}

const NODES = [
  { id: 'web', label: 'web', x: 74, y: 92, r: 11, color: '#5fd0f5' },
  { id: 'api', label: 'api', x: 200, y: 48, r: 9, color: '#4ade9d' },
  { id: 'core', label: 'core', x: 150, y: 130, r: 13, color: '#9c92ff', selected: true },
  { id: 'shared', label: 'shared', x: 262, y: 124, r: 10, color: '#e6bd72' },
  { id: 'data', label: 'data', x: 90, y: 192, r: 10, color: '#54c9e8' },
  { id: 'tools', label: 'tools', x: 228, y: 204, r: 7, color: '#8fa7bd' },
]
