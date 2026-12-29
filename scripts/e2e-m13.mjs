import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem, release } from 'node:os'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'

const port = Number(process.argv[2] || 5183)
assert([5183,4183].includes(port))
const origin = 'http://127.0.0.1:'+port
const out = 'docs/screenshots/m13'
mkdirSync(out,{recursive:true})
const samplePath = 'scripts/fixtures/sample.history.json'
const sample = JSON.parse(readFileSync(samplePath,'utf8'))
const browser = await chromium.launch({...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
const evidence = {port,browser:browser.version(),cpu:cpus()[0].model,ram:totalmem(),os:release(),errors:[],unexpected:[],runs:[]}
try {
  for(const width of [1440,390]) {
    const p = await browser.newPage({viewport:{width,height:width===390?844:900},reducedMotion:width===390?'reduce':'no-preference'})
    p.setDefaultTimeout(7000)
    p.on('pageerror',e=>{console.log(e.stack);evidence.errors.push(e.message)})
    const run = {width,requests:0,api:0}
    evidence.runs.push(run)
    let local = false, slow = false
    const a = 'a'.repeat(40), b = 'b'.repeat(40)
    await p.route('**/*',async route=>{
      const url = new URL(route.request().url())
      if(local && url.protocol.startsWith('http')) run.requests++
      if(url.origin===origin) return route.continue()
      if(url.origin!=='https://api.github.com' || local || !url.pathname.startsWith('/repos/team/atlas/')) {
        evidence.unexpected.push(url.origin)
        return route.abort()
      }
      run.api++
      const path = url.pathname
      if(slow) await new Promise(r=>setTimeout(r,650))
      if(path.endsWith('/gone')) return route.fulfill({status:404,json:{}})
      if(path.includes('/commits/')) return route.fulfill({json:{sha:path.endsWith('/main')?b:a,commit:{committer:{date:'2025-08-11T12:00:00Z'}}}})
      if(path.includes('/trees/')) return route.fulfill({json:{truncated:false,tree:[
        {path:'a.ts',type:'blob',mode:'100644',sha:'c'.repeat(40),size:24},
        {path:'b.ts',type:'blob',mode:'100644',sha:'d'.repeat(40),size:16},
        {path:'big.ts',type:'blob',mode:'100644',sha:'e'.repeat(40),size:900000}]}})
      return route.fulfill({json:{encoding:'base64',content:Buffer.from(path.endsWith('c')?"import './b'":"export {}").toString('base64')}})
    })
    const btn = name=>p.getByRole('button',{name,exact:true})
    const click = name=>btn(name).click()
    const test = id=>p.getByTestId(id)
    const text = async locator=>locator.textContent()
    const shot = async name=>{
      await p.waitForTimeout(650)
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.equal(await test('renderer-fallback').count(),0)
      if(port===4183) await p.screenshot({path:out+'/'+name+'-'+width+'.png'})
    }
    const upload = value=>p.getByLabel('Choose .history.json').setInputFiles(value?
      {name:'local.history.json',mimeType:'application/json',buffer:Buffer.from(value)}:samplePath)
    const mem = ()=>p.evaluate(()=>performance.memory?.usedJSHeapSize)
    const slider = p.getByRole('slider',{name:'Revision'})
    const crumb = p.locator('.crumb-current')
    const next = ()=>click('Next revision')
    const prev = ()=>click('Previous revision')
    const dialog = p.getByRole('dialog')
    await p.goto(origin,{waitUntil:'networkidle'})
    await p.getByRole('link',{name:'Time Machine'}).click()
    await shot('intake')
    const storage = await p.evaluate(()=>JSON.stringify(localStorage))
    local = true
    await upload('{')
    await p.getByText(/Could not read UTF/).waitFor()
    await upload(JSON.stringify({...sample,identity:'../hidden'}))
    await p.getByText(/Invalid history/).waitFor()
    run.beforeHeap = await mem()
    const start = Date.now()
    await upload()
    await test('graph-cartography').waitFor()
    run.toCanvasMs = Date.now()-start
    await shot('overview')
    assert.match(await text(p.locator('.tm-read')), /2 files · 1 edges?/)
    if(width===390) assert.equal(await test('graph-pane').evaluate(el=>getComputedStyle(el).animationName),'none')
    const [x,y] = width===390 ? [195,554] : [583,490]
    await p.mouse.move(x,y)
    await test('graph-tooltip').waitFor()
    await p.mouse.click(x,y)
    await p.locator('.crumb-current',{hasText:'repository root'}).waitFor()
    await test('back-button').click()
    await test('search-input').fill('app.ts')
    await test('search-results').locator('li').first().click()
    await test('hop-2').click()
    await test('zoom-fit').click()
    await next()
    assert.equal(await text(crumb),'app')
    assert.match(await text(test('compare-readout')),/FILES \+1 −0 · EDGES \+2 −0/)
    assert(await p.locator('.nav-actions').evaluate(el=>el.getBoundingClientRect().right<=innerWidth))
    await shot('focus')
    await click('Evolution')
    assert.match(await text(dialog),/Cycles \+1 −0/)
    assert.match(await text(dialog),/core.ts → app.ts/)
    await shot('evolution')
    const download = p.waitForEvent('download')
    await dialog.getByText(/Export summary/).click()
    const summary = JSON.parse(readFileSync(await (await download).path(),'utf8'))
    assert.deepEqual(summary.frames.map(f=>f.modules),[2,3,undefined,2])
    assert.deepEqual(summary.frames[1].changes.modules.added,['test.ts'])
    assert.equal(summary.frames[1].changes.edges.added.length,2)
    assert.equal(summary.frames[3].changes,null)
    await dialog.getByRole('button',{name:'test.ts'}).first().click()
    assert.equal(await text(crumb),'test')
    await test('rehearse-nav').click()
    await test('rehearsal-card').waitFor()
    await prev()
    assert.equal(await test('rehearsal-card').count(),0)
    assert.equal(await text(crumb),'demo/parcel')
    await slider.press('ArrowRight')
    assert.equal(await slider.inputValue(),'1')
    await slider.press('ArrowRight')
    await p.getByText(/Snapshot unavailable/).waitFor()
    assert.equal(await test('graph-pane').count(),0)
    await shot('gap')
    await slider.press('End')
    assert.equal(await test('compare-readout').count(),0)
    await click('Evolution')
    assert.match(await text(dialog),/No comparison across a gap/)
    await p.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await slider.press('Home')
    await p.getByLabel('Playback speed').selectOption('2')
    await click('Play')
    await p.locator('.tm-read b',{hasText:'2 / 4'}).waitFor()
    await click('Pause')
    await p.waitForTimeout(1300)
    assert.equal(await slider.inputValue(),'1')
    await click('Play')
    await p.locator('.tm-read b',{hasText:'4 / 4'}).waitFor()
    await btn('Play').waitFor()
    run.afterHeap=await mem()
    const bounds = await slider.boundingBox()
    await p.mouse.click(bounds.x + bounds.width*.34,bounds.y+10)
    assert.equal(await slider.inputValue(),'1')
    await click('New history')
    const git = structuredClone(sample)
    git.frames=git.frames.slice(0,1)
    git.origin='git'
    git.frames[0].revision=a
    Object.assign(git.frames[0].graph.repository,{source:'local',revision:a})
    await upload(JSON.stringify(git))
    await slider.waitFor()
    assert(await slider.isDisabled() && await btn('Play').isDisabled())
    assert.match(await text(p.locator('.tm-title')),/Local Git/)
    await click('New history')
    const empty = structuredClone(sample.frames[0])
    Object.assign(empty.graph,{nodes:[],groups:[],edges:[],coverage:{supportedFiles:0,skippedFiles:0,notes:[]}})
    empty.graph.repository.languages=[]
    await upload(JSON.stringify({...sample,frames:[empty]}))
    await p.getByText('No analyzed modules').waitFor()
    await click('New history')
    await upload(JSON.stringify({...sample,frames:[sample.frames[1],sample.frames[0]]}))
    await next()
    await click('Evolution')
    assert.match(await text(dialog),/Cycles \+0 −1/)
    await dialog.getByRole('button',{name:'test.ts'}).first().click()
    assert.equal(await slider.inputValue(),'0')
    assert.equal(await text(crumb),'test')
    await click('New history')
    if(width===1440) {
      const frames = Array.from({length:20},(_,i)=>{
        const revision='generated-'+i
        const graph=structuredClone(sample.frames[0].graph)
        graph.repository.revision=revision
        graph.nodes=Array.from({length:100+i},(_,j)=>({
          ...graph.nodes[0],id:'module'+j+'.ts',path:'module'+j+'.ts'
        }))
        graph.groups[0].nodeIds=graph.nodes.map(n=>n.id)
        graph.edges=graph.nodes.slice(1).map(({id},j)=>({
          id:'edge'+j,source:id,target:graph.nodes[j].id,relationType:'import',
          evidence:[{file:id,origin:'synthetic-fixture',line:1}]
        }))
        graph.coverage={supportedFiles:graph.nodes.length,skippedFiles:0,notes:[]}
        return {status:'ready',revision,committedAt:null,graph}
      })
      const payload=JSON.stringify({...sample,frames})
      const then=Date.now()
      await upload(payload)
      await test('graph-cartography').waitFor()
      run.generated={bytes:payload.length,toCanvasMs:Date.now()-then}
      const tick=Date.now()
      for(let i=1;i<20;i++) {
        await slider.press('ArrowRight')
        await p.locator('.tm-read b',{hasText:new RegExp('^'+(i+1)+' / 20$')}).waitFor()
        await test('graph-cartography').waitFor()
      }
      run.generated.stepsMs=Date.now()-tick
      run.generated.heap=await mem()
      assert.match(await text(p.locator('.tm-read')),/119 files · 118 edges/)
      await click('New history')
    }
    assert.equal(await p.evaluate(()=>JSON.stringify(localStorage)),storage)
    assert.equal(run.requests,0)
    local=false
    await p.getByLabel('Repository',{exact:true}).fill('team/atlas')
    await p.getByRole('textbox',{name:/tags/}).fill('old gone main')
    slow=true
    await click('Analyze revisions →')
    await btn('Cancel').click()
    slow=false
    await click('Analyze revisions →')
    await slider.waitFor()
    await p.waitForTimeout(800)
    assert.match(await text(p.locator('.tm-read')),/Partial · 2 files · 1 edges?/)
    await next()
    await p.getByText(/Could not pin/).waitFor()
    await next()
    await click('Evolution')
    assert((await text(dialog)).includes(b))
    assert.match(await text(dialog),/2025-08-11/)
    await click('Close')
    await click('New history')
    await p.getByRole('textbox',{name:/tags/}).fill(a+' '+b)
    const before=run.api
    await click('Analyze revisions →')
    await slider.waitFor()
    await next()
    await click('Evolution')
    assert.match(await text(dialog),/Memory cache/)
    assert.equal(run.api,before)
    await click('Close')
    await test('back-to-landing').click()
    await test('landing-nav-demo').click()
    await test('graph-cartography').waitFor()
    assert.equal(await slider.count(),0)
    assert.match(await text(test('loaded-chip')),/SYNTHETIC DEMO/)
    await p.close()
    console.log(run)
  }
  assert.deepEqual(evidence.errors,[])
  assert.deepEqual(evidence.unexpected,[])
  writeFileSync(out+'/results-'+port+'.json',JSON.stringify(evidence,null,2)+'\n')
} finally {await browser.close()}
