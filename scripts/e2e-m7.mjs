#!/usr/bin/env node
/**
 * M7 browser E2E — hostile and degraded-condition QA over CDP, Node built-ins
 * only, with SIMULATED GitHub responses served through CDP Fetch.
 *
 *   node scripts/e2e-m7.mjs [--only=<flow>]
 *
 * SIMULATED LABEL: every api.github.com response in this harness is a generated
 * fixture ("SIMULATED GitHub responses (not a real repo)"). That label travels
 * into the console output, the results JSON and every screenshot name. No real
 * GitHub request is made by this script.
 *
 * Flows:
 *   hostile-names       (a) hostile file/package/specifier names stay inert text
 *   webgl-unavailable   (b) honest fallback card, text surfaces stay usable
 *   storage-blocked     (c) localStorage refusing property access / reads / writes
 *   corrupted-cache     (c) corrupted snapshot JSON and corrupted rule JSON ignored
 *   offline             (d) offline error card, landing stays usable
 *   run-token           (e) navigating away / restarting mid-flight keeps final state
 *   rapid-abuse         (f) 1 MB paste, 500 quick clicks, resize flapping
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm7')
// Per-run ports: a headless browser left behind by an interrupted run must
// never be mistaken for this run's target.
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9700 + PORT_OFFSET
const DEV_PORT = 6100 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// One hostile simulated repository (v1/v2) and two simple ones for storage,
// offline and run-token flows. Direction: A -> B means A imports B.
const A_SHA = 'c'.repeat(40)
const B_SHA = 'd'.repeat(40)
const SIMPLE_SHA = 'e'.repeat(40)
const SLOW_SHA = 'f'.repeat(40)

const RTL = '\u202E' // right-to-left override in a file name
const ZWSP = '\u200B' // zero-width space in a file name

const HOSTILE_V1 = {
  // <img src=x onerror=...>.ts — if this ever rendered as HTML the inline
  // handler would set the canary and CSP would log a violation. It must only
  // ever appear as inert text.
  [`evil/<img src=x onerror=window.__m7.canary=true>.ts`]: "import { ok } from './ok'\nexport const imgTag = ok\n",
  [`evil/"><script>alert(1)</script>.js`]: "export const scriptTag = 1\n",
  [`evil/javascript:alert(1).ts`]: "import { ok } from './ok'\nexport const jsScheme = ok\n",
  [`evil/rtl${RTL}hidden.ts`]: "export const rtl = 1\n",
  [`evil/zero${ZWSP}width.ts`]: "import { ok } from './ok'\nexport const zeroWidth = ok\n",
  [`evil/${'a'.repeat(193)}.ts`]: "export const longName = 1\n",
  [`evil/🚀💥rocket.ts`]: "export const emoji = 1\n",
  // Hostile package specifiers inside otherwise ordinary code.
  'evil/hostile-packages.ts': "import x from '<img src=x onerror=alert(1)>'\nimport y from 'javascript:alert(1)'\nimport z from '../../../etc/passwd'\nexport const pkgs = [x, y, z]\n",
  // Ordinary structure so the graph has real edges and a hub.
  'evil/ok.ts': "export const ok = 1\n",
  'app/main.ts': "import { ok } from '../evil/ok'\nimport { imgTag } from '../evil/<img src=x onerror=window.__m7.canary=true>.ts'\nexport const main = ok + imgTag\n",
}

const HOSTILE_V2 = {
  ...HOSTILE_V1,
  // Added hostile module + one added import (shows in the compare overlay).
  [`evil/new${RTL}module.ts`]: "import { ok } from './ok'\nexport const newModule = ok\n",
  'evil/ok.ts': "import { emoji } from './🚀💥rocket.ts'\nexport const ok = 1 + emoji\n",
}

const SIMPLE_FILES = {
  'src/index.ts': "import { helper } from './helper'\nexport const index = helper\n",
  'src/helper.ts': "export const helper = 1\n",
}

const SLOW_FILES = {
  'src/one.ts': "import { two } from './two'\nexport const one = two\n",
  'src/two.ts': "export const two = 2\n",
}

const shaOf = (content) => createHash('sha1').update(content).digest('hex')
const treeOf = (files) => Object.entries(files).map(([path, content]) => ({
  path,
  type: 'blob',
  sha: shaOf(content),
  size: Buffer.byteLength(content),
}))

const TREES = {
  [A_SHA]: treeOf(HOSTILE_V1),
  [B_SHA]: treeOf(HOSTILE_V2),
  [SIMPLE_SHA]: treeOf(SIMPLE_FILES),
  [SLOW_SHA]: treeOf(SLOW_FILES),
}
const BLOBS = new Map()
for (const files of [HOSTILE_V1, HOSTILE_V2, SIMPLE_FILES, SLOW_FILES]) {
  for (const [path, content] of Object.entries(files)) BLOBS.set(shaOf(content), { path, content })
}

let simCalls = 0
// Slow-repo responses are delayed so the run-token flow can navigate away and
// start a second analysis while the first is still in flight.
let slowResponses = false

function respondSimulated(params) {
  const url = params.request.url
  if (params.request.method === 'OPTIONS') {
    return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 204,
      responseHeaders: CORS_PREFLIGHT,
      body: '',
    })
  }
  simCalls += 1
  const finish = async (worker) => {
    if (slowResponses && !url.includes('/repos/octo/fast-e2e')) await sleep(1200)
    await worker()
  }
  const commit = url.match(/\/repos\/([^/]+)\/([^/]+)\/commits\/([^?]+)$/)
  if (commit) {
    const repo = `${commit[1]}/${commit[2]}`
    const ref = decodeURIComponent(commit[3])
    let sha = null
    if (repo === 'octo/hostile-e2e' || repo === 'sim/pair') sha = ref === 'v2' ? B_SHA : A_SHA // v1, main and the pinned A_SHA all read the base revision
    else if (repo === 'octo/slow-e2e') sha = SLOW_SHA
    else if (repo === 'octo/simple-e2e' || repo === 'octo/fast-e2e') sha = SIMPLE_SHA
    else if (ref === A_SHA) sha = A_SHA
    else if (ref === B_SHA) sha = B_SHA
    if (!sha) return finish(() => fulfill(params, 404, [], { message: 'Not Found' }))
    return finish(() => fulfill(params, 200, [], { sha, commit: { author: { date: '2026-11-01T00:00:00Z' } } }))
  }
  const meta = url.match(/\/repos\/((?:octo\/[a-z0-9-]+)|(?:sim\/pair))$/)
  if (meta) {
    return finish(() => fulfill(params, 200, [], { full_name: meta[1], default_branch: 'main', description: null, stargazers_count: 1 }))
  }
  const tree = url.match(/\/git\/trees\/([0-9a-f]{40})/)
  if (tree && TREES[tree[1]]) return finish(() => fulfill(params, 200, [], { truncated: false, tree: TREES[tree[1]] }))
  const blob = url.match(/\/git\/blobs\/([0-9a-f]{40})/)
  if (blob) {
    const entry = BLOBS.get(blob[1])
    if (!entry) return finish(() => fulfill(params, 404, [], { message: 'Not Found' }))
    return finish(() => fulfill(params, 200, [], { encoding: 'base64', content: Buffer.from(entry.content).toString('base64') }))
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
const results = []
let flowData = {}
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

// Pre-load instrumentation: a canary no hostile string must ever set, a dialog
// counter (alert/confirm/prompt), a CSP-violation counter. Re-installed on
// every new document by the browser itself.
const BOOT_INSTRUMENT = `(() => {
  window.__m7 = { canary: false, dialogs: 0, csp: 0 }
  window.alert = function () { window.__m7.dialogs += 1; return undefined }
  window.confirm = function () { window.__m7.dialogs += 1; return false }
  window.prompt = function () { window.__m7.dialogs += 1; return null }
  document.addEventListener('securitypolicyviolation', () => { window.__m7.csp += 1 })
})()`
const WEBOGL_OFF = `(() => {
  const original = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (String(type).toLowerCase().includes('webgl')) return null
    return original.call(this, type, ...rest)
  }
})()`
const STORAGE_PROPERTY_THROWS = `(() => {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() { throw new TypeError('access to storage is denied by the browser') },
  })
})()`
const STORAGE_METHODS_THROW = `(() => {
  const refuse = () => { throw new Error('storage operation refused by policy') }
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      return {
        get length() { throw new Error('storage length refused') },
        getItem: refuse, setItem: refuse, removeItem: refuse, key: refuse, clear: refuse,
      }
    },
  })
})()`

let bootInstrumentId = null
async function addPreloadScript(source) {
  const result = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })
  return result.identifier
}
async function removePreloadScript(identifier) {
  if (!identifier) return
  try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }) } catch { /* gone */ }
}

