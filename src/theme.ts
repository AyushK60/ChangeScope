/**
 * Calm, high-contrast dark palette. Group hues are NOT defined here — they are
 * derived from graph data via src/graph/groupColors.ts. Direction encoding is
 * reserved for edges (amber = incoming dependents, cyan = outgoing imports).
 */

import type { EdgeRole, NodeRole } from './graph/viewModel'
import { colorOf, FALLBACK_GROUP_COLOR } from './graph/groupColors'

export const PALETTE = {
  bg: '#0a0e13',
  panel: '#10161f',
  panelRaised: '#151d28',
  border: '#1f2937',
  borderStrong: '#2d3c4f',
  text1: '#e8eef4',
  text2: '#9fb0c0',
  text3: '#66788c',
  accent: '#5cc8f0',
  focusNode: '#f2f6fa',
  external: '#5c6e82',
  edgeDefault: '#2e4056',
  edgeInternal: '#3a4f68',
  edgeCrossGroup: '#46597c',
  edgeIncoming: '#e2a25c',
  edgeOutgoing: '#54b6e6',
  dimNode: '#182130',
  dimEdge: '#151d28',
  synthetic: '#e0b368',
} as const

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
