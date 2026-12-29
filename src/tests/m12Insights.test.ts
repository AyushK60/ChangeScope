import { describe, expect, it } from 'vitest'
import { analyzeStructure } from '../graph/insights'
import { buildGraphIndex } from '../graph/graphUtils'
import type { RepositoryGraph, RelationType } from '../graph/types'

function fixture(ids: string[], links: [string, string, RelationType?][]): RepositoryGraph {
  return {
    schemaVersion: '0.1',
    repository: { source: 'synthetic', identity: 'insights', revision: null, analyzedAt: '2026-01-01', languages: ['typescript'] },
    nodes: ids.map(id => ({ id, path: id, language: 'typescript', groupId: 'one', kind: id === 'entry' ? 'entrypoint' : 'module' })),
    groups: [{ id: 'one', label: 'All', parentId: null, nodeIds: ids, method: 'explicit' }],
    edges: links.map(([source, target, relationType = 'import'], i) => ({
      id: 'edge-' + i, source, target, relationType,
      evidence: [{ file: source, line: i + 1, origin: 'fixture' }],
    })),
    coverage: { supportedFiles: ids.length, skippedFiles: 3, notes: ['partial'] },
    unresolved: [{ file: ids[0], specifier: 'outside', reason: 'external' }].slice(0, ids.length),
  }
}
const read = (graph: RepositoryGraph) => analyzeStructure(buildGraphIndex(graph))

describe('M12 directed structural facts', () => {
  it('counts only immediate neighbors on a chain with an isolated entry and incomplete coverage', () => {
    const g = fixture(['a','b','c','entry'], [['a','b'],['b','c']])
    g.unresolved.push({ file: 'c', specifier: './missing', reason: 'not found' })
    const r = read(g)
    expect(r.modules.map(m => [m.id,m.inDegree,m.outDegree])).toEqual([
      ['a',0,1], ['b',1,1], ['c',1,0], ['entry',0,0],
    ])
    expect(r.zero.map(m => m.id)).toEqual(['a','entry'])
    expect(r.total).toBe(2)
    expect(r.cycles).toEqual([])
  })
  it('ranks a diamond, deduplicates parallel relations and ignores repeated evidence', () => {
    const g = fixture(['z','c','a','b'], [['a','b'],['a','c'],['b','z'],['c','z'],['a','c','type-import']])
    g.edges[0].evidence.push({file:'a',line:9,origin:'fixture'})
    const before = structuredClone(g)
    const r = read(g)
    expect(r.incoming.map(row => [row.id,row.inDegree])).toEqual([['z',2],['b',1],['c',1],['a',0]])
    expect(r.outgoing[0]).toMatchObject({id:'a',outDegree:2})
    expect(r.total).toBe(4)
    expect(g).toEqual(before)
    expect(read({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() })).toEqual(r)
  })
  it('keeps root and nested directories distinct even inside a single group', () => {
    const r = read(fixture(['entry','a/b','a/c','a/sub/h'], [
      ['entry','a/b'],['a/b','a/c'],['a/b','a/sub/h'],['a/c','a/sub/h'],['a/c','a/sub/h','dynamic-import'],
    ]))
    expect([r.crossing,r.total]).toEqual([3,4])
    expect(r.boundaries).toEqual([
      {source:'a/',target:'a/sub/',count:2,from:'a/b',to:'a/sub/h'},
      {source:'',target:'a/',count:1,from:'entry',to:'a/b'},
    ])
  })
  it('reports one closed directed witness, never a reversed or invented link', () => {
    const g = fixture(['a','b','c','d'], [['a','c'],['c','b'],['b','a'],['b','d'],['d','b'],['a','a']])
    const index = buildGraphIndex(g)
    const before = structuredClone(index)
    const [cycle] = analyzeStructure(index).cycles
    expect(cycle.members).toEqual(['a','b','c','d'])
    expect(cycle.path.map(e => [e.source,e.target,e.id,e.evidence[0].line])).toEqual([
      ['a','c','edge-0',1],['c','b','edge-1',2],['b','a','edge-2',3],
    ])
    expect(cycle.path.some(e => e.source==='a' && e.target==='b')).toBe(false)
    expect(index).toEqual(before)
  })
  it('chooses the same evidence across locale order and input permutations', () => {
    const g = fixture(['0', 'z', 'ä'], [
      ['0', 'ä'], ['ä', '0'], ['0', 'z', 'type-import'], ['0', 'z'], ['z', '0'],
    ])
    const reversed = { ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() }
    for (const graph of [g, reversed]) {
      expect(read(graph).cycles[0].path.map(e => e.id)).toEqual(['edge-3', 'edge-4'])
    }
  })
  it('keeps a singleton loop and handles no modules', () => {
    const r = read(fixture(['s'],[['s','s']]))
    expect(r.modules[0]).toMatchObject({inDegree:1,outDegree:1})
    expect(r.cycles[0].path.map(e => e.id)).toEqual(['edge-0'])
    expect(r.crossing).toBe(0)
    expect(read(fixture([],[]))).toMatchObject({modules:[],cycles:[],total:0,crossing:0})
  })
  it('handles a large fan-in hub with lexical ties', () => {
    const ids = Array.from({length:1000},(_,i)=>'d/'+i)
    const r = read(fixture([...ids,'hub'],ids.map(id=>[id,'hub'])))
    expect(r.incoming[0]).toMatchObject({id:'hub',inDegree:1000,outDegree:0})
    expect(r.crossing).toBe(1000)
    expect(r.outgoing.slice(0,3).map(m=>m.id)).toEqual(['d/0','d/1','d/10'])
  })
  it('walks a 10k directed ring without recursion or enumerating paths', () => {
    const ids = Array.from({length:10000},(_,i)=>String(i))
    const index = buildGraphIndex(fixture(ids,ids.map((id,i)=>[id,ids[(i+1)%ids.length]])))
    const start = performance.now()
    const r = analyzeStructure(index)
    console.info('10k ring, analysis only, ms', Math.round(performance.now()-start))
    expect(r.cycles).toHaveLength(1)
    expect(r.cycles[0].path).toHaveLength(ids.length)
    expect(r.cycles[0].path.at(-1)?.target).toBe('0')
  })
})