// ------------------------------------------------------------- page helpers
async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) {
    throw new Error('page eval failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text))
  }
  return result.result.value
}

async function waitFor(expression, timeout = 25000, interval = 150) {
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

async function centerOf(selector) {
  return evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
}

async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
  await sleep(120)
  const center = await centerOf(selector)
  if (!center) throw new Error('element not found or not visible: ' + selector)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: center.x, y: center.y, button: 'left', clickCount: 1 })
  }
  await sleep(180)
}

async function type(selector, text) {
  await click(selector)
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await cdp.send('Input.insertText', { text })
  await sleep(120)
}

async function pressKey(key, code, keyCode) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  await sleep(140)
}

const pressEscape = () => pressKey('Escape', 'Escape', 27)
async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(200)
}

async function textOf(selector) {
  return evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)
}

async function setViewport(width, height, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
  await sleep(450)
}

async function shot(name) {
  const data = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 74 })
  const buffer = Buffer.from(data.data, 'base64')
  const path = join(SHOTS, name + '.jpg')
  writeFileSync(path, buffer)
  if (buffer.length > 400 * 1024) throw new Error(`screenshot ${name} exceeds 400KB (${buffer.length} bytes)`)
  return { path: path.slice(ROOT.length + 1), bytes: buffer.length }
}

