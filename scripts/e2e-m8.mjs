#!/usr/bin/env node
/**
 * M8 browser E2E — export controls QA over CDP, Node built-ins only, with
 * SIMULATED GitHub responses served through CDP Fetch.
 *
 *   node scripts/e2e-m8.mjs [--only=<flow>]
 *
 * SIMULATED LABEL: every api.github.com response in this harness is a generated
 * fixture ("SIMULATED GitHub responses (not a real repo)"). That label travels
 * into the console output, the results JSON and every screenshot name. No real
 * GitHub request is made by this script.
 *
 * Flows:
 *   demo-rehearsal-export    (a) demo rehearsal exports JSON/CSV/HTML; each
 *                            parses; numbers match the panel DOM and the pure
 *                            engine on the same loaded graph; keyboard-only
 *                            export works; Escape restores focus; the exported
 *                            HTML opens standalone from file:// with zero
 *                            console errors and zero script elements
 *   demo-coverage-disabled   (b) synthetic demo coverage export is disabled
 *                            with its explanation
 *   simulated-coverage-export(c) a simulated repository's coverage panel
 *                            exports JSON/HTML; values match the panel rows
 *   compare-export           (d) simulated comparison exports JSON/CSV/HTML;
 *                            counts + guardrail tallies match the engine and
 *                            the panel; hostile '='-prefixed module names are
 *                            neutralised in CSV and escaped in HTML
 *   export-failure-calm      (e) a simulated Blob/quota failure shows the calm
 *                            status line, never a crash
 *   layout-overflow          (f) export menus open without horizontal overflow
 *                            at 1440 and 390
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm8')
// Per-run ports: a headless browser left behind by an interrupted run must
// never be mistaken for this run's target.
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9800 + PORT_OFFSET
const DEV_PORT = 6200 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'
const DOWNLOAD_ERROR_STATUS =
  'The export could not be created in this browser. Nothing was downloaded; no data left the page.'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// One simulated repository pair (v1/v2) with hostile names and one simple one.
// Direction: A -> B means A imports B.
const A_SHA = 'a'.repeat(40)
const B_SHA = 'b'.repeat(40)
const SIMPLE_SHA = 'c'.repeat(40)

const RTL = '\u202E'
const ZWSP = '\u200B'
const IMG_EVIL = 'evil/<img src=x onerror=window.__m8.canary=true>.ts'
// A module name that a spreadsheet would treat as a formula if a CSV cell
// reached it unneutralised.
const HYPER = '=HYPERLINK("x","y").ts'

const M8_V1 = {
  [IMG_EVIL]: "import { ok } from '../src/ok'\nexport const imgTag = ok\n",
  ['evil/rtl' + RTL + 'hidden.ts']: "import { ok } from '../src/ok'\nexport const rtl = ok\n",
  ['evil/zero' + ZWSP + 'width.ts']: "import { ok } from '../src/ok'\nexport const zeroWidth = ok\n",
  [`evil/${'a'.repeat(193)}.ts`]: "export const longName = 1\n",
  'evil/🚀💥rocket.ts': "import { ok } from '../src/ok'\nexport const emoji = ok\n",
  'src/ok.ts': "export const ok = 1\n",
  'src/app.ts': "import { ok } from './ok'\nexport const app = ok\n",
}
const M8_V2 = {
  ...M8_V1,
  [HYPER]: "import { ok } from '../src/ok'\nexport const hyper = ok\n",
  ['evil/new' + RTL + 'module.ts']: "import { ok } from '../src/ok'\nexport const newModule = ok\n",
  'src/ok.ts': "export const ok = 2\n",
}
const M8_SIMPLE = {
  'src/index.ts': "import { helper } from './helper'\nexport const index = helper\n",
  'src/helper.ts': "export const helper = 1\n",
  'src/second.ts': "export const second = 1\n",
}

const shaOf = (content) => createHash('sha1').update(content).digest('hex')
const treeOf = (files) => Object.entries(files).map(([path, content]) => ({
  path,
  type: 'blob',
  sha: shaOf(content),
  size: Buffer.byteLength(content),
}))

const TREES = {
  [A_SHA]: treeOf(M8_V1),
  [B_SHA]: treeOf(M8_V2),
  [SIMPLE_SHA]: treeOf(M8_SIMPLE),
}
const BLOBS = new Map()
for (const files of [M8_V1, M8_V2, M8_SIMPLE]) {
  for (const [path, content] of Object.entries(files)) BLOBS.set(shaOf(content), { path, content })
}

let simCalls = 0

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
  const commit = url.match(/\/repos\/([^/]+)\/([^/]+)\/commits\/([^?]+)$/)
  if (commit) {
    const repo = `${commit[1]}/${commit[2]}`
    const ref = decodeURIComponent(commit[3])
    let sha = null
    if (repo === 'octo/m8-hostile') sha = ref === 'v2' ? B_SHA : A_SHA
    else if (repo === 'octo/m8-simple') sha = SIMPLE_SHA
    else if (ref === A_SHA) sha = A_SHA
    else if (ref === B_SHA) sha = B_SHA
    if (!sha) return fulfill(params, 404, [], { message: 'Not Found' })
    return fulfill(params, 200, [], { sha, commit: { author: { date: '2026-11-01T00:00:00Z' } } })
  }
  const meta = url.match(/\/repos\/(octo\/[a-z0-9-]+)$/)
  if (meta) {
    return fulfill(params, 200, [], { full_name: meta[1], default_branch: 'main', description: null, stargazers_count: 1 })
  }
  const tree = url.match(/\/git\/trees\/([0-9a-f]{40})/)
  if (tree && TREES[tree[1]]) return fulfill(params, 200, [], { truncated: false, tree: TREES[tree[1]] })
  const blob = url.match(/\/git\/blobs\/([0-9a-f]{40})/)
  if (blob) {
    const entry = BLOBS.get(blob[1])
    if (!entry) return fulfill(params, 404, [], { message: 'Not Found' })
    return fulfill(params, 200, [], { encoding: 'base64', content: Buffer.from(entry.content).toString('base64') })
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
// counter (alert/confirm/prompt), a CSP-violation counter.
const BOOT_INSTRUMENT = `(() => {
  window.__m8 = { canary: false, dialogs: 0, csp: 0 }
  window.alert = function () { window.__m8.dialogs += 1; return undefined }
  window.confirm = function () { window.__m8.dialogs += 1; return false }
  window.prompt = function () { window.__m8.dialogs += 1; return null }
  document.addEventListener('securitypolicyviolation', () => { window.__m8.csp += 1 })
})()`
const BLOB_THROWS = `(() => {
  class Boom { constructor() { throw new Error('simulated quota exceeded') } }
  window.Blob = Boom
})()`

let bootInstrumentId = null
let blobInstrumentId = null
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
    if (Date.now() - start > timeout) {
      const page = await evaluate('location.href').catch(() => 'unreachable')
      throw new Error(`timeout waiting for: ${expression} — page: ${page}${devServerExit ? `; dev server ${devServerExit}` : ''}; log tail: ${devLog.join('').slice(-400)}`)
    }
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
  await sleep(200)
}

async function pressKey(key, code, keyCode) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  await sleep(160)
}
const pressEscape = () => pressKey('Escape', 'Escape', 27)
const pressTab = () => pressKey('Tab', 'Tab', 9)
async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(220)
}

async function type(selector, text) {
  await click(selector)
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await cdp.send('Input.insertText', { text })
  await sleep(120)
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

// ------------------------------------------------------------- downloads ----
const downloadDirs = []
// OUTSIDE the workspace on purpose: vite's file watcher watches the project
// tree and dies with EBUSY (Windows) on transient .crdownload files when the
// download directory lives inside it.
async function useDownloadDir(flowName) {
  const dir = mkdtempSync(join(tmpdir(), `changescope-m8-${flowName}-`))
  downloadDirs.push(dir)
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true })
  return dir
}

async function listDownloaded(dir) {
  return readdirSync(dir).filter((name) => !name.endsWith('.crdownload') && !name.endsWith('.tmp'))
}

async function waitForDownloads(dir, expectedCount, timeout = 20000) {
  const start = Date.now()
  for (;;) {
    const names = await listDownloaded(dir)
    if (names.length >= expectedCount) return names
    if (Date.now() - start > timeout) {
      throw new Error(`timeout waiting for ${expectedCount} downloads in ${dir}; have ${names.length}`)
    }
    await sleep(150)
  }
}

function readDownload(dir, name) {
  return readFileSync(join(dir, name), 'utf8')
}

// --------------------------------------------------------------- flow book --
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
    await fn(async (shotName) => shot(shotName).then((saved) => { shots.push(saved); return saved }))
  } catch (caught) {
    status = 'FAIL'
    error = String(caught.message ?? caught)
    try { shots.push(await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-fail')) } catch { /* final act */ }
  }
  const entry = {
    name,
    status,
    simulated: SIM_LABEL,
    checks: flowData.checks,
    consoleErrors: [...consoleErrors],
    shots,
    durationMs: Date.now() - started,
  }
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

