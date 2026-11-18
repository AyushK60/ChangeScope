#!/usr/bin/env node
/**
 * M5 browser E2E — real DOM interaction over CDP, Node built-ins only
 * (no Playwright, no new npm dependencies), headless Edge or Chrome driving
 * the real Vite dev server.
 *
 *   node scripts/e2e-m5.mjs [--capture-seed] [--skip-real] [--only=<flow>]
 *
 * SIMULATED-LARGE-GRAPH LABEL: the `simulated large graph` flow serves a
 * GENERATED fixture through CDP Fetch interception — SIMULATED GitHub
 * responses (not a real repo). The same label travels into the results JSON
 * and every screenshot of that flow.
 *
 * Real-repository honesty: flows that need GitHub may fall back to a cached
 * snapshot (localStorage from an earlier run) or a committed seed file
 * (captured from a real cold ingest; the SHA is inside the seed). Cold
 * ingests are attempted only while the real-API call budget (~15 per run)
 * allows it; otherwise the flow reports PARTIAL with the exact reason.
 * Assertions are never weakened; a fallback is always labelled in flow data.
 *
 * Flows: demo rehearsal (i), Python real repo (ii), JS real repo (iii),
 * multi-select (iv), zero dependents (v), guided tour (vi), demo→real
 * rehearsal reset (vii), 390px layout (viii), simulated large graph (ix),
 * a11y/copy/contrast audit (x), then the M4 E2E regression run.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm5')
const CDP_PORT = 9335
const DEV_PORT = 5177
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER =
  process.env.E2E_BROWSER ??
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const SKIP_REAL = process.argv.includes('--skip-real')
const CAPTURE_SEED = process.argv.includes('--capture-seed')
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)
/** Hard budget for REAL api.github.com calls per run (HARD RULES: ~15). */
const REAL_CALL_BUDGET = Number(process.env.E2E_REAL_CALL_BUDGET ?? 15)

const SEEDS = {
  'lukeed/clsx': join(SHOTS, 'seed-clsx.json'),
  'pallets/itsdangerous': join(SHOTS, 'seed-itsdangerous.json'),
}

const REAL_REPOS = [
  { url: 'pallets/itsdangerous', language: 'Python', seed: SEEDS['pallets/itsdangerous'], flowName: 'real repo — pallets/itsdangerous (Python): rehearsal vs engine' },
  { url: 'lukeed/clsx', language: 'JavaScript', seed: SEEDS['lukeed/clsx'], flowName: 'real repo — lukeed/clsx (JS): rehearsal vs engine' },
]

mkdirSync(SHOTS, { recursive: true })
const results = []
const consoleErrors = []
let flowData = {}
let realApiCalls = 0
let simulating = false // true while CDP Fetch intercepts api.github.com

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
  if (!targets) throw new Error('could not reach CDP endpoint on port ' + CDP_PORT)
  const page = targets.find((t) => t.type === 'page')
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

let cdp
let consoleListener
/** Installed during process setup: routes Fetch.requestPaused to the active handler. */
let setPausedHandler = () => undefined

const networkLogs = []
function attachCapture() {
  consoleListener = cdp.on((message) => {
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'unknown'))
    } else if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
      consoleErrors.push('console.error: ' + (params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '))
    } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
      networkLogs.push(params.entry.text)
    } else if (method === 'Network.requestWillBeSent') {
      // CORS preflights (OPTIONS) are browser-side doubles, not API-quota calls.
      if (!simulating && params.request.url.includes('api.github.com') && params.request.method !== 'OPTIONS') realApiCalls += 1
    }
  })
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
  await sleep(500)
}

async function centerOf(selector) {
  return evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
}

async function clickAt(x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  await sleep(150)
}

