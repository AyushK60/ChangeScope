import { preview } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { zipSync, strToU8 } from '../tmp/node_modules/fflate/esm/index.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const dir=resolve('test-results/track-a-cancel')
mkdirSync(dir,{recursive:true})
const archive=resolve(dir,'parse.zip')
const packed={}
for(let i=0;i<3000;i++){
  packed['fixture/area'+(i%10)+'/'+i+'.ts']=strToU8('export const a='+i+'\n'+'const value = 1;\n'.repeat(114))
}
writeFileSync(archive,zipSync(packed,{level:1}))
const retry=resolve(dir,'retry')
mkdirSync(retry,{recursive:true})
writeFileSync(resolve(retry,'retry.ts'),'export const retry=1')
const server=await preview({preview:{host:'127.0.0.1',port:5173,strictPort:true}})
const browser=await chromium.launch({...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({reducedMotion:'reduce'})
const errors=[],runs=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5173/')?r.continue():r.abort())
await page.addInitScript(()=>{
 window.runs=[]
 window.Worker=class extends Worker{
   constructor(...args){
    super(...args)
    const record=this.record={start:performance.now()}
    window.runs.push(record)
    this.addEventListener('message',({data})=>{
      if(data.message?.startsWith('Parsing'))record.parsed=data.done
      if(data.result)record.finished=true
    })
   }
   terminate(){
    this.record.terminated=performance.now()
    super.terminate()
   }
 }
 document.addEventListener('click',e=>{
   if(e.target.closest('[data-testid=local-stop],[data-testid=landing-nav-demo]')){
     window.runs.at(-1).click=performance.now()
   }
 },true)
})
const id=s=>page.getByTestId(s)
try{
 await page.goto('http://127.0.0.1:5173/')
 for(const target of ['local-stop','landing-nav-demo']){
   await id('local-zip').setInputFiles(archive)
   await id('landing-progress').filter({hasText:'Parsing local imports'}).waitFor()
   await id(target).click()
   await id('landing-progress').waitFor({state:'detached'})
   if(target==='landing-nav-demo'){
     await id('graph-canvas').waitFor()
     assert.match(await id('loaded-chip').textContent(),/SYNTHETIC DEMO/i)
     await id('back-to-landing').click()
   }
   const record=await page.evaluate(()=>window.runs.at(-1))
   assert(record.parsed>=0 && !record.finished && record.terminated>=record.click,JSON.stringify(record))
   runs.push({target,parsed:record.parsed,clickToTerminateMs:record.terminated-record.click})
   await id('local-folder').setInputFiles(retry)
   await id('graph-canvas').waitFor()
   assert.match(await id('loaded-chip').textContent(),/Local folder/)
   assert.match(await id('graph-pane').getAttribute('aria-label'),/1 modules and 0 imports/)
   await id('back-to-landing').click()
 }
 await page.evaluate(()=>{window.Worker=undefined})
 await id('local-folder').setInputFiles(retry)
 await id('landing-error').waitFor()
 assert.match(await id('landing-error').innerText(),/browser workers/)
 assert.deepEqual(errors,[])
 const data={edge:browser.version(),runs,errors,missingWorker:'visible failure',retry:'1 module, 0 imports'}
 console.log(data)
 mkdirSync('docs/screenshots/m10',{recursive:true})
 writeFileSync('docs/screenshots/m10/cancellation.json',JSON.stringify(data,null,2)+'\n')
}finally{await browser.close();server.httpServer.close()}
