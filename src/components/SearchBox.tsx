/** Keyboard-navigable module search with explicit not-found state. */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { RepositoryGraph } from '../graph/types'
import { searchModules } from '../graph/search'

interface SearchBoxProps {
  graph: RepositoryGraph
  onSelect: (moduleId: string) => void
}

export function SearchBox({ graph, onSelect }: SearchBoxProps) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const hits = useMemo(() => searchModules(graph, query), [graph, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  // Global keyboard shortcut: "/" focuses search.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === '/' && document.activeElement !== inputRef.current) {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const select = (id: string) => {
    onSelect(id)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (hits.length > 0) setOpen(true)
      setActiveIndex((i) => Math.min(i + 1, hits.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter') {
      if (open && hits[activeIndex]) {
        event.preventDefault()
        select(hits[activeIndex].id)
      }
    } else if (event.key === 'Escape') {
      event.stopPropagation() // Escape in search clears, does not trigger graph back
      setQuery('')
      setOpen(false)
    }
  }

  return (
    <div className="search-box" data-testid="search-box">
      <input
        ref={inputRef}
        type="search"
        value={query}
        placeholder="Search modules… ( / )"
        aria-label="Search modules by name or path"
        data-testid="search-input"
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
      />
      {open && query.trim().length > 0 && (
        <ul className="search-results" role="listbox" data-testid="search-results">
          {hits.length === 0 && (
            <li className="search-empty" role="status">
              No modules match “{query.trim()}”
            </li>
          )}
          {hits.map((hit, i) => (
            <li key={hit.id} role="option" aria-selected={i === activeIndex}>
              <button
                type="button"
                className={i === activeIndex ? 'search-hit active' : 'search-hit'}
                onMouseEnter={() => setActiveIndex(i)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(hit.id)}
              >
                <span className="hit-label">{hit.label}</span>
                <span className="hit-path">{hit.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