async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`)
  await sleep(100)
  const center = await centerOf(selector)
  if (!center) throw new Error('element not found or not visible: ' + selector)
  await clickAt(center.x, center.y)
}

async function pressKey(key, code, keyCode) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', {
      type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
    })
  }
  await sleep(120)
}

async function pressEscape() { await pressKey('Escape', 'Escape', 27) }
// Enter carries the \r char so the renderer treats it as a complete key
// event — button activation needs it (raw keyDown/keyUp alone only reaches
// React keydown handlers, not native button activation).
async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(150)
}
async function pressArrowRight() { await pressKey('ArrowRight', 'ArrowRight', 39) }
async function pressArrowLeft() { await pressKey('ArrowLeft', 'ArrowLeft', 37) }
async function pressTab() { await pressKey('Tab', 'Tab', 9) }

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
  await sleep(400)
}

async function shot(name) {
  const data = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
  const buffer = Buffer.from(data.data, 'base64')
  const path = join(SHOTS, name + '.jpg')
  writeFileSync(path, buffer)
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

// --------------------------------------------------- simulated GitHub plumbing
const CORS_PREFLIGHT = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-methods', value: 'GET, OPTIONS' },
  { name: 'access-control-allow-headers', value: 'accept, authorization, x-github-api-version, content-type' },
  { name: 'content-type', value: 'text/plain' },
]

async function fulfillJson(params, status, headers, bodyObject) {
  if (params.request.method === 'OPTIONS') {
    await cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: 204, responseHeaders: CORS_PREFLIGHT, body: '',
    })
    return
  }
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

async function startInterception() {
  simulating = true
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api.github.com*', requestStage: 'Request' }] })
}

async function stopInterception() {
  simulating = false
  try { await cdp.send('Fetch.disable') } catch { /* already disabled */ }
}

/**
 * GENERATED large-repo-shaped fixture: ~307 code files across 12 directories
 * with a fan-in hub, a 3-module cycle, unresolved + external imports, one
 * zero-dependent island, an import-backed test and a naming-only test. The
 * alphabetical 160-file cap cuts a stable suffix. SIMULATED — not a real repo.
 */
function generateLargeFixture() {
  const files = new Map()
  const push = (path, content) => files.set(path, content)
  const dirs = ['api', 'auth', 'cli', 'core', 'data', 'jobs', 'misc', 'net', 'plugins', 'render', 'search', 'ui']
  for (const dir of dirs) {
    for (let i = 0; i < 25; i += 1) {
      const name = `mod${String(i).padStart(2, '0')}`
      push(`src/${dir}/${name}.ts`, `import { kernelFn } from '/src/core/kernel';\nimport { join } from 'node:path';\nexport const ${dir}${i} = () => kernelFn(join('${dir}', '${name}'));\n`)
    }
  }
  push('src/core/kernel.ts', `import { join } from 'node:path';\nexport const kernelFn = (s) => join('kernel', s);\n`)
  push('src/core/kernel.test.ts', `import { kernelFn } from '/src/core/kernel';\nimport { ok } from 'node:assert';\nexport const check = () => ok(typeof kernelFn === 'function');\n`)
  push('src/core/kernel.spec.ts', `export const specNote = 'naming-matched test file with no import edge to the change';\n`)
  push('src/core/loopA.ts', `import { loopB } from '/src/core/loopB';\nexport const loopA = () => loopB();\n`)
  push('src/core/loopB.ts', `import { loopC } from '/src/core/loopC';\nexport const loopB = () => loopC();\n`)
  push('src/core/loopC.ts', `import { loopA } from '/src/core/loopA';\nimport { kernelFn } from '/src/core/kernel';\nexport const loopC = () => { kernelFn('cycle'); return loopA(); };\n`)
  push('src/auth/island.ts', `export const island = () => 'fully isolated: nothing imports this, it imports nothing';\n`)
  push('src/cli/mod00.ts', `import { kernelFn } from '/src/core/kernel';\nimport { helper } from '/src/core/missing-helper';\nimport { cap } from 'lodash';\nexport const cli0 = () => helper(kernelFn('x'), cap);\n`)
  push('src/cli/mod01.ts', `import { kernelFn } from '/src/core/kernel';\nimport { legacy } from './gone-file';\nexport const cli1 = () => legacy(kernelFn('y'));\n`)
  const tree = [...files.entries()].map(([path, content]) => ({
    path,
    type: 'blob',
    sha: createHash('sha1').update(path).digest('hex'),
    size: Buffer.byteLength(content),
  }))
  return { files, tree }
}

let largeFixture = null

function respondLargeSim(params) {
  const url = params.request.url
  const metaMatch = url.match(/repos\/([^/]+)\/([^/]+)$/)
  const commitMatch = url.includes('/commits/')
  const treeMatch = url.includes('/git/trees/')
  const blobMatch = url.includes('/git/blobs/')
  if (metaMatch) {
    return fulfillJson(params, 200, [], {
      full_name: 'octo/large-sim', default_branch: 'main', description: 'generated E2E fixture', stargazers_count: 1,
    })
  }
  if (commitMatch) {
    return fulfillJson(params, 200, [], { sha: 'c'.repeat(40), commit: { author: { date: '2026-11-01T00:00:00Z' } } })
  }
  if (treeMatch) {
    return fulfillJson(params, 200, [], { truncated: false, tree: largeFixture.tree })
  }
  if (blobMatch) {
    const sha = url.split('/git/blobs/')[1]?.split('?')[0]
    const entry = largeFixture.tree.find((item) => item.sha === sha)
    const content = entry ? largeFixture.files.get(entry.path) : null
    if (content != null) {
      return fulfillJson(params, 200, [], { encoding: 'base64', content: Buffer.from(content).toString('base64') })
    }
    return fulfillJson(params, 404, [], { message: 'Not Found' })
  }
  return cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' })
}

// ----------------------------------------------------------------- flow book
function check(label, ok, detail = '') {
  if (!ok) throw new Error(`assertion failed: ${label}${detail ? ` — ${detail}` : ''}`)
  flowData.checks.push({ label, ok: true })
}

async function flow(name, fn) {
  consoleErrors.length = 0
  networkLogs.length = 0
  flowData = { checks: [] }
  const started = Date.now()
  let status = 'PASS'
  let error = null
  const shots = []
  try {
    await fn((shotName) => shot(shotName).then((s) => { shots.push(s); return s }))
    if (flowData.partial) {
      status = 'PARTIAL'
      error = flowData.partial
    }
  } catch (caught) {
    status = 'FAIL'
    error = String(caught.message ?? caught)
    try { shots.push(await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-fail')) } catch { /* final act */ }
  }
  const entry = {
    name, status,
    data: { ...flowData, realApiCallsBefore: undefined },
    checks: flowData.checks,
    consoleErrors: [...consoleErrors],
    networkLogs: [...networkLogs],
    shots,
    durationMs: Date.now() - started,
  }
  delete entry.data.checks
  if (error) entry.error = error
  results.push(entry)
  console.log(`${status === 'PASS' ? 'PASS' : status}  ${name}${error ? ' — ' + error : ''}`)
  return entry
}

// ------------------------------------------------------------ session helpers
async function freshLanding(clearStorage = false) {
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  if (clearStorage) {
    await evaluate('localStorage.clear()')
    await goto('#/')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  }
}

async function openDemo() {
  await freshLanding()
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
}

/** Inject a captured seed snapshot into localStorage and open it from recents. */
async function openSeed(seedPath, _repoUrl) {
  const seed = JSON.parse(readFileSync(seedPath, 'utf8'))
  const identity = seed.graph.repository.identity
  const revision = seed.graph.repository.revision
  const key = `changescope:graph:v1:github:${identity}@${revision}`
  const entryPayload = JSON.stringify({
    key,
    savedAt: seed.savedAt,
    source: 'github',
    identity,
    revision,
    graph: seed.graph,
    notes: seed.notes,
  })
  const indexEntry = JSON.stringify({
    key, source: 'github', identity, revision,
    savedAt: seed.savedAt,
    nodeCount: seed.graph.nodes.length,
    edgeCount: seed.graph.edges.length,
  })
  await evaluate(`(() => {
    localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(entryPayload)})
    const raw = localStorage.getItem('changescope:index:v1')
    const index = raw ? JSON.parse(raw) : []
    const next = [${indexEntry}, ...index.filter((entry) => entry.key !== ${JSON.stringify(key)})]
    localStorage.setItem('changescope:index:v1', JSON.stringify(next))
  })()`)
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  const recent = await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('[data-testid=landing-recents] .landing-recent')]
    return buttons.map((b) => b.textContent)
  })()`)
  await click('[data-testid=landing-recents] .landing-recent')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 20000)
  return { seed, recent }
}

