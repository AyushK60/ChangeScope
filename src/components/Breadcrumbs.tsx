/** Repository > group > module breadcrumbs + back button. Keyboard accessible. */

import type { View } from '../state/navigation'
import type { GraphIndex } from '../graph/graphUtils'
import { moduleLabel } from '../graph/graphUtils'

interface BreadcrumbsProps {
  repoIdentity: string
  view: View
  index: GraphIndex
  canGoBack: boolean
  onNavigate: (view: View) => void
  onBack: () => void
}

export function Breadcrumbs({ repoIdentity, view, index, canGoBack, onNavigate, onBack }: BreadcrumbsProps) {
  const group = view.kind === 'group' ? index.groupById.get(view.groupId) : undefined
  const focusGroup =
    view.kind === 'focus' ? index.groupById.get(index.nodeById.get(view.moduleId)?.groupId ?? '') : undefined

  const items: Array<{ key: string; label: string; navigate?: View; current?: boolean }> = [
    { key: 'repo', label: repoIdentity, navigate: { kind: 'overview' }, current: view.kind === 'overview' },
  ]
  if (view.kind === 'group' && group) {
    items.push({ key: group.id, label: group.label, current: true })
  }
  if (view.kind === 'focus') {
    if (focusGroup) {
      items.push({ key: focusGroup.id, label: focusGroup.label, navigate: { kind: 'group', groupId: focusGroup.id } })
    }
    items.push({ key: view.moduleId, label: moduleLabel(view.moduleId), current: true })
  }

  return (
    <nav className="breadcrumbs" aria-label="Graph location" data-testid="breadcrumbs">
      <button
        type="button"
        className="back-button"
        onClick={onBack}
        disabled={!canGoBack}
        aria-label="Go back to previous view"
        data-testid="back-button"
      >
        <span aria-hidden>←</span> <span className="back-label">Back</span>
      </button>
      <ol className="crumb-list">
        {items.map((item, i) => (
          <li key={item.key} className="crumb">
            {i > 0 && (
              <span className="crumb-sep" aria-hidden>
                /
              </span>
            )}
            {item.navigate && !item.current ? (
              <button type="button" className="crumb-link" onClick={() => onNavigate(item.navigate as View)}>
                {item.label}
              </button>
            ) : (
              <span className="crumb-current" aria-current={item.current ? 'page' : undefined}>
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
