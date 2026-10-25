/**
 * App shell: semantic navigation state -> view model -> GraphView + panels.
 * All numbers shown anywhere are computed from the fixture via src/graph.
 */

import { useEffect, useMemo, useReducer, useState } from 'react'
import { buildGraphIndex, validateRepositoryGraph } from './graph/graphUtils'
import { SYNTHETIC_GRAPH } from './fixtures/syntheticRepo'
import { repositoryMetrics } from './graph/metrics'
import { buildFocusModel, buildGroupModel, buildOverviewModel } from './graph/viewModel'
import type { ViewModel } from './graph/viewModel'
import { goBack, navigate, resetNavigation } from './state/navigation'
import type { NavigationState, View } from './state/navigation'
import { GraphView } from './components/GraphView'
import { Breadcrumbs } from './components/Breadcrumbs'
import { SearchBox } from './components/SearchBox'
import { Inspector } from './components/Inspector'
import { Legend } from './components/Legend'
import { MetricsBar } from './components/MetricsBar'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

function viewModelFor(state: NavigationState, hops: 1 | 2, index: ReturnType<typeof buildGraphIndex>): ViewModel {
  const view = state.current
  if (view.kind === 'overview') return buildOverviewModel(SYNTHETIC_GRAPH, index)
  if (view.kind === 'group') return buildGroupModel(SYNTHETIC_GRAPH, index, view.groupId)
  return buildFocusModel(SYNTHETIC_GRAPH, index, view.moduleId, hops)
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
  // Desktop shows the inspector by default; narrow screens start collapsed so
  // the graph keeps a usable height (the drawer is one tap away).
  const [inspectorOpen, setInspectorOpen] = useState(
    () => window.matchMedia('(min-width: 901px)').matches,
  )

  const index = useMemo(() => buildGraphIndex(SYNTHETIC_GRAPH), [])
  const validationErrors = useMemo(() => validateRepositoryGraph(SYNTHETIC_GRAPH), [])
  const metrics = useMemo(() => repositoryMetrics(SYNTHETIC_GRAPH, index), [index])
  const model = useMemo(() => viewModelFor(nav, hops, index), [nav, hops, index])

  const openModule = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'focus', moduleId: id } })
  const openGroup = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'group', groupId: id } })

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

  const view = nav.current

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-name">ChangeScope</span>
          <span className="chip chip-synthetic" data-testid="synthetic-demo-badge">
            SYNTHETIC DEMO
          </span>
        </div>
        <SearchBox graph={SYNTHETIC_GRAPH} onSelect={openModule} />
        <MetricsBar metrics={metrics} />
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
          <button
            type="button"
            className="ghost-button inspector-toggle"
            onClick={() => setInspectorOpen((open) => !open)}
            aria-expanded={inspectorOpen}
            data-testid="inspector-toggle"
          >
            {inspectorOpen ? 'Hide details' : 'Show details'}
          </button>
        </div>
      </div>

      {validationErrors.length > 0 && (
        <div className="validation-banner" role="alert">
          Fixture contract violations: {validationErrors.slice(0, 3).join(' | ')}
        </div>
      )}

      <main className="workspace">
        <GraphView model={model} index={index} reducedMotion={reducedMotion} onNodeClick={handleNodeClick} />
        <aside className={`inspector${inspectorOpen ? ' open' : ''}`} aria-label="Details inspector" data-testid="inspector">
          <Inspector graph={SYNTHETIC_GRAPH} index={index} view={view} onOpenModule={openModule} onOpenGroup={openGroup} />
        </aside>
      </main>

      <footer className="status-strip">
        <Legend />
        <span className="fineprint">
          Click a group to drill in · click a module to focus · Esc goes back · “/” searches. Sizes encode
          direct degree. {reducedMotion ? 'Reduced motion honored.' : ''}
        </span>
      </footer>
    </div>
  )

  function handleNodeClick(id: string) {
    if (view.kind === 'overview') {
      // Overview nodes are groups; clicking a group drills into it.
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
