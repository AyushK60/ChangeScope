/**
 * Hash-based routing between the landing page, the explorer demo and the
 * isolated 3D visual lab. Pure functions; browser back/forward and refresh
 * work through hashchange.
 */

export type AppRoute = { name: 'landing' } | { name: 'demo' }

export function routeFromHash(hash: string): AppRoute {
  const path = hash.replace(/^#\/?/, '').split('?')[0].toLowerCase()
  if (path === 'demo') return { name: 'demo' }
  return { name: 'landing' }
}

export function hashForRoute(route: AppRoute): string {
  if (route.name === 'demo') return '#/demo'
  return '#/'
}

/**
 * M5 rehearsal deep-link: the demo route tolerates a `rehearse` query value
 * (comma-separated, URL-encoded module ids). Real-repository sessions keep
 * rehearsal state in memory only — a hash that outlives the session would
 * imply the graph is still loaded when it is not.
 */
export function rehearseParamFromHash(hash: string): string[] | null {
  const queryIndex = hash.indexOf('?')
  if (queryIndex === -1) return null
  const params = new URLSearchParams(hash.slice(queryIndex + 1))
  const value = params.get('rehearse')
  if (value == null || value.trim() === '') return null
  const ids = value.split(',').map((id) => decodeURIComponent(id.trim())).filter((id) => id !== '')
  return ids.length > 0 ? ids : null
}
