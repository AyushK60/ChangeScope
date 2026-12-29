import { afterEach, expect, it, vi } from 'vitest'
import { createGitHubClientOptions, GitHubError, GitHubRateLimitError } from '../ingest/github'
import { ingestRevisionPair } from '../ingest/revisionPair'
import { ingestPublicRepo } from '../ingest/ingest'
import { coreQuota, quotaHeaders } from '../ingest/quota'
import { createAnalysisStore } from '../state/analysisStore'
import { fakeFetch, fakeStorage } from './helpers/hostile'

afterEach(() => vi.unstubAllGlobals())
const repo = '/repos/team/demo'
const sha = 'a'.repeat(40)
const blob = {body:{encoding:'base64',content:btoa('export const a = 1')}}
const tree = {tree:['a.ts','b.ts'].map(path => ({path,type:'blob',sha:'same',size:18}))}
const routes = {
  [repo]:{body:{full_name:'team/demo',default_branch:'main'}},
  [repo+'/commits/main']:{body:{sha}},
  [repo+'/git/trees/'+sha]:{body:tree},
  [repo+'/git/blobs/same']:blob,
}

it('treats 429 without headers and secondary 403 as throttling, preserving permission errors', async () => {
  for(const response of [{status:429},{status:403,headers:{'retry-after':'20'}},
    {status:403,body:{message:'You have exceeded a secondary rate limit'}}]){
    const client=createGitHubClientOptions(null,fakeFetch({[repo]:response}))
    await expect(client.fetchJson(repo)).rejects.toBeInstanceOf(GitHubRateLimitError)
  }
  const denied=fakeFetch({[repo]:{status:403,body:{message:'Forbidden'}}})
  await expect(createGitHubClientOptions(null,denied).fetchJson(repo)).rejects.toBeInstanceOf(GitHubError)
})

it('reads quota numbers and retry dates without treating malformed values as zero',()=>{
  const time=Date.UTC(2030,0,1)
  expect(quotaHeaders(new Headers({'retry-after':'45','x-ratelimit-remaining':' '}),time))
    .toMatchObject({remaining:null,retry:time+45000})
  expect(quotaHeaders(new Headers({'retry-after':new Date(time+30000).toUTCString()}),time).retry).toBe(time+30000)
  expect(coreQuota({resources:{core:{remaining:7,limit:60,reset:time/1000}}})).toMatchObject({remaining:7,limit:60,reset:time})
  expect(()=>coreQuota({})).toThrow()
})

it('budgets distinct blobs including manifests before fetching any content',async()=>{
  const fetchLike=fakeFetch({...routes,[repo+'/git/trees/'+sha]:{
    body:{tree:[...tree.tree,{path:'package.json',type:'blob',sha:'other',size:2}]},
    headers:{'x-ratelimit-remaining':'1'}}})
  await expect(ingestPublicRepo('team/demo',{fetchLike})).rejects.toMatchObject({name:'GitHubBudgetError'})
  expect(fetchLike.log.urls).toHaveLength(3)
})

it('shares identical Git content without merging the modules, even on the last allowed request',async()=>{
  const fetchLike=fakeFetch({...routes,[repo+'/git/trees/'+sha]:{body:tree,headers:{'x-ratelimit-remaining':'1'}},
    [repo+'/git/blobs/same']:{...blob,headers:{'x-ratelimit-remaining':'0'}}})
  const graph=(await ingestPublicRepo('team/demo',{fetchLike})).graph
  expect(graph.nodes.map(n=>n.id)).toEqual(['a.ts','b.ts'])
  expect(fetchLike.log.urls).toHaveLength(4)
})

it('never converts a blob or configuration throttle into a partial success',async()=>{
  for(const path of ['c.ts','package.json','tsconfig.json']){
    const fetchLike=fakeFetch({...routes,[repo+'/git/trees/'+sha]:{
      body:{tree:[...tree.tree,{path,type:'blob',sha:'other',size:2}]}},[repo+'/git/blobs/other']:{status:429}})
    await expect(ingestPublicRepo('team/demo',{fetchLike})).rejects.toBeInstanceOf(GitHubRateLimitError)
  }
})

