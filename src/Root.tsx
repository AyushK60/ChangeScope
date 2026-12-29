/**
 * Hash routing between the landing page and the explorer. Back/forward and
 * refresh work via hashchange; the analysis session survives route switches
 * because it lives here, in Root. Going home keeps the loaded session, so
 * returning to the explorer is instant and the landing stays interactive.
 */

import { lazy, useEffect, useRef, useState } from 'react'
import { routeFromHash } from './routes'
import { Landing } from './components/Landing'
import { CompareLaunch } from './components/CompareLaunch'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useAnalysisSession } from './state/analysis'
import type { CompareRequest } from './state/analysis'

const App = lazy(() => import('./App'))
const TimeMachine = lazy(async () => ({ default: (await import('./history/TimeMachine')).TimeMachine }))

export default function Root() {
  const [route, setRoute] = useState(() => routeFromHash(window.location.hash))
  const analysis = useAnalysisSession()
  // Demo auto-start happens at most once per page load (first deep link).
  const demoStartedRef = useRef(false)

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash(window.location.hash))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // Compare route: restore the inputs and show the comparison when one is
  // loaded; otherwise the compare page (which only builds from CACHE and never
  // auto-spends quota).
  // The compare route shows the explorer only when the LOADED comparison is
  // exactly the pair named in the hash. A different pair (or a plain session)
  // must never inherit another comparison's state.
  const loadedComparison = analysis.session?.comparison ?? null
  const routeMatchesComparison =
    loadedComparison != null &&
    (route.name !== 'compare' ||
      ((route.repo == null || route.repo.toLowerCase() === loadedComparison.fullName.toLowerCase()) &&
        (route.before == null || route.before === loadedComparison.beforeRef) &&
        (route.after == null || route.after === loadedComparison.afterRef)))

  if (route.name === 'compare' && !routeMatchesComparison) {
    const request: CompareRequest | null =
      route.repo != null && route.before != null && route.after != null
        ? { repo: route.repo, before: route.before, after: route.after }
        : null
    return <CompareLaunch analysis={analysis} request={request} />
  }

  if (route.name === 'history') return <ErrorBoundary label="Time Machine"><TimeMachine /></ErrorBoundary>

  if (route.name === 'landing') {
    return (
      <Landing
        onExplore={() => {
          // Always (re)load the demo graph, even when a real repo session is
          // ready — "Explore demo" must mean exactly that.
          analysis.loadDemo()
          window.location.hash = '#/demo'
        }}
        analysis={analysis}
      />
    )
  }

  // Explorer route. Only when no session has EVER been loaded in this page
  // (a true deep link to #/demo) do we prepare the demo graph for the user.
  // A transient null session — a comparison or analysis still running — must
  // NOT auto-start the demo: that would bump the run token and discard the
  // user's in-flight run. It shows a neutral loading line instead.
  if (analysis.session == null) {
    const waiting = analysis.analysis.kind === 'loading'
    if (!waiting && !demoStartedRef.current) {
      demoStartedRef.current = true
      window.setTimeout(() => analysis.loadDemo(), 0)
    }
    return (
      <div className="root-loading" data-testid="root-loading">
        <p>{waiting ? 'Loading…' : 'Preparing the demo graph…'}</p>
      </div>
    )
  }

  return (
    <ErrorBoundary label="explorer">
      <App
        session={analysis.session}
        isDemo={analysis.isDemo}
        onExit={() => {
          window.location.hash = '#/'
        }}
        onCompare={(request, token) => {
          analysis.compare(request, { token })
          window.location.hash = `#/compare?${new URLSearchParams({ repo: request.repo, before: request.before, after: request.after }).toString()}`
        }}
        onApplyRules={analysis.setBoundaries}
      />
    </ErrorBoundary>
  )
}
