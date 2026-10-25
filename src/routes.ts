/**
 * Hash-based routing between the landing page and the explorer demo.
 * Pure functions; browser back/forward and refresh work through hashchange.
 */

export type AppRoute = { name: 'landing' } | { name: 'demo' }

export function routeFromHash(hash: string): AppRoute {
  const path = hash.replace(/^#\/?/, '').split('?')[0].toLowerCase()
  return path === 'demo' ? { name: 'demo' } : { name: 'landing' }
}

export function hashForRoute(route: AppRoute): string {
  return route.name === 'demo' ? '#/demo' : '#/'
}
