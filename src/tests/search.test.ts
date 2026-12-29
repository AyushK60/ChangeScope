import { describe, expect, it } from 'vitest'
import { searchModules } from '../graph/search'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'

describe('searchModules', () => {
  it('ranks the foundational hub first for "result"', () => {
    const hits = searchModules(SYNTHETIC_GRAPH, 'result')
    expect(hits[0]).toMatchObject({ id: 'packages/shared/src/result.ts', label: 'result' })
  })

  it('finds all cache modules deterministically', () => {
    const hits = searchModules(SYNTHETIC_GRAPH, 'cache')
    expect(hits.map((h) => h.id)).toEqual([
      'packages/data/src/cache/cache.ts',
      'packages/data/src/cache/cache-index.ts',
      'packages/data/src/cache/session-store.ts',
    ])
  })

  it('matches inside paths (segment fragments)', () => {
    const hits = searchModules(SYNTHETIC_GRAPH, 'middleware')
    expect(hits.map((h) => h.id)).toEqual(['apps/api/src/middleware/auth.ts'])
  })

  it('reports not-found as an empty list, never throws', () => {
    expect(searchModules(SYNTHETIC_GRAPH, 'zzz-not-present')).toEqual([])
  })

  it('ignores empty and whitespace-only queries', () => {
    expect(searchModules(SYNTHETIC_GRAPH, '')).toEqual([])
    expect(searchModules(SYNTHETIC_GRAPH, '   ')).toEqual([])
  })
})
