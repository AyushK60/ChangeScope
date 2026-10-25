/**
 * Hash-based routing between the landing page, the explorer demo and the
 * isolated 3D visual lab. Pure functions; browser back/forward and refresh
 * work through hashchange.
 */

export type AppRoute = { name: 'landing' } | { name: 'demo' } | { name: 'visual-lab' }

export function routeFromHash(hash: string): AppRoute {
  const path = hash.replace(/^#\/?/, '').split('?')[0].toLowerCase()
  if (path === 'demo') return { name: 'demo' }
  if (path === 'visual-lab') return { name: 'visual-lab' }
  return { name: 'landing' }
}

export function hashForRoute(route: AppRoute): string {
  if (route.name === 'demo') return '#/demo'
  if (route.name === 'visual-lab') return '#/visual-lab'
  return '#/'
}