async function assertInert(label) {
  const state = await evaluate(`window.__m8 ?? null`)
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

async function ensureDetailsOpen() {
  const detailsOpen = await evaluate(`!!document.querySelector('.details-panel.open')`)
  if (!detailsOpen) {
    await click('[data-testid=details-toggle]')
    await waitFor(`!!document.querySelector('.details-panel.open')`)
  }
}

/** Rehearse one module of the currently loaded session and open the panel. */
async function rehearseModule(path) {
  await evaluate(`document.querySelector('[data-testid=search-input]').focus()`)
  await type('[data-testid=search-input]', path)
  await waitFor(`(() => {
    const r = document.querySelector('[data-testid=search-results]')
    return r && r.querySelectorAll('.search-hit').length > 0
  })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]') || !!document.querySelector('[data-testid=rehearse-nav]')`)
  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('.details-panel.open') && (() => {
    const t = document.querySelector('[data-testid=rehearsal-export-trigger]')
    return !!t && t.offsetWidth > 0 && t.offsetHeight > 0
  })()`)
}

async function topFanInModulePath() {
  return evaluate(`(() => {
    const scope = window.__changescope
    if (!scope) return null
    let best = null
    for (const node of scope.graph.nodes) {
      const unique = new Set((scope.index.edgesIn.get(node.id) ?? []).map((e) => e.source)).size
      if (unique === 0) continue
      if (!best || unique > best.count || (unique === best.count && node.path.localeCompare(best.path) < 0)) {
        best = { id: node.id, path: node.path, count: unique }
      }
    }
    return best
  })()`)
}

/** The pure engine plan on the SAME loaded graph object the UI rendered. */
async function enginePlan(changedIds) {
  return evaluate(`(async () => {
    const scope = window.__changescope
    if (!scope) return null
    const mod = await import('/src/graph/rehearsal.ts')
    const plan = mod.planRehearsal(scope.graph, scope.index, ${JSON.stringify(changedIds)})
    return {
      totalCandidates: plan.totalCandidates,
      hop1: plan.candidatesByHop.hop1.length,
      hop2: plan.candidatesByHop.hop2.length,
      hop3Plus: plan.candidatesByHop.hop3Plus.length,
      testsReachable: plan.testsReachableThroughImports.length,
      testsByName: plan.testsMatchedByName.length,
    }
  })()`)
}

function panelHopCountsExpression() {
  return `(() => {
    const count = (testId) => document.querySelectorAll('[data-testid=' + testId + '] > ul > li').length
    return { hop1: count('rehearsal-hop-1'), hop2: count('rehearsal-hop-2'), hop3Plus: count('rehearsal-hop-3plus') }
  })()`
}

// Minimal RFC 4180 parser for exported CSVs.
function parseCsv(text) {
  const records = []
  let record = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1 } else inQuotes = false
      } else field += char
    } else if (char === '"') inQuotes = true
    else if (char === ',') { record.push(field); field = '' }
    else if (char === '\r') {
      if (text[i + 1] === '\n') i += 1
      record.push(field)
      records.push(record)
      record = []
      field = ''
    } else field += char
  }
  if (field !== '' || record.length > 0) { record.push(field); records.push(record) }
  return records
}

function tableRecords(csvText) {
  const parsed = parseCsv(csvText)
  return { header: parsed[0], rows: parsed.slice(1) }
}

function openExportMenu(prefix) {
  return evaluate(`(() => {
    const trigger = document.querySelector('[data-testid=${prefix}-export-trigger]')
    if (!trigger) return null
    trigger.focus()
    return { focused: document.activeElement === trigger, disabled: trigger.disabled }
  })()`)
}

// ------------------------------------------------------------------- flows --
const flows = {}

flows['demo-rehearsal-export'] = async (snap) => {
  await freshLanding(true)
  await goto('#/demo')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  await waitFor(`!!window.__changescope?.graph`)
  const fan = await topFanInModulePath()
  check('the demo graph is loaded with a fan-in module to rehearse', Boolean(fan?.path), JSON.stringify(fan))

  await rehearseModule(fan.path)
  const panel = await textOf('[data-testid=rehearsal-panel]')
  check('the rehearsal panel is open with its Export control', panel.includes('Rehearse'), (panel ?? '').slice(0, 120))
  const truth = await enginePlan([fan.id])
  const domHops = await evaluate(panelHopCountsExpression())
  check('panel DOM hop counts match the pure engine', domHops.hop1 === truth.hop1 && domHops.hop2 === truth.hop2 && domHops.hop3Plus === truth.hop3Plus,
    `dom ${JSON.stringify(domHops)} vs engine ${JSON.stringify(truth)}`)

  // ---- keyboard: open, Escape restores focus, reopen via keyboard ----
  const focusState = await openExportMenu('rehearsal')
  check('the export trigger receives keyboard focus', focusState?.focused === true && focusState?.disabled === false, JSON.stringify(focusState))
  await pressEnter()
  await waitFor(`document.querySelector('[data-testid=rehearsal-export-trigger]')?.getAttribute('aria-expanded') === 'true'`)
  const menuOpen = await evaluate(`!!document.querySelector('[data-testid=rehearsal-export-menu]')`)
  check('Enter opens the export menu (aria-expanded + menu present)', menuOpen === true)
  await snap('demo-export-menu-open')
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-export-menu]')`)
  const restored = await evaluate(`(() => {
    const trigger = document.querySelector('[data-testid=rehearsal-export-trigger]')
    return { focusRestored: document.activeElement === trigger, expanded: trigger.getAttribute('aria-expanded') }
  })()`)
  check('Escape closes the menu and restores focus to the trigger', restored.focusRestored === true && restored.expanded === 'false', JSON.stringify(restored))

  // Keyboard-only JSON export: reopen with Enter, Tab to the first item, Enter.
  await pressEnter()
  await pressTab()
  const onFirstItem = await evaluate(`document.activeElement?.getAttribute('data-testid')`)
  check('Tab moves focus into the menu (first item)', onFirstItem === 'rehearsal-export-json', String(onFirstItem))
  const downloadDir = await useDownloadDir('demo-rehearsal')
  await pressEnter()
  const jsonNames = await waitForDownloads(downloadDir, 1)
  check('keyboard-only JSON export produced one file', jsonNames.length === 1, jsonNames.join(', '))
  const statusJson = await textOf('[data-testid=rehearsal-export-status]')
  check('completion announced once in the status region', typeof statusJson === 'string' && statusJson.startsWith('Downloaded ') && statusJson.includes(jsonNames[0]), String(statusJson))
  await snap('demo-export-status')

  // ---- the exported JSON parses and matches panel + engine numbers ----
  const json = JSON.parse(readDownload(downloadDir, jsonNames[0]))
  check('exported JSON carries schemaVersion, tool version and provenance',
    json.schemaVersion === '1' && json.provenance.tool.name === 'ChangeScope' && typeof json.provenance.tool.version === 'string' && json.provenance.generatedAt.length > 0)
  check('exported JSON is labelled synthetic for the demo', json.provenance.dataOrigin === 'demo' && json.caveats.some((c) => c.startsWith('SYNTHETIC DEMO')))
  check('exported JSON candidate counts match the panel DOM',
    json.body.candidates.length === truth.totalCandidates && json.body.hopBuckets.hop1.length === domHops.hop1
    && json.body.hopBuckets.hop2.length === domHops.hop2 && json.body.hopBuckets.hop3Plus.length === domHops.hop3Plus,
    `json ${json.body.candidates.length} vs engine ${truth.totalCandidates}`)
  check('exported JSON reproduce block carries the changed module id', JSON.stringify(json.reproduce.moduleIds) === JSON.stringify([fan.id]))

  // ---- CSV export: three files, one per table; rows match the panel ----
  await click('[data-testid=rehearsal-export-trigger]')
  await click('[data-testid=rehearsal-export-csv]')
  const csvNames = await waitForDownloads(downloadDir, 4)
  check('CSV export produced one file per table (3 more downloads)', csvNames.length === 4, csvNames.join(', '))
  const statusCsv = await textOf('[data-testid=rehearsal-export-status]')
  check('CSV completion announced with the per-table count', statusCsv.includes('3 CSV files'), String(statusCsv))
  const dependents = tableRecords(readDownload(downloadDir, csvNames.find((n) => n.endsWith('dependents.csv'))))
  check('dependents CSV has one row per candidate (matches the engine)', dependents.rows.length === truth.totalCandidates, `${dependents.rows.length} vs ${truth.totalCandidates}`)
  const evidence = tableRecords(readDownload(downloadDir, csvNames.find((n) => n.endsWith('evidence.csv'))))
  check('evidence CSV rows all reference a real importing file', evidence.rows.length > 0 && evidence.rows.every((row) => typeof row[6] === 'string' && row[6].length > 0))

  // ---- HTML export + standalone open from file:// with zero scripts ----
  await click('[data-testid=rehearsal-export-trigger]')
  await click('[data-testid=rehearsal-export-html]')
  const htmlNames = await waitForDownloads(downloadDir, 5)
  const htmlName = htmlNames.find((n) => n.endsWith('.html'))
  const html = readDownload(downloadDir, htmlName)
  check('exported HTML is script-free and carries the print stylesheet',
    !/<script/i.test(html) && /@page/.test(html) && /break-inside: avoid/.test(html) && /<html lang="en">/.test(html))
  consoleErrors.length = 0
  await cdp.send('Page.navigate', { url: pathToFileURL(join(downloadDir, htmlName)).href })
  await waitFor(`document.readyState === 'complete'`, 10000)
  await sleep(300)
  const standalone = await evaluate(`(() => {
    const scripts = document.querySelectorAll('script')
    const handlers = document.querySelectorAll('[onclick],[onerror],[onload],[onmouseover]')
    const rows = document.querySelectorAll('#candidates table tbody tr').length
    const provenance = document.querySelector('#provenance')?.textContent ?? ''
    return { scripts: scripts.length, handlers: handlers.length, rows, provenanceHasTool: provenance.includes('ChangeScope'), title: document.title }
  })()`)
  check('the exported HTML opens standalone with zero script elements', standalone.scripts === 0, JSON.stringify(standalone))
  check('the exported HTML carries zero inline event-handler attributes', standalone.handlers === 0)
  check('standalone HTML candidate rows match the panel count', standalone.rows === truth.totalCandidates, `${standalone.rows} vs ${truth.totalCandidates}`)
  check('standalone HTML shows the provenance block', standalone.provenanceHasTool === true)
  check('zero console errors on the standalone report page', consoleErrors.length === 0, consoleErrors.join(' | '))
  await snap('html-standalone-report')
  await goto('#/demo')
  await assertInert('demo rehearsal export')
}

