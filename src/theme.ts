/**
 * "Mission Control Atlas" graph palette — the canvas-facing half of the design
 * system (styles.css holds the DOM-facing half). Deep-ink canvas, one signal
 * accent, warm amber reserved for impact direction.
 *
 * Group hues are NOT defined here — they are derived from graph data via
 * src/graph/groupColors.ts. Direction encoding stays on edges.
 */

import type { EdgeRole, NodeRole } from './graph/viewModel'
import { colorOf, FALLBACK_GROUP_COLOR } from './graph/groupColors'

export const PALETTE = {
  bg: '#060a12',
  panel: '#0f1a2c',
  panelRaised: '#17253c',
  border: 'rgba(150, 179, 210, 0.12)',
  borderStrong: 'rgba(150, 179, 210, 0.25)',
  text1: '#eef4fb',
  text2: '#a3b4c9',
  text3: '#677a93',
  accent: '#4fd4ff',
  focusNode: '#f4f9fe',
  external: '#5f7288',
  edgeDefault: '#2f4360',
  edgeInternal: '#3d5478',
  edgeCrossGroup: '#4d6695',
  edgeIncoming: '#f2a75e',
  edgeOutgoing: '#58c7f2',
  dimNode: '#141f33',
  dimEdge: '#0d1626',
  synthetic: '#e6bd72',
  ok: '#46d598',
  danger: '#f68c80',
} as const

/**
 * Accent-tinted halo behind a hovered node. Accepts any #rrggbb; anything
 * else falls back to the signal cyan.
 */
export function glowOf(color: string, alpha = 0.16): string {
  const hex = /^#[0-9a-fA-F]{6}$/.test(color) ? color : PALETTE.accent
  const [r, g, b] = [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export { FALLBACK_GROUP_COLOR, colorOf }

export function nodeColor(role: NodeRole, groupId: string, groupColorMap: Map<string, string>): string {
  switch (role) {
    case 'external':
      return PALETTE.external
    case 'focus':
      return PALETTE.focusNode
    default:
      return colorOf(groupColorMap, groupId)
  }
}

export function edgeColor(role: EdgeRole): string {
  switch (role) {
    case 'incoming':
      return PALETTE.edgeIncoming
    case 'outgoing':
      return PALETTE.edgeOutgoing
    case 'cross-group':
      return PALETTE.edgeCrossGroup
    case 'internal':
      return PALETTE.edgeInternal
    default:
      return PALETTE.edgeDefault
  }
}

export const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif'
export const MONO_STACK = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace'
