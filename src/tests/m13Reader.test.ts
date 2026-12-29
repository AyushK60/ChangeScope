import { expect, it, vi } from 'vitest'
import sample from '../../parallel/wave2/sample.history.json'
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
    ...[{line:0},{file:edge.target},{origin:'<img>'},{column:1.5}].map(change=>({edges:[{...edge,evidence:[{...edge.evidence[0],...change}]}]})),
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
