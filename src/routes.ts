/**
 * Hash-based routing between the landing page, the explorer and the compare
 * entry. Pure functions; browser back/forward and refresh work through
 * hashchange.
 *
 * `#/compare?repo=owner/repo&before=<ref>&after=<ref>` restores the comparison
 * inputs. It NEVER spends GitHub quota on its own: the compare page asks the
 * store to build the comparison from cached snapshots only, and otherwise
 * shows a "Run comparison" button.
 */

export type AppRoute =
  | { name: 'landing' }
  | { name: 'history' }
  | { name: 'demo' }
  | { name: 'compare'; repo: string | null; before: string | null; after: string | null }

function queryOf(hash: string): URLSearchParams {
  const index = hash.indexOf('?')
  return new URLSearchParams(index === -1 ? '' : hash.slice(index + 1))
}

export function routeFromHash(hash: string): AppRoute {
  const path = hash.replace(/^#\/?/, '').split('?')[0].toLowerCase()
  if (path === 'history') return { name: 'history' }
  if (path === 'demo') return { name: 'demo' }
  if (path === 'compare') {
    const params = queryOf(hash)
    const value = (key: string): string | null => {
      const raw = params.get(key)
      return raw == null || raw.trim() === '' ? null : raw.trim()
    }
    return { name: 'compare', repo: value('repo'), before: value('before'), after: value('after') }
  }
  return { name: 'landing' }
}

export function hashForRoute(route: AppRoute): string {
  if (route.name === 'history') return '#/history'
  if (route.name === 'demo') return '#/demo'
  if (route.name === 'compare') return hashForCompare(route.repo, route.before, route.after)
  return '#/'
}

/** Build the compare hash. Missing inputs are omitted; nothing is invented. */
export function hashForCompare(repo?: string | null, before?: string | null, after?: string | null): string {
  const params = new URLSearchParams()
  if (repo && repo.trim() !== '') params.set('repo', repo.trim())
  if (before && before.trim() !== '') params.set('before', before.trim())
  if (after && after.trim() !== '') params.set('after', after.trim())
  const query = params.toString()
  return query === '' ? '#/compare' : `#/compare?${query}`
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
