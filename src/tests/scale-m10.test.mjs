import { it,expect,vi,afterEach } from 'vitest'
import { runLocal } from '../ingest/local/run'
import { TIMEOUT } from '../ingest/local/paths'
import { buildLocal } from '../ingest/local/build'
import { readLocal,LOCAL_FILES } from '../ingest/local/read'
import { DEFAULT_MAX_FILES } from '../ingest/ingest'
import { buildGraphIndex,validateRepositoryGraph } from '../graph/graphUtils'
import { planRehearsal } from '../graph/rehearsal'

afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})
const input={kind:'folder',files:[]}
const run=(signal=new AbortController().signal)=>runLocal(input,'',5,signal,()=>{})
it('fails visibly without a worker instead of running synchronously',async()=>{
 vi.stubGlobal('Worker',undefined)
 await expect(run()).rejects.toThrow(/browser workers/)
})
it('terminates on timeout, startup error, message failure and explicit cancellation',async()=>{
 vi.useFakeTimers()
 let worker
 const terminate=vi.fn()
 vi.stubGlobal('Worker',class {
  constructor(){worker=this}
  terminate=terminate
  postMessage({id}){this.onmessage({data:{id:id-1,error:'stale'}})}
 })
 const timed=run()
 vi.advanceTimersByTime(TIMEOUT)
 await expect(timed).rejects.toThrow(/timed out/)
 for(const type of ['onerror','onmessageerror']){
   const p=run()
   worker[type]()
   await expect(p).rejects.toThrow(/worker unavailable/)
 }
 const controller=new AbortController()
 const stopped=run(controller.signal)
 controller.abort()
 await expect(stopped).rejects.toMatchObject({name:'AbortError'})
 expect(terminate).toHaveBeenCalledTimes(4)
})
it('bounds read concurrency, preserving deterministic order and byte accounting',async()=>{
 let active=0,max=0
 const files=Array.from({length:33},(_,i)=>({path:'r/'+i+'.ts',file:{size:1,arrayBuffer:async()=>{
   max=Math.max(++active,max)
   await Promise.resolve()
   active--
   return new Uint8Array([65]).buffer
 }}}))
 const result=await readLocal({kind:'folder',files},'',()=>{})
 expect(max).toBe(8)
 expect(result.used).toBe(33)
 expect([...result.files.keys()]).toEqual([...result.files.keys()].sort())
})
const selection=files=>({files,kind:'folder',total:files.size,skipped:{},used:0,packageJsonText:null,tsconfigText:null})
it('bounds dense input before cloning or rendering',()=>{
 const files=new Map([['a.ts',"import './b'\n".repeat(13000)],['b.ts',"import './a'\n".repeat(13000)]])
 expect(()=>buildLocal(selection(files))).toThrow(/25000/)
})
it('keeps full deep-chain counts and limits enumerated paths without affecting GitHub',()=>{
 expect(DEFAULT_MAX_FILES).toBe(160)
 expect(LOCAL_FILES).toBe(3000)
 const files=new Map(Array.from({length:LOCAL_FILES},(_,i)=>[i+'.ts',i?"import './"+(i-1)+"'":'']))
 const progress=vi.fn()
 const {graph}=buildLocal(selection(files),progress)
 expect(progress).toHaveBeenCalledTimes(Math.ceil(files.size/32))
 expect(validateRepositoryGraph(graph)).toEqual([])
 expect(graph.edges).toHaveLength(files.size-1)
 const plan=planRehearsal(graph,buildGraphIndex(graph),['0.ts'])
 expect(plan.totalCandidates).toBe(files.size-1)
 const far=plan.candidates.find(c=>c.id==='2999.ts')
 expect(far.hopDistance).toBe(2999)
 expect(far.pathsTruncated).toBe(true)
 expect(far.paths).toEqual([])
})
