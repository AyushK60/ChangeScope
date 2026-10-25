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

/** Illustrative graph geometry — decorative, not the demo fixture. */
const ILLUSTRATION_NODES = [
  { id: 'web', label: 'web', x: 78, y: 96, r: 13, color: '#5fa8dd', float: 7 },
  { id: 'api', label: 'api', x: 196, y: 52, r: 11, color: '#5fce9b', float: 9 },
  { id: 'core', label: 'core', x: 148, y: 132, r: 15, color: '#a78bfa', float: 6 },
  { id: 'shared', label: 'shared', x: 258, y: 128, r: 12, color: '#e3c06a', float: 8 },
  { id: 'data', label: 'data', x: 92, y: 190, r: 12, color: '#e2836b', float: 7 },
  { id: 'tools', label: 'tools', x: 226, y: 202, r: 8, color: '#8fa7bd', float: 10 },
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
            {ILLUSTRATION_EDGES.map(([from, to]) => {
              const a = ILLUSTRATION_NODES.find((n) => n.id === from)
              const b = ILLUSTRATION_NODES.find((n) => n.id === to)
              if (!a || !b) return null
              return (
                <line
                  key={`${from}-${to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className="illu-edge"
                  stroke="#3a4f68"
                  strokeWidth={1.4}
                />
              )
            })}
            {ILLUSTRATION_NODES.map((node, i) => (
              <g key={node.id} className="illu-node" style={{ animationDelay: `${i * 0.35}s` }}>
                <circle cx={node.x} cy={node.y} r={node.r} fill={node.color} opacity={0.92} />
                <text x={node.x} y={node.y - node.r - 6} textAnchor="middle" className="illu-label">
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
