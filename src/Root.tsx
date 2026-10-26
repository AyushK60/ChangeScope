/**
 * Hash routing between the landing page and the explorer. Back/forward and
 * refresh work via hashchange; the analysis session survives route switches
 * because it lives here, in Root. Going home keeps the loaded session, so
 * returning to the explorer is instant and the landing stays interactive.
 */

import { useEffect, useRef, useState } from 'react'
import { routeFromHash } from './routes'
import { Landing } from './components/Landing'
import { ErrorBoundary } from './components/ErrorBoundary'
import App from './App'
import { useAnalysisSession } from './state/analysis'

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
  if (analysis.session == null) {
    if (!demoStartedRef.current) {
      demoStartedRef.current = true
      window.setTimeout(() => analysis.loadDemo(), 0)
    }
    return (
      <div className="root-loading" data-testid="root-loading">
        <p>Preparing the demo graph…</p>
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
      />
    </ErrorBoundary>
  )
}
