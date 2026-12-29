// Track B browser harness, adapting M7 CDP helpers and generated fixture.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const milestone = process.argv[1].includes("e2e-m12") ? "m12" : "m11"
const preview = process.argv.includes('--preview')
const SHOTS = join(ROOT, 'docs', 'screenshots', milestone, preview ? 'preview' : process.argv.includes('--before') ? 'before' : 'after')
let CDP_PORT
const DEV_URL = preview ? 'http://127.0.0.1:4174/' : 'http://127.0.0.1:5174/'
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// M5 large-fixture pattern: ~307 code files, alphabetical 160-file cap cuts a
// stable suffix. v2 mutates one module and adds one import for the compare run.
function generateLargeFixture(mutation) {
  const files = new Map()
  const push = (path, content) => files.set(path, content)
  const dirs = ['api', 'auth', 'cli', 'core', 'data', 'jobs', 'misc', 'net', 'plugins', 'render', 'search', 'ui']
  for (const dir of dirs) {
    for (let i = 0; i < 25; i += 1) {
      const name = `mod${String(i).padStart(2, '0')}`
      const extra = mutation && dir === 'core' && name === 'mod00'
        ? `import { mod01 } from './mod01';\n`
        : ''
      push(`src/${dir}/${name}.ts`, `${extra}import { kernelFn } from '/src/core/kernel';\nimport { join } from 'node:path';\nexport const ${dir}${i} = () => kernelFn(join('${dir}', '${name}'));\n`)
    }
  }
  push('src/core/kernel.ts', `import { join } from 'node:path';\nexport const kernelFn = (s) => join('kernel', s);\n`)
  push('src/core/loopA.ts', `import { loopB } from '/src/core/loopB';\nexport const loopA = () => loopB();\n`)
  push('src/core/loopB.ts', `import { loopC } from '/src/core/loopC';\nexport const loopB = () => loopC();\n`)
  push('src/core/loopC.ts', `import { loopA } from '/src/core/loopA';\nimport { kernelFn } from '/src/core/kernel';\nexport const loopC = () => { kernelFn('cycle'); return loopA(); };\n`)
  if (mutation) push('src/render/added-in-v2.ts', `import { kernelFn } from '/src/core/kernel';\nexport const addedInV2 = () => kernelFn('added');\n`)
  if (preview && milestone === 'm12') {
    files.clear()
    for (let i = 0; i < 7; i++) push('cycle/'+i+'.ts', "import './"+((i+1)%7)+"'\n")
  }
  const tree = [...files.entries()].map(([path, content]) => ({
    path,
    type: 'blob',
    sha: createHash('sha1').update(`${mutation ? 'v2' : 'v1'}:${path}`).digest('hex'),
    size: Buffer.byteLength(content),
  }))
  return { files, tree }
}

const V1_SHA = 'c'.repeat(40)
const V2_SHA = 'd'.repeat(40)
let fixtureV1 = null
let fixtureV2 = null
let simCalls = 0

function respondSimulated(params) {
  const url = params.request.url
  if (params.request.method === 'OPTIONS') {
    return cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, responseHeaders: CORS_PREFLIGHT, body: '' })
  }
  simCalls += 1
  const commit = url.match(/\/repos\/([^/]+)\/([^/]+)\/commits\/([^?]+)$/)
  if (commit) {
    const ref = decodeURIComponent(commit[3])
    const sha = ref === 'v2' ? V2_SHA : V1_SHA
    return fulfill(params, 200, [], { sha, commit: { author: { date: '2026-11-01T00:00:00Z' } } })
  }
  const meta = url.match(/\/repos\/octo\/large-sim$/)
  if (meta) return fulfill(params, 200, [], { full_name: 'octo/large-sim', default_branch: 'main', description: 'generated E2E fixture', stargazers_count: 1 })
  const tree = url.match(/\/git\/trees\/([0-9a-f]{40})/)
  if (tree) {
    const fixture = tree[1] === V2_SHA ? fixtureV2 : fixtureV1
    if (fixture) return fulfill(params, 200, [], { truncated: false, tree: fixture.tree })
    return fulfill(params, 404, [], { message: 'Not Found' })
  }
  const blob = url.match(/\/git\/blobs\/([0-9a-f]{40})/)
  if (blob) {
    const entry = fixtureV1.tree.find((t) => t.sha === blob[1]) ?? fixtureV2.tree.find((t) => t.sha === blob[1])
    const content = entry ? (fixtureV1.files.get(entry.path) ?? fixtureV2.files.get(entry.path)) : null
    if (content != null) return fulfill(params, 200, [], { encoding: 'base64', content: Buffer.from(content).toString('base64') })
    return fulfill(params, 404, [], { message: 'Not Found' })
  }
  return cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' })
}

const CORS_PREFLIGHT = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-methods', value: 'GET, OPTIONS' },
  { name: 'access-control-allow-headers', value: 'accept, authorization, x-github-api-version, content-type' },
  { name: 'content-type', value: 'text/plain' },
]

