import { preview, createServer } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { zipSync, strToU8 } from '../tmp/node_modules/fflate/esm/index.mjs'
import { cpus, totalmem, platform } from 'node:os'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const baseline=process.argv.includes('--m9')
const integration=process.argv.includes('--integration')
const out=integration?'docs/screenshots/m12.5':'docs/screenshots/m10'
mkdirSync(out,{recursive:true})
const base=resolve(integration?'test-results/integration-scale':'test-results/track-a-scale')
const ssr=await createServer({configFile:false,server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true}})
const {buildLocal}=await ssr.ssrLoadModule('/src/ingest/local/build.ts')
const {LOCAL_FILES}=await ssr.ssrLoadModule('/src/ingest/local/read.ts')
const {buildGraphIndex}=await ssr.ssrLoadModule('/src/graph/graphUtils.ts')
const {planRehearsal}=await ssr.ssrLoadModule('/src/graph/rehearsal.ts')
await ssr.close()
assert.equal(LOCAL_FILES,baseline?160:3000)
const server=await preview({preview:{host:'127.0.0.1',port:5173,strictPort:true}})
const browser=await chromium.launch({...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),args:['--enable-unsafe-swiftshader']})
const results={commit:execFileSync('git',['rev-parse','HEAD']).toString().trim(),cpu:cpus()[0].model,threads:cpus().length,ram:totalmem(),os:platform(),node:process.version,edge:browser.version(),cap:LOCAL_FILES,rows:[],errors:[]}
const file=out+'/'+(baseline?'baseline':'scale')+'.json'
const save=()=>writeFileSync(file,JSON.stringify(results,null,2)+'\n')
const page=await browser.newPage({viewport:{width:1440,height:950},reducedMotion:'reduce'})
page.setDefaultTimeout(30000)
page.on('pageerror',e=>results.errors.push(e.message))
page.on('console',m=>{if(m.type()==='error')results.errors.push(m.text())})
await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:5173/')?route.continue():route.abort())
// Observe worker responses in the test realm only. Never enable production debug APIs.
await page.addInitScript(()=>{
 window.Worker=class extends Worker{
   constructor(...args){
     super(...args)
     this.addEventListener('message',({data})=>{
       if(data.result)window.observed=data.result.graph
     })
   }
 }
})
const id=s=>page.getByTestId(s)
const click=s=>id(s).click()
const frame=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
const name=i=>'g'+String(i%10).padStart(2,'0')+'/n'+String(i).padStart(5,'0')+'.ts'
const now=()=>Math.round(performance.now())
function fixture(n){
 const root=resolve(base,String(n),'fixture')
 const files=new Map(),packed={}
 let bytes=0
 for(let i=0;i<n;i++){
   // First half forms a chain, second quarter imports the hub,
   // next tenth forms a cycle, remaining files are disconnected.
   const to=i<n/2 ? i-1 : i<3*n/4 ? 0 : i<.85*n ? (i+1===.85*n ? .75*n : i+1) : -1
   const path=name(i)
   const body=integration?Array.from({length:16},(_,j)=>
     'export function value'+j+'(items: number[]) { return items.filter(x => x > '+(i+j)+').reduce((a,b) => a+b, 0) }\n'
   ).join(''):''
   const text=(to>=0?"import '../"+name(to).slice(0,-3)+"'\n":'')+'export const n='+i+'\n'+body
   const absolute=resolve(root,path)
   mkdirSync(dirname(absolute),{recursive:true})
   if(!existsSync(absolute)||readFileSync(absolute,'utf8')!==text)writeFileSync(absolute,text)
   files.set(path,text)
   bytes+=text.length
   packed['fixture/'+path]=strToU8(text)
 }
 const archive=root+'.zip'
 const zip=zipSync(packed,{level:1,mtime:new Date(2020,0,1)})
 writeFileSync(archive,zip)
 const selected=new Map([...files].sort(([a],[b])=>a<b?-1:1).slice(0,LOCAL_FILES))
 const skipped=n>selected.size?{'file count cap':n-selected.size}:{}
 return {root,archive,bytes,zipBytes:zip.length,selection:{files:selected,kind:'folder',total:n,used:[...selected.values()].join('').length,skipped,tsconfigText:null,packageJsonText:null}}
}
try{
 await page.goto('http://127.0.0.1:5173/')
 assert(await page.locator('meta[http-equiv="Content-Security-Policy"]').count())
 for(const n of (integration?[1000,3000]:[100,500,1000,3000,5000,10000])){
  const {root,archive,bytes,zipBytes,selection}=fixture(n)
  const t=now()
  const {graph}=buildLocal(selection)
  const buildMs=now()-t
  const index=buildGraphIndex(graph)
  const indexMs=now()-t-buildMs
  const start=now()
  const plan=planRehearsal(graph,index,[name(0)])
  const row={n,bytes,zipBytes,nodes:graph.nodes.length,edges:graph.edges.length,buildMs,indexMs,rehearsalMs:now()-start,candidates:plan.candidates.length}
  if(n<=LOCAL_FILES){
   assert.equal(row.edges,n*.85-1)
   assert.equal(row.candidates,n*.75-1)
  }
  results.rows.push(row)
  for(const [kind,path] of [['folder',root],['zip',archive]]){
    await page.evaluate(()=>{window.observed=null})
    const begin=now()
    await id('local-'+kind).setInputFiles(path)
    await id('graph-canvas').waitFor()
    await frame()
    const usableMs=now()-begin
    assert.equal(await id('renderer-fallback').count(),0)
    if(!baseline){
      const observed=await page.evaluate(()=>window.observed)
      assert.deepEqual(observed.nodes,graph.nodes)
      assert.deepEqual(observed.edges,graph.edges)
      assert.deepEqual(observed.groups,graph.groups)
      assert.deepEqual(observed.unresolved,graph.unresolved)
      assert.deepEqual(observed.coverage.stats,graph.coverage.stats)
      await page.evaluate(()=>{window.observed=null})
    }
    await click('loaded-chip')
    await id('coverage-rows').waitFor()
    assert((await id('graph-pane').getAttribute('aria-label')).includes(graph.nodes.length+' modules and '+graph.edges.length+' imports'))
    const displayed=await id('coverage-rows').locator('dd').first().textContent()
    assert.equal(Number(displayed.replaceAll(',','')),graph.nodes.length)
    if(integration){
      for(const phase of ['first','cached']){
        const stamp=now()
        await click('insights-toggle')
        await id('insights-in').waitFor()
        await frame()
        row[kind+phase]=now()-stamp
        const data=await id('insights').innerText()
        if(!row.insights)row.insights=data
        assert.equal(data,row.insights)
        await click('insights-toggle')
      }
    }
    if(n>LOCAL_FILES)await id('coverage-truncation').waitFor()
    await click('details-toggle')
    if(!results.fitHit)results.fitHit=await id('zoom-fit').evaluate(button=>{
      const r=button.getBoundingClientRect()
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      return hit.closest('[data-testid]')?.dataset.testid || hit.className
    })
    await id('zoom-fit').focus()
    await id('zoom-fit').press('Enter')
    if(!baseline&&kind==='folder'&&[1000,3000].includes(n))await page.screenshot({path:out+'/'+n+'.png'})
    const search=now()
    await id('search-input').fill(name(0))
    await page.locator('.search-hit').first().waitFor()
    const searchMs=now()-search
    await id('search-input').press('Enter')
    await id('rehearse-nav').waitFor()
    const selectMs=now()-search-searchMs
    const rehearse=now()
    await click('rehearse-nav')
    await id('rehearsal-card').waitFor()
    await frame()
    const rehearseMs=now()-rehearse
    const counts=await id('rehearsal-card-counts').textContent()
    assert(counts.startsWith(row.candidates?'Up to '+row.candidates+' part':'No candidate dependents'),counts)
    const heap=await page.evaluate(()=>performance.memory?.usedJSHeapSize)
    if(!baseline&&kind==='folder'&&n===1000)await page.screenshot({path:out+'/rehearsal.png'})
    await click('rehearse-nav-clear')
    await click('reset-view')
    await id('rehearse-nav').waitFor({state:'detached'})
    await click('back-to-landing')
    row[kind]={usableMs,searchMs,selectMs,rehearseMs,heap}
    console.log(n,kind,row.nodes,row.edges,row[kind])
    save()
  }
 }
 assert.deepEqual(results.errors,[])
} catch(e){
 results.failure=String(e).slice(0,1200)
 console.log(results.failure,await page.locator('body').innerText().then(t=>t.slice(0,500)))
 process.exitCode=1
} finally{save();await browser.close();server.httpServer.close()}
