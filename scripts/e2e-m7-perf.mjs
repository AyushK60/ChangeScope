#!/usr/bin/env node
/**
 * M7 browser render benchmarks — real browser over CDP, Node built-ins only,
 * SIMULATED GitHub responses (M5 large-fixture pattern).
 *
 *   node scripts/e2e-m7-perf.mjs
 *
 * Measures, on the ~307-file generated fixture capped at 160 modules (the
 * product's real ingest cap):
 *   ingest-to-render   submit → loaded chip (network + decode + parse + build
 *                      + first render; the simulated network is fast, so this
 *                      is dominated by the app's own work)
 *   first paint        submit → graph canvas mounted and painted
 *   hover latency      pointer move onto a module → tooltip appears (5 samples)
 *   frame times        3 seconds of driven pan/zoom sampled by requestAnimationFrame
 *                      (median / p95 / worst)
 *   rehearsal          click rehearse → card; card → details panel
 *   compare            run → comparison panel (v1 → v2 of the same fixture)
 *   JS heap            performance.memory before load and after the run
 *                      (Chromium-only, no forced GC — indicative, not exact)
 *
 * Results: docs/screenshots/m7-perf/e2e-results.json. This script makes no
 * real GitHub request (SIMULATED).
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm7-perf')
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9300 + PORT_OFFSET
const DEV_PORT = 6300 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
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
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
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

async function canvasCenter() {
  return evaluate(`(() => {
    const el = document.querySelector('[data-testid=graph-canvas]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }
  })()`)
}

async function mouseWheel(x, y, deltaY) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
}

async function shot(name) {
  const data = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 74 })
  const buffer = Buffer.from(data.data, 'base64')
  writeFileSync(join(SHOTS, name + '.jpg'), buffer)
  return { file: `docs/screenshots/m7-perf/${name}.jpg`, bytes: buffer.length }
}

// ------------------------------------------------------------------- main
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-perf-'))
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

const report = { generatedAt: new Date().toISOString(), simulatedLabel: SIM_LABEL, timings: {}, notes: [], screenshots: [] }
let exitCode = 0
try {
  let devUp = false
  for (let i = 0; i < 160; i += 1) {
    try { const response = await fetch(DEV_URL); if (response.ok) { devUp = true; break } } catch { /* not up */ }
    await sleep(250)
  }
  if (!devUp) throw new Error(`dev server did not start on port ${DEV_PORT}`)
  console.log(`dev server: ${DEV_URL} (ports derived from pid ${process.pid})`)
  console.log(`network: ${SIM_LABEL}`)

  fixtureV1 = generateLargeFixture(false)
  fixtureV2 = generateLargeFixture(true)

  cdp = await connectCdp()
  attachCapture()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await enableInterception()

  // heap before any app work (fresh page, about:blank state is navigated away)
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  const heapBefore = await evaluate(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024) : null`)
  report.timings.heapBeforeKB = heapBefore
  report.notes.push(heapBefore === null
    ? 'performance.memory is not available in this browser (heap columns are NOT RUN).'
    : 'performance.memory.usedJSHeapSize, no forced GC possible — indicative, not exact.')

  // ingest-to-render + first paint of the graph canvas
  await type('[data-testid=landing-url-input]', 'octo/large-sim')
  const t0 = Date.now()
  await click('[data-testid=landing-url-submit]')
  await waitFor(`!!document.querySelector('[data-testid=graph-canvas]')`, 60000)
  const paintMs = Date.now() - t0
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 60000)
  const chipMs = Date.now() - t0
  // let one more frame paint the graph nodes, then confirm the label layer exists
  await waitFor(`!!document.querySelector('.sigma-labels')`, 20000)
  report.timings.submitToGraphCanvasMs = paintMs
  report.timings.submitToLoadedChipMs = chipMs
  report.timings.ingestNote = 'submit → graph canvas mounted (paint) and submit → loaded chip (full ingest incl. simulated network, decode, parse, build, first render). The simulated network adds no throttling; treat both as upper bounds on app work only in shape, not as network-free absolutes.'
  console.log(`submit → canvas ${paintMs} ms · submit → chip ${chipMs} ms`)

  const chip = await textOf('[data-testid=loaded-chip]')
  if (!/octo\/large-sim @ [0-9a-f]{10}$/i.test((chip ?? '').trim())) throw new Error(`unexpected chip: ${chip}`)

  // hover latency: sweep the canvas center column for a node, then sample
  const center = await canvasCenter()
  let hoverPoint = null
  for (const [dx, dy] of [[0, 0], [-60, -40], [60, -40], [-90, 30], [90, 30], [0, 70], [-120, 0], [120, 0]]) {
    const x = Math.round(center.x + dx)
    const y = Math.round(center.y + dy)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await sleep(160)
    const tooltip = await evaluate(`(() => {
      const el = document.querySelector('[data-testid=graph-tooltip]')
      return el && el.getClientRects().length > 0 && (el.textContent ?? '').trim().length > 0 ? { x: ${x}, y: ${y}, text: el.textContent.trim().slice(0, 40) } : null
    })()`)
    if (tooltip) { hoverPoint = { x, y }; break }
  }
  if (!hoverPoint) throw new Error('no node found under the sweep path for hover timing')
  const hoverSamples = []
  for (let i = 0; i < 5; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x + 200, y: hoverPoint.y + 150 }) // leave
    await sleep(250)
    const t = Date.now()
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y })
    await waitFor(`(() => { const el = document.querySelector('[data-testid=graph-tooltip]'); return el && el.getClientRects().length > 0 && (el.textContent ?? '').trim().length > 0 })()`, 4000)
    hoverSamples.push(Date.now() - t)
  }
  hoverSamples.sort((a, b) => a - b)
  report.timings.hoverToTooltipMs = { samples: hoverSamples, median: hoverSamples[2] }
  report.notes.push('hover latency = pointer move onto a module → tooltip content visible (5 samples after a sweep found the node; includes CDP round-trips).')
  console.log(`hover→tooltip median ${hoverSamples[2]} ms (samples ${hoverSamples.join(', ')})`)

  // frame times over 3 seconds of driven pan/zoom
  await evaluate(`(() => {
    window.__frames = []
    window.__sampling = true
    let last = performance.now()
    const tick = (now) => {
      window.__frames.push(now - last)
      last = now
      if (window.__sampling) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return true
  })()`)
  const frameStart = Date.now()
  let zoomSign = 1
  while (Date.now() - frameStart < 3000) {
    await mouseWheel(center.x, center.y, zoomSign * 240)
    await sleep(120)
    zoomSign = -zoomSign
    // a short drag (pan) between zooms
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: center.x, y: center.y, button: 'left', clickCount: 1 })
    for (let step = 1; step <= 4; step += 1) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x + step * 18 * zoomSign, y: center.y + step * 10, button: 'left' })
      await sleep(30)
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: center.x + 72 * zoomSign, y: center.y + 40, button: 'left', clickCount: 1 })
    await sleep(60)
  }
  const frames = await evaluate(`(async () => { await new Promise((r) => setTimeout(r, 100)); window.__sampling = false; return window.__frames.slice(1) })()`)
  const deltas = (frames ?? []).filter((d) => d > 0 && d < 1000).map((d) => Math.round(d * 10) / 10)
  deltas.sort((a, b) => a - b)
  const percentile = (arr, p) => arr.length === 0 ? null : arr[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))]
  report.timings.frameTimesMs = {
    sampled: deltas.length,
    median: percentile(deltas, 50),
    p95: percentile(deltas, 95),
    worst: deltas.length > 0 ? deltas[deltas.length - 1] : null,
    raw: deltas,
  }
  report.notes.push('frame times sampled by requestAnimationFrame while the harness drove wheel-zoom and drag-pan for ~3 s in a headless browser (GPU disabled) — headless compositing is not representative of interactive display refresh; treat the distribution, not the absolute values, as the signal.')
  console.log(`frames sampled ${deltas.length} · median ${percentile(deltas, 50)} ms · p95 ${percentile(deltas, 95)} ms · worst ${deltas[deltas.length - 1]} ms`)
  report.screenshots.push(await shot('perf-panzoom-end'))

  // rehearsal timing: focus the fan-in hub, rehearse, open details
  const expanded = await evaluate(`document.querySelector('[data-testid=details-toggle]')?.getAttribute('aria-expanded') === 'true'`)
  if (!expanded) await click('[data-testid=details-toggle]')
  await click('[data-testid=reset-view]')
  await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
  const hub = await evaluate(`(() => {
    const scope = window.__changescope
    if (!scope) return null
    let best = null
    for (const [id, edges] of scope.index.edgesIn) {
      if (!best || edges.length > best.inDegree) best = { id, inDegree: edges.length }
    }
    return best
  })()`)
  if (!hub || hub.inDegree < 100) throw new Error(`no strong fan-in hub found: ${JSON.stringify(hub)}`)
  report.timings.hub = { id: hub.id, inDegree: hub.inDegree }
  await type('[data-testid=search-input]', hub.id)
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  const rehearsalT0 = Date.now()
  await click('[data-testid=rehearse-context]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`, 15000)
  const cardMs = Date.now() - rehearsalT0
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]') || !!document.querySelector('[data-testid=rehearsal-add-input]')`, 15000)
  const panelMs = Date.now() - rehearsalT0
  report.timings.rehearsalMs = { toCard: cardMs, toDetailsPanel: panelMs }
  console.log(`rehearsal: card ${cardMs} ms · details panel ${panelMs} ms`)
  report.screenshots.push(await shot('perf-rehearsal-160'))

  // compare timing: v1 -> v2 of the same fixture (union capped like any run)
  await goto('#/compare?repo=octo%2Flarge-sim&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`, 30000)
  const compareT0 = Date.now()
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 120000)
  const compareMs = Date.now() - compareT0
  report.timings.compareRunMs = compareMs
  report.timings.compareNote = 'Run click → comparison panel rendered over the capped 160-file union of v1/v2 (SIMULATED network, zero-latency blobs).'
  console.log(`compare run: ${compareMs} ms`)
  report.screenshots.push(await shot('perf-compare-160'))

  const heapAfter = await evaluate(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024) : null`)
  report.timings.heapAfterKB = heapAfter
  if (heapBefore !== null && heapAfter !== null) {
    report.timings.heapDeltaKB = heapAfter - heapBefore
    console.log(`heap ${heapBefore} KB → ${heapAfter} KB (delta ${heapAfter - heapBefore} KB)`)
  }

  if (consoleErrors.length > 0) {
    report.consoleErrors = consoleErrors
    console.error(`console errors during perf run: ${consoleErrors.length}`)
    exitCode = 1
  }
  writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(report, null, 2))
  console.log(`\nresults → ${join(SHOTS, 'e2e-results.json')} (simulated API calls: ${simCalls})`)
} catch (fatal) {
  console.error('FATAL:', fatal)
  exitCode = 2
} finally {
  try { cdp?.close() } catch { /* closing */ }
  try { browser.kill() } catch { /* already dead */ }
  try { devServer.kill() } catch { /* already dead */ }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(devServer.pid)], { shell: true, stdio: 'ignore' })
    spawnSync('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { shell: true, stdio: 'ignore' })
  }
  await sleep(600)
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* best effort */ }
}
process.exit(exitCode)
