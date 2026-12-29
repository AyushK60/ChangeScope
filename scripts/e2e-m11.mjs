import {run,load,shot,resize,check,key,tap,evaluate,type,pressEnter,waitFor,sel,sleep,cdp} from './m11-browser.mjs'
const before=process.argv.includes('--before')
const view=kind=>waitFor("!!document.querySelector('.view-"+kind+"')",4500)
async function pick(kind,group){
  const point=await evaluate(`(()=>{
    const s=__sigma,g=s.getGraph(), r=s.getContainer().getBoundingClientRect()
    return g.nodes().filter(id=>g.getNodeAttribute(id,'kind')==='${kind}'&&
      (!${JSON.stringify(group??null)}||g.getNodeAttribute(id,'groupKey')===${JSON.stringify(group??null)}))
      .map(id=>{const p=s.framedGraphToViewport(s.getNodeDisplayData(id));return {id,x:r.x+p.x,y:r.y+p.y,size:g.getNodeAttribute(id,'size')}})
      .filter(p=>p.x>25&&p.x<innerWidth-(innerWidth>900?315:30)&&p.y>r.y+80&&p.y<r.bottom-90)
      .sort((a,b)=>b.size-a.size)[0]
  })()`)
  if(!point)throw Error('No visible '+kind)
  console.log(point)
  const {x,y}=point
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
  await waitFor("!!document.querySelector('[data-testid=graph-tooltip]')",3500)
  for(const type of ['mousePressed','mouseReleased'])await cdp.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1})
  await sleep(700)
  return point.id
}
await run(async()=>{
  // Production deliberately omits the dev graph and camera handles.
  // Exercise the public controls and rendered canvas with the shipped CSP.
  if (process.argv.includes('--preview')) {
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    for (const width of [1440,390]) {
      await resize(width)
      await load(false)
      await check('production CSP', '!!document.querySelector("meta[http-equiv=Content-Security-Policy]")')
      await check('fit clear of hint', `(() => {
        const button=document.querySelector('[data-testid=zoom-fit]')
        const r=button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      })()`)
      if (width===1440) await tap('map-toggle')
      await evaluate('document.querySelector("[data-testid=graph-expand]").focus()')
      await pressEnter()
      await check('expanded', '!!document.querySelector(".graph-pane.expanded")')
      await sleep(500)
      const pixels = () => evaluate('document.querySelector(".locator")?.toDataURL()')
      const initial = await pixels()
      await tap('zoom-in')
      await sleep(500)
      if (width===1440 && (!initial || initial===await pixels())) throw Error('Inset did not update')
      await shot('production-'+width)
      await key('Escape',27)
      await check('focus restored','!document.querySelector(".graph-pane.expanded") && document.activeElement.dataset.testid==="graph-expand"')
      await tap('zoom-fit')
      await type(sel('search-input'),'checkout')
      await pressEnter()
      await view('focus')
      await tap('rehearse-nav')
      await waitFor('!!document.querySelector(".rehearsal-card")')
      await check('no horizontal overflow','document.documentElement.scrollWidth<=innerWidth')
    }
    return
  }
  for(const dense of [false,true]){
    await resize(1440)
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await load(dense)
    if(await evaluate('!!document.querySelector(".tour-hint-dismiss")')){
      if(!before)await check('zoom clear of tour hint','(()=>{const b=document.querySelector("[data-testid=zoom-in]"),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.left+10,r.top+10))})()')
      await tap('tour-hint-dismiss')
    }
    await evaluate('window.facts=JSON.stringify(__changescope.graph)')
    const prefix=dense?'dense':'demo'
    for(const width of [1440,390]){
      await resize(width)
      const snap=k=>shot(prefix+'-'+width+'-'+k)
      await view('overview')
      await snap('overview')
      if(!before){
        await check('reduced motion',"matchMedia('(prefers-reduced-motion: reduce)').matches")
        if(width===1440)await tap('map-toggle')
        else await check('inset hidden','!document.querySelector(".locator-toggle").offsetWidth')
        await evaluate('document.querySelector("[data-testid=graph-expand]").focus()')
        await pressEnter()
        await check('expanded','!!document.querySelector(".graph-pane.expanded")')
        await sleep(500)
        const inset=()=>evaluate('document.querySelector(".locator")?.toDataURL()')
        const img=await inset()
        await tap('zoom-in')
        await sleep(500)
        if(width===1440&&img===await inset())throw Error('unchanged inset')
        await snap('expanded')
        await key('Escape',27)
        await check('restored focus','!document.querySelector(".expanded")&&document.activeElement.dataset.testid==="graph-expand"')
        if(width===1440)await tap('map-toggle')
        await sleep(500)
      }
      if(before&&dense&&width===390){await tap('zoom-in');await tap('zoom-in');await sleep(400)}
      const group=await pick('group')
      await view('group')
      await snap('group')
      const id=await pick('module',group)
      await view('focus')
      await snap('focus')
      if(before&&width===390)await key('Escape',27)
      else await tap('back-button')
      await view('group')
      await key('Escape',27)
      await view('overview')
      await type(sel('search-input'),'zzzzz-no-hit')
      await check('miss','!!document.querySelector(".search-empty")')
      await key('Escape',27)
      await type(sel('search-input'),dense?'kernel.ts':id)
      await pressEnter()
      await view('focus')
      await tap('hop-2')
      const ratio=await evaluate('__sigma.getCamera().ratio')
      await tap('zoom-in')
      await sleep(400)
      if(!before)await check('button zoom','__sigma.getCamera().ratio<'+ratio)
      await tap('zoom-fit')
      await sleep(400)
      if(!before)await check('fit restored','Math.abs(__sigma.getCamera().ratio-'+ratio+')<0.001')
      await tap('rehearse-nav')
      await waitFor('!!document.querySelector("[data-testid=rehearsal-nav-clear],.rehearsal-card,[data-testid=rehearse-nav-clear]")',3000)
      await evaluate('document.querySelector(".main-scroll").scrollTop=0')
      await sleep(500)
      await snap('rehearsal')
      if(!before)await check('readout clear of provenance','document.querySelector(".canvas-readout").getBoundingClientRect().bottom <= document.querySelector(".graph-watermark").getBoundingClientRect().top')
      await key('Escape',27)
      if(!before) await tap('reset-view')
      else await key('Escape',27)
      if(await evaluate('!!document.querySelector(".view-group")'))await key('Escape',27)
      await check('facts unchanged','facts===JSON.stringify(__changescope.graph)')
    }
  }
})
