import { expect, it } from 'vitest'
import sample from '../../scripts/fixtures/sample.history.json'
import { HISTORY_FORMAT, MAX_HISTORY_BYTES, MAX_HISTORY_FRAMES, type HistoryBundle } from '../exchange/history'
import { validateRepositoryGraph } from '../graph/graphUtils'
import { diffGraphs } from '../graph/diff'

it('keeps the shared synthetic history, directed deltas and gap consistent', () => {
  const bundle = sample as HistoryBundle
  expect(bundle.format).toBe(HISTORY_FORMAT)
  expect(bundle.origin).toBe('synthetic')
  expect(JSON.stringify(bundle).length).toBeLessThan(MAX_HISTORY_BYTES)
  expect(bundle.frames.length).toBeLessThanOrEqual(MAX_HISTORY_FRAMES)
  expect(bundle.frames.map(f => f.status)).toEqual(['ready','ready','missing','ready'])
  for (const f of bundle.frames) {
    if (f.status === 'missing') continue
    expect(f.graph.repository).toMatchObject({ identity: bundle.identity, revision:f.revision, source:'synthetic' })
    expect(validateRepositoryGraph(f.graph)).toEqual([])
  }
  const [a,b] = bundle.frames
  if (a.status !== 'ready' || b.status !== 'ready') throw Error('Missing test pair')
  const diff = diffGraphs(a.graph,b.graph)
  expect(diff.nodes.added.map(n=>n.path)).toEqual(['test.ts'])
  expect(diff.edges.added).toHaveLength(2)
  expect(b.graph.edges.map(e=>[e.source,e.target])).toContainEqual(['core.ts','app.ts'])
})