flows['demo-coverage-disabled'] = async (snap) => {
  await freshLanding(true)
  await goto('#/demo')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  await ensureDetailsOpen()
  await click('[data-testid=coverage-toggle]')
  await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
  const trigger = await evaluate(`(() => {
    const t = document.querySelector('[data-testid=coverage-export-trigger]')
    return { disabled: t?.disabled ?? null, note: document.querySelector('[data-testid=coverage-export-disabled-note]')?.textContent ?? null }
  })()`)
  check('the synthetic demo coverage export is disabled', trigger.disabled === true, JSON.stringify(trigger))
  check('the disabled control carries its honest explanation', typeof trigger.note === 'string' && trigger.note.includes('synthetic'), String(trigger.note))
  await snap('demo-coverage-export-disabled')
  await assertInert('demo coverage disabled')
}

flows['simulated-coverage-export'] = async (snap) => {
  await freshLanding(true)
  await analyzeFromLanding('octo/m8-simple')
  await waitForExplorer('octo/m8-simple')
  await ensureDetailsOpen()
  await click('[data-testid=coverage-toggle]')
  await waitFor(`!!document.querySelector('[data-testid=coverage-rows]')`)
  const panelRows = await evaluate(`(() => {
    const rows = {}
    for (const row of document.querySelectorAll('[data-testid=coverage-rows] .coverage-row')) {
      rows[row.querySelector('dt')?.textContent ?? ''] = row.querySelector('dd')?.textContent ?? ''
    }
    return rows
  })()`)
  check('the coverage panel renders measured rows', Object.keys(panelRows).length > 5, JSON.stringify(panelRows).slice(0, 200))

  const downloadDir = await useDownloadDir('coverage')
  await click('[data-testid=coverage-export-trigger]')
  await click('[data-testid=coverage-export-json]')
  const jsonNames = await waitForDownloads(downloadDir, 1)
  const json = JSON.parse(readDownload(downloadDir, jsonNames[0]))
  check('coverage JSON kind is coverage with the repository identity', json.kind === 'coverage' && json.provenance.source.identity === 'octo/m8-simple')
  check('coverage JSON rows match the panel rows exactly', Object.keys(panelRows).every((label) => json.body.rows.some((row) => row.label === label && row.value === panelRows[label])),
    `panel ${JSON.stringify(panelRows).slice(0, 150)}`)
  check('coverage JSON provenance records the pinned revision', /^[0-9a-f]{40}$/.test(json.provenance.source.revision ?? ''), String(json.provenance.source.revision))
  check('coverage JSON data origin is the live simulated session', json.provenance.dataOrigin === 'live' && json.provenance.dataOriginLabel === 'not cached locally')

  await click('[data-testid=coverage-export-trigger]')
  await click('[data-testid=coverage-export-html]')
  const htmlNames = await waitForDownloads(downloadDir, 2)
  const html = readDownload(downloadDir, htmlNames.find((n) => n.endsWith('.html')))
  check('coverage HTML escapes nothing into markup and includes identity', !/<script/i.test(html) && html.includes('octo/m8-simple'))
  const fileNameOk = jsonNames[0].includes('m8-simple') && jsonNames[0].endsWith('.json')
  check('the JSON file name is the sanitised identity-kind-date slug', fileNameOk, jsonNames[0])
  await snap('coverage-export-status')
  await assertInert('simulated coverage export')
}

