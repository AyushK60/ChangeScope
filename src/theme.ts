/**
 * "Drafting Table" graph palette — the canvas-facing half of the design system
 * (styles.css holds the DOM-facing half).
 *
 * The canvas is warm paper, not a dark screen: nodes are atlas inks, edges are
 * fine drawn rules, and vermilion is reserved for impact + selection. Group
 * hues still come from graph data (src/graph/groupColors.ts).
 *
 * Sigma's WebGL color parser wants hex; translucent lines are pre-blended
 * against the paper so hairlines read as pencil, not as glowing neon.
 */

import type { EdgeRole, NodeRole } from './graph/viewModel'
import { colorOf, FALLBACK_GROUP_COLOR } from './graph/groupColors'

export const PALETTE = {
  bg: '#F4EFE4',
  paper: '#F4EFE4',
  paperRaised: '#FBF7EE',
  panel: '#F8F3E8',
  panelRaised: '#FFFDF8',
  border: 'rgba(29, 26, 21, 0.14)',
  borderStrong: 'rgba(29, 26, 21, 0.32)',
  text1: '#1D1A15',
  text2: '#5C5345',
  text3: '#6E6555',
  accent: '#C8451D', // vermilion — impact, selection, critical marks
  blueprint: '#1F4E79', // dependency / usage
  ink: '#1D1A15',
  focusNode: '#B93E18',
  external: '#9C9280',
  edgeDefault: '#A9A295',
  edgeInternal: '#857B69',
  edgeCrossGroup: '#91866F',
  edgeIncoming: '#C2471F',
  edgeOutgoing: '#1F4E79',
  dimNode: '#DBD3C3',
  dimEdge: '#E2DACB',
  synthetic: '#9A6A12',
  ok: '#3F6B46',
  danger: '#A8331F',
  label: '#2A251E',
  hoverChip: '#FBF7EE',
} as const

/** Blend two #rrggbb colors; used to fake alpha on WebGL edges. */
export function mixHex(from: string, to: string, t: number): string {
  const parse = (hex: string) =>
    /^#[0-9a-fA-F]{6}$/.test(hex)
      ? [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
      : [0, 0, 0]
  const a = parse(from)
  const b = parse(to)
  const c = a.map((value, i) => Math.round(value + (b[i] - value) * t))
  return `#${c.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Ink-tinted halo behind a hovered node. Accepts any #rrggbb; anything else
 * falls back to the vermilion accent.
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

export const FONT_STACK = '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", sans-serif'
export const MONO_STACK = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, "SF Mono", monospace'
export const DISPLAY_STACK = '"Iowan Old Style", "Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif'
