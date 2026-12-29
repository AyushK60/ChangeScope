import { expect, it } from 'vitest'
import fixture from '../../scripts/m14-demo.history.json'
import { HISTORY_FORMAT, MAX_HISTORY_BYTES, type HistoryBundle } from '../exchange/history'
import { buildGraphIndex, validateRepositoryGraph } from '../graph/graphUtils'
import { diffGraphs } from '../graph/diff'
import { planRehearsal } from '../graph/rehearsal'
import { readLocal } from '../ingest/local/read'
import { buildLocal } from '../ingest/local/build'
import { analyze } from '../../cli/engine'

const bundle = fixture as HistoryBundle
it('preserves the contracted frame order and ready graph evidence from real Git objects',()=>{
  expect(bundle.format).toBe(HISTORY_FORMAT)
  expect(bundle.origin).toBe('git')
  expect(new TextEncoder().encode(JSON.stringify(bundle)).length).toBeLessThan(MAX_HISTORY_BYTES)
  expect(bundle.frames.map(f=>f.status)).toEqual(['ready','ready','missing','ready'])
  expect(new Set(bundle.frames.map(f=>f.revision)).size).toBe(4)
  for (const [i,f] of bundle.frames.entries()) {
    expect(f.revision).toMatch(/^[a-f0-9]{40}$/)
    expect(f.committedAt).toBe('2025-01-0'+(i+1)+'T00:00:00.000Z')
    if (f.status==='missing') {
      expect(f).not.toHaveProperty('graph')
      continue
    }
    expect(f.graph.repository).toMatchObject({source:'local',identity:bundle.identity,revision:f.revision})
    expect(validateRepositoryGraph(f.graph)).toEqual([])
    for (const edge of f.graph.edges) expect(edge.evidence[0]).toMatchObject({file:edge.source,line:1})
  }
  const [a,b]=bundle.frames
  if (a.status!=='ready'||b.status!=='ready') throw Error('missing comparison')
  const diff=diffGraphs(a.graph,b.graph)
  expect(diff.edges.added).toHaveLength(2)
  expect(diff.cycles.introduced).toHaveLength(1)
  expect(diff.nodes.modified.map(n=>n.id)).toEqual(['src/core file.ts'])
})

it('matches browser folder input, aliases, Python, skipped files and reverse candidates',async()=>{
  const files=Object.entries({
    'tsconfig.json':'{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
    'src/app.ts':"import '@/core'; import './absent'",
    'src/core.ts':'export const n=1',
    'test.ts':"import './src/app'",
    'pkg/__init__.py':'',
    'pkg/a.py':'from . import b',
    'pkg/b.py':'pass',
    'skip/ignored.ts':'',
  }).map(([path,text])=>({path,file:new File([text],path)}))
  const browser=buildLocal(await readLocal({kind:'folder',files:files.map(f=>({...f,path:'repo/'+f.path}))},'skip',()=>{})).graph
  const cli=await analyze(files,'skip',{},'Local folder',null,new Date(browser.repository.analyzedAt))
  expect(cli).toEqual(browser)
  expect(cli.edges.map(e=>[e.source,e.target])).toContainEqual(['pkg/a.py','pkg/b.py'])
  expect(cli.unresolved.map(r=>r.specifier)).toContain('./absent')
  const plan=planRehearsal(cli,buildGraphIndex(cli),['src/core.ts'])
  expect(plan.candidates.map(c=>[c.path,c.hopDistance])).toEqual([['src/app.ts',1],['test.ts',2]])
})
