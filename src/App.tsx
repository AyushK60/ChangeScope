/**
 * App shell — graph-first workspace: hero (the graph, ~full viewport height,
 * with floating legend + contextual card overlays), then a collapsible details
 * section below the fold. All numbers shown anywhere are computed from the
 * LOADED graph (synthetic demo or a real analyzed repository) via src/graph.
 */

import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { validateRepositoryGraph } from './graph/graphUtils'
import { buildUniverse, presentUniverse } from './graph/universe'
import { buildGroupColorMap, colorOf } from './graph/groupColors'
import { buildLegendModel } from './graph/legend'
import type { LegendHighlight } from './graph/legend'
import { goBack, navigate, resetNavigation } from './state/navigation'
import type { NavigationState, View } from './state/navigation'
import { planRehearsal } from './graph/rehearsal'
import type { RehearsalPlan } from './graph/rehearsal'
import { buildTour } from './graph/tour'
import type { TourModel } from './graph/tour'
import { REHEARSAL_CLEAR_HINT, REHEARSAL_CLEAR_LABEL, REHEARSAL_NAV_BUTTON, REHEARSAL_NAV_HINT } from './graph/rehearsalCopy'
import { TOUR_HINT_STORAGE_KEY } from './graph/tourCopy'
import { rehearseParamFromHash } from './routes'
import { useDialogFocus } from './lib/dialogFocus'
import { safeLocalStorage } from './ingest/cache'
import { overlayForDiff } from './graph/compare'
import { COMPARE_DEMO_UNAVAILABLE, COMPARE_ENTRY_NAV, COMPARE_TITLE } from './graph/compareCopy'
import type { CompareRequest } from './state/analysis'
import type { GuardrailRuleSet } from './graph/guardrails'
import { CompareForm } from './components/CompareForm'
import { GraphView } from './components/GraphView'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Breadcrumbs } from './components/Breadcrumbs'
import { SearchBox } from './components/SearchBox'
import { FloatingLegend } from './components/FloatingLegend'
import { ContextCard } from './components/ContextCard'
import { DetailsPanel } from './components/DetailsPanel'
import { RehearsalCard } from './components/RehearsalPanel'
import { TourHint, TourOverlay } from './components/TourOverlay'
import type { LoadedSession } from './state/analysis'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => window.removeEventListener('change', onChange)
  }, [])
  return reduced
}

interface AppProps {
  timeline?: {
    initial: View
    changed: (view: View) => void
    universe: ReturnType<typeof buildUniverse>
    overlay?: ReturnType<typeof overlayForDiff> | null
  }
  session: LoadedSession
  isDemo: boolean
  onExit: () => void
  onCompare: (request: CompareRequest, token?: string) => void
  onApplyRules: (rules: GuardrailRuleSet) => void
}

