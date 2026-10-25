import { describe, expect, it } from 'vitest'
import { INITIAL_NAVIGATION, goBack, navigate, resetNavigation, viewKey } from '../state/navigation'

const overview = { kind: 'overview' as const }
const groupView = { kind: 'group' as const, groupId: 'g:packages/data' }
const focusView = { kind: 'focus' as const, moduleId: 'packages/data/src/cache/cache.ts' }

describe('navigation state machine', () => {
  it('starts at the overview root with empty history', () => {
    expect(INITIAL_NAVIGATION.current).toEqual(overview)
    expect(INITIAL_NAVIGATION.history).toEqual([])
  })

  it('pushes views onto history in order', () => {
    let state = INITIAL_NAVIGATION
    state = navigate(state, groupView)
    state = navigate(state, focusView)
    expect(state.current).toEqual(focusView)
    expect(state.history).toEqual([overview, groupView])
  })

  it('going back restores the previous view and preserves deeper history correctly', () => {
    let state = navigate(navigate(INITIAL_NAVIGATION, groupView), focusView)
    state = goBack(state)
    expect(state.current).toEqual(groupView)
    expect(state.history).toEqual([overview])
    state = goBack(state)
    expect(state.current).toEqual(overview)
    expect(state.history).toEqual([])
  })

  it('is a no-op at the overview root and when navigating to the current view', () => {
    expect(goBack(INITIAL_NAVIGATION)).toBe(INITIAL_NAVIGATION)
    const state = navigate(INITIAL_NAVIGATION, groupView)
    expect(navigate(state, groupView)).toBe(state)
  })

  it('reset returns to the initial state', () => {
    navigate(navigate(INITIAL_NAVIGATION, groupView), focusView)
    expect(resetNavigation()).toEqual(INITIAL_NAVIGATION)
    expect(viewKey(overview)).toBe('overview')
    expect(viewKey(focusView)).toBe('focus:packages/data/src/cache/cache.ts')
  })
})
