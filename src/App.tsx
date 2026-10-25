/**
 * App shell — graph-first workspace:
 *   hero (the graph, ~full viewport height, with floating legend + contextual
 *   card overlays) then a collapsible details section below the fold.
 * All numbers shown anywhere are computed from the fixture via src/graph.
 */

import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { buildGraphIndex, validateRepositoryGraph } from './graph/graphUtils'
import { SYNTHETIC_GRAPH } from './fixtures/syntheticRepo'
import { buildUniverse, presentUniverse } from './graph/universe'
import { buildGroupColorMap, colorOf } from './graph/groupColors'
import { buildLegendModel } from './graph/legend'
import type { LegendHighlight } from './graph/legend'
import { goBack, navigate, resetNavigation } from './state/navigation'
import type { NavigationState, View } from './state/navigation'
import { GraphView } from './components/GraphView'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Breadcrumbs } from './components/Breadcrumbs'
import { SearchBox } from './components/SearchBox'
import { FloatingLegend } from './components/FloatingLegend'
import { ContextCard } from './components/ContextCard'
import { DetailsPanel } from './components/DetailsPanel'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export default function App() {
  const reducedMotion = useReducedMotion()
  const [nav, dispatchNav] = useReducer(
    (state: NavigationState, action: { type: 'navigate'; view: View } | { type: 'back' } | { type: 'reset' }) => {
      if (action.type === 'navigate') return navigate(state, action.view)
      if (action.type === 'back') return goBack(state)
      return resetNavigation()
    },
    { current: { kind: 'overview' } as View, history: [] },
  )
  const [hops, setHops] = useState<1 | 2>(1)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [technical, setTechnical] = useState(false)
  const [highlight, setHighlight] = useState<LegendHighlight>(null)
  const mainRef = useRef<HTMLElement | null>(null)
  const detailsRef = useRef<HTMLDivElement | null>(null)

  const index = useMemo(() => buildGraphIndex(SYNTHETIC_GRAPH), [])
  const validationErrors = useMemo(() => validateRepositoryGraph(SYNTHETIC_GRAPH), [])
  const groupColors = useMemo(() => buildGroupColorMap(SYNTHETIC_GRAPH.groups.map((g) => g.id)), [])
  const groupColorOf = (id: string) => colorOf(groupColors, id)
  const universe = useMemo(() => buildUniverse(SYNTHETIC_GRAPH, index), [index])
  const view = nav.current
  const presentation = useMemo(() => presentUniverse(view, hops, universe, index), [view, hops, universe, index])
  const legend = useMemo(
    () => buildLegendModel(SYNTHETIC_GRAPH, { edges: [...presentation.edges.values()] }, groupColors),
    [presentation, groupColors],
  )

  const openModule = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'focus', moduleId: id } })
  const openGroup = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'group', groupId: id } })

  // Navigating returns the viewer to the hero graph.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [view, reducedMotion])

  const openDetails = () => {
    setDetailsOpen(true)
    window.setTimeout(() => {
      detailsRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    }, 30)
  }

  // Escape navigates back unless focus is in an input (search handles its own Escape).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (event.key === 'Escape') dispatchNav({ type: 'back' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Dev-only legend regression harness (?selftest=1 in a DEV build).
  useEffect(() => {
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('selftest')) {
      void import('./dev/legendSelfTest').then((m) => m.mountLegendSelfTest())
    }
  }, [])

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <button
            type="button"
            className="brand-home"
            onClick={() => {
              window.location.hash = '#/'
            }}
            aria-label="Back to the landing page"
            data-testid="back-to-landing"
          >
            <span className="brand-mark" aria-hidden>
              ◈
            </span>
            <span className="brand-name">ChangeScope</span>
          </button>
          <span className="chip chip-synthetic" data-testid="synthetic-demo-badge">
            SYNTHETIC DEMO
          </span>
        </div>
        <SearchBox graph={SYNTHETIC_GRAPH} onSelect={openModule} />
      </header>

      <div className="nav-strip">
        <Breadcrumbs
          repoIdentity={SYNTHETIC_GRAPH.repository.identity}
          view={view}
          index={index}
          canGoBack={nav.history.length > 0}
          onNavigate={(next) => dispatchNav({ type: 'navigate', view: next })}
          onBack={() => dispatchNav({ type: 'back' })}
        />
        <div className="nav-actions">
          {view.kind === 'focus' && (
            <div className="hop-toggle" role="group" aria-label="Neighborhood depth" data-testid="hop-toggle">
              <button
                type="button"
                className={hops === 1 ? 'active' : ''}
                onClick={() => setHops(1)}
                aria-pressed={hops === 1}
                data-testid="hop-1"
              >
                1-hop
              </button>
              <button
                type="button"
                className={hops === 2 ? 'active' : ''}
                onClick={() => setHops(2)}
                aria-pressed={hops === 2}
                data-testid="hop-2"
              >
                2-hop
              </button>
            </div>
          )}
          <button type="button" className="ghost-button" onClick={() => dispatchNav({ type: 'reset' })} data-testid="reset-view">
            Overview
          </button>
        </div>
      </div>

      {validationErrors.length > 0 && (
        <div className="validation-banner" role="alert">
          Fixture contract violations: {validationErrors.slice(0, 3).join(' | ')}
        </div>
      )}

      <main className="main-scroll" ref={mainRef} data-testid="main-scroll">
        <section className="graph-hero" data-testid="graph-hero">
          <ErrorBoundary label="graph explorer" onReset={() => dispatchNav({ type: 'reset' })}>
            <GraphView
              graph={SYNTHETIC_GRAPH}
              index={index}
              groupColorMap={groupColors}
              view={view}
              hops={hops}
              highlight={highlight}
              reducedMotion={reducedMotion}
              onNodeClick={handleNodeClick}
              onBack={() => dispatchNav({ type: 'back' })}
            />
          </ErrorBoundary>
          <FloatingLegend legend={legend} highlight={highlight} onHighlightChange={setHighlight} />
          <ContextCard graph={SYNTHETIC_GRAPH} index={index} view={view} onOpenDetails={openDetails} />
        </section>

        <DetailsPanel
          graph={SYNTHETIC_GRAPH}
          index={index}
          view={view}
          groupColorOf={groupColorOf}
          open={detailsOpen}
          onToggleOpen={() => setDetailsOpen((open) => !open)}
          technical={technical}
          onToggleTechnical={() => setTechnical((t) => !t)}
          onOpenModule={openModule}
          onOpenGroup={openGroup}
        />
        <div ref={detailsRef} aria-hidden="true" />
      </main>

      <footer className="status-strip">
        <span className="fineprint">
          Click a colored area to explore · click a part to focus · Esc goes back · “/” searches · details and
          statistics live below the graph. Sizes encode connection counts only.
        </span>
      </footer>
    </div>
  )

  function handleNodeClick(id: string) {
    if (view.kind === 'overview') {
      openGroup(id)
      return
    }
    if (view.kind === 'group' && index.groupById.has(id)) {
      openGroup(id)
      return
    }
    openModule(id)
  }
}
