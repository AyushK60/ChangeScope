import { run, load, resize, check, shot, click, key, tap, waitFor, evaluate, type, sel, pressEnter, sleep, cdp } from './m11-browser.mjs'

const panel = 'document.querySelector("[data-testid=insights]")'
const first = '[data-testid=insights-in] button'
const loop = '[data-testid=insights-loop]'
async function open() {
  await tap('details-toggle')
  await check('collapsed on entry', '!'+panel)
  await tap('insights-toggle')
  await waitFor('!!'+panel,3500)
}
async function center(selector) {
  await evaluate('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"start",behavior:"instant"})')
}
await run(async()=>{
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  if(process.argv.includes('--preview')){
    await load(true)
    await check('production CSP', '!!document.querySelector(\'meta[http-equiv="Content-Security-Policy"]\')')
    await tap('tour-hint-dismiss')
    await tap('graph-expand')
    await check('expand in production','!!document.querySelector(".graph-pane.expanded")')
    await key('Escape',27)
    await resize(390)
    await open()
    await check('bounded first page', 'document.querySelectorAll(".structural-loop li").length===5')
    await click('.structural-loop .ghost-button:last-child')
    await check('return edge on final page', 'document.querySelectorAll(".structural-loop li").length===2 && document.querySelector(".structural-loop li:last-child button:last-of-type").textContent==="cycle/0.ts"')
    await center(loop)
    await shot('seven-step-return')
    await click('.structural-loop .ghost-button:first-of-type')
    await check('previous page', 'document.querySelector(".structural-loop li button").textContent==="cycle/0.ts"')
    return
  }
  await load(false)
  await tap('tour-hint-dismiss')
  for (const dense of [false,true]) {
    const name = dense ? 'simulated' : 'demo'
    const hub = dense ? 'src/core/kernel.ts' : 'packages/shared/src/result.ts'
    const count = dense ? 157 : 7
    const cycle = dense ? ['loopA.ts','loopB.ts','loopC.ts'] : ['cache-index.ts','cache.ts','session-store.ts']
    await open()
    await check('direct importer leader '+name,`document.querySelector('${first}').textContent==='${hub}' && document.querySelector('${first}').parentNode.querySelector('strong').textContent==='${count}'`)
    await check('coverage '+name,panel+'.textContent.includes("'+(dense?'160 of 304':'Synthetic fixture')+'")')
    await check('directed witness '+name,`JSON.stringify([...document.querySelectorAll('${loop} button')].map(x=>x.textContent.split('/').pop()))===${JSON.stringify(JSON.stringify(cycle.flatMap((x,i)=>[x,cycle[(i+1)%3]])))}`)
    await check('line provenance '+name,`[...document.querySelectorAll('${loop} li')].every(x=>x.textContent.includes('${dense?' L1':'synthetic-fixture'}'))`)
    for(const width of [1440,390]){
      await resize(width)
      await center(sel('insights-toggle'))
      await shot(name+'-'+width+'-counts')
      await center(loop)
      await shot(name+'-'+width+'-cycle')
      await check('contained '+width,panel+'.scrollWidth<='+panel+'.clientWidth')
    }
    await click(loop+' button')
    await waitFor('!!document.querySelector(".view-focus")',4000)
    await check('selected cycle source',`document.querySelector(".readout-title").textContent.toLowerCase().includes('${cycle[0].toLowerCase()}')`)
    await tap('back-button')
    await waitFor('!!document.querySelector(".view-overview")',4000)
    await center(first)
    await evaluate(`document.querySelector('${first}').focus()`)
    await pressEnter()
    await check('keyboard opens hub',`document.querySelector(".readout-title").textContent.toLowerCase().includes('${hub.split('/').pop()}')`)
    await tap('rehearse-nav')
    await waitFor('!!document.querySelector(".rehearsal-card")',4000)
    await shot(name+'-390-rehearsal')
    await key('Escape',27)
    await tap('reset-view')
    await resize(1440)
    await open()
    await check('return to same findings',`document.querySelector('${first}').textContent==='${hub}'`)
    if(!dense){
      await tap('back-to-landing')
      await waitFor('!!document.querySelector("[data-testid=landing]")')
      await type(sel('landing-url-input'),'octo/large-sim')
      await tap('landing-url-submit')
      await waitFor('window.__changescope?.graph.nodes.length===160',60000)
      await sleep(700)
      await check('no stale panel or rehearsal','!document.querySelector(".rehearsal-card") && !'+panel)
    }
  }
})
