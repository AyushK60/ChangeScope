/**
 * Navigation state machine: semantic levels, not raw camera zoom.
 * Pure functions — unit-tested headlessly, consumed by React.
 */

export type View = { kind: 'overview' } | { kind: 'group'; groupId: string } | { kind: 'focus'; moduleId: string }

export interface NavigationState {
  current: View
  /** Previously visited views, most recent last; bounded. */
  history: View[]
}

const MAX_HISTORY = 50

export const INITIAL_NAVIGATION: NavigationState = { current: { kind: 'overview' }, history: [] }

export function viewKey(view: View): string {
  return view.kind === 'overview' ? 'overview' : view.kind === 'group' ? `group:${view.groupId}` : `focus:${view.moduleId}`
}

/** Push a new view; navigating to the current view is a no-op (stable reference). */
export function navigate(state: NavigationState, next: View): NavigationState {
  if (viewKey(state.current) === viewKey(next)) return state
  const history = [...state.history, state.current].slice(-MAX_HISTORY)
  return { current: next, history }
}

/** Step back one view; at the overview root, stay put. */
export function goBack(state: NavigationState): NavigationState {
  if (state.history.length === 0) return state
  const history = state.history.slice(0, -1)
  const current = state.history[state.history.length - 1]
  return { current, history }
}

export function resetNavigation(): NavigationState {
  return INITIAL_NAVIGATION
}