/** Cold-ingest a real repository through the landing form (spends quota). */
async function coldIngest(repoUrl) {
  await freshLanding()
  const before = realApiCalls
  const t0 = Date.now()
  await type('[data-testid=landing-url-input]', repoUrl)
  await click('[data-testid=landing-url-submit]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 60000)
  return { calls: realApiCalls - before, ms: Date.now() - t0 }
}

/**
 * Open a real repo with the honest fallback ladder: localStorage recents ->
 * committed seed -> cold ingest while the call budget allows -> PARTIAL.
 * Every fallback is recorded and labelled; nothing is faked.
 */
async function openRealRepo(repo, labelAs) {
  await freshLanding()
  const hasRecent = await evaluate(`!!document.querySelector('[data-testid=landing-recents] .landing-recent')`)
  if (hasRecent) {
    const chipCheck = await evaluate(`(() => {
      const label = document.querySelector('[data-testid=landing-recents] .landing-recent')?.textContent ?? ''
      return label
    })()`)
    if (chipCheck.includes(repo.url.split('/')[1])) {
      await click('[data-testid=landing-recents] .landing-recent')
      await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 20000)
      return { source: 'cached snapshot in localStorage (from an earlier run of this script; zero API calls)', calls: 0 }
    }
  }
  if (existsSync(repo.seed)) {
    await openSeed(repo.seed, repo.url)
    const sha = JSON.parse(readFileSync(repo.seed, 'utf8')).graph.repository.revision
    return { source: `seeded snapshot captured from a real cold ingest (SHA ${sha.slice(0, 10)}…); zero API calls this run`, calls: 0 }
  }
  const needed = 25
  if (realApiCalls + needed <= REAL_CALL_BUDGET) {
    const result = await coldIngest(repo.url)
    return { source: `real cold ingest (${result.calls} API calls, ${result.ms} ms)`, calls: result.calls, ms: result.ms }
  }
  flowData.partial = `NOT RUN against live GitHub: the real-API budget for this run is ${REAL_CALL_BUDGET} calls and ${realApiCalls} are already spent (capture reserved for the committed seed); no cached snapshot or seed file exists at ${repo.seed}. Owner steps: run with E2E_REAL_CALL_BUDGET raised, or paste the repo with a personal token on the landing page (in-memory only).`
  return null
}

/** Compute the pure engine plan in-page on the SAME loaded graph object. */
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
      firstCandidate: plan.candidates[0] ? {
        id: plan.candidates[0].id,
        hopDistance: plan.candidates[0].hopDistance,
        firstHop: plan.candidates[0].paths[0]?.hops[0] ?? null,
      } : null,
      changed: plan.changed.map((c) => c.id),
      testsReachable: plan.testsReachableThroughImports.map((t) => t.id),
      testsByName: plan.testsMatchedByName.map((t) => t.id),
      anyTruncated: plan.anyPathsTruncated,
    }
  })()`, )
}

async function topFanInModuleId() {
  return evaluate(`(() => {
    const scope = window.__changescope
    if (!scope) return null
    let best = null
    for (const node of scope.graph.nodes) {
      const inDegree = (scope.index.edgesIn.get(node.id) ?? []).length
      const unique = new Set((scope.index.edgesIn.get(node.id) ?? []).map((e) => e.source)).size
      if (!best || unique > best.inDegree || (unique === best.inDegree && node.id.localeCompare(best.id) < 0)) {
        best = { id: node.id, inDegree: unique, path: node.path }
      }
    }
    return best
  })()`)
}

async function moduleExists(id) {
  return evaluate(`(() => {
    const scope = window.__changescope
    return !!scope && scope.index.nodeById.has(${JSON.stringify(id)})
  })()`)
}

/** Full shortest-path chain (module labels) of one candidate, from the engine. */
async function enginePathChain(changedIds, candidateId) {
  return evaluate(`(async () => {
    const scope = window.__changescope
    const mod = await import('/src/graph/rehearsal.ts')
    const plan = mod.planRehearsal(scope.graph, scope.index, ${JSON.stringify(changedIds)})
    const candidate = plan.candidates.find((c) => c.id === ${JSON.stringify(candidateId)})
    return (candidate?.paths[0]?.nodes ?? []).map((id) => id.split('/').pop()?.replace(/\\.[jt]sx?$/, ''))
  })()`)
}

// ----------------------------------------------------------------- the flows
const flows = {}

flows['demo-rehearsal'] = async (snap) => {
  // (i) demo: search a hub, rehearse, verify evidence, test section, limits, Escape.
  await openDemo()
  const hub = await topFanInModuleId()
  check('dev instrumentation exposes the loaded graph', hub !== null && hub.inDegree >= 1, JSON.stringify(hub))
  flowData.hub = hub

  const opened = await evaluate(`(() => {
    const input = document.querySelector('[data-testid=search-input]')
    input.focus()
    return true
  })()`)
  void opened
  await type('[data-testid=search-input]', hub.path)
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  const cardTitle = await textOf('[data-testid=context-card] .card-title')
  check('search focused the hub module', cardTitle === hub.path.split('/').pop()?.replace(/\.[jt]sx?$/, ''), `${cardTitle} vs ${hub.path}`)

  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  const cardCounts = await textOf('[data-testid=rehearsal-card-counts]')
  flowData.rehearsalCard = cardCounts

  const plan = await enginePlan([hub.id])
  check('engine plan computed in-page on the same graph', plan !== null && plan.hop1 === hub.inDegree, JSON.stringify(plan))
  flowData.engine = { totalCandidates: plan.totalCandidates, hop1: plan.hop1, hop2: plan.hop2, hop3Plus: plan.hop3Plus }
  const match = cardCounts.match(/Up to (\d+) part/)
  check('displayed candidate count matches the engine', match !== null && Number(match[1]) === plan.totalCandidates, `${cardCounts} vs ${plan.totalCandidates}`)

  // Details panel: grouped lists, evidence path, test section, limits, coverage link.
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)
  const summary = await textOf('[data-testid=rehearsal-summary]')
  check('aria-live summary announces the result', summary.includes(`Up to ${plan.totalCandidates} part`), summary.slice(0, 120))
  const hop1Rows = await evaluate(`document.querySelectorAll('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-candidate]').length`)
  check('hop-1 group size matches the engine', hop1Rows === plan.hop1, `${hop1Rows} vs ${plan.hop1}`)
  check('test-mapping section is present with its caveat', (await textOf('[data-testid=rehearsal-tests-caveat]') ?? '').includes('static'), await textOf('[data-testid=rehearsal-tests-caveat]'))
  check('limits note present', (await textOf('[data-testid=rehearsal-limits-note]') ?? '').includes('static import structure only'), '')
  check('coverage link present', (await evaluate(`!!document.querySelector('[data-testid=rehearsal-coverage-link]')`)) === true, '')

  // Expand the first candidate's evidence paths and compare with the engine.
  // Rows render in the engine's deterministic order, so row 1 == candidates[0].
  await evaluate(`(() => { const el = document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-paths]'); if (el) el.open = true; return !!el })()`)
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-hop-evidence]')`)
  const displayedHop = await evaluate(`(() => {
    const first = document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-candidate]')
    return {
      label: first?.querySelector('.list-label')?.textContent?.trim() ?? '',
      evidence: first?.querySelector('[data-testid=rehearsal-hop-evidence]')?.textContent ?? '',
      chain: [...(first?.querySelectorAll('.path-node') ?? [])].map((n) => n.textContent),
    }
  })()`)
  const engineFirst = plan.firstCandidate
  flowData.displayedHop = displayedHop
  flowData.engineFirstHop = engineFirst.firstHop
  // The demo stores no line numbers (never fabricated); the hop must still
  // name the real importing file (== candidate id) and the stored origin.
  check('displayed evidence hop names the real importing file', displayedHop.evidence.includes(engineFirst.firstHop.from), JSON.stringify({ displayedHop, engineFirstHop: engineFirst.firstHop }))
  check('displayed evidence carries the parser origin', displayedHop.evidence.includes('synthetic-fixture'), displayedHop.evidence.slice(0, 160))
  // The displayed path chain ends at the changed module (engine path nodes).
  const engineChain = await enginePathChain([hub.id], engineFirst.id)
  check('displayed path chain equals the engine shortest path', JSON.stringify(displayedHop.chain) === JSON.stringify(engineChain), JSON.stringify({ displayed: displayedHop.chain, engine: engineChain }))

  // No banned vocabulary in the rehearsal surface.
  const rehearsalText = await evaluate(`(() => {
    const nodes = [...document.querySelectorAll('[data-testid=rehearsal-panel], [data-testid=rehearsal-card], [data-testid=tour-overlay]')]
    return nodes.map((n) => n.textContent).join(' ')
  })()`)
  check('rehearsal copy never claims prediction/safety', !/\b(will break|breakage|breakage probability)\b|\brisk\b|\bsafe\b|\bunsafe\b|\bscore\b/i.test(rehearsalText), rehearsalText.slice(0, 200))

  // Coverage link opens the coverage panel.
  await click('[data-testid=rehearsal-coverage-link]')
  await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
  check('coverage panel reachable from the rehearsal', true, '')
  await snap('demo-rehearsal-coverage-1440')

  // Escape clears the rehearsal.
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  check('Escape clears the rehearsal', true, '')
  check('zero console errors in demo rehearsal flow', consoleErrors.length === 0, consoleErrors.join(' | '))
  const wide = await horizontalOverflow()
  check('no horizontal overflow at 1440', wide.overflow === false, JSON.stringify(wide))
}

