import { describe, expect, it } from 'vitest'
import {
  ZOOM_CAPTURE_RADIUS,
  ZOOM_COLLAPSE_FACTOR,
  ZOOM_EXPAND_FACTOR,
  nearestGroup,
  semanticZoomAction,
} from '../graph/semanticZoom'
import type { ZoomLevelHints } from '../graph/semanticZoom'

const hints: ZoomLevelHints = { overview: 1.08, group: 0.55, focus: 0.5 }
const groups = [
  { id: 'g:a', nx: 0.3, ny: 0.3 },
  { id: 'g:b', nx: 0.7, ny: 0.7 },
]

describe('semantic zoom policy (pure)', () => {
  it('expands the nearest group when zooming past the overview threshold near it', () => {
    const action = semanticZoomAction(
      { kind: 'overview' },
      hints.overview * ZOOM_EXPAND_FACTOR - 0.01,
      hints,
      groups,
      { x: 0.31, y: 0.31 },
    )
    expect(action).toEqual({ kind: 'expand', groupId: 'g:a' })
  })

  it('stays in overview inside the hysteresis dead zone', () => {
    const action = semanticZoomAction({ kind: 'overview' }, hints.overview * 0.95, hints, groups, { x: 0.3, y: 0.3 })
    expect(action).toBeNull()
  })

  it('does not expand when the camera is far from any group anchor', () => {
    const action = semanticZoomAction(
      { kind: 'overview' },
      hints.overview * ZOOM_EXPAND_FACTOR - 0.01,
      hints,
      groups,
      { x: 0.5, y: 0.5 },
    )
    expect(action).toBeNull()
  })

  it('picks the closer of two groups within capture radius', () => {
    const near = nearestGroup(groups, { x: 0.34, y: 0.34 })
    expect(near?.id).toBe('g:a')
    expect(near && near.distance).toBeLessThan(ZOOM_CAPTURE_RADIUS)
  })

  it('collapses a group view when zooming back out past the collapse threshold', () => {
    const inside = semanticZoomAction({ kind: 'group', groupId: 'g:a' }, hints.group * 1.2, hints, groups, {
      x: 0.3,
      y: 0.3,
    })
    expect(inside).toBeNull()
    const outside = semanticZoomAction({ kind: 'group', groupId: 'g:a' }, hints.group * ZOOM_COLLAPSE_FACTOR + 0.01, hints, groups, {
      x: 0.3,
      y: 0.3,
    })
    expect(outside).toEqual({ kind: 'back' })
  })

  it('collapses a focus view back one level when zooming out', () => {
    const action = semanticZoomAction({ kind: 'focus', moduleId: 'm1' }, hints.focus * ZOOM_COLLAPSE_FACTOR + 0.05, hints, groups, {
      x: 0.5,
      y: 0.5,
    })
    expect(action).toEqual({ kind: 'back' })
  })

  it('dead zone separates expand and collapse thresholds (no flicker)', () => {
    // From overview: between expand and nothing; from group: between nothing and back.
    const expandBoundary = hints.overview * ZOOM_EXPAND_FACTOR
    const collapseBoundary = hints.group * ZOOM_COLLAPSE_FACTOR
    expect(expandBoundary).toBeGreaterThan(collapseBoundary)
  })
})
