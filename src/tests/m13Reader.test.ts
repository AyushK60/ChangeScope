import { expect, it, vi } from 'vitest'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import sample from '../../scripts/fixtures/sample.history.json'
import { readHistory } from '../history/reader'
import { githubHistory, parseRequest } from '../history/github'
import { MAX_HISTORY_BYTES } from '../exchange/history'

const read = (value:unknown) => readHistory(new File([JSON.stringify(value)],'demo.history.json'))
it('accepts all four shared frames in order, and single Git frames', async () => {
  expect(await read(sample)).toEqual(sample)
  const sha = 'a'.repeat(64)
  const frame = sample.frames[0]
  const graph = frame.graph!
  const git = {...sample,origin:'git',frames:[{...frame,revision:sha,graph:{...graph,
    repository:{...graph.repository,revision:sha,source:'local'}}}]}
  expect(await read(git)).toEqual(git)
})

it('checks bytes before reading and rejects broken encodings', async () => {
  const arrayBuffer = vi.fn()
  await expect(readHistory({name:'a.history.json',size:MAX_HISTORY_BYTES+1,arrayBuffer} as unknown as File)).rejects.toThrow(/32 MiB/)
  expect(arrayBuffer).not.toHaveBeenCalled()
  await expect(readHistory(new File([new Uint8Array([255])],'a.history.json'))).rejects.toThrow(/UTF-8/)
})

it('fails closed on provenance, paths, evidence, graph, coverage and limit violations', async () => {
  const f = sample.frames[0], g = f.graph!, edge = g.edges[0]
  for (const patch of [{identity:'C:/tmp'}, {origin:'git'}, {frames:[]}, {frames:[f,f]}, {frames:Array(21).fill(f)},
    {frames:[{...f,status:'missing',reason:'limit'}]}, {frames:[{...f,committedAt:'2026-02-30T00:00:00Z'}]}])
    await expect(read({...sample,...patch})).rejects.toThrow()
  for (const patch of [{repository:{...g.repository,revision:'other'}}, {source:'secret'}, {nodes:[null]},
    {nodes:[{...g.nodes[0],path:'../app.ts'}]}, {groups:[{...g.groups[0],parentId:'(root)'}]},
    {edges:[edge,edge]}, {edges:[{...edge,target:'unknown'}]}, {edges:[{...edge,evidence:[]}]},
    ...[{line:0},{file:edge.target},{origin:'<img>'},{origin:'C:\\Users\\person\\repo'},{origin:'/tmp/local'},{column:1.5}].map(change=>({edges:[{...edge,evidence:[{...edge.evidence[0],...change}]}]})),
    {unresolved:[{}]}, {coverage:{...g.coverage,stats:{...g.coverage.stats,externalImports:-1}}}])
    await expect(read({...sample,frames:[{...f,graph:{...g,...patch}}]})).rejects.toThrow()
})

it('pins branches, keeps missing slots, deduplicates aliases and replays pinned snapshots offline', async () => {
  const sha = 'a'.repeat(40), date = '2024-04-12T00:00:00Z'
  const fetcher = vi.fn(async (url:string) => {
    if (url.includes('gone')) return Response.json({}, {status:404})
    if (url.includes('commits')) return Response.json({sha,commit:{committer:{date}}})
    if (url.includes('trees')) return Response.json({tree:[{path:'a.ts',type:'blob',mode:'100644',sha:'f'.repeat(40),size:12}],truncated:false})
    return Response.json({content:btoa('export {}'),encoding:'base64'})
  })
  const cache = new Map()
  const run = (refs:string) => githubHistory(parseRequest('x/y',refs),cache,new AbortController().signal,vi.fn(),fetcher)
  const result = await run('main gone alias')
  expect(result.frames).toMatchObject([{revision:sha,committedAt:date,status:'ready',graph:{nodes:[{path:'a.ts'}]}},
    {status:'unresolved',reason:'unavailable'}, {reason:'duplicate'}])
  fetcher.mockClear()
  expect((await run(sha)).frames[0]).toMatchObject({cached:true})
  expect(fetcher).not.toHaveBeenCalled()
  expect((await run('b'.repeat(40))).frames[0].status).toBe('missing')
})

