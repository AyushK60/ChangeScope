import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { preview } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { zipSync } from '../tmp/node_modules/fflate/esm/index.mjs'
import { execFileSync } from 'node:child_process'

// Run from a clean checkout. Limit the sample to this application's tracked source.
const files = execFileSync('git', ['ls-files', '-z', 'src'], {encoding:'utf8'}).split('\0').filter(Boolean)
const archive = zipSync(Object.fromEntries(files.map(path => [path,readFileSync(path)])))
const out = 'docs/screenshots/m12.5'
mkdirSync(out,{recursive:true})
const server = await preview({preview:{host:'127.0.0.1',port:4197,strictPort:true}})
const origin = 'http://127.0.0.1:4197'
const evidence = {errors:[], external:[], sourceFiles:files.length}
let browser
try {
  browser = await chromium.launch({...(process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {channel:'msedge'}),args:['--enable-unsafe-swiftshader']})
  for (const kind of ['folder','zip']) {
    const page = await browser.newPage({viewport:{width:1440,height:1000}, reducedMotion:'reduce'})
    page.on('pageerror',e=>evidence.errors.push(e.message))
    await page.route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.origin===origin) return route.continue()
      evidence.external.push(url.origin)
      return route.abort()
    })
    await page.goto(origin)
    const label = kind==='folder'?'Choose folder':'Open ZIP'
    const button = page.getByRole('button',{name:label,exact:true})
    const cdp = await page.context().newCDPSession(page)
    const {nodes} = await cdp.send('Accessibility.getFullAXTree')
    assert(nodes.some(node=>!node.ignored && node.role.value==='button' && node.name?.value===label))
    await button.focus()
    const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.keyboard.press('Enter')])
    assert.equal(await picker.element().getAttribute('data-testid'),'local-'+kind)
    await picker.setFiles(kind==='folder'?'src':{name:'source.zip',mimeType:'application/zip',buffer:Buffer.from(archive)})
    const id = name=>page.getByTestId(name)
    await id('graph-canvas').waitFor()
    await id('loaded-chip').click()
    await id('coverage-rows').waitFor()
    await id('insights-toggle').click()
    const insights = await id('insights').innerText()
    const coverage = await id('coverage-rows').innerText()
    const graph = await id('graph-pane').getAttribute('aria-label')
    assert.match(insights,/Across [1-9]\d+ analyzed modules/)
    evidence[kind]={graph,coverage,insights}
    await id('insights-in').locator('button').first().click()
    await id('rehearse-nav').click()
    await id('rehearsal-card').waitFor()
    await page.screenshot({path:out+'/'+kind+'.jpg'})
    await page.close()
  }
  assert.deepEqual(evidence.errors,[])
  assert.deepEqual(evidence.external,[])
  assert.deepEqual(evidence.folder,evidence.zip)
  console.log('PASS',evidence.folder.graph)
} finally {
  writeFileSync(out+'/self.json',JSON.stringify(evidence,null,2))
  await browser?.close()
  server.httpServer.close()
}