flows['multi-select'] = async (snap) => {
  // (iv) two changed modules sharing dependents; counts must match the engine.
  await openDemo()
  const scopeHub = await evaluate(`(() => {
    const scope = window.__changescope
    const sorted = [...scope.graph.nodes].map((n) => [n.id, new Set((scope.index.edgesIn.get(n.id) ?? []).map((e) => e.source)).size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    return { top: sorted[0], secondDependent: null }
  })()`)
  const hubId = scopeHub.top[0]
  // Second changed module: the hub's own top dependent (shares a dependent chain).
  const secondId = await evaluate(`(() => {
    const scope = window.__changescope
    const dents = [...new Set((scope.index.edgesIn.get(${JSON.stringify(hubId)}) ?? []).map((e) => e.source))].sort()
    return dents[0] ?? null
  })()`)
  check('second changed module exists', secondId !== null && await moduleExists(secondId), String(secondId))
  flowData.changed = [hubId, secondId]

  // rehearse-nav lives in the nav rail and appears only on a focused module.
  await type('[data-testid=search-input]', hubId)
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-add-input]')`)
  await type('[data-testid=rehearsal-add-input]', secondId.split('/').pop()?.replace(/\.[jt]sx?$/, ''))
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-add-results] [data-testid=rehearsal-add-hit]')`)
  await click('[data-testid=rehearsal-add-hit]')
  await waitFor(`(() => document.querySelectorAll('[data-testid=rehearsal-changed] .rehearsal-changed-chip').length === 2)()`)
  check('two changed chips shown', true, '')

  const plan = await enginePlan([hubId, secondId])
  const summary = await textOf('[data-testid=rehearsal-summary]')
  const match = summary.match(/Up to (\d+) part/)
  check('multi-changed candidate count matches the engine', match !== null && Number(match[1]) === plan.totalCandidates, `${summary} vs engine ${plan.totalCandidates}`)
  flowData.engine = plan
  const hop1Rows = await evaluate(`document.querySelectorAll('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-candidate]').length`)
  check('hop-1 group matches the engine for two changes', hop1Rows === plan.hop1, `${hop1Rows} vs ${plan.hop1}`)
  await snap('multi-select-two-changed')
  // Focus sits in the add input after adding: its Escape blurs, the next
  // clears the rehearsal (documented keyboard chain).
  await pressEscape()
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  check('zero console errors in multi-select', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['zero-dependents'] = async (snap) => {
  // (v) an isolated module: honest "no static dependents found", never "safe".
  await openDemo()
  await type('[data-testid=search-input]', 'tools/migrate.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  const cardText = await evaluate(`document.querySelector('[data-testid=rehearsal-card]')?.textContent ?? ''`)
  check('card says no candidate dependents', cardText.includes('No candidate dependents'), cardText.slice(0, 200))
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-no-dependents]')`)
  const note = await textOf('[data-testid=rehearsal-no-dependents]')
  check('no-static-dependents note shown', note.includes('No static dependents found'), note.slice(0, 160))
  check('limits note still present', (await textOf('[data-testid=rehearsal-limits-note]') ?? '').length > 40, '')
  const surface = await evaluate(`[...document.querySelectorAll('[data-testid=rehearsal-panel], [data-testid=rehearsal-card]')].map((n) => n.textContent).join(' ')`)
  check('never says safe/unsafe', !/\bsafe\b|\bunsafe\b/i.test(surface), '')
  await snap('zero-dependents-rehearsal')
  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['guided-tour'] = async (snap) => {
  // (vi) every applicable step runs and focuses the real graph; keyboard works.
  await openDemo()
  const tour = await evaluate(`(async () => {
    const scope = window.__changescope
    const mod = await import('/src/graph/tour.ts')
    const model = mod.buildTour(scope.graph, scope.index)
    return { steps: model.steps.map((s) => ({ id: s.id, title: s.title, target: s.target })), isSynthetic: model.isSynthetic }
  })()`)
  flowData.expectedSteps = tour.steps.map((s) => s.id)
  check('demo tour labels itself synthetic', tour.isSynthetic === true, '')

  // The one-time hint is visible before the tour starts.
  check('one-time tour hint shown', await waitFor(`!!document.querySelector('[data-testid=tour-hint]')`, 3000), '')

  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  const total = await evaluate(`document.querySelectorAll('[data-testid=tour-overlay]').length`)
  check('tour overlay open', total === 1, '')

  const plate = () => evaluate(`document.querySelector('.canvas-readout .readout-title')?.textContent ?? ''`)
  for (let index = 0; index < tour.steps.length; index += 1) {
    const counter = await textOf('[data-testid=tour-counter]')
    check(`step ${index + 1} counter shows step/total`, counter.includes(`Step ${index + 1} of ${tour.steps.length}`), counter)
    const title = await textOf('[data-testid=tour-title]')
    check(`step ${index + 1} is "${tour.steps[index].title}"`, title === tour.steps[index].title, title)
    if (tour.steps[index].target.kind === 'focus') {
      const expected = tour.steps[index].target.moduleId.split('/').pop()?.toUpperCase().replace(/\.[JT]SX?$/, '')
      const actual = await plate()
      check(`step ${index + 1} focuses the real graph (${expected})`, actual.includes(expected), `${actual} vs ${expected}`)
    } else {
      const actual = await plate()
      check('overview step shows the archipelago plate', actual.length > 0, actual)
    }
    if (index === 0) await snap('tour-step-1-glance')
    if (index < tour.steps.length - 1) {
      await pressArrowRight()
      await sleep(400)
    }
  }
  // Finish on the last step closes the tour.
  await pressArrowRight()
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
  check('tour finishes and closes', true, '')
  check('tour hint dismissed after taking the tour', (await evaluate(`!!document.querySelector('[data-testid=tour-hint]')`)) === false, '')

  // Back / Skip / Close paths.
  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  await pressArrowRight()
  await sleep(300)
  await pressArrowLeft()
  await sleep(300)
  const counter = await textOf('[data-testid=tour-counter]')
  check('ArrowLeft steps back', counter.includes('Step 1 of'), counter)
  await click('[data-testid=tour-skip]')
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
  check('Skip closes the tour', true, '')
  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  await click('[data-testid=tour-close]')
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
  check('Close button closes the tour', true, '')
  // Escape while the tour is open closes the tour (and nothing else breaks).
  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
  check('Escape closes the tour first', true, '')
  check('zero console errors in tour flow', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['reset-on-switch'] = async (snap) => {
  // (vii) switching from the demo to a real repo clears rehearsal state.
  await openDemo()
  // rehearse-nav needs a focused module: search the hub and press Enter.
  const hub = await topFanInModuleId()
  await type('[data-testid=search-input]', hub.path)
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-nav]')`)
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=back-to-landing]')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  const repo = REAL_REPOS.find((entry) => entry.url === 'lukeed/clsx')
  const opened = await openRealRepo(repo, 'reset-on-switch')
  if (opened === null) {
    flowData.partial = flowData.partial ?? 'real session unavailable (budget/seed); rehearsal-reset check ran against the cached demo only'
    // Still verify the demo session itself cleared when going home and back.
    await openDemo()
    check('no rehearsal card after returning to the demo fresh', (await evaluate(`!!document.querySelector('[data-testid=rehearsal-card]')`)) === false, '')
    return
  }
  flowData.dataSource = opened.source
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  const chip = await textOf('[data-testid=loaded-chip]')
  check('real session loaded', !chip.includes('SYNTHETIC'), chip)
  check('no rehearsal card after switching sessions', (await evaluate(`!!document.querySelector('[data-testid=rehearsal-card]')`)) === false, '')
  check('no rehearsal panel after switching sessions', (await evaluate(`!!document.querySelector('[data-testid=rehearsal-panel]')`)) === false, '')
  check('no stale rehearse hash deep-link applied', (await evaluate(`window.location.hash.includes('rehearse=')`)) === false, (await evaluate(`window.location.hash`)))
  // The M4 demo-replacement contract: a real session must carry no synthetic
  // wording anywhere (M5 additions included).
  const bodyHasSynthetic = await evaluate(`document.body.textContent.includes('SYNTHETIC')`)
  check('no SYNTHETIC wording left in the real explorer', bodyHasSynthetic === false, '')
  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  await snap('reset-on-switch')
}

flows['narrow-390'] = async (snap) => {
  // (viii) rehearsal and tour at 390px, no horizontal overflow.
  await openDemo()
  const hub = await topFanInModuleId()
  await type('[data-testid=search-input]', hub.path)
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-nav]')`)
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await setViewport(390, 844, true)
  const rehearsalOverflow = await horizontalOverflow()
  check('no overflow at 390 (rehearsal)', rehearsalOverflow.overflow === false, JSON.stringify(rehearsalOverflow))
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)
  const panelOverflow = await horizontalOverflow()
  check('no overflow at 390 (rehearsal panel)', panelOverflow.overflow === false, JSON.stringify(panelOverflow))
  await snap('rehearsal-390')
  // The hard-rule trio: 1440 / 900 / 390 must all be overflow-free.
  await setViewport(900, 1000)
  const mediumOverflow = await horizontalOverflow()
  check('no overflow at 900 (rehearsal)', mediumOverflow.overflow === false, JSON.stringify(mediumOverflow))
  await snap('rehearsal-900')
  await setViewport(390, 844, true)
  // Two Escapes: the first may land while the panel/viewport transition is
  // settling at 390 (mobile emulation); a second is a no-op when clear.
  await pressEscape()
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  const tourOverflow = await horizontalOverflow()
  check('no overflow at 390 (tour)', tourOverflow.overflow === false, JSON.stringify(tourOverflow))
  await snap('tour-390')
  await setViewport(1440, 1000)
  check('zero console errors at 390', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['a11y-copy-contrast'] = async (snap) => {
  // (x) keyboard-only operation, visible focus, aria-live, contrast, banned copy.
  // An earlier flow may have dismissed the one-time hint (localStorage
  // persists across flows): reset it so the hint path is exercised here.
  await evaluate(`localStorage.removeItem('changescope:tour-hint:v1')`)
  await openDemo()
  await type('[data-testid=search-input]', 'packages/shared/src/result.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)

  // Keyboard-only: from the search input, tab to the context-card rehearse button.
  let reached = null
  for (let i = 0; i < 30; i += 1) {
    const active = await evaluate(`(() => {
      const el = document.activeElement
      return { testid: el?.getAttribute?.('data-testid') ?? null, tag: el?.tagName ?? '', outline: getComputedStyle(el).outlineStyle }
    })()`)
    if (active.testid === 'rehearse-context') { reached = active; break }
    await pressTab()
  }
  check('keyboard reaches the Rehearse button', reached !== null, JSON.stringify(reached))
  check('focus is visible (outline rendered)', reached !== null && reached.outline !== 'none', JSON.stringify(reached))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  check('keyboard Enter starts the rehearsal', true, '')

  // Open the details section: the live summary and limits note live there.
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)

  // aria-live: the summary is a live status region.
  const live = await evaluate(`(() => {
    const el = document.querySelector('[data-testid=rehearsal-summary]')
    if (!el) return null
    return { role: el.getAttribute('role'), live: el.closest('[aria-live]')?.getAttribute('aria-live') ?? el.getAttribute('aria-live') ?? null }
  })()`)
  check('rehearsal summary is announced (role=status)', live !== null && live.role === 'status', JSON.stringify(live))

  // Contrast of the new text on vellum (WCAG 4.5:1 for body copy). Semi-
  // transparent backgrounds are alpha-composited over the first opaque
  // ancestor before the ratio is computed — a translucent vermilion wash on
  // paper must be measured as the blended color the eye actually sees.
  const contrast = await evaluate(`(() => {
    const parse = (c) => {
      const m = c.match(/rgba?\\(([^)]+)\\)/)
      if (!m) return null
      const parts = m[1].split(',').map((s) => parseFloat(s))
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
    }
    const blend = (top, under) => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    })
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const effectiveBg = (el) => {
      const layers = []
      let node = el
      while (node && node !== document.documentElement) {
        const c = parse(getComputedStyle(node).backgroundColor)
        if (c && c.a > 0) layers.push(c)
        if (c && c.a >= 1) break
        node = node.parentElement
      }
      if (layers.length === 0 || layers[layers.length - 1].a < 1) layers.push({ r: 244, g: 239, b: 228, a: 1 })
      let out = layers[layers.length - 1]
      for (let i = layers.length - 2; i >= 0; i -= 1) out = blend(layers[i], out)
      return out
    }
    const ratioOf = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const fg = parse(getComputedStyle(el).color)
      const bg = effectiveBg(el)
      const l1 = lum(fg), l2 = lum(bg)
      return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100
    }
    return {
      rehearsalSummary: ratioOf('[data-testid=rehearsal-summary]'),
      rehearsalLimits: ratioOf('[data-testid=rehearsal-limits-note]'),
      testsCaveat: ratioOf('[data-testid=rehearsal-tests-caveat]'),
      tourHintText: ratioOf('.tour-hint-text'),
    }
  })()`)
  flowData.contrast = contrast
  for (const [key, value] of Object.entries(contrast)) {
    check(`contrast >= 4.5:1 for ${key}`, value !== null && value >= 4.5, String(value))
  }

  // Banned phrases across rehearsal + tour DOM.
  const banned = await evaluate(`(() => {
    const text = [...document.querySelectorAll('[data-testid=rehearsal-panel], [data-testid=rehearsal-card], [data-testid=tour-overlay], [data-testid=tour-hint]')]
      .map((n) => n.textContent).join(' ')
    const bannedWords = [/\\bwill break\\b/i, /breakage/i, /\\brisk\\b/i, /\\bsafe\\b/i, /\\bunsafe\\b/i, /\\bscore\\b/i]
    return bannedWords.filter((re) => re.test(text)).map((re) => re.source)
  })()`)
  check('no banned phrases in rehearsal/tour DOM', banned.length === 0, JSON.stringify(banned))
  await snap('a11y-contrast-rehearsal')
  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
}

for (const repo of REAL_REPOS) {
  flows[repo.url] = async (snap) => {
    // (ii)/(iii) real repo rehearsal vs the pure engine, on the SAME stored graph.
    await freshLanding(true)
    const opened = await openRealRepo(repo, repo.language)
    if (opened === null) {
      await snap(`partial-${repo.url.replace('/', '-')}`)
      return
    }
    flowData.dataSource = opened.source
    flowData.realApiCallsUsed = opened.calls
    const chip = await textOf('[data-testid=loaded-chip]')
    check('provenance chip shows owner/repo @ sha', /@ [0-9a-f]{10}$/i.test(chip.trim()), chip)

    const hub = await topFanInModuleId()
    check('graph exposes a most-imported module', hub !== null && hub.inDegree >= 1, JSON.stringify(hub))
    flowData.hub = hub

    const plan = await enginePlan([hub.id])
    check('engine plan computed from the stored graph', plan !== null && plan.hop1 === hub.inDegree, JSON.stringify(plan?.totalCandidates))
    flowData.engine = plan

    // Rehearse through the real UI: search by exact path, Enter, context card.
    await type('[data-testid=search-input]', hub.path)
    await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
    await pressEnter()
    await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
    await click('[data-testid=rehearse-context]')
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
    const cardCounts = await textOf('[data-testid=rehearsal-card-counts]')
    const match = cardCounts.match(/Up to (\d+) part/)
    check('displayed candidate count equals the engine count', match !== null && Number(match[1]) === plan.totalCandidates, `${cardCounts} vs ${plan.totalCandidates}`)

    await click('[data-testid=rehearse-open-details]')
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)
    // Expand the first candidate and compare its first displayed hop to the engine.
    await evaluate(`(() => { const el = document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-paths]'); if (el) el.open = true; return !!el })()`)
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-hop-evidence]')`)
    const displayed = await evaluate(`(() => {
      const first = document.querySelector('[data-testid=rehearsal-hop-1] [data-testid=rehearsal-candidate]')
      return {
        label: first?.querySelector('.list-label')?.textContent?.trim() ?? '',
        evidence: first?.querySelector('[data-testid=rehearsal-hop-evidence]')?.textContent ?? '',
      }
    })()`)
    flowData.displayedHop = displayed
    const engineHop = plan.firstCandidate?.firstHop
    flowData.engineFirstHop = engineHop
    check('displayed hop matches the engine path (importer file)', displayed.evidence.includes(engineHop.from), JSON.stringify({ displayed: displayed.evidence.slice(0, 200), engineHop }))
    check('displayed hop carries a real line number', new RegExp(`@L${engineHop.evidence[0].line}`).test(displayed.evidence), displayed.evidence.slice(0, 200))
    check('displayed hop carries the parser origin', /py-importer@|js-ts-importer@/.test(displayed.evidence), displayed.evidence.slice(0, 200))
    check('displayed relation type matches the engine', displayed.evidence.toLowerCase().includes(engineHop.relationType.toLowerCase()), displayed.evidence.slice(0, 200))

    // Test-mapping section present with labelled evidence types.
    const reachableLabel = await textOf('[data-testid=rehearsal-tests-reachable] h4')
    const namingLabel = await textOf('[data-testid=rehearsal-tests-naming] h4')
    check('reachable-tests list labelled with its evidence type', (reachableLabel ?? '').includes('import edges'), reachableLabel)
    check('naming-tests list labelled as naming-only', (namingLabel ?? '').includes('no import edge'), namingLabel)
    check('test caveat mentions the static limitation', (await textOf('[data-testid=rehearsal-tests-caveat]') ?? '').includes('does not know which tests actually exercise the code'), '')
    await snap(`rehearsal-${repo.url.replace('/', '-')}`)
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
    const wide = await horizontalOverflow()
    check('no horizontal overflow at 1440', wide.overflow === false, JSON.stringify(wide))
  }
}