async function horizontalOverflow() {
  return evaluate(`(() => {
    const doc = document.documentElement
    const body = document.body
    return {
      scrollWidth: Math.max(doc.scrollWidth, body?.scrollWidth ?? 0),
      clientWidth: doc.clientWidth,
      overflow: Math.max(doc.scrollWidth, body?.scrollWidth ?? 0) > doc.clientWidth + 1,
    }
  })()`)
}

// --------------------------------------------------------------- flow book
function check(label, ok, detail = '') {
  if (!ok) throw new Error(`assertion failed: ${label}${detail ? ` — ${detail}` : ''}`)
  flowData.checks.push({ label, ok: true })
}

async function flow(name, fn) {
  consoleErrors.length = 0
  flowData = { checks: [], simulated: SIM_LABEL }
  const started = Date.now()
  let status = 'PASS'
  let error = null
  const shots = []
  try {
    await fn((shotName) => shot(shotName).then((saved) => { shots.push(saved); return saved }))
  } catch (caught) {
    status = 'FAIL'
    error = String(caught.message ?? caught)
    try { shots.push(await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-fail')) } catch { /* final act */ }
  }
  const entry = {
    name,
    status,
    simulated: SIM_LABEL,
    data: { ...flowData, checks: undefined },
    checks: flowData.checks,
    consoleErrors: [...consoleErrors],
    shots,
    durationMs: Date.now() - started,
  }
  delete entry.data.checks
  if (error) entry.error = error
  results.push(entry)
  console.log(`${status}  ${name}${error ? ' — ' + error : ''}`)
  return entry
}

async function freshLanding(clearStorage = false) {
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  if (clearStorage) {
    await evaluate('localStorage.clear()')
    await goto('#/')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  }
}

/** Integrity counters: canary unset, zero dialogs, zero CSP violations. */
async function assertInert(label) {
  const state = await evaluate(`window.__m7 ?? null`)
  check(`${label}: the injected canary stays unset`, state !== null && state.canary === false, JSON.stringify(state))
  check(`${label}: zero alert/confirm/prompt dialogs`, state !== null && state.dialogs === 0, JSON.stringify(state))
  check(`${label}: zero securitypolicyviolation events`, state !== null && state.csp === 0, JSON.stringify(state))
}

async function analyzeFromLanding(url) {
  await type('[data-testid=landing-url-input]', url)
  await click('[data-testid=landing-url-submit]')
}

async function waitForExplorer(identity) {
  await waitFor(`(() => {
    const chip = document.querySelector('[data-testid=loaded-chip]')
    return chip && chip.textContent.includes(${JSON.stringify(identity)}) && !chip.textContent.includes('SYNTHETIC')
  })()`, 30000)
}

async function focusModuleViaSearch(path) {
  await evaluate(`document.querySelector('[data-testid=search-input]').focus()`)
  await type('[data-testid=search-input]', path)
  await waitFor(`(() => {
    const r = document.querySelector('[data-testid=search-results]')
    return r && r.querySelectorAll('.search-hit').length > 0
  })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]') || !!document.querySelector('[data-testid=rehearse-nav]')`)
}

/** The details section keeps its testid mounted while collapsed; only `.open`
 *  renders content. Open it (and the coverage panel inside) idempotently. */
async function ensureDetailsAndCoverageOpen() {
  const detailsOpen = await evaluate(`!!document.querySelector('.details-panel.open')`)
  if (!detailsOpen) {
    await click('[data-testid=details-toggle]')
    await waitFor(`!!document.querySelector('.details-panel.open')`)
  }
  const coverageOpen = await evaluate(`!!document.querySelector('[data-testid=coverage-panel]')`)
  if (!coverageOpen) {
    await click('[data-testid=coverage-toggle]')
    await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
  }
}

// ------------------------------------------------------------------ flows
const flows = {}

flows['hostile-names'] = async (snap) => {
  await freshLanding(true)
  await analyzeFromLanding('octo/hostile-e2e')
  await waitForExplorer('octo/hostile-e2e')
  const chip = await textOf('[data-testid=loaded-chip]')
  check('a repository with hostile file names opens in the explorer', chip.includes('octo/hostile-e2e'), chip)
  await assertInert('explorer open')

  // Search: a hostile pattern finds the hostile path as plain list text.
  await evaluate(`document.querySelector('[data-testid=search-input]').focus()`)
  await type('[data-testid=search-input]', '<img src=x')
  await waitFor(`(() => {
    const r = document.querySelector('[data-testid=search-results]')
    return r && r.textContent.includes('onerror')
  })()`)
  const searchHit = await textOf('[data-testid=search-results]')
  check('search results show the hostile file name as inert text', searchHit.includes('<img src=x onerror=window.__m7.canary=true>.ts'), searchHit.slice(0, 200))
  check('search result items contain no element with an onerror attribute', (await evaluate(`!!document.querySelector('[data-testid=search-results] [onerror]')`)) === false)
  await assertInert('search')

  // Enter focuses the hostile module; the context card shows its name as text.
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=context-card]')`)
  const cardText = await textOf('[data-testid=context-card]')
  check('the context card shows the hostile module name as text', cardText.includes('onerror'), (cardText ?? '').slice(0, 200))
  await assertInert('context card')

  // Rehearsal on the hostile module: changed-module names are inert text.
  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  const rehearsalText = await evaluate(`(() => {
    const card = document.querySelector('[data-testid=rehearsal-card]')
    const panel = document.querySelector('[data-testid=rehearsal-panel]')
    return { card: card?.innerText ?? '', panel: panel?.innerText ?? '' }
  })()`)
  check('the rehearsal card renders with the hostile change set', rehearsalText.card.length > 0)
  check('rehearsal surfaces carry no dialog trigger', (await evaluate(`window.__m7.dialogs`)) === 0)
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=details-panel]')`)
  const detailsText = await textOf('[data-testid=details-panel]')
  check('details panel lists the hostile module as inert text', detailsText.includes('onerror') || detailsText.includes('evil'), (detailsText ?? '').slice(0, 200))
  await snap('hostile-rehearsal-details')
  // The rehearsal card's Open Details button focuses the add-field input, and
  // App exempts inputs from its Escape handling — blur first, then Escape.
  await evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  check('Escape clears the rehearsal', true)
  await assertInert('rehearsal + details')

  // Coverage panel opens and renders its rows beside hostile data.
  await ensureDetailsAndCoverageOpen()
  const coverageText = await textOf('[data-testid=coverage-panel]')
  check('coverage panel renders real counts with hostile files analyzed', /FILES ANALYZED|files analyzed|Analyzed/i.test(coverageText), coverageText.slice(0, 200))
  await snap('hostile-coverage')
  await assertInert('coverage')

  // Comparison of the hostile repository: evidence lists stay inert text.
  await click('[data-testid=compare-open]')
  await waitFor(`!!document.querySelector('[data-testid=compare-dialog] [data-testid=compare-form]')`)
  await type('[data-testid=compare-before-input]', 'v1')
  await type('[data-testid=compare-after-input]', 'v2')
  await click('[data-testid=compare-submit]')
  await waitFor(`!document.querySelector('[data-testid=compare-dialog]')`)
  try {
    // Poll the visible compare state so a discarded run shows its timeline.
    const timeline = []
    for (let i = 0; i < 16; i += 1) {
      const probe = await evaluate(`(() => ({
        t: ${i},
        progress: !!document.querySelector('[data-testid=compare-page-progress]'),
        prompt: !!document.querySelector('[data-testid=compare-cache-prompt]'),
        panel: !!document.querySelector('[data-testid=compare-panel]'),
        error: !!document.querySelector('[data-testid=compare-page-error]'),
        calls: window.__changescope ? 'loaded' : 'none',
        keys: Object.keys(localStorage).filter((k) => k.startsWith('changescope:graph')).length,
      }))()`)
      timeline.push(probe)
      if (probe.panel) break
      await sleep(1500)
    }
    flowData.compareTimeline = timeline
    if (!timeline.some((probe) => probe.panel)) {
      throw new Error(`comparison panel never appeared — timeline ${JSON.stringify(timeline)}`)
    }
  } catch (error) {
    const state = await evaluate(`(() => ({
      hash: location.hash,
      chip: document.querySelector('[data-testid=loaded-chip]')?.textContent ?? null,
      hasComparison: !!(window.__changescope?.comparison),
      panel: !!document.querySelector('[data-testid=compare-panel]'),
      pageError: document.querySelector('[data-testid=compare-page-error]')?.textContent ?? null,
      landingError: document.querySelector('[data-testid=landing-error]')?.textContent ?? null,
      keys: Object.keys(localStorage).filter((k) => k.startsWith('changescope:')),
      body: document.body.innerText.slice(0, 2000),
    }))()`)
    throw new Error(`${error.message} — state ${JSON.stringify(state)}`)
  }
  await waitFor(`!!document.querySelector('[data-testid=compare-sha-after]')`, 30000)
  const panelText = await textOf('[data-testid=compare-panel]')
  check('the compare panel renders with the hostile repository', panelText.length > 100)
  const addedEdgesText = await evaluate(`document.querySelector('[data-testid=compare-edges-added]')?.textContent ?? ''`)
  check('the added-import list carries hostile file names as inert text', addedEdgesText.includes('evil/'), addedEdgesText.slice(0, 200))
  check('compare surfaces contain no element with an onerror attribute', (await evaluate(`!!document.querySelector('[data-testid=compare-panel] [onerror]')`)) === false)
  await snap('hostile-compare')
  await assertInert('compare')

  // Layout: no horizontal overflow at 1440 or 390 with hostile names live.
  const wide = await horizontalOverflow()
  check('no horizontal overflow at 1440 with hostile names', wide.overflow === false, JSON.stringify(wide))
  await setViewport(390, 844, true)
  const narrow = await horizontalOverflow()
  check('no horizontal overflow at 390 with hostile names', narrow.overflow === false, JSON.stringify(narrow))
  await snap('hostile-narrow-390')
  await setViewport(1440, 1000)
  await assertInert('final')
  check('zero console errors (hostile-names)', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['webgl-unavailable'] = async (snap) => {
  // Override canvas getContext BEFORE any page load: WebGL contexts return
  // null, 2d contexts keep working (the cartography layers need them).
  const scriptId = await addPreloadScript(WEBOGL_OFF)
  try {
    await goto('#/demo')
    await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
    await waitFor(`!!document.querySelector('[data-testid=renderer-fallback]')`, 15000)
    const message = await textOf('[data-testid=renderer-fallback-message]')
    check('the fallback card states the WebGL limitation honestly', message.includes('cannot start the WebGL canvas'), message)
    const heading = await evaluate(`document.querySelector('[data-testid=renderer-fallback] h3')?.textContent ?? null`)
    check('the fallback card has a plain-language heading', heading === 'The map cannot be drawn here', heading)
    const listCount = await evaluate(`document.querySelectorAll('[data-testid=renderer-fallback-list] button').length`)
    check('the fallback card offers a clickable module list', listCount > 0, String(listCount))

    // The card must not cover the surfaces it points to: search, details and
    // coverage stay reachable and usable while the fallback is up.
    const reachable = await evaluate(`(() => {
      const search = document.querySelector('[data-testid=search-input]')
      const toggle = document.querySelector('[data-testid=details-toggle]')
      const fallback = document.querySelector('[data-testid=renderer-fallback]')
      const searchBox = search?.getBoundingClientRect()
      const toggleBox = toggle?.getBoundingClientRect()
      const fallbackBox = fallback?.getBoundingClientRect()
      const covers = (box) => box && fallbackBox && box.top >= fallbackBox.top - 1 && box.bottom <= fallbackBox.bottom + 1 && box.left >= fallbackBox.left - 1 && box.right <= fallbackBox.right + 1
      return { search: !!search && document.activeElement !== undefined, searchCovered: covers(searchBox), toggleCovered: covers(toggleBox) }
    })()`)
    check('the fallback card does not cover the search box', reachable.searchCovered === false, JSON.stringify(reachable))
    check('the fallback card does not cover the details toggle', reachable.toggleCovered === false, JSON.stringify(reachable))

    // Text surfaces stay usable: search still finds modules…
    await evaluate(`document.querySelector('[data-testid=search-input]').focus()`)
    const hubPath = await evaluate(`(() => {
      const scope = window.__changescope
      if (!scope) return null
      for (const node of scope.graph.nodes) {
        const incoming = (scope.index.edgesIn.get(node.id) ?? []).length
        if (incoming > 0) return node.path
      }
      return null
    })()`)
    check('a module path is available for the search check', typeof hubPath === 'string' && hubPath.length > 0, hubPath)
    await type('[data-testid=search-input]', hubPath)
    await waitFor(`(() => {
      const r = document.querySelector('[data-testid=search-results]')
      return r && r.querySelectorAll('.search-hit').length > 0
    })()`)
    check('search works while the renderer is unavailable', true)
    // …and a module list button navigates to the focus view.
    await click('[data-testid=renderer-fallback-list] button')
    await waitFor(`!!document.querySelector('[data-testid=context-card]')`)
    const contextShowsModule = await evaluate(`(() => {
      const card = document.querySelector('[data-testid=context-card]')
      return !!card && card.innerText.trim().length > 0
    })()`)
    check('the module list opens a real module context', contextShowsModule === true)
    await ensureDetailsAndCoverageOpen()
    check('the details and coverage panels open while the renderer is unavailable', true)
    await snap('webgl-fallback')
    check('zero uncaught errors while WebGL is unavailable', consoleErrors.length === 0, consoleErrors.join(' | '))
    check('zero securitypolicyviolation events (fallback flow)', (await evaluate(`window.__m7.csp`)) === 0)
  } finally {
    await removePreloadScript(scriptId)
  }
  // Back to a normal page: the renderer must come back on a fresh demo load.
  await goto('#/demo')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  await sleep(1200)
  check('removing the override restores the renderer (no fallback on a fresh load)', (await evaluate(`!!document.querySelector('[data-testid=renderer-fallback]')`)) === false)
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
}

flows['storage-blocked'] = async (snap) => {
  // (1) localStorage throws on the PROPERTY ACCESS itself. No storage clear
  // here: the override makes even localStorage.clear() throw.
  let scriptId = await addPreloadScript(STORAGE_PROPERTY_THROWS)
  try {
    await freshLanding(false)
    await analyzeFromLanding('octo/simple-e2e')
    await waitForExplorer('octo/simple-e2e')
    const chip = await evaluate(`(() => {
      const el = document.querySelector('[data-testid=loaded-chip]')
      return { text: el?.textContent ?? '', title: el?.title ?? '' }
    })()`)
    check('a real analysis still opens when localStorage property access throws', chip.text.includes('octo/simple-e2e'), JSON.stringify(chip))
    check('the app says the analysis was not cached', chip.title.includes('not cached locally'), JSON.stringify(chip))
    await snap('storage-property-throws')
    check('zero uncaught errors with blocked storage (property access)', consoleErrors.length === 0, consoleErrors.join(' | '))
  } finally {
    await removePreloadScript(scriptId)
  }

  // (2) localStorage answers with an object whose every method throws.
  scriptId = await addPreloadScript(STORAGE_METHODS_THROW)
  try {
    await goto('#/')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    await analyzeFromLanding('octo/simple-e2e')
    await waitForExplorer('octo/simple-e2e')
    const chip = await evaluate(`(() => {
      const el = document.querySelector('[data-testid=loaded-chip]')
      return { text: el?.textContent ?? '', title: el?.title ?? '' }
    })()`)
    check('a real analysis still opens when every storage method throws', chip.text.includes('octo/simple-e2e'), JSON.stringify(chip))
    check('the not-cached label is honest in this mode too', chip.title.includes('not cached locally'), JSON.stringify(chip))
    await snap('storage-methods-throw')
    check('zero uncaught errors with blocked storage (method throws)', consoleErrors.length === 0, consoleErrors.join(' | '))
  } finally {
    await removePreloadScript(scriptId)
  }
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
}

flows['corrupted-cache'] = async (snap) => {
  // (1) A corrupted snapshot JSON in the cache: ignored with an honest error
  // card; the landing stays usable.
  await freshLanding(true)
  const CORRUPT_KEY = `changescope:graph:v1:github:sim/corrupt@${SLOW_SHA}`
  await evaluate(`(() => {
    localStorage.setItem(${JSON.stringify(CORRUPT_KEY)}, '{ "broken": [')
    const index = [{ key: ${JSON.stringify(CORRUPT_KEY)}, source: 'github', identity: 'sim/corrupt', revision: ${JSON.stringify(SLOW_SHA)}, savedAt: '2026-11-01T00:00:00.000Z', nodeCount: 2, edgeCount: 1 }]
    localStorage.setItem('changescope:index:v1', JSON.stringify(index))
  })()`)
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  await waitFor(`!!document.querySelector('[data-testid="landing-recent-sim/corrupt"]')`)
  await click('[data-testid="landing-recent-sim/corrupt"]')
  await waitFor(`!!document.querySelector('[data-testid=landing-error]')`, 10000)
  const corruptError = await textOf('[data-testid=landing-error]')
  check('a corrupted snapshot is refused with an honest error card', corruptError.length > 0, corruptError)
  check('the corrupted-snapshot error names the snapshot, not a crash', /snapshot|stored|unload/i.test(corruptError), corruptError)
  await snap('corrupted-snapshot-error')
  check('the landing stays usable after a corrupted snapshot', (await evaluate(`(() => { const b = document.querySelector('[data-testid=explore-demo]'); return !!b && !b.disabled })()`)) === true)

  // (2) Corrupted user-boundary rule JSON for the comparison repository:
  // ignored with an honest note; the comparison itself still completes.
  await evaluate(`localStorage.setItem('changescope:boundaries:v1:sim/pair', '{"version": 1, "boundaries": [BROKEN')`)
  const query = new URLSearchParams({ repo: 'sim/pair', before: 'v1', after: 'v2' }).toString()
  await goto(`#/compare?${query}`)
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]') || !!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 30000)
  await waitFor(`!!document.querySelector('[data-testid=compare-sha-after]')`, 30000)
  const panelText = await textOf('[data-testid=compare-panel]')
  check('corrupted rule JSON is ignored with an honest note', panelText.includes('Stored boundaries for this repository no longer match the graph and were ignored'), panelText.slice(0, 400))
  check('the comparison still completes despite corrupted rules', /9|before|after|SHA/i.test(panelText) && (await evaluate(`!!document.querySelector('[data-testid=compare-sha-after]')`)) === true)
  await snap('corrupted-rule-note')
  check('zero console errors (corrupted-cache)', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['offline'] = async (snap) => {
  await freshLanding(true)
  await cdp.send('Network.enable')
  // CDP Fetch interception short-circuits requests BEFORE the network, so it
  // must be off for offline emulation to be exercised honestly.
  await cdp.send('Fetch.disable')
  respondToPaused = null
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
  try {
    check('the landing renders while offline', (await evaluate(`!!document.querySelector('[data-testid=landing]')`)) === true)
    await analyzeFromLanding('octo/simple-e2e')
    await waitFor(`!!document.querySelector('[data-testid=landing-error]')`, 20000)
    const error = await textOf('[data-testid=landing-error]')
    check('an offline analysis shows an explicit error card', error.length > 0, error)
    await snap('offline-error')
    check('the landing form stays usable after an offline failure', (await evaluate(`(() => { const b = document.querySelector('[data-testid=explore-demo]'); return !!b && !b.disabled })()`)) === true)
    check('zero uncaught errors while offline (error card is expected, not a crash)', consoleErrors.filter((entry) => !entry.includes('net::') && !entry.includes('Failed to fetch') && !entry.includes('ERR_INTERNET')).length === 0, consoleErrors.join(' | '))
    await assertInert('offline')
  } finally {
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await enableInterception()
  }
  // The connection is back: the same analysis now completes (simulated).
  await analyzeFromLanding('octo/simple-e2e')
  await waitForExplorer('octo/simple-e2e')
  check('after the network returns the same analysis completes', (await evaluate(`!!document.querySelector('[data-testid=loaded-chip]')`)) === true)
  await snap('offline-recovered')
}

flows['run-token'] = async (snap) => {
  await freshLanding(true)
  slowResponses = true
  try {
    // (1) Navigating away mid-flight: the slow analysis must never replace the demo.
    await analyzeFromLanding('octo/slow-e2e')
    await waitFor(`!!document.querySelector('[data-testid=landing-progress]')`, 10000)
    check('the analysis is still in flight when we navigate away', true)
    await click('[data-testid=explore-demo]')
    await waitFor(`(() => { const chip = document.querySelector('[data-testid=loaded-chip]'); return chip && chip.textContent.includes('SYNTHETIC') })()`)
    await sleep(4000) // the slow analysis finishes in the background
    const chipAfterAway = await textOf('[data-testid=loaded-chip]')
    check('a finished background analysis does not replace the demo', chipAfterAway.includes('SYNTHETIC DEMO'), chipAfterAway)
    check('the demo watermark stays after the background analysis ends', (await textOf('[data-testid=synthetic-watermark]')).includes('SYNTHETIC FIXTURE'))

    // (2) A second run started after the mid-flight navigation: the landing
    // disables submit while loading, so the restart goes demo -> landing ->
    // run. The FIRST run's late completion must never overwrite the SECOND.
    await click('[data-testid=back-to-landing]')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    await analyzeFromLanding('octo/slow-e2e')
    await waitFor(`!!document.querySelector('[data-testid=landing-progress]')`, 10000)
    await click('[data-testid=explore-demo]')
    await waitFor(`(() => { const chip = document.querySelector('[data-testid=loaded-chip]'); return chip && chip.textContent.includes('SYNTHETIC') })()`)
    await click('[data-testid=back-to-landing]')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    await analyzeFromLanding('octo/fast-e2e')
    await waitForExplorer('octo/fast-e2e')
    await sleep(6000) // the earlier slow run now completes in the background
    const finalChip = await textOf('[data-testid=loaded-chip]')
    check('the final state stays the second analysis, not the abandoned run', finalChip.includes('octo/fast-e2e') && !finalChip.includes('octo/slow-e2e'), finalChip)
    await snap('run-token-final-state')
    check('zero console errors (run-token)', consoleErrors.length === 0, consoleErrors.join(' | '))
  } finally {
    slowResponses = false
  }
}

flows['rapid-abuse'] = async (snap) => {
  // (1) A 1 MB paste into the URL field; interception answers 404, so no real
  // network is spent. The app must answer with an error card, not a crash.
  await freshLanding(true)
  const oneMb = `${'x'.repeat(500_000)}/${'y'.repeat(500_000)}`
  await type('[data-testid=landing-url-input]', oneMb)
  const accepted = await evaluate(`document.querySelector('[data-testid=landing-url-input]').value.length`)
  check('the URL field holds a 1 MB paste without crashing', accepted > 0, String(accepted))
  await click('[data-testid=landing-url-submit]')
  await waitFor(`!!document.querySelector('[data-testid=landing-error]')`, 20000)
  const bigError = await textOf('[data-testid=landing-error]')
  check('a 1 MB paste gets an explicit error card', bigError.length > 0, bigError.slice(0, 200))
  await snap('one-mb-paste-error')
  check('zero uncaught errors after the 1 MB paste', consoleErrors.length === 0, consoleErrors.join(' | '))

  // (2) 500 quick clicks across Rehearse / Escape / Back in the demo explorer.
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  const hubPath = await evaluate(`(() => {
    const scope = window.__changescope
    if (!scope) return null
    let best = null
    for (const node of scope.graph.nodes) {
      const incoming = (scope.index.edgesIn.get(node.id) ?? []).length
      if (!best || incoming > best.count) best = { path: node.path, count: incoming }
    }
    return best?.path ?? null
  })()`)
  check('a demo hub is available for the abuse loop', typeof hubPath === 'string' && hubPath.length > 0, hubPath)
  await focusModuleViaSearch(hubPath)
  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  for (let batch = 0; batch < 5; batch += 1) {
    // 100 rapid iterations per batch: rehearse (re-select), Escape, Back.
    await evaluate(`(() => {
      for (let i = 0; i < 100; i += 1) {
        const rehearse = document.querySelector('[data-testid=rehearse-context]') ?? document.querySelector('[data-testid=rehearse-nav]')
        rehearse?.click()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        const back = document.querySelector('[data-testid=back-button]')
        if (back && !back.disabled) back.click()
        const clear = document.querySelector('[data-testid=rehearse-nav-clear]')
        clear?.click()
      }
      return document.body.innerText.length
    })()`)
    await sleep(120)
  }
  check('500 rapid Rehearse/Escape/Back clicks leave a working explorer', (await evaluate(`!!document.querySelector('[data-testid=loaded-chip]')`)) === true)
  check('the explorer still responds after the abuse loop (search box present)', (await evaluate(`!!document.querySelector('[data-testid=search-input]')`)) === true)
  check('no dialogs were raised during the abuse loop', (await evaluate(`window.__m7.dialogs`)) === 0)
  check('zero uncaught errors during the abuse loop', consoleErrors.length === 0, consoleErrors.join(' | '))

  // (3) Resize flapping 390 <-> 1440, then a final overflow check.
  for (let cycle = 0; cycle < 6; cycle += 1) {
    await setViewport(390, 844, true)
    await setViewport(1440, 1000)
  }
  const wide = await horizontalOverflow()
  check('no horizontal overflow after resize flapping', wide.overflow === false, JSON.stringify(wide))
  await snap('rapid-abuse-final')
  check('zero console errors (rapid-abuse)', consoleErrors.length === 0, consoleErrors.join(' | '))
  await assertInert('rapid-abuse')
}

// ------------------------------------------------------------------- main
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-m7-'))
const browser = spawn(BROWSER, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--window-size=1440,1000',
  'about:blank',
], { stdio: 'ignore' })

let exitCode = 0
let browserClosed = false
try {
  let devUp = false
  for (let i = 0; i < 160; i += 1) {
    try { const response = await fetch(DEV_URL); if (response.ok) { devUp = true; break } } catch { /* not up */ }
    await sleep(250)
  }
  if (!devUp) throw new Error(`dev server did not start on port ${DEV_PORT}`)
  console.log(`dev server: ${DEV_URL} (ports derived from pid ${process.pid})`)
  console.log(`network: ${SIM_LABEL}`)

  cdp = await connectCdp()
  attachCapture()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await enableInterception()
  bootInstrumentId = await addPreloadScript(BOOT_INSTRUMENT)

  const order = [
    'hostile-names', 'webgl-unavailable', 'storage-blocked', 'corrupted-cache',
    'offline', 'run-token', 'rapid-abuse',
  ]
  const selected = ONLY ? order.filter((name) => name.includes(ONLY)) : order
  if (selected.length === 0) { console.error(`no flow matches --only=${ONLY}`); process.exit(2) }
  for (const name of selected) {
    const fn = flows[name]
    if (!fn) { console.error(`unknown flow: ${name}`); process.exit(2) }
    await flow(name, fn)
  }

  const failed = results.filter((entry) => entry.status === 'FAIL')
  const report = {
    generatedAt: new Date().toISOString(),
    devServer: DEV_URL,
    browser: BROWSER,
    simulatedLabel: `${SIM_LABEL}. No real api.github.com request is made by this harness; the simulated counter is simCalls=${simCalls}.`,
    simulatedApiCalls: simCalls,
    flows: results,
    summary: { pass: results.length - failed.length, fail: failed.length },
  }
  writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(report, null, 2))
  console.log(`\nresults: ${report.summary.pass} pass, ${report.summary.fail} fail · simulated API calls: ${simCalls} → ${join(SHOTS, 'e2e-results.json')}`)
  if (failed.length > 0) exitCode = 1
} catch (fatal) {
  console.error('FATAL:', fatal)
  exitCode = 2
} finally {
  try { cdp?.close() } catch { /* closing */ }
  browser.on('exit', () => { browserClosed = true })
  try { browser.kill() } catch { /* already dead */ }
  try { devServer.kill() } catch { /* already dead */ }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(devServer.pid)], { shell: true, stdio: 'ignore' })
    if (browser.pid && !browserClosed) spawnSync('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { shell: true, stdio: 'ignore' })
  }
  await sleep(600)
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* best effort */ }
}

process.exit(exitCode)