flows['compare-export'] = async (snap) => {
  await freshLanding(true)
  const query = new URLSearchParams({ repo: 'octo/m8-hostile', before: 'v1', after: 'v2' }).toString()
  await goto(`#/compare?${query}`)
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-page]')`)) {
    await click('[data-testid=compare-submit]')
  }
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 30000)
  await waitFor(`!!document.querySelector('[data-testid=compare-sha-before]')`, 30000)

  // Truth from the pure engines on the SAME comparison object the UI rendered.
  const truth = await evaluate(`(async () => {
    const scope = window.__changescope
    if (!scope?.comparison) return null
    const compare = await import('/src/graph/compare.ts')
    const guardrails = await import('/src/graph/guardrails.ts')
    return {
      counts: compare.compareCounts(scope.comparison.diff),
      statuses: guardrails.countStatuses(scope.comparison.guardrails),
      refs: { before: scope.comparison.beforeRef, after: scope.comparison.afterRef, beforeSha: scope.comparison.beforeSha, afterSha: scope.comparison.afterSha },
    }
  })()`)
  check('the simulated comparison loaded with engine truth', Boolean(truth), JSON.stringify(truth?.counts ?? null))
  check('the comparison added exactly the two v2 modules', truth.counts.modulesAdded === 2 && truth.counts.modulesModified === 1, JSON.stringify(truth.counts))

  const downloadDir = await useDownloadDir('compare')
  await click('[data-testid=compare-export-trigger]')
  await click('[data-testid=compare-export-json]')
  const jsonNames = await waitForDownloads(downloadDir, 1)
  const json = JSON.parse(readDownload(downloadDir, jsonNames[0]))
  check('compare JSON counts equal the pure diff engine on the live comparison',
    JSON.stringify(json.body.counts) === JSON.stringify(truth.counts), `json ${JSON.stringify(json.body.counts)}`)
  check('compare JSON carries both pinned refs with SHAs',
    json.body.refs.before === 'v1' && json.body.refs.after === 'v2' && /^[0-9a-f]{40}$/.test(json.body.refs.afterSha))
  check('compare JSON keeps the hostile added module name as plain data',
    json.body.modules.added.some((node) => node.id === '=HYPERLINK("x","y").ts'))

  await click('[data-testid=compare-export-trigger]')
  await click('[data-testid=compare-export-csv]')
  const csvNames = await waitForDownloads(downloadDir, 3)
  const changes = tableRecords(readDownload(downloadDir, csvNames.find((n) => n.endsWith('changes.csv'))))
  const changesHeader = changes.header
  const pathColumn = changesHeader.indexOf('path')
  const statusColumn = changesHeader.indexOf('change')
  const kindColumn = changesHeader.indexOf('kind')
  const addedModuleRows = changes.rows.filter((row) => row[statusColumn] === 'added' && row[kindColumn] === 'module')
  check('changes CSV has one row per added module', addedModuleRows.length === truth.counts.modulesAdded, `${addedModuleRows.length}`)
  const hyperRow = addedModuleRows.find((row) => row[pathColumn].startsWith(`'=HYPERLINK`))
  check('CSV neutralises the formula-injection file name with a leading quote', Boolean(hyperRow), JSON.stringify(addedModuleRows.map((r) => r[pathColumn])))

  const guardrails = tableRecords(readDownload(downloadDir, csvNames.find((n) => n.endsWith('guardrails.csv'))))
  const ruleStatusColumn = guardrails.header.indexOf('status')
  const ruleIdColumn = guardrails.header.indexOf('ruleId')
  // One CSV row per evidence entry: tally UNIQUE rules per status.
  const seenRules = new Map()
  for (const row of guardrails.rows) {
    seenRules.set(row[ruleIdColumn], row[ruleStatusColumn])
  }
  const tally = { pass: 0, fail: 0, notApplicable: 0 }
  for (const status of seenRules.values()) {
    if (status === 'pass') tally.pass += 1
    else if (status === 'fail') tally.fail += 1
    else tally.notApplicable += 1
  }
  check('guardrail CSV tallies equal the engine status counts',
    tally.pass === truth.statuses.pass && tally.fail === truth.statuses.fail && tally.notApplicable === truth.statuses.notApplicable,
    `csv ${JSON.stringify(tally)} vs engine ${JSON.stringify(truth.statuses)}`)
  const announcer = await textOf('[data-testid=compare-announcer]')
  check('the compare announcer states the added-module count shown in the JSON',
    announcer.includes(String(truth.counts.modulesAdded)), String(announcer).slice(0, 200))

  await click('[data-testid=compare-export-trigger]')
  await click('[data-testid=compare-export-html]')
  const htmlNames = await waitForDownloads(downloadDir, 4)
  const html = readDownload(downloadDir, htmlNames.find((n) => n.endsWith('.html')))
  check('compare HTML escapes the hostile module name into text', !/<img/i.test(html) && html.includes('=HYPERLINK(&quot;x&quot;,&quot;y&quot;).ts'))
  check('compare HTML shows PASS/FAIL rule outcomes as text', /PASS|FAIL/.test(html) && html.includes('Guardrail rules'))
  await snap('compare-export-files')
  await assertInert('compare export')
}