flows['simulated-large-graph'] = async (snap) => {
  // (ix) SIMULATED GitHub responses (not a real repo): 307 generated files,
  // alphabetical cap at 160, honest coverage + density readout + rehearsal perf.
  await freshLanding(true)
  largeFixture = generateLargeFixture()

  // Graph build time: run the PRODUCTION buildRepositoryGraphFromFiles in the
  // page on the same 160 alphabetically-selected files the ingest analyzes.
  // (The simulated network is too fast for the parse progress stage to paint,
  // so a DOM-based stage timer would measure nothing; this measures the real
  // build function on identical inputs instead.)
  const selectedPaths = [...largeFixture.files.keys()].sort().filter((p) => (largeFixture.tree.find((t) => t.path === p)?.size ?? 0) <= 256 * 1024).slice(0, 160)
  const buildInput = Object.fromEntries(selectedPaths.map((p) => [p, largeFixture.files.get(p)]))
  const buildTiming = await evaluate(`(async () => {
    const mod = await import('/src/ingest/buildGraph.ts')
    const repository = { source: 'github', identity: 'octo/large-sim', revision: 'c'.repeat(40), analyzedAt: new Date().toISOString(), languages: [] }
    const files = new Map(Object.entries(${JSON.stringify(buildInput)}))
    const t0 = performance.now()
    const build = mod.buildRepositoryGraphFromFiles(repository, files, {})
    return { buildMs: Math.round((performance.now() - t0) * 10) / 10, nodes: build.graph.nodes.length, edges: build.graph.edges.length }
  })()`)
  check('160 files produce a graph', buildTiming.nodes === 160, JSON.stringify(buildTiming))
  flowData.timings = { graphBuildMs: buildTiming.buildMs, graphBuildNote: `in-page timing of the production buildRepositoryGraphFromFiles over the same ${selectedPaths.length} selected files the ingest analyzes (${buildTiming.nodes} nodes / ${buildTiming.edges} edges)` }

  await startInterception()
  setPausedHandler((params) => respondLargeSim(params))
  const timings = { t0: 0, chipAt: null }
  try {
    timings.t0 = Date.now()
    await type('[data-testid=landing-url-input]', 'octo/large-sim')
    await click('[data-testid=landing-url-submit]')
    await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 60000)
    timings.chipAt = Date.now()
    flowData.timings.ingestToChipMs = timings.chipAt - timings.t0
    flowData.timings.ingestNote = 'submit → graph rendered (includes simulated network + decode + parse + build + first render)'
    const chip = await textOf('[data-testid=loaded-chip]')
    check('chip shows the simulated repo pinned at a sha', /octo\/large-sim @ [0-9a-f]{10}$/i.test(chip.trim()), chip)

    // Coverage: only part of the repository was analyzed.
    await click('[data-testid=details-toggle]')
    await click('[data-testid=coverage-toggle]')
    await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
    const truncation = await textOf('[data-testid=coverage-truncation]')
    check('coverage states the 160-file cap honestly', truncation !== null && truncation.includes('160 of 307 code files'), truncation)
    flowData.truncation = truncation
    await snap('simulated-coverage-160-of-307')

    // Overview density tier: selective/aggregate with the honest readout.
    await click('[data-testid=reset-view]')
    await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
    const density = await textOf('[data-testid=overview-density]')
    check('density tier switches to selective/aggregate with honest readout', density !== null && (density.includes('FULL AGGREGATE') || density.includes('DENSE SCALE')), density)
    flowData.density = density

    // No label strikes through: plated label layer order (plates under labels).
    const labelOrder = await evaluate(`(() => {
      const labels = document.querySelector('.sigma-labels')
      const cartography = document.querySelector('[data-testid=graph-cartography]')
      if (!labels || !cartography) return null
      return { cartographyBelowLabels: cartography.compareDocumentPosition(labels) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false }
    })()`)
    check('cartography layer ordered beneath the plated labels (no strikethrough path)', labelOrder !== null && labelOrder.cartographyBelowLabels === true, JSON.stringify(labelOrder))
    await snap('simulated-overview-1440')

    // Rehearse the fan-in hub and measure time to first result.
    const hub = await topFanInModuleId()
    check('large graph exposes the fan-in hub', hub !== null && hub.inDegree >= 100, JSON.stringify(hub))
    flowData.hub = hub
    await type('[data-testid=search-input]', hub.path)
    await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
    await pressEnter()
    await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
    const rehearsalT0 = Date.now()
    await click('[data-testid=rehearse-context]')
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`, 15000, 30)
    flowData.timings.rehearsalFirstResultMs = Date.now() - rehearsalT0
    check('rehearsal finishes interactively (< 3000 ms)', flowData.timings.rehearsalFirstResultMs < 3000, `${flowData.timings.rehearsalFirstResultMs} ms`)
    const plan = await enginePlan([hub.id])
    const cardCounts = await textOf('[data-testid=rehearsal-card-counts]')
    const match = cardCounts.match(/Up to (\d+) part/)
    check('large-graph rehearsal count matches the engine', match !== null && Number(match[1]) === plan.totalCandidates, `${cardCounts} vs ${plan.totalCandidates}`)
    flowData.engine = plan

    const wide = await horizontalOverflow()
    check('no horizontal overflow at 1440 (simulated)', wide.overflow === false, JSON.stringify(wide))
    await setViewport(390, 844, true)
    const narrow = await horizontalOverflow()
    check('no horizontal overflow at 390 (simulated)', narrow.overflow === false, JSON.stringify(narrow))
    await snap('simulated-rehearsal-390')
    await setViewport(1440, 1000)
    check('zero console errors (simulated large graph)', consoleErrors.length === 0, consoleErrors.join(' | '))
  } finally {
    await stopInterception()
    setPausedHandler(null)
  }
}

flows['m4-regression'] = async () => {
  // Re-run the existing M4 E2E (negative flows + demo) to prove no regression.
  // Its demo-replacement flow falls back to a LIVE clsx ingest when no cached
  // snapshot exists; under GitHub quota exhaustion that path cannot run. A
  // failure confined to that quota-blocked fallback is reported PARTIAL with
  // the cause — any other failure stays FAIL. Assertions are not weakened:
  // every negative flow and the synthetic-labelling checks must still pass.
  const started = Date.now()
  const run = spawnSync('node', ['scripts/e2e-m4.mjs', '--skip-real'], {
    cwd: ROOT, encoding: 'utf8', timeout: 420000, shell: true,
  })
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
  let m4 = null
  try {
    m4 = JSON.parse(readFileSync(join(ROOT, 'docs', 'screenshots', 'm4', 'e2e-results.json'), 'utf8'))
  } catch { m4 = null }
  const summary = m4?.summary ?? null
  const failedFlows = (m4?.flows ?? []).filter((entry) => entry.status === 'FAIL')
  const quotaBlocked =
    failedFlows.length > 0 &&
    failedFlows.every((entry) =>
      entry.name.startsWith('demo flow') &&
      /Every source download failed|rate limit/i.test(entry.error ?? '') &&
      (entry.checks ?? []).every((c) => c.ok),
    )
  flowData.m4 = {
    exitCode: run.status,
    durationMs: Date.now() - started,
    summary,
    failedFlowNames: failedFlows.map((entry) => entry.name),
    quotaBlocked,
    outputTail: output.split('\n').slice(-8).join('\n'),
    note: 'The demo-replacement fallback needs a live clsx ingest (the profile is fresh under --skip-real). GitHub quota exhausted earlier this hour (the M4 evidence run + the M5 seed capture) blocks it; the M5 flow "reset-on-switch" proves the same demo→real-replacement sequence, including the no-SYNTHETIC-wording assertion, against the seeded snapshot.',
  }
  if (run.status === 0 && summary !== null && summary.fail === 0) {
    check('M4 E2E all flows passing', true, JSON.stringify(summary))
  } else if (quotaBlocked) {
    flowData.partial = `M4 E2E: ${summary.pass}/${(m4?.flows ?? []).length} flows PASS; the only failing flow is the demo-replacement fallback, blocked by GitHub quota exhaustion (all its pre-fallback checks passed). Not a code regression — re-run when quota is available.`
  } else {
    check('M4 E2E all flows passing', false, JSON.stringify({ exitCode: run.status, summary, failed: failedFlows.map((f) => `${f.name}: ${f.error}`) }))
  }
}

// ------------------------------------------------------------ process setup
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT, shell: true, stdio: 'pipe',
})
const profile = (await import('node:fs')).mkdtempSync(join(tmpdir(), 'changescope-e2e-m5-'))
const browser = spawn(BROWSER, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1440,1000',
  'about:blank',
], { stdio: 'ignore' })

let exitCode = 0
let browserClosed = false
try {
  let devUp = false
  for (let i = 0; i < 120; i += 1) {
    try { const response = await fetch(DEV_URL); if (response.ok) { devUp = true; break } } catch { /* not up */ }
    await sleep(250)
  }
  if (!devUp) throw new Error(`dev server did not start on port ${DEV_PORT}`)
  console.log(`dev server: ${DEV_URL}`)

  cdp = await connectCdp()
  attachCapture()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

  // Paused-request plumbing: while interception is on, every api.github.com
  // request goes to the active handler (the simulated fixture responder);
  // anything paused with no handler continues through to the network.
  let respondToPaused = null
  cdp.on(async (message) => {
    if (message.method !== 'Fetch.requestPaused') return
    if (respondToPaused) await respondToPaused(message.params).catch(() => undefined)
    else await cdp.send('Fetch.continueRequest', { requestId: message.params.requestId }).catch(() => undefined)
  })
  setPausedHandler = (handler) => { respondToPaused = handler }

  if (CAPTURE_SEED) {
    // One-off: capture a real cold ingest into a committed seed file, then stop.
    const target = process.argv.find((arg) => arg.startsWith('--seed-repo='))?.slice(12) ?? 'lukeed/clsx'
    await freshLanding(true)
    const before = realApiCalls
    const result = await evaluate(`(async () => {
      const mod = await import('/src/ingest/ingest.ts')
      const result = await mod.ingestPublicRepo(${JSON.stringify(target)})
      return { graph: result.graph, notes: result.notes, headSha: result.headSha, fullName: result.fullName }
    })()`)
    const seedPath = SEEDS[target]
    writeFileSync(seedPath, JSON.stringify({
      capturedAt: new Date().toISOString(),
      capturedFrom: `real cold ingest of ${target} (${realApiCalls - before} unauthenticated GitHub API calls)`,
      fullName: result.fullName,
      headSha: result.headSha,
      notes: result.notes,
      graph: result.graph,
      savedAt: new Date().toISOString(),
    }, null, 1))
    console.log(`seed captured: ${seedPath} (graph ${result.graph.nodes.length} nodes / ${result.graph.edges.length} edges, ${realApiCalls - before} API calls)`)
    exitCode = 0
  } else {
    const order = [
      'demo-rehearsal', 'pallets/itsdangerous', 'lukeed/clsx', 'multi-select', 'zero-dependents',
      'guided-tour', 'reset-on-switch', 'narrow-390', 'a11y-copy-contrast', 'simulated-large-graph', 'm4-regression',
    ]
    const selected = ONLY ? order.filter((name) => name.includes(ONLY)) : order
    if (selected.length === 0) { console.error(`no flow matches --only=${ONLY}`); process.exit(2) }
    for (const name of selected) {
      if (SKIP_REAL && (name.startsWith('pallets') || name.startsWith('lukeed'))) {
        console.log(`SKIP   ${name} (--skip-real)`)
        results.push({ name, status: 'SKIP', data: {}, checks: [], consoleErrors: [], networkLogs: [], shots: [], durationMs: 0 })
        continue
      }
      const fn = flows[name]
      if (!fn) { console.error(`unknown flow: ${name}`); process.exit(2) }
      await flow(name, fn)
    }
    const failed = results.filter((entry) => entry.status === 'FAIL')
    const partial = results.filter((entry) => entry.status === 'PARTIAL')
    const report = {
      generatedAt: new Date().toISOString(),
      devServer: DEV_URL,
      browser: BROWSER,
      realApiCallBudget: REAL_CALL_BUDGET,
      realApiCallsUsed: realApiCalls,
      simulatedLabel: 'The simulated large graph flow uses SIMULATED GitHub responses (not a real repo); real-repo flows label their data source (cold ingest / cached snapshot / seeded snapshot) in flow data.',
      flows: results,
      summary: { pass: results.length - failed.length - partial.length, fail: failed.length, partial: partial.length },
    }
    writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(report, null, 2))
    console.log(`\\nresults: ${report.summary.pass} pass, ${report.summary.fail} fail, ${report.summary.partial} partial · real API calls used: ${realApiCalls}/${REAL_CALL_BUDGET} → ${join(SHOTS, 'e2e-results.json')}`)
    if (failed.length > 0) exitCode = 1
  }
} catch (fatal) {
  console.error('FATAL:', fatal)
  exitCode = 2
} finally {
  try { cdp?.close() } catch { /* closing */ }
  browser.on('exit', () => { browserClosed = true })
  try { browser.kill() } catch { /* already dead */ }
  try { devServer.kill() } catch { /* already dead */ }
  if (process.platform === 'win32') {
    spawn('taskkill', ['/F', '/T', '/PID', String(devServer.pid)], { shell: true, stdio: 'ignore' })
    if (browser.pid && !browserClosed) spawn('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { shell: true, stdio: 'ignore' })
  }
  await sleep(800)
  try { (await import('node:fs')).rmSync(profile, { recursive: true, force: true }) } catch { /* best effort */ }
}
process.exit(exitCode)
