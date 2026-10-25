/**
 * Landing page: product hero, illustrated architecture graph (synthetic,
 * illustrative — visually separate from the verified demo graph), a four-step
 * walkthrough, and a final call to action. Scroll-driven motion is subtle and
 * disabled under prefers-reduced-motion.
 *
 * The GitHub URL input is part of the intended design but repository ingestion
 * does not exist yet (M2): submitting never fakes an analysis — it explains
 * honestly and points to the demo.
 */

import { useEffect, useRef, useState } from 'react'
import { TERMS } from '../graph/plainLanguage'

interface LandingProps {
  onExplore: () => void
}

const STEPS = [
  {
    title: 'Import a repository',
    friendly: 'Point ChangeScope at a public repository.',
    technical: 'Public GitHub URL, pinned revision (M2).',
  },
  {
    title: 'Explore the architecture',
    friendly: 'See the major areas and travel into the parts that interest you.',
    technical: 'Directory-grouped module graph, semantic zoom.',
  },
  {
    title: 'Follow dependency paths',
    friendly: 'Trace what uses what — with the direction always clear.',
    technical: 'Directed import edges and bounded path enumeration.',
  },
  {
    title: 'Rehearse a change',
    friendly: 'See which parts may need checking before you change code.',
    technical: 'Reverse-reachable dependents (candidates, not certainty).',
  },
]

/** Illustrative graph geometry — decorative, not the demo fixture.
 *  Composed like the explorer: a constellation with one highlighted group
 *  region (graticule ring), a selected node with the double-ring treatment,
 *  and calm directional edges. */
const ILLUSTRATION_NODES = [
  { id: 'web', label: 'web', x: 74, y: 92, r: 11, color: '#54b6e6', float: 7 },
  { id: 'api', label: 'api', x: 200, y: 48, r: 9, color: '#66d687', float: 9 },
  { id: 'core', label: 'core', x: 150, y: 130, r: 13, color: '#a766d6', float: 6, selected: true },
  { id: 'shared', label: 'shared', x: 262, y: 124, r: 10, color: '#d6c866', float: 8 },
  { id: 'data', label: 'data', x: 90, y: 192, r: 10, color: '#66c4d6', float: 7 },
  { id: 'tools', label: 'tools', x: 228, y: 204, r: 7, color: '#8fa7bd', float: 10 },
]
const ILLUSTRATION_EDGES: Array<[string, string]> = [
  ['web', 'core'],
  ['web', 'shared'],
  ['api', 'shared'],
  ['core', 'shared'],
  ['data', 'core'],
  ['api', 'data'],
  ['tools', 'data'],
]
/** Region ring around the highlighted cluster (decorative graticule). */
const ILLUSTRATION_REGION = { cx: 148, cy: 122, rx: 74, ry: 62 }

export function Landing({ onExplore }: LandingProps) {
  const [url, setUrl] = useState('')
  const [urlNotice, setUrlNotice] = useState<string | null>(null)
  const parallaxRef = useRef<HTMLDivElement | null>(null)
  const reducedMotion = useRef(window.matchMedia('(prefers-reduced-motion: reduce)').matches)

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
    setUrlNotice(
      url.trim().length > 0
        ? 'Live repository analysis is coming in M2 — nothing was downloaded or analyzed. The demo uses a synthetic fixture you can explore right now.'
        : 'Paste a public GitHub repository URL here once M2 lands. For now, the synthetic demo shows the full experience.',
    )
  }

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
          <span className="chip chip-synthetic">SYNTHETIC DEMO INSIDE</span>
          <h1>
            Understand the architecture
            <br />
            before you change the code.
          </h1>
          <p className="landing-sub">
            Explore code dependencies, navigate interconnected modules, and preview the potential
            impact of changes — {TERMS.impact.friendly}, clearly labeled as potential.
          </p>
          <div className="landing-actions">
            <button type="button" className="landing-cta" onClick={onExplore} data-testid="explore-demo">
              Explore Demo
            </button>
            <form className="landing-url" onSubmit={submitUrl} data-testid="landing-url-form">
              <input
                type="url"
                placeholder="https://github.com/owner/repository"
                aria-label="Public GitHub repository URL"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <button type="submit">Analyze</button>
            </form>
          </div>
          {urlNotice && (
            <p className="landing-url-notice" role="status" data-testid="landing-url-notice">
              {urlNotice}
            </p>
          )}
          <p className="landing-url-hint">Repository import arrives with M2 — analysis runs locally, no code leaves your machine.</p>
        </div>

        <div className="landing-hero-visual" ref={parallaxRef} data-testid="landing-visual">
          <svg viewBox="0 0 320 260" role="img" aria-label="Illustrative module architecture graph">
            <defs>
              <radialGradient id="illu-region" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#a766d6" stopOpacity="0.10" />
                <stop offset="78%" stopColor="#a766d6" stopOpacity="0.05" />
                <stop offset="100%" stopColor="#a766d6" stopOpacity="0" />
              </radialGradient>
            </defs>
            {/* Group containment region — echoes the explorer's graticule enclosure */}
            <ellipse
              cx={ILLUSTRATION_REGION.cx}
              cy={ILLUSTRATION_REGION.cy}
              rx={ILLUSTRATION_REGION.rx}
              ry={ILLUSTRATION_REGION.ry}
              fill="url(#illu-region)"
              stroke="#a766d6"
              strokeOpacity="0.35"
              strokeWidth="1"
              className="illu-region"
            />
            <ellipse
              cx={ILLUSTRATION_REGION.cx}
              cy={ILLUSTRATION_REGION.cy}
              rx={ILLUSTRATION_REGION.rx + 7}
              ry={ILLUSTRATION_REGION.ry + 7}
              fill="none"
              stroke="#a766d6"
              strokeOpacity="0.22"
              strokeWidth="1"
              strokeDasharray="2 6"
              className="illu-region"
            />
            {ILLUSTRATION_EDGES.map(([from, to]) => {
              const a = ILLUSTRATION_NODES.find((n) => n.id === from)
              const b = ILLUSTRATION_NODES.find((n) => n.id === to)
              if (!a || !b) return null
              const highlighted = a.id === 'core' || b.id === 'core'
              return (
                <line
                  key={`${from}-${to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={highlighted ? 'illu-edge illu-edge-strong' : 'illu-edge'}
                  stroke={highlighted ? '#a766d6' : '#3a4f68'}
                  strokeWidth={highlighted ? 1.6 : 1.1}
                />
              )
            })}
            {ILLUSTRATION_NODES.map((node, i) => (
              <g key={node.id} className="illu-node" style={{ animationDelay: `${i * 0.35}s` }}>
                {node.selected && (
                  <>
                    <circle cx={node.x} cy={node.y} r={node.r + 5} fill="none" stroke={node.color} strokeOpacity="0.8" strokeWidth="1.4" />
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
          <p className="illu-caption">Illustrative view — the real demo graph is fully interactive.</p>
        </div>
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
        <h2>See your architecture as a place, not a list of files.</h2>
        <p>
          The demo runs entirely on a synthetic fixture — {SYNTHETIC_NOTE} — with the complete
          navigation, dependency direction and impact experience.
        </p>
        <button type="button" className="landing-cta" onClick={onExplore} data-testid="explore-demo-final">
          Explore Demo
        </button>
      </section>
    </div>
  )
}

const SYNTHETIC_NOTE = '28 parts, 41 connections, one deliberate loop'