flows['export-failure-calm'] = async (snap) => {
  await freshLanding(true)
  blobInstrumentId = await addPreloadScript(BLOB_THROWS)
  await goto('#/demo')
  await waitFor(`!!window.__changescope?.graph`)
  const fan = await topFanInModulePath()
  await rehearseModule(fan.path)
  await click('[data-testid=rehearsal-export-trigger]')
  await click('[data-testid=rehearsal-export-json]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-export-status]')`)
  const status = await textOf('[data-testid=rehearsal-export-status]')
  check('a simulated Blob/quota failure shows the calm error status', status === DOWNLOAD_ERROR_STATUS, String(status))
  const stillUsable = await evaluate(`!!document.querySelector('[data-testid=rehearsal-panel]') && !!document.querySelector('[data-testid=search-input]')`)
  check('the explorer stays fully usable after the failed export', stillUsable === true)
  check('zero uncaught errors during the failed export', consoleErrors.length === 0, consoleErrors.join(' | '))
  check('zero dialogs during the failed export', (await evaluate(`window.__m8.dialogs`)) === 0)
  await snap('export-failure-calm')
  await removePreloadScript(blobInstrumentId)
  blobInstrumentId = null
  await assertInert('export failure')
}

flows['layout-overflow'] = async (snap) => {
  await freshLanding(true)
  await goto('#/demo')
  await waitFor(`!!window.__changescope?.graph`)
  const fan = await topFanInModulePath()
  await rehearseModule(fan.path)
  await click('[data-testid=rehearsal-export-trigger]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-export-menu]')`)
  const wide = await horizontalOverflow()
  check('no horizontal overflow at 1440 with the export menu open', wide.overflow === false, JSON.stringify(wide))
  await snap('layout-1440-export-open')
  await pressEscape()

  await setViewport(390, 844, true)
  await click('[data-testid=rehearsal-export-trigger]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-export-menu]')`)
  const narrow = await horizontalOverflow()
  check('no horizontal overflow at 390 with the export menu open', narrow.overflow === false, JSON.stringify(narrow))
  await snap('layout-390-export-open')
  await pressEscape()
  await setViewport(1440, 1000)
  await assertInert('layout overflow')
}

// ------------------------------------------------------------------- main --
const devServerLog = join(ROOT, '.e2e-m8-devserver.log')
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: ['ignore', 'pipe', 'pipe'],
})
// Drain the pipes (a full buffer can stall the server) and keep a crash log.
const devLog = []
devServer.stdout?.on('data', (chunk) => { devLog.push(String(chunk)); if (devLog.length > 400) devLog.shift() })
devServer.stderr?.on('data', (chunk) => { devLog.push(String(chunk)); if (devLog.length > 400) devLog.shift() })
devServer.on('exit', (code, signal) => { devServerExit = `exit code=${code} signal=${signal}` })
let devServerExit = null
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-m8-'))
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
  if (!devUp) throw new Error(`dev server did not start on port ${DEV_PORT}${devServerExit ? ` (${devServerExit})` : ''}: ${devLog.join('').slice(-1500)}`)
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
    'demo-rehearsal-export', 'demo-coverage-disabled', 'simulated-coverage-export',
    'compare-export', 'export-failure-calm', 'layout-overflow',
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
    downloads: 'exported files were written to temporary directories inside the workspace and removed after verification',
    flows: results,
    summary: { pass: results.length - failed.length, fail: failed.length },
  }
  writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(report, null, 2))
  try { writeFileSync(devServerLog, devLog.join('')) } catch { /* best effort */ }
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
  for (const dir of downloadDirs) {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

process.exit(exitCode)
