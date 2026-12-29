import { expect, it } from 'vitest'
import sample from '../../parallel/wave2/sample.history.json'
import { readHistory } from '../history/reader'
import { measure, adjacent } from '../history/evolution'
import { align, referenceLayout } from '../history/layout'
import { buildGraphIndex } from '../graph/graphUtils'
import { buildUniverse } from '../graph/universe'
import { diffGraphs } from '../graph/diff'

const fixture = () => readHistory(new File([JSON.stringify(sample)],'sample.history.json'))

it('matches the pair engine and never compares through missing samples',async()=>{
  const series = await fixture()
  const [a,b] = series.frames
  if(a.status !== 'ready' || b.status !== 'ready') throw Error()
  expect(adjacent(series,1)).toEqual(diffGraphs(a.graph,b.graph))
  for(const i of [0,2,3]) expect(adjacent(series,i)).toBeNull()
  expect(series.frames.map(f=>measure(f)?.modules)).toEqual([2,3,undefined,2])
  expect(measure(b)?.cycles[0].path.map(e=>[e.source,e.target])).toEqual([['app.ts','core.ts'],['core.ts','app.ts']])
  const reverse = adjacent({...series,frames:[b,a]},1)!
  expect(reverse.nodes.removed.map(n=>n.path)).toEqual(['test.ts'])
  expect(reverse.edges.removed.map(e=>[e.source,e.target])).toEqual([['core.ts','app.ts'],['test.ts','core.ts']])
  expect(reverse.cycles.broken[0].members).toEqual(['app.ts','core.ts'])
  expect(reverse.cycles.introduced).toHaveLength(0)
})

it('keeps shared coordinates stable without importing future modules or edges',async()=>{
  const series = await fixture()
  const reference = referenceLayout(series)
  const layouts = series.frames.flatMap(f=>f.status==='ready'?[align(buildUniverse(f.graph,buildGraphIndex(f.graph)),reference)]:[])
  const positions = layouts.map(l=>l.nodes.find(n=>n.id==='app.ts')!).map(({x,y})=>[x,y])
  expect(positions[0]).toEqual(positions[1])
  expect(layouts[0].nodes.some(n=>n.id==='test.ts')).toBe(false)
  expect(layouts.map(l=>l.edges.length)).toEqual([1,3,1])
  expect(series).toEqual(sample)
})
