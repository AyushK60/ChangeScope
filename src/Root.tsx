/**
 * Hash routing between the landing page and the explorer. Back/forward and
 * refresh work via hashchange; the analysis session survives route switches
 * because it lives here, in Root.
 */

import { useEffect, useState } from 'react'
import { routeFromHash } from './routes'
import { Landing } from './components/Landing'
import { ErrorBoundary } from './components/ErrorBoundary'
import App from './App'
import { useAnalysisSession } from './state/analysis'

export default function Root() {
  const [route, setRoute] = useState(() => routeFromHash(window.location.hash))
  const analysis = useAnalysisSession()

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash(window.location.hash))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  if (route.name === 'landing') {
    return (
      <Landing
        onExplore={() => {
          if (analysis.analysis.kind !== 'ready') analysis.loadDemo()
          window.location.hash = '#/demo'
        }}
        analysis={analysis}
      />
    )
  }

  if (analysis.session == null) {
    // Deep link to #/demo before loading anything: prepare the demo instead of a blank wall.
    window.setTimeout(() => analysis.loadDemo(), 0)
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
          analysis.exit()
          window.location.hash = '#/'
        }}
      />
    </ErrorBoundary>
  )
}