async function fulfill(params, status, headers, bodyObject) {
  await cdp.send('Fetch.fulfillRequest', {
    requestId: params.requestId,
    responseCode: status,
    responseHeaders: [
      { name: 'content-type', value: 'application/json' },
      { name: 'access-control-allow-origin', value: '*' },
      { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ...headers,
    ],
    body: Buffer.from(JSON.stringify(bodyObject)).toString('base64'),
  })
}

// ---------------------------------------------------------------- CDP client
async function connectCdp() {
  let targets = null
  for (let i = 0; i < 200; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)
      if (response.ok) { targets = await response.json(); break }
    } catch { /* browser not up yet */ }
    await sleep(150)
  }
  if (!targets) throw new Error(`could not reach CDP endpoint on port ${CDP_PORT}`)
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error('no page target available')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('websocket failed')) })
  let nextId = 0
  const pending = new Map()
  const listeners = new Set()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      if (message.error) entry.reject(new Error(`${message.error.message} (${message.method ?? 'cdp'})`))
      else entry.resolve(message.result)
    } else {
      for (const listener of listeners) listener(message)
    }
  }
  return {
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject, method })
      ws.send(JSON.stringify({ id, method, params }))
    }),
    on: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    close: () => ws.close(),
  }
}

let cdp = null
const consoleErrors = []
let respondToPaused = null

function attachCapture() {
  cdp.on((message) => {
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'unknown'))
    } else if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
      consoleErrors.push('console.error: ' + (params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' '))
    } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
      consoleErrors.push('log.error: ' + params.entry.text)
    } else if (method === 'Fetch.requestPaused') {
      if (respondToPaused) void respondToPaused(params).catch(() => undefined)
      else void cdp.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => undefined)
    }
  })
}

async function enableInterception() {
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api.github.com*', requestStage: 'Request' }] })
  respondToPaused = respondSimulated
}

async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) {
    throw new Error('page eval failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text))
  }
  return result.result.value
}

async function waitFor(expression, timeout = 25000, interval = 60) {
  const start = Date.now()
  for (;;) {
    const observed = await evaluate(expression)
    if (observed) return observed
    if (Date.now() - start > timeout) throw new Error(`timeout waiting for: ${expression}`)
    await sleep(interval)
  }
}

async function goto(hash) {
  await cdp.send('Page.navigate', { url: `${DEV_URL}?flow=${Date.now()}${hash}` })
  await sleep(450)
}

async function textOf(selector) {
  return evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)
}

async function type(selector, text) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.focus()`)
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await cdp.send('Input.insertText', { text })
  await sleep(80)
}

async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(150)
}

async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', inline:'center', behavior: 'instant' })`)
  await sleep(100)
  const center = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  if (!center) throw new Error('element not found or not visible: ' + selector)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: center.x, y: center.y, button: 'left', clickCount: 1 })
  }
  await sleep(150)
}
const checks = []
const sel = id => '[data-testid='+id+']'
const tap = id => click(sel(id))
async function check(name,expr) {
  if (!await evaluate(expr)) throw Error(name+' failed: '+expr)
  checks.push(name)
}
async function shot(name) {
  await sleep(450)
  await check(name+' reflow','document.documentElement.scrollWidth<=innerWidth')
  const {data}=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:88})
  writeFileSync(join(SHOTS,name+'.jpg'),Buffer.from(data,'base64'))
  console.log(name)
}
async function resize(width) {
  await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:960,deviceScaleFactor:1,mobile:false})
  await sleep(450)
}
async function key(key,windowsVirtualKeyCode) {
  for(const type of ['keyDown','keyUp']) await cdp.send('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode})
  await sleep(180)
}
async function load(dense) {
  await goto(dense?'#/':'#/demo')
  if(dense){
    await waitFor("document.querySelector('[data-testid=landing-url-input]') !== null")
    await type(sel('landing-url-input'),'octo/large-sim')
    await tap('landing-url-submit')
  }
  await waitFor(preview ? '!!document.querySelector(".sigma-nodes")' : '!!window.__sigma && !!window.__changescope',60000)
  await sleep(850)
  if (!preview) console.log(await evaluate('[__changescope.graph.nodes.length,__changescope.graph.edges.length]'))
}
async function run(test) {
  const dir=join(ROOT,'node_modules','.cache')
  mkdirSync(dir,{recursive:true})
  const profile=mkdtempSync(join(dir,'track-b-'))
  const browser=spawn(BROWSER,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
    '--no-first-run','--no-default-browser-check','--disable-background-networking','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'})
  try {
    for(let i=0;i<100;i++){
      try{CDP_PORT=parseInt(readFileSync(join(profile,'DevToolsActivePort'),'utf8'));break}catch{await sleep(100)}
    }
    if(!CDP_PORT) throw Error('Browser did not start')
    fixtureV1=generateLargeFixture(false)
    fixtureV2=generateLargeFixture(true)
    cdp=await connectCdp()
    attachCapture()
    for(const domain of ['Page','Runtime','Log']) await cdp.send(domain+'.enable')
    await enableInterception()
    await resize(1440)
    await test()
    if(consoleErrors.length)throw Error(consoleErrors.join('\n'))
    const version=(await cdp.send('Browser.getVersion')).product
    writeFileSync(join(SHOTS,'checks.json'),JSON.stringify({version,SIM_LABEL,simCalls,checks,consoleErrors},null,2)+'\n')
    console.log('PASS',checks.length,SIM_LABEL,simCalls)
  } catch(error) {
    console.error(consoleErrors,await evaluate('document.body.innerText.slice(0,550)').catch(()=>null))
    throw error
  } finally {
    if(cdp){await cdp.send('Browser.close').catch(()=>{});cdp.close()}
    else browser.kill()
    await sleep(650)
    rmSync(profile,{force:true,recursive:true,maxRetries:5})
  }
}
export {run,load,shot,resize,check,key,tap,click,evaluate,type,pressEnter,waitFor,sel,sleep,cdp,textOf}
