/**
 * Guided tour model tests (M5): deterministic steps from real graph data,
 * skipped-not-faked steps, synthetic demo labelling, and bounded copy.
 */

import { describe, expect, it } from 'vitest'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildTour } from '../graph/tour'
import { graphOf } from './fixtures/rehearsalFixture'
import { TOUR_SYNTHETIC_NOTE, TOUR_NUMBERS_NOTE } from '../graph/tourCopy'

describe('tour on the synthetic fixture', () => {
  const index = buildGraphIndex(SYNTHETIC_GRAPH)
  const tour = buildTour(SYNTHETIC_GRAPH, index)

  it('produces exactly the six applicable steps in order', () => {
    // glance, hub, rehearsal, importer, cycle, next — the fixture has a hub
    // (result.ts, 7 direct importers), a widest importer, and a real cycle.
    expect(tour.steps.map((s) => s.id)).toEqual(['glance', 'hub', 'rehearsal', 'importer', 'cycle', 'next'])
    expect(tour.isSynthetic).toBe(true)
    expect(tour.steps).toHaveLength(6)
  })

  it('the hub step names result.ts with its real direct-importer count', () => {
    const hub = tour.steps.find((s) => s.id === 'hub')!
    expect(hub.target).toEqual({ kind: 'focus', moduleId: 'packages/shared/src/result.ts' })
    expect(hub.body.join(' ')).toContain('imported directly by 7 other parts')
    expect(hub.body.join(' ')).toContain('says nothing about quality or importance')
  })

  it('the rehearsal step uses the real transitive candidate count (19)', () => {
    const rehearsal = tour.steps.find((s) => s.id === 'rehearsal')!
    expect(rehearsal.body.join(' ')).toContain('up to 19 parts would be candidates')
    expect(rehearsal.body.join(' ')).toContain('not a prediction')
  })

  it('the cycle step names the cache loop members and stays non-judgemental', () => {
    const cycle = tour.steps.find((s) => s.id === 'cycle')!
    expect(cycle.target).toEqual({ kind: 'focus', moduleId: 'packages/data/src/cache/cache-index.ts' })
    const body = cycle.body.join(' ')
    expect(body).toContain('cache-index → cache → session-store')
    expect(body).toContain('not a defect')
  })

  it('every step targets a view that exists in the graph', () => {
    for (const step of tour.steps) {
      if (step.target.kind === 'focus') expect(index.nodeById.has(step.target.moduleId)).toBe(true)
      if (step.target.kind === 'group') expect(index.groupById.has(step.target.groupId)).toBe(true)
    }
  })

  it('the glance step carries languages and the synthetic coverage label', () => {
    const glance = tour.steps.find((s) => s.id === 'glance')!
    expect(glance.body.join(' ')).toContain('Languages in this graph: typescript')
    expect(glance.body.join(' ')).toContain('SYNTHETIC DEMO')
    expect(glance.target).toEqual({ kind: 'overview' })
  })
})

describe('tour skips steps that do not apply', () => {
  it('a graph with no cycles omits the cycle step (never faked)', () => {
    const graph = graphOf([['a.ts', 'b.ts'], ['b.ts', 'c.ts']])
    const tour = buildTour(graph, buildGraphIndex(graph))
    expect(tour.steps.map((s) => s.id)).toEqual(['glance', 'hub', 'rehearsal', 'importer', 'next'])
    expect(tour.steps.some((s) => s.id === 'cycle')).toBe(false)
  })

  it('a graph with no imports at all reduces to glance + next', () => {
    const graph = graphOf([])
    const tour = buildTour(graph, buildGraphIndex(graph))
    expect(tour.steps.map((s) => s.id)).toEqual(['glance', 'next'])
  })

  it('a real, truncated analysis states the cap honestly', () => {
    const graph = graphOf([['a.ts', 'b.ts']])
    const truncated: typeof graph = {
      ...graph,
      repository: { ...graph.repository, source: 'github', identity: 'owner/real' },
      coverage: {
        ...graph.coverage,
        stats: {
          filesAnalyzedByLanguage: { typescript: 160 },
          filesSkippedByReason: { 'beyond max-files cap': 42 },
          repositoryCodeFiles: 202,
          importsAnalyzed: 10,
          externalImports: 0,
          externalImportsByReason: {},
          unresolved: 0,
          dynamicImports: 0,
          requireSyntaxImports: 0,
        },
      },
    }
    const tour = buildTour(truncated, buildGraphIndex(truncated))
    const glance = tour.steps.find((s) => s.id === 'glance')!
    expect(glance.body.join(' ')).toContain('Only 160 of 202 repository code files were analyzed')
    expect(tour.isSynthetic).toBe(false)
  })
})

describe('tour copy honesty', () => {
  it('says every number comes from the graph, and the demo note names the synthetic fixture', () => {
    expect(TOUR_NUMBERS_NOTE).toContain('computed from the analyzed graph')
    expect(TOUR_SYNTHETIC_NOTE).toContain('SYNTHETIC DEMO')
    expect(TOUR_SYNTHETIC_NOTE).toContain('not a real repository')
  })
})