export default function App({ timeline, session, isDemo, onExit, onCompare, onApplyRules }: AppProps) {
  const { graph, index, provenance } = session
  const comparison = session.comparison ?? null
  const reducedMotion = useReducedMotion()
  /** Guarded storage for the one-time tour hint (created once per mount). */
  const hintStorage = useMemo(() => safeLocalStorage(), [])
  const [nav, dispatchNav] = useReducer(
    (state: NavigationState, action: { type: 'navigate'; view: View } | { type: 'back' } | { type: 'reset' }) => {
      if (action.type === 'navigate') return navigate(state, action.view)
      if (action.type === 'back') return goBack(state)
      return resetNavigation()
    },
    timeline ? navigate(resetNavigation(), timeline.initial) : resetNavigation(),
  )
  const [hops, setHops] = useState<1 | 2>(1)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [coverageOpen, setCoverageOpen] = useState(false)
  const [technical, setTechnical] = useState(false)
  const [highlight, setHighlight] = useState<LegendHighlight>(null)
  /** M5 rehearsal: the hypothetical change (module ids); null = not rehearsing.
   *  Demo deep-links restore from #/demo?rehearse=<ids> on first render; ids
   *  that no longer exist are dropped rather than breaking the session. */
  const [rehearsal, setRehearsal] = useState<string[] | null>(() => {
    if (!isDemo) return null
    const ids = rehearseParamFromHash(window.location.hash)
    const valid = ids?.filter((id) => index.nodeById.has(id)) ?? null
    return valid != null && valid.length > 0 ? valid : null
  })
  /** M5 guided tour: current step index; null = closed. */
  const [tourStep, setTourStep] = useState<number | null>(null)
  /** M6 compare entry dialog (hidden in the demo with an honest note). */
  const [compareDialog, setCompareDialog] = useState(false)
  const compareDialogRef = useRef<HTMLDivElement>(null)
  // Modal focus management: focus moves into the dialog on open, Tab cycles
  // inside it, and focus returns to the trigger on close (M7 a11y audit).
  useDialogFocus(compareDialog, compareDialogRef)
  const [tourHintDismissed, setTourHintDismissed] = useState<boolean>(() => {
    // Guarded storage: a browser that blocks localStorage entirely cannot crash
    // this read — it returns null and the hint simply reappears next visit.
    return hintStorage.getItem(TOUR_HINT_STORAGE_KEY) === 'dismissed'
  })
  const mainRef = useRef<HTMLElement | null>(null)
  const detailsRef = useRef<HTMLDivElement | null>(null)

  const groupColors = useMemo(() => timeline ? session.groupColors : buildGroupColorMap(graph.groups.map((g) => g.id)), [graph, timeline, session.groupColors])
  const groupColorOf = (id: string) => colorOf(groupColors, id)
  const universe = useMemo(() => timeline?.universe ?? buildUniverse(graph, index), [graph, index, timeline])
  const view = nav.current
  useEffect(() => { timeline?.changed(view) }, [timeline, view])
  const presentation = useMemo(() => presentUniverse(view, hops, universe, index), [view, hops, universe, index])
  const legend = useMemo(
    () => buildLegendModel(graph, { edges: [...presentation.edges.values()] }, groupColors),
    [graph, presentation, groupColors],
  )
  const validationErrors = useMemo(() => validateRepositoryGraph(graph), [graph])

  // M5: rehearsal plan + tour model, both pure functions of the loaded graph.
  const rehearsalPlan: RehearsalPlan | null = useMemo(() => {
    if (rehearsal == null || rehearsal.length === 0) return null
    try {
      return planRehearsal(graph, index, rehearsal)
    } catch {
      return null // unknown id (e.g. from a stale hash): no silent partial state
    }
  }, [graph, index, rehearsal])
  const tour = useMemo<TourModel>(() => buildTour(graph, index), [graph, index])
  // M6: diff marks for the cartography layer. Overlay only — the graph shown
  // (and every traversal) remains the AFTER revision.
  const diffOverlay = useMemo(() => (comparison ? overlayForDiff(comparison.diff) : null), [comparison])

  const openModule = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'focus', moduleId: id } })
  const openGroup = (id: string) => dispatchNav({ type: 'navigate', view: { kind: 'group', groupId: id } })

  // ---- rehearsal actions -----------------------------------------------------
  const startRehearsal = (id: string) => {
    if (!index.nodeById.has(id)) return
    setRehearsal([id])
    openModule(id)
    setDetailsOpen(false)
  }
  const addToRehearsal = (id: string) => {
    if (!index.nodeById.has(id)) return
    setRehearsal((current) => (current == null || current.includes(id) ? current : [...current, id]))
  }
  const removeFromRehearsal = (id: string) => {
    setRehearsal((current) => {
      if (current == null) return current
      const next = current.filter((existing) => existing !== id)
      return next.length > 0 ? next : null
    })
  }
  const clearRehearsal = () => setRehearsal(null)

  // Deep-link the rehearsal in the demo only: #/demo?rehearse=<ids>. Real
  // sessions keep rehearsal state in memory (a hash param would imply the
  // graph is still loaded when it is not — documented in docs/GRAPH_SCHEMA.md).
  useEffect(() => {
    if (!isDemo) return
    const desired = rehearsal != null && rehearsal.length > 0
      ? `#/demo?rehearse=${rehearsal.map((id) => encodeURIComponent(id)).join(',')}`
      : '#/demo'
    if (window.location.hash !== desired) window.location.hash = desired
  }, [rehearsal, isDemo])
  useEffect(() => {
    if (!isDemo) return
    const onHashChange = () => {
      const ids = rehearseParamFromHash(window.location.hash)
      setRehearsal((current) => {
        const next = ids == null ? null : ids
        const same =
          (current == null && next == null) ||
          (current != null && next != null && current.length === next.length && current.every((id, i) => id === next[i]))
        return same ? current : next
      })
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [isDemo])

  // ---- tour actions ----------------------------------------------------------
  const dismissTourHint = () => {
    setTourHintDismissed(true)
    try {
      hintStorage.setItem(TOUR_HINT_STORAGE_KEY, 'dismissed')
    } catch {
      // Blocked storage or quota refusal: the dismissal lives in state only and
      // the hint reappears next visit. The app is unaffected.
    }
  }
  const startTour = () => {
    dismissTourHint()
    setTourStep(0)
  }
  const closeTour = () => {
    setTourStep(null)
    // The tour-start trigger is unmounted while the tour is open and remounts
    // when it closes, so focus must be restored to the remounted button
    // explicitly (M7 a11y audit: overlays restore focus on close).
    window.setTimeout(() => document.querySelector<HTMLElement>('[data-testid=tour-start]')?.focus(), 0)
  }
  const tourStepIndex = tourStep != null ? Math.min(tourStep, tour.steps.length - 1) : null
  const tourGoto = (index: number) => {
    if (index < 0 || index >= tour.steps.length) {
      closeTour()
      return
    }
    setTourStep(index)
  }
  // Each tour step focuses the real graph through the navigation machine.
  useEffect(() => {
    if (tourStepIndex == null) return
    const target = tour.steps[tourStepIndex]?.target
    if (!target) return
    dispatchNav({ type: 'navigate', view: target })
  }, [tourStepIndex, tour])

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

  /** The rehearsal card's add-field entry: open details and focus the add input. */
  const openDetailsToRehearsal = () => {
    setDetailsOpen(true)
    window.setTimeout(() => {
      detailsRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
      document.querySelector<HTMLInputElement>('[data-testid=rehearsal-add-input]')?.focus()
    }, 30)
  }

  // The provenance chip is the always-reachable entry to the coverage panel:
  // clicking it opens the details section with Coverage expanded (the header
  // toggle closes it again).
  const openCoverage = () => {
    setDetailsOpen(true)
    setCoverageOpen(true)
    window.setTimeout(() => {
      detailsRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    }, 30)
  }

  // Escape: close the tour first, then clear a rehearsal, then navigate back.
  // Focus in an input is exempt (search and the rehearsal add-field handle
  // their own Escape).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        // Inputs inside the compare dialog still close it on Escape — the
        // dialog must never trap the key (M7 a11y audit).
        if (compareDialog && target.closest('[data-testid=compare-dialog]')) {
          setCompareDialog(false)
        }
        return
      }
      if (event.key !== 'Escape') return
      if (compareDialog) {
        setCompareDialog(false)
        return
      }
      if (tourStepIndex != null) {
        closeTour()
        return
      }
      if (rehearsal != null) {
        clearRehearsal()
        return
      }
      dispatchNav({ type: 'back' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  // Opening a comparison reveals the comparison panel once per session.
  useEffect(() => {
    if (session.comparison) setDetailsOpen(true)
  }, [session.key, session.comparison])

  // M6 rehearsal handoff: the changed set is added + modified modules of the
  // comparison (all present in the after graph).
  const rehearseChangedModules = (ids: string[]) => {
    const valid = ids.filter((id) => index.nodeById.has(id))
    if (valid.length === 0) return
    setRehearsal(valid)
    openModule(valid[0])
    setDetailsOpen(true)
  }

  // Session isolation: rehearsal and tour state belong to ONE loaded graph and
  // must never leak into another session (demo <-> real, repo A <-> repo B).
  // The URL hash is deliberately untouched here: a stale demo rehearse param
  // is inert for a real session (the listener below is demo-only), and
  // Landing legitimately points freshly loaded sessions at #/demo.
  const sessionKey = session.key
  useEffect(() => {
    setRehearsal(null)
    setTourStep(null)
  }, [sessionKey])

  // Dev-only legend regression harness (?selftest=1 in a DEV build).
  useEffect(() => {
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('selftest')) {
      void import('./dev/legendSelfTest').then((m) => m.mountLegendSelfTest())
    }
  }, [])

  // Dev-only instrumentation (M5 E2E): expose the SAME loaded graph object so
  // the harness can compare displayed figures against the pure engine without
  // re-analyzing anything. Never set in production builds.
  useEffect(() => {
    if (import.meta.env.DEV && !timeline) {
      ;(window as unknown as Record<string, unknown>).__changescope = { graph, index, comparison }
    }
  }, [graph, index, comparison, timeline])

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <button
            type="button"
            className="brand-home"
            onClick={onExit}
            aria-label="Back to the landing page"
            data-testid="back-to-landing"
          >
            <span className="brand-mark" aria-hidden>
              ◈
            </span>
            <span className="brand-lock">
              <span className="brand-name">ChangeScope</span>
              <span className="brand-sub">Source cartography</span>
            </span>
          </button>
          {isDemo ? (
            <span
              className="chip chip-synthetic"
              data-testid="loaded-chip"
              title="Synthetic demo fixture — clearly not real repository data"
            >
              SYNTHETIC DEMO
            </span>
          ) : (
            <button
              type="button"
              className="chip chip-repo chip-button chip-as-button"
              data-testid="loaded-chip"
              onClick={openCoverage}
              title={`${provenance.sourceLabel} · analyzed revision ${provenance.revisionShort ?? 'unpinned'} · ${provenance.cached ? 'snapshot cached locally' : 'not cached locally'} — click for coverage`}
            >
              {graph.repository.identity}
              {provenance.revisionShort ? ` @ ${provenance.revisionShort}` : ''}
            </button>
          )}
        </div>
        <SearchBox graph={graph} onSelect={openModule} />
        {provenance.source === 'github' && <span className="chip chip-note">{provenance.sourceLabel}</span>}
      </header>

      <div className="nav-strip">
        <Breadcrumbs
          repoIdentity={graph.repository.identity}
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
          {view.kind === 'focus' && rehearsal == null && (
            <button
              type="button"
              className="ghost-button rehearse-nav"
              onClick={() => startRehearsal(view.moduleId)}
              title={REHEARSAL_NAV_HINT}
              data-testid="rehearse-nav"
            >
              {REHEARSAL_NAV_BUTTON}
            </button>
          )}
          {rehearsal != null && (
            <button
              type="button"
              className="ghost-button rehearse-nav"
              onClick={clearRehearsal}
              title={REHEARSAL_CLEAR_HINT}
              data-testid="rehearse-nav-clear"
            >
              {REHEARSAL_CLEAR_LABEL}
            </button>
          )}
          {!timeline && provenance.source !== 'local' && <button
            type="button"
            className="ghost-button"
            onClick={() => setCompareDialog(true)}
            title={isDemo ? COMPARE_DEMO_UNAVAILABLE : COMPARE_TITLE}
            data-testid="compare-open"
          >
            {COMPARE_ENTRY_NAV}
          </button>}
          {tourStepIndex == null && (
            <button type="button" className="ghost-button" onClick={startTour} data-testid="tour-start">
              Take the tour
            </button>
          )}
          <button type="button" className="ghost-button" onClick={() => dispatchNav({ type: 'reset' })} data-testid="reset-view">
            Overview
          </button>
        </div>
      </div>

      {!isDemo && validationErrors.length > 0 && (
        <div className="validation-banner" role="alert">
          Graph contract violations: {validationErrors.slice(0, 3).join(' | ')}
        </div>
      )}

      <main className="main-scroll" ref={mainRef} data-testid="main-scroll">
        <section className="graph-hero" data-testid="graph-hero">
          <ErrorBoundary label="graph explorer" onReset={() => dispatchNav({ type: 'reset' })}>
            <GraphView
              graph={graph}
              index={index}
              groupColorMap={groupColors}
              view={view}
              hops={hops}
              highlight={highlight}
              reducedMotion={reducedMotion}
              rehearsalView={rehearsalPlan ? { changed: rehearsalPlan.changed.map((m) => m.id), candidateHops: new Map(rehearsalPlan.candidates.map((c) => [c.id, c.hopDistance])) } : null}
              providedUniverse={timeline?.universe}
              diffOverlay={timeline?.overlay ?? diffOverlay}
              onNodeClick={handleNodeClick}
              onBack={() => dispatchNav({ type: 'back' })}
            />
          </ErrorBoundary>
          <FloatingLegend legend={legend} highlight={highlight} onHighlightChange={setHighlight} />
          {rehearsalPlan ? (
            <RehearsalCard plan={rehearsalPlan} onOpenDetails={openDetailsToRehearsal} onClear={clearRehearsal} />
          ) : (
            <ContextCard graph={graph} index={index} view={view} onOpenDetails={openDetails} onRehearse={startRehearsal} />
          )}
          {tourStepIndex != null && tour.steps[tourStepIndex] && (
            <TourOverlay
              step={tour.steps[tourStepIndex]!}
              stepIndex={tourStepIndex}
              totalSteps={tour.steps.length}
              isSynthetic={tour.isSynthetic}
              onBack={() => tourGoto(tourStepIndex - 1)}
              onNext={() => tourGoto(tourStepIndex + 1)}
              onClose={closeTour}
            />
          )}
          {!timeline && tourStepIndex == null && !tourHintDismissed && (
            <TourHint onStart={startTour} onDismiss={dismissTourHint} />
          )}
        </section>

        <DetailsPanel
          graph={graph}
          index={index}
          view={view}
          groupColorOf={groupColorOf}
          rehearsalPlan={rehearsalPlan}
          comparison={comparison}
          onRehearseChanged={rehearseChangedModules}
          onApplyRules={onApplyRules}
          open={detailsOpen}
          onToggleOpen={() => setDetailsOpen((open) => !open)}
          coverageOpen={coverageOpen}
          onToggleCoverage={() => setCoverageOpen((value) => !value)}
          onOpenCoverage={openCoverage}
          technical={technical}
          onToggleTechnical={() => setTechnical((t) => !t)}
          onOpenModule={openModule}
          onOpenGroup={openGroup}
          onRehearse={startRehearsal}
          onAddChanged={addToRehearsal}
          onRemoveChanged={removeFromRehearsal}
          onClearRehearsal={clearRehearsal}
        />
        <div ref={detailsRef} aria-hidden="true" />
      </main>

      {compareDialog && (
        <div className="compare-dialog-backdrop" data-testid="compare-dialog">
          <div className="compare-dialog" role="dialog" aria-modal="true" aria-label={COMPARE_TITLE} ref={compareDialogRef}>
            <header className="compare-dialog-head">
              <h2>{COMPARE_TITLE}</h2>
              <button type="button" className="compare-dialog-close" onClick={() => setCompareDialog(false)} aria-label="Close" data-testid="compare-dialog-close">
                ×
              </button>
            </header>
            {isDemo ? (
              <p className="compare-form-hint" data-testid="compare-demo-note">{COMPARE_DEMO_UNAVAILABLE}</p>
            ) : (
              <CompareForm
                defaultRepo={graph.repository.identity}
                busy={false}
                onSubmit={(request) => {
                  setCompareDialog(false)
                  onCompare(request)
                }}
                onCancel={() => setCompareDialog(false)}
              />
            )}
          </div>
        </div>
      )}

      <footer className="status-strip">
        <span className="fineprint">
          Click an area to enter it · click a file to focus · Esc goes back · “/” searches · Node size encodes
          connection count only — larger never means better or worse.
        </span>
      </footer>
    </div>
  )

  function handleNodeClick(id: string) {
    // Single validation choke point: renderer events and tests may feed
    // arbitrary ids; unknown nodes must never enter the navigation state.
    if (!index.nodeById.has(id) && !index.groupById.has(id)) return
    if (view.kind === 'overview') {
      // Overview now shows member files as well as area hubs: an area drills
      // into its group view, a file opens its focus directly.
      if (index.groupById.has(id)) openGroup(id)
      else openModule(id)
      return
    }
    if (view.kind === 'group' && index.groupById.has(id)) {
      openGroup(id)
      return
    }
    openModule(id)
  }
}
