import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildGroupColorMap, colorOf, hueForIndex, FALLBACK_GROUP_COLOR } from '../graph/groupColors'
import { buildLegendModel, edgeMatchesHighlight, nodeMatchesHighlight } from '../graph/legend'
import { buildFocusModel, buildOverviewModel } from '../graph/viewModel'
import { IMPACT_DISCLAIMER, SIZE_DISCLAIMER, TERMS } from '../graph/plainLanguage'

const index = buildGraphIndex(SYNTHETIC_GRAPH)
const groupIds = SYNTHETIC_GRAPH.groups.map((g) => g.id)
const colors = buildGroupColorMap(groupIds)

describe('buildGroupColorMap (colors derived from graph data, never hardcoded)', () => {
  it('covers every group in the graph', () => {
    for (const id of groupIds) expect(colors.has(id)).toBe(true)
  })

  it('is deterministic for the same group order, and covers ids regardless of order', () => {
    expect(buildGroupColorMap(groupIds).get(groupIds[0])).toBe(colors.get(groupIds[0]))
    const reversed = buildGroupColorMap([...groupIds].reverse())
    for (const id of groupIds) expect(reversed.has(id)).toBe(true)
  })

  it('produces hex colors with distinct hues for the fixture groups', () => {
    for (const id of groupIds) expect(colors.get(id)).toMatch(/^#[0-9a-f]{6}$/i)
    const hues = groupIds.map((_, i) => hueForIndex(i))
    for (let i = 0; i < hues.length; i += 1) {
      for (let j = i + 1; j < hues.length; j += 1) {
        const distance = Math.abs(hues[i] - hues[j])
        const circular = Math.min(distance, 360 - distance)
        expect(circular).toBeGreaterThanOrEqual(25)
      }
    }
  })

  it('falls back for unknown group ids', () => {
    expect(colorOf(colors, 'g:does-not-exist')).toBe(FALLBACK_GROUP_COLOR)
  })
})

describe('legend model (derived from the current graph + view)', () => {
  const overviewModel = buildOverviewModel(SYNTHETIC_GRAPH, index)

  it('lists areas with labels and colors from graph data', () => {
    const legend = buildLegendModel(SYNTHETIC_GRAPH, overviewModel, colors)
    expect(legend.groups.map((g) => g.id)).toEqual(groupIds)
    expect(legend.groups.find((g) => g.id === 'g:packages/core')?.label).toBe('packages / core')
    expect(legend.groups.every((g) => g.modules > 0)).toBe(true)
  })

  it('counts relationship kinds from the current view model', () => {
    const legend = buildLegendModel(SYNTHETIC_GRAPH, overviewModel, colors)
    // Overview aggregates exactly 7 cross-group import bundles, no direction focus.
    expect(legend.relationships.find((r) => r.key === 'cross-group')?.count).toBe(7)
    expect(legend.relationships.some((r) => r.key === 'incoming' || r.key === 'outgoing')).toBe(false)
  })

  it('counts incoming/outgoing in a focus view', () => {
    const focusModel = buildFocusModel(SYNTHETIC_GRAPH, index, 'packages/shared/src/result.ts', 1)
    const legend = buildLegendModel(SYNTHETIC_GRAPH, focusModel, colors)
    expect(legend.relationships.find((r) => r.key === 'incoming')?.count).toBe(8)
  })

  it('excludes presentation edges hidden by the current view (counts what is visible)', () => {
    // The App passes the whole universe presentation; hidden edges must not inflate counts.
    const legend = buildLegendModel(SYNTHETIC_GRAPH, {
      edges: [
        { role: 'cross-group', visible: true },
        { role: 'cross-group', visible: false },
        { role: 'cross-group', visible: false },
        { role: 'internal', visible: true },
        { role: 'incoming', visible: false },
      ],
    }, colors)
    expect(legend.relationships.find((r) => r.key === 'cross-group')?.count).toBe(1)
    expect(legend.relationships.find((r) => r.key === 'other')?.count).toBe(1)
    expect(legend.relationships.some((r) => r.key === 'incoming')).toBe(false)
  })
})

describe('legend highlight rules (pure)', () => {  it('group highlight matches only that group’s nodes', () => {
    const highlight = { kind: 'group' as const, groupId: 'g:tools' }
    expect(nodeMatchesHighlight({ groupKey: 'g:tools' }, highlight)).toBe(true)
    expect(nodeMatchesHighlight({ groupKey: 'g:apps/web' }, highlight)).toBe(false)
    expect(nodeMatchesHighlight({ groupKey: 'g:apps/web' }, null)).toBe(true)
  })

  it('relationship highlights match by edge role; "other" covers internal/default', () => {
    const incoming = { kind: 'relationship' as const, key: 'incoming' as const }
    expect(edgeMatchesHighlight({ role: 'incoming' }, { sourceGroup: '', targetGroup: '' }, incoming)).toBe(true)
    expect(edgeMatchesHighlight({ role: 'outgoing' }, { sourceGroup: '', targetGroup: '' }, incoming)).toBe(false)
    const other = { kind: 'relationship' as const, key: 'other' as const }
    expect(edgeMatchesHighlight({ role: 'internal' }, { sourceGroup: '', targetGroup: '' }, other)).toBe(true)
    expect(edgeMatchesHighlight({ role: 'default' }, { sourceGroup: '', targetGroup: '' }, other)).toBe(true)
    expect(edgeMatchesHighlight({ role: 'cross-group' }, { sourceGroup: '', targetGroup: '' }, other)).toBe(false)
  })

  it('group highlights keep edges touching that group visible', () => {
    const highlight = { kind: 'group' as const, groupId: 'g:tools' }
    expect(
      edgeMatchesHighlight({ role: 'cross-group' }, { sourceGroup: 'g:tools', targetGroup: 'g:packages/data' }, highlight),
    ).toBe(true)
    expect(
      edgeMatchesHighlight({ role: 'cross-group' }, { sourceGroup: 'g:apps/web', targetGroup: 'g:packages/data' }, highlight),
    ).toBe(false)
  })
})

describe('plain-language terms (truthful, non-technical first)', () => {
  it('covers the required concepts', () => {
    for (const key of ['module', 'dependencies', 'dependents', 'impact', 'cycle'] as const) {
      expect(TERMS[key].friendly.length).toBeGreaterThan(3)
      expect(TERMS[key].technical.length).toBeGreaterThan(3)
    }
  })

  it('never frames counts as quality, certainty or risk', () => {
    for (const text of [IMPACT_DISCLAIMER, SIZE_DISCLAIMER, ...Object.values(TERMS).map((t) => t.friendly)]) {
      expect(text.toLowerCase()).not.toContain('vulnerab')
      expect(text.toLowerCase()).not.toContain('certain failure')
      expect(text.toLowerCase()).not.toContain('risk score')
    }
  })
})
