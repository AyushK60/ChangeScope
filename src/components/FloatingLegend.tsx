/**
 * Interactive floating legend — semi-transparent, collapsible, top-right of the
 * graph. Explains area colors (derived from graph data) and connection kinds.
 * Hovering or pinning an entry temporarily emphasizes matching elements and
 * dims the rest (emphasis rules live in src/graph/legend, pure + tested).
 */

import { useState } from 'react'
import type { LegendHighlight, LegendModel, RelationshipLegendEntry } from '../graph/legend'
import { SIZE_DISCLAIMER, TERMS, moduleCount } from '../graph/plainLanguage'

interface FloatingLegendProps {
  legend: LegendModel
  highlight: LegendHighlight
  onHighlightChange: (highlight: LegendHighlight) => void
  /** Legends start compact by default; pass true to render expanded initially. */
  defaultOpen?: boolean
}

const RELATIONSHIP_TECHNICAL: Record<RelationshipLegendEntry['key'], string> = {
  incoming: TERMS.dependents.technical,
  outgoing: TERMS.dependencies.technical,
  'cross-group': 'edges connecting different groups',
  other: 'internal or context edges',
}

export function FloatingLegend({ legend, highlight, onHighlightChange, defaultOpen = false }: FloatingLegendProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [pinned, setPinned] = useState<string | null>(null)

  const hover = (value: LegendHighlight) => {
    onHighlightChange(value ?? (pinned ? pinnedToHighlight(pinned) : null))
  }
  const pin = (key: string, value: LegendHighlight) => {
    if (pinned === key) {
      setPinned(null)
      onHighlightChange(null)
    } else {
      setPinned(key)
      onHighlightChange(value)
    }
  }
  const pinnedHighlight = pinned ? pinnedToHighlight(pinned) : null
  const active = highlight ?? pinnedHighlight

  if (!open) {
    return (
      <button
        type="button"
        className="legend-pill"
        data-testid="legend-toggle"
        onClick={() => setOpen(true)}
        aria-expanded={false}
      >
        <span className="legend-pill-dots" aria-hidden>
          <i style={{ background: legend.groups[0]?.color ?? '#7d93a9' }} />
          <i style={{ background: legend.groups[1]?.color ?? '#7d93a9' }} />
          <i style={{ background: legend.groups[2]?.color ?? '#7d93a9' }} />
        </span>
        Legend
      </button>
    )
  }

  return (
    <aside className="floating-legend" data-testid="floating-legend" aria-label="Graph legend">
      <div className="legend-header">
        <span className="legend-title">Legend</span>
        <div className="legend-header-actions">
          {pinned && (
            <button type="button" className="legend-unpin" onClick={() => pin(pinned, null)} data-testid="legend-unpin">
              Unpin
            </button>
          )}
          <button type="button" className="legend-close" onClick={() => setOpen(false)} aria-label="Collapse legend">
            −
          </button>
        </div>
      </div>

      <div className="legend-section">
        <div className="legend-section-title">Areas {active?.kind === 'group' ? '· emphasizing' : ''}</div>
        <ul className="legend-list">
          {legend.groups.map((group) => {
            const isPinned = pinned === `group:${group.id}`
            const isDim = active != null && !(active.kind === 'group' && active.groupId === group.id)
            return (
              <li key={group.id}>
                <button
                  type="button"
                  className={`legend-entry${isDim ? ' dim' : ''}${isPinned ? ' pinned' : ''}`}
                  data-testid={`legend-group-${group.id}`}
                  onMouseEnter={() => hover({ kind: 'group', groupId: group.id })}
                  onMouseLeave={() => hover(null)}
                  onFocus={() => hover({ kind: 'group', groupId: group.id })}
                  onBlur={() => hover(null)}
                  onClick={() => pin(`group:${group.id}`, { kind: 'group', groupId: group.id })}
                  aria-pressed={isPinned}
                >
                  <span className="legend-dot" style={{ background: group.color }} aria-hidden />
                  <span className="legend-label">
                    {group.label}
                    <span className="legend-technical">{moduleCount(group.modules)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="legend-section">
        <div className="legend-section-title">Connections</div>
        <ul className="legend-list">
          {legend.relationships.map((rel) => {
            const isPinned = pinned === `rel:${rel.key}`
            const isDim = active != null && !(active.kind === 'relationship' && active.key === rel.key)
            return (
              <li key={rel.key}>
                <button
                  type="button"
                  className={`legend-entry${isDim ? ' dim' : ''}${isPinned ? ' pinned' : ''}`}
                  data-testid={`legend-rel-${rel.key}`}
                  onMouseEnter={() => hover({ kind: 'relationship', key: rel.key })}
                  onMouseLeave={() => hover(null)}
                  onFocus={() => hover({ kind: 'relationship', key: rel.key })}
                  onBlur={() => hover(null)}
                  onClick={() => pin(`rel:${rel.key}`, { kind: 'relationship', key: rel.key })}
                  aria-pressed={isPinned}
                >
                  <span className="legend-swatch" style={{ background: rel.color }} aria-hidden />
                  <span className="legend-label">
                    {rel.friendly} ({rel.count})
                    <span className="legend-technical">{RELATIONSHIP_TECHNICAL[rel.key]}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <p className="legend-note">{SIZE_DISCLAIMER}</p>
    </aside>
  )
}

function pinnedToHighlight(pinned: string): LegendHighlight {
  if (pinned.startsWith('group:')) return { kind: 'group', groupId: pinned.slice('group:'.length) }
  if (pinned.startsWith('rel:')) return { kind: 'relationship', key: pinned.slice('rel:'.length) as RelationshipLegendEntry['key'] }
  return null
}