it('rechecks the branch, reuses an unchanged pin and fetches a changed pin',async()=>{
  const next='b'.repeat(40)
  let revision=sha
  const fetchLike=fakeFetch({...routes,[repo+'/commits/main']:()=>({body:{sha:revision}}),[repo+'/git/trees/'+next]:{body:tree}})
  vi.stubGlobal('fetch',fetchLike)
  const store=createAnalysisStore({storage:fakeStorage()})
  async function survey(){
    store.analyze('team/demo')
    await vi.waitFor(()=>expect(store.getSnapshot().analysis.kind).toBe('ready'))
  }
  await survey()
  expect(fetchLike.log.urls).toHaveLength(4)
  await survey()
  expect(fetchLike.log.urls).toHaveLength(6)
  revision=next
  await survey()
  expect(fetchLike.log.urls).toHaveLength(10)
})

it('accepts successful in-flight responses after consuming the last request', async () => {
  const transport = fakeFetch({
    '/slow': { body: 1, headers: { 'x-ratelimit-remaining': '1' }, delayMs: 20 },
    '/last': { body: 2, headers: { 'x-ratelimit-remaining': '0' } },
  })
  const { fetchJson } = createGitHubClientOptions(null, transport)
  const results = await Promise.all([fetchJson('/slow'), fetchJson('/last')])
  expect(results.map(r => r.data)).toEqual([1, 2])
  await expect(fetchJson('/extra')).rejects.toBeInstanceOf(GitHubRateLimitError)
  expect(transport.log.urls).toHaveLength(2)
})

it('aborts superseded survey and comparison requests before fetching any further objects', async () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    const signal = init.signal!
    signals.push(signal)
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  const store = createAnalysisStore({ storage: fakeStorage() })
  store.analyze('team/demo')
  store.compare({ repo: 'team/demo', before: 'main', after: 'next' })
  store.loadDemo()
  expect(signals.map(signal => signal.aborted)).toEqual([true, true])
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(store.getSnapshot().analysis.kind).toBe('ready')
})

it('keeps transport exception details out of user-visible errors', async () => {
  const client = createGitHubClientOptions('example', async () => { throw Error('private request context') })
  await expect(client.fetchJson(repo)).rejects.toThrow('Network request to api.github.com failed. Check the connection and retry.')
})

it('checks comparison quota before downloading distinct source and configuration objects', async () => {
  const fetchLike = fakeFetch({ ...routes, [repo + '/git/trees/' + sha]: {
    body: { tree: [...tree.tree, { path: 'tsconfig.json', type: 'blob', sha: 'other', size: 2 }] },
    headers: { 'x-ratelimit-remaining': '1' },
  } })
  await expect(ingestRevisionPair({ repo: 'team/demo', before: 'main', after: 'main' }, { fetchLike }))
    .rejects.toMatchObject({ name: 'GitHubBudgetError' })
  expect(fetchLike.log.urls.some(url => url.includes('/blobs/'))).toBe(false)
})

it('does not present a comparison when resolver configuration failed to download', async () => {
  const fetchLike = fakeFetch({ ...routes, [repo + '/git/trees/' + sha]: {
    body: { tree: [...tree.tree, { path: 'package.json', type: 'blob', sha: 'missing', size: 2 }] },
  } })
  await expect(ingestRevisionPair({ repo: 'team/demo', before: 'main', after: 'main' }, { fetchLike }))
    .rejects.toThrow(/configuration download incomplete/)
})

it('enforces decoded byte limits for multibyte sources in surveys and comparisons', async () => {
  const fetchLike = fakeFetch({ ...routes, [repo + '/git/trees/' + sha]: {
    body: { tree: [tree.tree[0], { path: 'large.ts', type: 'blob', sha: 'large', size: 1 }] },
  }, [repo + '/git/blobs/large']: { body: { encoding: 'base64', content: btoa('\xc3\xa9'.repeat(16)) } } })
  const options = { fetchLike, maxFileBytes: 20 }
  const survey = await ingestPublicRepo('team/demo', options)
  const pair = await ingestRevisionPair({ repo: 'team/demo', before: 'main', after: 'main' }, options)
  for (const graph of [survey.graph, pair.after.graph]) expect(graph.nodes.map(n => n.id)).toEqual(['a.ts'])
})
