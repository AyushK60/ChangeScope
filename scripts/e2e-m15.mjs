// Optional production round trip using fresh CLI outputs from m14-test.mjs --browser.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { MAX_HISTORY_BYTES } from '../cli/generated/engine.mjs'

export async function verifyHistory(dir, demo, bounded) {
  const origin='http://127.0.0.1:4195'
  const server=await preview({preview:{host:'127.0.0.1',port:4195,strictPort:true}})
  let browser
  try {
    browser=await chromium.launch({
      ...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),
      args:['--enable-unsafe-swiftshader']
    })
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    const errors=[], requests=[]
    let loaded=false
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(!loaded && url.origin===origin) return route.continue()
      requests.push(url.origin)
      return route.abort()
    })
    await page.goto(origin,{waitUntil:'networkidle'})
    await page.getByRole('link',{name:'Time Machine'}).click()
    const input=page.getByLabel('Choose .history.json')
    await input.waitFor({state:'attached'})
    const storage=()=>page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
    const before=await storage()
    loaded=true
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    const slider=page.getByRole('slider',{name:'Revision'})
    const exportFrames=async()=>{
      await click('Evolution')
      const download=page.waitForEvent('download')
      await page.getByText(/Export summary/).click()
      const data=JSON.parse(readFileSync(await (await download).path(),'utf8'))
      assert.equal(data.origin,'git')
      await page.keyboard.press('Escape')
      return data.frames
    }

    // JSON whitespace isolates the byte boundary from graph complexity.
    const max=join(dir,'maximum.history.json'), over=join(dir,'over.history.json')
    const bytes=Buffer.alloc(MAX_HISTORY_BYTES+1,32)
    readFileSync(demo).copy(bytes)
    writeFileSync(over,bytes)
    writeFileSync(max,bytes.subarray(0,MAX_HISTORY_BYTES))
    await input.setInputFiles(over)
    await page.locator('.tm-status',{hasText:/32 MiB/}).waitFor()
    await input.setInputFiles(max)
    await page.getByTestId('graph-cartography').waitFor()
    await click('Next revision')
    const frames=await exportFrames()
    assert.deepEqual(frames.map(f=>f.revision),JSON.parse(readFileSync(demo)).frames.map(f=>f.revision))
    assert.equal(frames[1].changes.edges.added.length,2)
    assert.equal(frames[1].changes.cycles.introduced.length,1)
    assert.equal(frames[3].changes,null)
    await slider.press('Home')
    await page.getByLabel('Playback speed').selectOption('2')
    await click('Play')
    await page.getByText(/Snapshot unavailable/).waitFor()
    await page.locator('.tm-read b',{hasText:'4 / 4'}).waitFor()
    await click('New history')

    await input.setInputFiles(bounded)
    await page.getByTestId('graph-cartography').waitFor()
    await slider.press('ArrowRight')
    await page.getByText(/Size or API limit reached/).waitFor()
    await slider.press('ArrowRight')
    await page.getByTestId('graph-cartography').waitFor()
    assert.equal(await page.getByTestId('compare-readout').count(),0)
    const result=await exportFrames()
    assert.deepEqual(result.map(f=>f.reason??f.status),['ready','limit','ready','limit','ready'])
    assert(result.every(f=>f.changes===null))
    await slider.press('End')
    await page.locator('.tm-read b',{hasText:'5 / 5'}).waitFor()
    await click('New history')
    assert.equal(await storage(),before)
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
    console.log('PASS',browser.version(),'CLI playback, export, gaps, exact byte and graph limits, storage and network isolation')
  } finally {
    await browser?.close()
    await server.close()
  }
}
