/**
 * Semantic zoom policy (pure).
 *
 * Wheel/pinch zooming and clicking drive ONE navigation state: when the camera
 * ratio crosses a documented threshold toward a group, the group expands (same
 * navigation as clicking it); when it crosses back, the view collapses one
 * semantic level. Separate expand and collapse thresholds create a dead zone —
 * hysteresis — so the level cannot flicker around a single boundary.
 *
 * The renderer calls this from a debounced camera-update handler; navigation
 * itself goes through the app's normal reducer actions.
 */

import type { View } from '../state/navigation'

export type SemanticZoomAction =
  | { kind: 'expand'; groupId: string }
  | { kind: 'back' }
  | null

/** Expand when zooming below this fraction of the overview target ratio. */
export const ZOOM_EXPAND_FACTOR = 0.78
/** Collapse when zooming above this multiple of the current level's target ratio. */
export const ZOOM_COLLAPSE_FACTOR = 1.5
/** Capture point must be this close (normalized units) to a group to expand it.
 *  Under half the typical overview group spacing so the nearest group is
 *  unambiguous. */
export const ZOOM_CAPTURE_RADIUS = 0.22

export interface ZoomLevelHints {
  overview: number
  group: number
  focus: number
}

/**
 * Decide whether a camera ratio at the current semantic level implies a
 * navigation action. `capture` is the point the user is zooming into — the
 * pointer position when wheel-zooming, the camera center otherwise. Returns
 * null when the camera sits inside the hysteresis dead zone (the common case
 * while panning/zooming gently).
 */
export function semanticZoomAction(
  view: View,
  ratio: number,
  hints: ZoomLevelHints,
  groups: Array<{ id: string; nx: number; ny: number }>,
  capture: { x: number; y: number },
): SemanticZoomAction {
  if (view.kind === 'overview') {
    if (ratio > hints.overview * ZOOM_EXPAND_FACTOR) return null
    const nearest = nearestGroup(groups, capture)
    if (!nearest) return null
    return { kind: 'expand', groupId: nearest.id }
  }
  if (view.kind === 'group') {
    if (ratio < hints.group * ZOOM_COLLAPSE_FACTOR) return null
    return { kind: 'back' }
  }
  // focus view
  if (ratio < hints.focus * ZOOM_COLLAPSE_FACTOR) return null
  return { kind: 'back' }
}

/** Group whose anchor is closest to the capture point, within capture radius. */
export function nearestGroup(
  groups: Array<{ id: string; nx: number; ny: number }>,
  capture: { x: number; y: number },
): { id: string; distance: number } | null {
  let best: { id: string; distance: number } | null = null
  for (const group of groups) {
    const distance = Math.hypot(group.nx - capture.x, group.ny - capture.y)
    if (distance > ZOOM_CAPTURE_RADIUS) continue
    if (!best || distance < best.distance) best = { id: group.id, distance }
  }
  return best
}
