/**
 * Calm, high-contrast dark palette. Distinct hues per semantic group; direction
 * encoding reserved for edges (amber = incoming dependents, cyan = outgoing imports).
 */

import type { EdgeRole, NodeRole } from './graph/viewModel'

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
  edgeDefault: '#2b3a4d',
  edgeInternal: '#3a4f68',
  edgeIncoming: '#e8a35c',
  edgeOutgoing: '#4fb6e8',
  synthetic: '#e0b368',
} as const

/** Group hue assignment follows the fixture's group order (stable, documented). */
export const GROUP_COLORS: Readonly<Record<string, string>> = {
  'g:apps/web': '#5fa8dd',
  'g:apps/api': '#5fce9b',
  'g:packages/core': '#a78bfa',
  'g:packages/shared': '#e3c06a',
  'g:packages/data': '#e2836b',
  'g:tools': '#8fa7bd',
}

export const FALLBACK_GROUP_COLOR = '#7d93a9'

export function groupColor(groupId: string): string {
  return GROUP_COLORS[groupId] ?? FALLBACK_GROUP_COLOR
}

export function nodeColor(role: NodeRole, groupId: string): string {
  switch (role) {
    case 'group':
      return groupColor(groupId)
    case 'external':
      return PALETTE.external
    case 'focus':
      return PALETTE.focusNode
    default:
      return groupColor(groupId)
  }
}

export function edgeColor(role: EdgeRole): string {
  switch (role) {
    case 'incoming':
      return PALETTE.edgeIncoming
    case 'outgoing':
      return PALETTE.edgeOutgoing
    case 'internal':
      return PALETTE.edgeInternal
    default:
      return PALETTE.edgeDefault
  }
}

export const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif'
export const MONO_STACK = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace'