it('rejects bad requests, stops for rate limits and discards cancellation',async()=>{
  for (const refs of ['a a','a b c d e f g','../a','']) expect(()=>parseRequest('x/y',refs)).toThrow()
  expect(()=>parseRequest('https://evil.invalid/x/y','main')).toThrow()
  const abort = new AbortController()
  const fetcher = vi.fn(async()=>Response.json({}, {status:429}))
  const run = ()=>githubHistory(parseRequest('x/y','a b'),new Map(),abort.signal,vi.fn(),fetcher)
  expect((await run()).frames).toMatchObject([{reason:'limit'},{reason:'limit'}])
  expect(fetcher).toHaveBeenCalledTimes(1)
  abort.abort()
  await expect(run()).rejects.toThrow()
})

it('reads mixed-language graph builder output and rejects reserved map IDs',async()=>{
  const revision = 'd'.repeat(40), identity = 'A project'
  const {graph} = buildRepositoryGraphFromFiles({
    source:'local', revision, identity, languages:[], analyzedAt:'2026-01-01T00:00:00Z',
  }, new Map([
    ['src/a.ts',"import '../lib/b'; import './missing'"],
    ['lib/b.ts','export {}'],
    ['tools/test.py','import sys'],
  ]), {packageJsonText:null,tsconfigText:null})
  const bundle = {format:sample.format,identity,origin:'git',frames:[{revision,committedAt:null,status:'ready',graph}]}
  expect(await read(bundle)).toEqual(bundle)
  expect(graph.unresolved).toHaveLength(1)
  for(const id of ['agg:src->lib','/tmp/local','C:/local']) {
    graph.edges[0].id=id
    await expect(read(bundle)).rejects.toThrow(/edge ID/)
  }
})

it('retries incomplete blob downloads instead of replaying a transient partial result',async()=>{
  const sha='d'.repeat(40)
  const cache=new Map()
  let fail = true
  const fetcher=async (url:string)=>{
    if(url.includes('commits')) return Response.json({sha})
    if(url.includes('trees')) return Response.json({truncated:false,tree:['a','b'].map(c=>({
      type:'blob',mode:'100644',path:c+'.ts',size:10,sha:c.repeat(40),
    }))})
    if(fail && url.endsWith('b')) return Response.json({}, {status:502})
    return Response.json({content:btoa('export {}'),encoding:'base64'})
  }
  const run=()=>githubHistory(parseRequest('x/y',sha),cache,new AbortController().signal,vi.fn(),fetcher)
  expect((await run()).frames[0]).toMatchObject({status:'ready',graph:{coverage:{supportedFiles:1}}})
  expect(cache.size).toBe(0)
  fail=false
  expect((await run()).frames[0]).toMatchObject({status:'ready',graph:{coverage:{supportedFiles:2}}})
  expect(cache.size).toBe(1)
})

it('reports excessive GitHub evidence as a limit and still opens the next pin', async () => {
  const first = 'a'.repeat(40), second = 'b'.repeat(40)
  const sources = new Map([
    ['c'.repeat(40), "import './b'\n".repeat(4097)],
    ['d'.repeat(40), 'export {}'],
  ])
  const fetcher = async (url:string) => {
    const sha = new URL(url).pathname.split('/').pop()!
    if (url.includes('/commits/')) return Response.json({sha})
    if (url.includes('/trees/')) return Response.json({truncated:false,
      tree:[...sources].map(([id,body],i)=>({
        path:i?'b.ts':'a.ts',type:'blob',mode:'100644',sha:id,size:body.length,
      })).slice(sha===first?0:1)})
    return Response.json({content:btoa(sources.get(sha)!),encoding:'base64'})
  }
  const result = await githubHistory(parseRequest('team/demo',first+' '+second),new Map(),
    new AbortController().signal,vi.fn(),fetcher)
  expect(result.frames).toMatchObject([
    {revision:first,status:'missing',reason:'limit'},
    {revision:second,status:'ready'},
  ])
})
