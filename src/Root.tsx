/**
 * Hash routing between landing and demo. Back/forward and refresh work via
 * hashchange; "Explore Demo" sets #/demo, the demo's brand control returns.
 */

import { useEffect, useState } from 'react'
import { routeFromHash } from './routes'
import { Landing } from './components/Landing'
import { ErrorBoundary } from './components/ErrorBoundary'
import App from './App'

export default function Root() {
  const [route, setRoute] = useState(() => routeFromHash(window.location.hash))

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash(window.location.hash))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  if (route.name === 'landing') {
    return <Landing onExplore={() => { window.location.hash = '#/demo' }} />
  }
  return (
    <ErrorBoundary label="explorer">
      <App />
    </ErrorBoundary>
  )
}
