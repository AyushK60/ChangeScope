import { preview } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { zipSync, strToU8 } from '../tmp/node_modules/fflate/esm/index.mjs'
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'

const server = await preview({preview:{host:'127.0.0.1', port:5173, strictPort:true}})
mkdirSync('test-results',{recursive:true})
const dir = mkdtempSync(resolve('test-results/a-'))
const browser = await chromium.launch({...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),downloadsPath:dir,args:['--enable-unsafe-swiftshader']})
const page = await browser.newPage({viewport:{width:1440,height:950},reducedMotion:'reduce'})
const errors=[], requests=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
page.on('request',r=>requests.push(r.url()))
const id = s=>page.getByTestId(s)
const click = s=>id(s).click()
const shot = name=>page.screenshot({path:'docs/screenshots/'+(process.argv.includes('--m10')?'m10/':'m9/')+name+'.png'})
page.setDefaultTimeout(12000)
let calls=0
await page.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin==='http://127.0.0.1:5173')return route.continue()
  if(url.hostname!=='api.github.com')return route.abort()
  calls++
  const sha='a'.repeat(40)
  const json=url.pathname.includes('/commits/')?{sha}:url.pathname.includes('/trees/')?
    {truncated:false,tree:[{path:'sample.ts',type:'blob',mode:'100644',size:10,sha}]}:
    url.pathname.includes('/blobs/')?{encoding:'base64',content:Buffer.from('export {}').toString('base64')}:
    {full_name:'octo/sample',default_branch:'main',description:null,stargazers_count:1}
  return route.fulfill({json,headers:{'access-control-allow-origin':'*'}})
})
try{
 await page.goto('http://127.0.0.1:5173/')
 assert(await page.locator('meta[http-equiv="Content-Security-Policy"]').count())
 await click('explore-demo')
 await id('graph-hero').waitFor()
 if(process.argv.includes('--baseline')) await shot('demo')
 await click('back-to-landing')
 await id('landing-url-input').fill('https://github.com/octo/sample')
 await click('landing-url-submit')
 await id('loaded-chip').waitFor()
 if(process.argv.includes('--baseline')) await shot('simulated-github')
 assert.equal(calls,4)
 await click('back-to-landing')
 console.log(browser.version(),'demo and SIMULATED GitHub',calls,errors)
 if(!process.argv.includes('--baseline'))await local()
 assert.deepEqual(errors,[])
} catch(e){console.log(errors,await page.locator('body').innerText().then(t=>t.slice(0,700)));throw e}
finally{await browser.close();server.httpServer.close()}
async function local(){
 const root=resolve(dir,'fixture')
 const files={
  'tsconfig.json':JSON.stringify({compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}),
  'src/view/main.ts':"import {ok} from '@/core'",
  'src/core.ts':'export const ok=1',
  'pkg/__init__.py':'',
  'pkg/thing.py':'x=1',
  'pkg/entry.py':'from .thing import x',
  'node_modules/bad.ts':'throw Error("never")'
 }
 const packed={}
 for(const [path,content] of Object.entries(files)){
   mkdirSync(dirname(resolve(root,path)),{recursive:true})
   writeFileSync(resolve(root,path),content)
   packed['fixture/'+path]=strToU8(content)
 }
 const archive=resolve(dir,'fixture.zip')
 writeFileSync(archive,zipSync(packed))
 const storage=()=>page.evaluate(()=>JSON.stringify(localStorage))
 const before=await storage()
 requests.length=0
 if(!process.argv.includes('--baseline')) await shot('landing')
 await id('local-zip').setInputFiles({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.from('broken')})
 await id('landing-error').waitFor()
 for(const [kind,path] of [['folder',root],['ZIP',archive]]){
   const chooser=page.waitForEvent('filechooser')
   const button=page.getByRole('button',{name:kind==='folder'?'Choose folder':'Open ZIP'})
   await button.focus()
   await button.press('Enter')
   await (await chooser).setFiles(path)
   await id('loaded-chip').waitFor()
   assert.equal((await id('loaded-chip').innerText()).toLowerCase(),'local '+kind.toLowerCase())
   assert.equal(await id('compare-open').count(),0)
   await click('loaded-chip')
   await id('coverage-rows').waitFor()
   console.log(kind,await id('coverage-rows').innerText())
   for(const ext of ['csv','html']){
     await click('coverage-export-trigger')
     const download=page.waitForEvent('download')
     await click('coverage-export-'+ext)
     assert(readFileSync(await (await download).path(),'utf8').includes('Local '+kind))
   }
   await click('details-toggle')
   await id('search-input').fill('src/core.ts')
   await page.locator('.search-hit').first().hover()
   await id('search-input').press('Enter')
   await click('rehearse-nav')
   await click('rehearse-open-details')
   await click('rehearsal-export-trigger')
   const download=page.waitForEvent('download')
   await click('rehearsal-export-json')
   const doc=JSON.parse(readFileSync(await (await download).path(),'utf8'))
   assert.equal(doc.provenance.source.revision,null)
   assert.equal(doc.provenance.dataOriginLabel,'Local '+kind)
   assert.deepEqual(doc.body.candidates.map(c=>c.path),['src/view/main.ts'])
   assert.equal(doc.body.evidence[0].line,1)
   await shot(kind+'-rehearsal')
   await click('reset-view')
   await click('back-to-landing')
 }
 const cdp=await page.context().newCDPSession(page)
 await page.locator('.local-survey').scrollIntoViewIfNeeded()
 const {x,y}=await page.locator('.local-survey').boundingBox()
 async function drop(){
   for(const type of ['dragEnter','dragOver','drop']){
    await cdp.send('Input.dispatchDragEvent',{type,x:x+12,y:y+10,data:{items:[],files:[root],dragOperationsMask:1}})
   }
 }
 await page.route('**/reader.worker-*.js',async route=>{
   await new Promise(ok=>setTimeout(ok,400))
   await route.continue().catch(()=>{})
 })
 await drop()
 await click('local-stop')
 await id('landing-progress').waitFor({state:'hidden'})
 await drop()
 await id('loaded-chip').waitFor()
 assert.match(await id('loaded-chip').textContent(),/Local folder/)
 await click('back-to-landing')
 if(process.argv.includes('--m10')){
   await id('local-zip').setInputFiles(archive)
   await click('tour-hint-dismiss')
   await click('zoom-fit')
   await click('back-to-landing')
 }
 await page.setViewportSize({width:390,height:844})
 await page.locator('.local-survey').scrollIntoViewIfNeeded()
 await shot('mobile')
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=390))
 const after=JSON.parse(await storage())
 if(process.argv.includes('--m10')){
   const added=Object.keys(after).filter(key=>!(key in JSON.parse(before)))
   assert.equal(added.length,1)
   assert.match(added[0],/tour/i)
   delete after[added[0]]
 }
 assert.deepEqual(after,JSON.parse(before))
 assert(requests.every(url=>/^http:\/\/127\.0\.0\.1:5173\/assets\//.test(url)))
 assert.equal(calls,4)
 console.log('Local requests',requests,'PASS')
}
