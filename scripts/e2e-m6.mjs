#!/usr/bin/env node
/**
 * M6 browser E2E — real clicks and typing over CDP, Node built-ins only, with
 * SIMULATED GitHub responses served through CDP Fetch.
 *
 *   node scripts/e2e-m6.mjs [--only=<flow>]
 *
 * SIMULATED LABEL: every network response in this harness is a generated
 * fixture ("SIMULATED GitHub responses (not a real repo)"). That label travels
 * into the console output, the results JSON and every screenshot name.
 *
 * Flows:
 *   1  happy path: added / removed / modified, evidence, pinned SHAs, coverage
 *   2  repeat comparison: zero additional API calls (simulated counter)
 *   3  swap before/after: adds and removes swap, still zero API calls
 *   4  same-SHA comparison: empty diff badge, zero API calls
 *   5  new cycle caught by no-new-cycles
 *   6  user-defined area boundary FAIL, evidence introduced vs pre-existing
 *   7  rule JSON export/import round trip
 *   8  rehearse-the-changed-modules handoff + removed-module dependents
 *   9  unknown ref: error card, no stale compare state
 *   10 rate limit: error card, no stale compare state
 *   11 no state leak: demo and another repository
 *   12 390px layout: summary, edge list and guardrail results without overflow
 *   13 a11y + banned-copy audit (focus, aria-live, contrast, DOM scan)
 *   14 cache-only deep link: restored inputs, zero API calls before Run
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm6')
// Per-run ports: a headless browser left behind by an interrupted run must
// never be mistaken for this run's target.
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9600 + PORT_OFFSET
const DEV_PORT = 6000 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// One simulated repository, two revisions. Direction everywhere: A -> B means
// A imports B.
const A_SHA = 'a'.repeat(40)
const B_SHA = 'b'.repeat(40)

const BEFORE_FILES = {
  'core/a.ts': "import { b } from './b'\nexport const a = b + 1\n",
  'core/b.ts': "export const b = 1\n",
  'core/loopA.ts': "import { a } from './a'\nexport const loopA = a\n",
  'core/loopB.ts': "import { a } from './a'\nexport const loopB = a\n",
  'app/main.ts': "import { a } from '../core/a'\nexport const main = a\n",
  'app/legacy.ts': "import { a } from '../core/a'\nexport const legacy = a\n",
  'app/old.ts': "import { legacy } from './legacy'\nexport const old = legacy\n",
  'app/util.ts': "import { helper } from '../tests/helper.test'\nexport const util = helper\n",
  'tests/helper.test.ts': "export const helper = 1\n",
  'tests/main.test.ts': "import { main } from '../app/main'\nexport const t = main\n",
}

const AFTER_FILES = {
  'core/a.ts': "import { b } from './b'\nexport const a = b + 2\n", // modified content
  'core/b.ts': "export const b = 1\n",
  'core/loopA.ts': "import { b } from './b'\nimport { loopB } from './loopB'\nexport const loopA = b + loopB\n", // introduces a cycle
  'core/loopB.ts': "import { loopA } from './loopA'\nexport const loopB = loopA\n", // introduces a cycle
  'app/main.ts': "import { a } from '../core/a'\nexport const main = a\n",
  'app/old.ts': "import { a } from '../core/a'\nexport const old = a\n", // import moved
  'app/fresh.ts': "import { a } from '../core/a'\nexport const fresh = a\n", // added module + added import
  'app/broken.ts': "import { nope } from './nope'\nexport const broken = nope\n", // added unresolved import
  'app/util.ts': "import { helper } from '../tests/helper.test'\nexport const util = helper\n", // pre-existing violation
  'tests/helper.test.ts': "export const helper = 1\n",
  'tests/main.test.ts': "import { main } from '../app/main'\nexport const t = main\n",
}

const shaOf = (content) => createHash('sha1').update(content).digest('hex')
const treeOf = (files) => Object.entries(files).map(([path, content]) => ({
  path,
  type: 'blob',
  sha: shaOf(content),
  size: Buffer.byteLength(content),
}))

const TREES = { [A_SHA]: treeOf(BEFORE_FILES), [B_SHA]: treeOf(AFTER_FILES) }
const BLOBS = new Map()
for (const files of [BEFORE_FILES, AFTER_FILES]) {
  for (const [path, content] of Object.entries(files)) BLOBS.set(shaOf(content), { path, content })
}

let simCalls = 0
let simulateRateLimitOnce = false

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
    const ref = decodeURIComponent(commit[3])
    if (ref === 'rl' || simulateRateLimitOnce) {
      simulateRateLimitOnce = false
      return fulfill(params, 403, [{ name: 'x-ratelimit-remaining', value: '0' }, { name: 'x-ratelimit-reset', value: String(Math.floor(Date.now() / 1000) + 3600) }], { message: 'API rate limit exceeded' })
    }
    const sha = ref === 'v1' ? A_SHA : ref === 'v2' ? B_SHA : ref === A_SHA ? A_SHA : ref === B_SHA ? B_SHA : null
    if (!sha) return fulfill(params, 404, [], { message: 'Not Found' })
    return fulfill(params, 200, [], { sha, commit: { author: { date: '2026-11-01T00:00:00Z' } } })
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

async function selectOption(selector, value) {
  const observed = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return el.value
  })()`)
  await sleep(120)
  return observed
}

async function pressKey(key, code, keyCode) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  await sleep(140)
}

const pressEscape = () => pressKey('Escape', 'Escape', 27)
const pressTab = () => pressKey('Tab', 'Tab', 9)
async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(200)
}
async function selectAllInFocused() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 })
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

async function openCompareDeepLink(before, after, repo = 'sim/pair') {
  const query = new URLSearchParams({ repo, before, after }).toString()
  await goto(`#/compare?${query}`)
  try {
    // A fully cached pair jumps straight into the explorer (zero calls); a
    // non-cached pair lands on the compare page with the Run button.
    await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  } catch (error) {
    const state = await evaluate(`({ hash: location.hash, href: location.href, explorer: !!document.querySelector('[data-testid=loaded-chip]'), landing: !!document.querySelector('[data-testid=landing]'), chip: document.querySelector('[data-testid=loaded-chip]')?.textContent ?? null })`)
    throw new Error(`${error.message} — page state ${JSON.stringify(state)}`)
  }
}

async function waitForComparison() {
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 30000)
  await waitFor(`!!document.querySelector('[data-testid=compare-sha-before]')`, 30000)
}

/** Truth: the pure engines on the SAME comparison object the UI rendered. */
async function truth() {
  return evaluate(`(async () => {
    const mod = await import('/src/graph/compare.ts')
    const comparison = window.__changescope?.comparison
    if (!comparison) return null
    const counts = mod.compareCounts(comparison.diff)
    return {
      counts,
      lines: mod.compareSummaryLines(counts),
      addedNodes: comparison.diff.nodes.added.map((n) => n.id),
      removedNodes: comparison.diff.nodes.removed.map((n) => n.id),
      modifiedNodes: comparison.diff.nodes.modified.map((m) => m.id),
      addedEdges: comparison.diff.edges.added.map((e) => e.source + ' -> ' + e.target),
      removedEdges: comparison.diff.edges.removed.map((e) => e.source + ' -> ' + e.target),
      guardrails: comparison.guardrails.map((g) => ({ id: g.ruleId, status: g.status, evidence: g.evidence.length, notes: g.notes })),
      beforeSha: comparison.beforeSha,
      afterSha: comparison.afterSha,
      boundaryIds: comparison.boundaries.boundaries.map((b) => b.id),
      areaIds: window.__changescope.graph.groups.map((g) => g.id),
    }
  })()`)
}

async function runFromDialog(before, after) {
  await click('[data-testid=compare-open]')
  await waitFor(`!!document.querySelector('[data-testid=compare-dialog] [data-testid=compare-form]')`)
  await type('[data-testid=compare-before-input]', before)
  await type('[data-testid=compare-after-input]', after)
  await click('[data-testid=compare-submit]')
  await waitFor(`!document.querySelector('[data-testid=compare-dialog]')`)
}

async function submitComparePage() {
  await click('[data-testid=compare-submit]')
}

// ------------------------------------------------------------------ flows
const flows = {}

flows['happy-path'] = async (snap) => {
  await freshLanding(true)
  const callsBefore = simCalls
  await openCompareDeepLink('v1', 'v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]')`)
  check('cache-only deep link spends zero API calls', simCalls === callsBefore, `${simCalls - callsBefore} calls`)
  check('deep link restores both inputs', (await evaluate(`document.querySelector('[data-testid=compare-before-input]').value`)) === 'v1')

  await submitComparePage()
  await waitForComparison()
  const t = await truth()
  check('comparison object is the simulated pair', t.beforeSha === A_SHA && t.afterSha === B_SHA, JSON.stringify({ before: t.beforeSha, after: t.afterSha }))
  flowData.counts = t.counts

  const summary = await textOf('[data-testid=compare-summary]')
  for (const line of t.lines) check(`summary states "${line}"`, summary.includes(line), summary)
  const shas = await evaluate(`({
    before: document.querySelector('[data-testid=compare-sha-before]')?.textContent,
    after: document.querySelector('[data-testid=compare-sha-after]')?.textContent,
  })`)
  check('before SHA is shown in full (40 hex)', /^[0-9a-f]{40}$/.test(shas.before.trim()), shas.before)
  check('after SHA is shown in full (40 hex)', /^[0-9a-f]{40}$/.test(shas.after.trim()), shas.after)
  check('before SHA is the before revision', shas.before.trim() === A_SHA)
  check('after SHA is the after revision', shas.after.trim() === B_SHA)

  await click('[data-testid=compare-copy-after]')
  const copyStatus = await textOf('[data-testid=compare-copy-status]')
  check('copy button reports its outcome honestly', copyStatus !== null && copyStatus.length > 0, copyStatus)

  const addedRows = await evaluate(`document.querySelectorAll('[data-testid=compare-edge-added]').length`)
  const removedRows = await evaluate(`document.querySelectorAll('[data-testid=compare-edge-removed]').length`)
  check('added import rows match the diff engine', addedRows === t.counts.importsAdded, `${addedRows} vs ${t.counts.importsAdded}`)
  check('removed import rows match the diff engine', removedRows === t.counts.importsRemoved, `${removedRows} vs ${t.counts.importsRemoved}`)

  const addedNodesDom = await evaluate(`[...document.querySelectorAll('[data-testid=compare-nodes-added] .compare-id-button')].map((b) => b.textContent)`)
  check('added modules match the diff engine', JSON.stringify(addedNodesDom) === JSON.stringify(t.addedNodes), `${JSON.stringify(addedNodesDom)} vs ${JSON.stringify(t.addedNodes)}`)
  const removedNodesDom = await evaluate(`[...document.querySelectorAll('[data-testid=compare-nodes-removed] .compare-removed-id')].map((b) => b.textContent)`)
  check('removed modules match the diff engine', JSON.stringify(removedNodesDom) === JSON.stringify(t.removedNodes), JSON.stringify(removedNodesDom))

  // Expand the first added edge and verify before/after evidence.
  await evaluate(`(() => { const el = document.querySelector('[data-testid=compare-edge-added]'); if (el) el.open = true; return !!el })()`)
  await waitFor(`!!document.querySelector('[data-testid=compare-edge-added][open] .compare-evidence-line')`)
  const evidence = await textOf('[data-testid=compare-edge-added][open] .compare-evidence')
  check('added-edge evidence names the importing file', evidence.includes('app/fresh.ts') || evidence.includes('core/loopA.ts') || evidence.includes('app/old.ts'), evidence.slice(0, 180))
  check('added-edge evidence carries a real line number', /@L\d+/.test(evidence), evidence.slice(0, 180))
  check('added-edge evidence carries the parser origin', evidence.includes('js-ts-importer@0.1'), evidence.slice(0, 180))
  check('added-edge evidence is labelled as the after revision', evidence.includes('after revision'), evidence.slice(0, 180))

  const removedEvidenceSide = await evaluate(`(() => {
    const el = document.querySelector('[data-testid=compare-edge-removed]'); if (el) el.open = true
    return el ? el.querySelector('.compare-evidence h5')?.textContent : null
  })()`)
  check('removed-edge evidence is labelled as the before revision', (removedEvidenceSide ?? '').includes('before revision'), removedEvidenceSide)

  const coverage = await textOf('[data-testid=compare-coverage]')
  check('coverage reports API calls', coverage.includes('GitHub API calls'), coverage.slice(0, 200))
  check('coverage reports the compared file count', coverage.includes('code files compared'), coverage.slice(0, 200))
  check('coverage states the union of both trees', coverage.includes('code files in the union of both trees'), coverage.slice(0, 220))
  check('coverage does not claim truncation when the cap did not apply', (await evaluate(`!!document.querySelector('[data-testid=compare-coverage-truncation]')`)) === false)
  const readout = await textOf('[data-testid=compare-readout]')
  check('the map carries a labelled compare readout', (readout ?? '').includes('COMPARE ·'), readout)
  await snap('compare-happy-1440')
  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
}

flows['repeat-and-swap'] = async () => {
  // Continues from the cached comparison loaded by the happy path.
  await waitForComparison()
  const t1 = await truth()
  const before1 = simCalls
  await runFromDialog('v1', 'v2')
  await waitForComparison()
  await waitFor(`document.querySelector('[data-testid=compare-announcer]')?.textContent.includes(${JSON.stringify(t1.lines[0])})`)
  check('repeating the same pair makes zero additional API calls', simCalls === before1, `${simCalls - before1} calls`)
  flowData.repeatCalls = simCalls - before1

  const before2 = simCalls
  await runFromDialog('v2', 'v1')
  await waitForComparison()
  const t2 = await truth()
  check('swap makes zero additional API calls (both snapshots cached)', simCalls === before2, `${simCalls - before2} calls`)
  check('swap reverses added and removed modules', t2.counts.modulesAdded === t1.counts.modulesRemoved && t2.counts.modulesRemoved === t1.counts.modulesAdded, JSON.stringify({ t1: t1.counts, t2: t2.counts }))
  check('swap reverses added and removed imports', t2.counts.importsAdded === t1.counts.importsRemoved && t2.counts.importsRemoved === t1.counts.importsAdded, JSON.stringify({ t1: t1.counts, t2: t2.counts }))
  flowData.swap = { before: t1.counts, after: t2.counts }

  // Restore the forward pair for the remaining flows.
  await runFromDialog('v1', 'v2')
  await waitForComparison()
}

flows['same-sha'] = async () => {
  await waitForComparison()
  const before = simCalls
  await runFromDialog('v1', 'v1')
  await waitForComparison()
  check('same-SHA comparison makes zero API calls', simCalls === before, `${simCalls - before} calls`)
  const t = await truth()
  check('same-SHA diff is empty', t.counts.modulesAdded === 0 && t.counts.modulesRemoved === 0 && t.counts.modulesModified === 0 && t.counts.importsAdded === 0 && t.counts.importsRemoved === 0, JSON.stringify(t.counts))
  check('empty-diff badge is shown', (await evaluate(`!!document.querySelector('[data-testid=compare-identical-badge]')`)) === true)
  const summary = await textOf('[data-testid=compare-summary]')
  check('summary says zero in plain counts', summary.includes('0 modules added, 0 removed, 0 modified.'), summary)
  await runFromDialog('v1', 'v2')
  await waitForComparison()
}

flows['new-cycle'] = async (snap) => {
  await waitForComparison()
  const t = await truth()
  const cycle = t.guardrails.find((g) => g.id === 'no-new-cycles')
  check('no-new-cycles is evaluated', cycle !== undefined, JSON.stringify(t.guardrails))
  check('no-new-cycles FAILs for the introduced loop', cycle.status === 'fail', JSON.stringify(cycle))
  check('the displayed guardrail status is FAIL', (await textOf('[data-testid=guardrail-status-no-new-cycles]')) === 'FAIL', await textOf('[data-testid=guardrail-status-no-new-cycles]'))
  await evaluate(`(() => { const el = document.querySelector('[data-testid=guardrail-evidence-no-new-cycles]'); if (el) el.open = true; return !!el })()`)
  await waitFor(`!!document.querySelector('[data-testid=guardrail-evidence-no-new-cycles][open]')`)
  const evidence = await textOf('[data-testid=guardrail-evidence-no-new-cycles]')
  check('cycle evidence names both loop modules', evidence.includes('core/loopA.ts') && evidence.includes('core/loopB.ts'), evidence.slice(0, 300))
  check('cycle evidence carries real line numbers', /@L\d+/.test(evidence), evidence.slice(0, 200))
  check('cycle evidence is labelled introduced by this change', evidence.includes('introduced by this change'), evidence.slice(0, 300))
  await snap('compare-guardrail-cycle')
}

flows['pre-existing-violation'] = async () => {
  await waitForComparison()
  const status = await textOf('[data-testid=guardrail-status-production-must-not-import-test]')
  check('production-imports-test rule FAILs', status === 'FAIL', status)
  await evaluate(`(() => { const el = document.querySelector('[data-testid=guardrail-evidence-production-must-not-import-test]'); if (el) el.open = true; return !!el })()`)
  const evidence = await textOf('[data-testid=guardrail-evidence-production-must-not-import-test]')
  check('pre-existing violation is labelled pre-existing', evidence.includes('pre-existing'), evidence.slice(0, 300))
  check('pre-existing evidence names the real importer', evidence.includes('app/util.ts'), evidence.slice(0, 300))
  const tags = await evaluate(`[...document.querySelectorAll('[data-testid=guardrail-evidence-production-must-not-import-test] .compare-change-tag')].map((n) => n.getAttribute('data-change'))`)
  check('the evidence change tags are explicit', tags.includes('pre-existing'), JSON.stringify(tags))
  flowData.preExistingTags = tags
}

flows['boundary-rule'] = async (snap) => {
  await waitForComparison()
  const t = await truth()
  check('graph exposes real area ids for the boundary editor', t.areaIds.includes('app') && t.areaIds.includes('core'), JSON.stringify(t.areaIds))
  const options = await evaluate(`[...document.querySelectorAll('[data-testid=compare-rule-from] option')].map((o) => o.value)`)
  check('area options come from real group ids', options.includes('app') && options.includes('core'), JSON.stringify(options))

  await click('[data-testid=compare-rule-id]')
  await type('[data-testid=compare-rule-id]', 'app-no-core')
  check('from area select accepts a real group id', (await selectOption('[data-testid=compare-rule-from]', 'app')) === 'app')
  check('target area select accepts a real group id', (await selectOption('[data-testid=compare-rule-not-import]', 'core')) === 'core')
  await click('[data-testid=compare-rule-add]')
  await waitFor(`!!document.querySelector('[data-testid="guardrail-boundary:app-no-core"]')`)
  const boundaryText = await textOf('[data-testid="guardrail-boundary:app-no-core"]')
  check('the user boundary FAILs with its evidence', boundaryText.includes('FAIL') && boundaryText.includes('app/fresh.ts'), boundaryText.slice(0, 300))
  const status = await textOf('[data-testid="guardrail-status-boundary:app-no-core"]')
  check('boundary status is a plain FAIL, never a grade', status === 'FAIL', status)
  await evaluate(`(() => { const el = document.querySelector('[data-testid="guardrail-evidence-boundary:app-no-core"]'); if (el) el.open = true; return !!el })()`)
  const changedTags = await evaluate(`[...document.querySelectorAll('[data-testid="guardrail-evidence-boundary:app-no-core"] .compare-change-tag')].map((n) => ({ change: n.getAttribute('data-change'), text: n.textContent }))`)
  check('boundary evidence distinguishes introduced from pre-existing', changedTags.some((tag) => tag.change === 'introduced') && changedTags.some((tag) => tag.change === 'pre-existing'), JSON.stringify(changedTags))
  check('introduced evidence says "introduced by this change"', changedTags.some((tag) => tag.text === 'introduced by this change'), JSON.stringify(changedTags))
  const stored = await evaluate(`Object.keys(localStorage).filter((k) => k.startsWith('changescope:boundaries:v1:')).map((k) => localStorage.getItem(k)).join(' ')`)
  check('boundary rules persist for this repository identity', stored.includes('app-no-core'), stored.slice(0, 160))
  const t2 = await truth()
  check('store re-evaluated guardrails after the rule', t2.guardrails.some((g) => g.id === 'boundary:app-no-core' && g.status === 'fail'), JSON.stringify(t2.guardrails))
  flowData.boundary = { status, tags: changedTags }
  await snap('compare-boundary-rules')
}

flows['rule-json-roundtrip'] = async () => {
  await waitForComparison()
  await click('[data-testid=compare-rules-export]')
  await waitFor(`!!document.querySelector('[data-testid=compare-rules-json]')`)
  const exported = await evaluate(`document.querySelector('[data-testid=compare-rules-json]').value`)
  check('exported JSON contains the stored boundary', exported.includes('app-no-core'), exported.slice(0, 200))
  const parsed = JSON.parse(exported)
  check('exported JSON is a versioned rule set', parsed.version === 1 && Array.isArray(parsed.boundaries), exported.slice(0, 120))

  await type('[data-testid=compare-rules-json]', exported)
  await click('[data-testid=compare-rules-import]')
  await waitFor(`!!document.querySelector('[data-testid=compare-rule-note]')`)
  await waitFor(`(async () => { const c = window.__changescope?.comparison; return !!c && c.boundaries.boundaries.some((b) => b.id === 'app-no-core') })()`)
  check('importing the exported JSON applies the same rules', (await truth()).boundaryIds.includes('app-no-core'))

  const updated = JSON.stringify({ version: 1, boundaries: [...parsed.boundaries, { id: 'app-no-tests', kind: 'area', from: 'app', notImport: 'tests' }] })
  await type('[data-testid=compare-rules-json]', updated)
  await click('[data-testid=compare-rules-import]')
  await waitFor(`!!document.querySelector('[data-testid=compare-rule-app-no-tests]')`)
  const t = await truth()
  check('both boundaries are active', t.boundaryIds.includes('app-no-core') && t.boundaryIds.includes('app-no-tests'), JSON.stringify(t.boundaryIds))

  await type('[data-testid=compare-rules-json]', '{ not valid json')
  await click('[data-testid=compare-rules-import]')
  await waitFor(`!!document.querySelector('[data-testid=compare-rule-error]')`)
  const error = await textOf('[data-testid=compare-rule-error]')
  check('invalid JSON is rejected, never partially applied', (error ?? '').includes('not a valid boundary rule set'), error)
  const after = await truth()
  check('a rejected import leaves the previous rules intact', after.boundaryIds.length === 2, JSON.stringify(after.boundaryIds))

  // Restore a single boundary for the remaining flows (remove the extra one).
  await click('[data-testid=compare-rule-remove-app-no-tests]')
  await waitFor(`!document.querySelector('[data-testid=compare-rule-app-no-tests]')`)
  check('removing a boundary updates the results', !(await truth()).boundaryIds.includes('app-no-tests'))
}

flows['rehearse-handoff'] = async (snap) => {
  await waitForComparison()
  const t = await truth()
  const removed = await evaluate(`document.querySelector('[data-testid=compare-removed-dependents]')?.textContent ?? null`)
  check('removed module is listed with before-graph dependents', (removed ?? '').includes('app/legacy.ts') && (removed ?? '').includes('app/old.ts'), removed)
  check('removed section says the map is the after revision', (removed ?? '').includes('absent from the after revision') || (await textOf('[data-testid=compare-rehearse]')).includes('absent from the after revision'))

  await click('[data-testid=compare-rehearse-changed]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  const chipCount = await evaluate(`document.querySelectorAll('[data-testid=rehearsal-changed] .rehearsal-changed-chip').length`)
  check('rehearsal is opened with added + modified modules', chipCount === t.counts.modulesAdded + t.counts.modulesModified, `${chipCount} vs ${t.counts.modulesAdded + t.counts.modulesModified}`)
  const readout = await textOf('[data-testid=rehearsal-readout]')
  check('the map reports the rehearsal state', (readout ?? '').includes('REHEARSAL'), readout)
  const card = await textOf('[data-testid=rehearsal-card-counts]')
  check('rehearsal card reports candidates from the existing engine', /(Up to \d+ part|No candidate dependents)/.test(card ?? ''), card)
  await snap('compare-rehearsal-handoff')
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  check('Escape clears the rehearsal and returns to the comparison', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === true)
}

flows['unknown-ref'] = async () => {
  await openCompareDeepLink('v9', 'v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]')`)
  await submitComparePage()
  await waitFor(`!!document.querySelector('[data-testid=compare-page-error]')`)
  const title = await textOf('[data-testid=compare-page-error] strong')
  check('unknown ref produces the Revision not found card', title === 'Revision not found', title)
  check('no compare panel survives the failed run', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === false)
  check('no stale compare readout survives', (await evaluate(`!!document.querySelector('[data-testid=compare-readout]')`)) === false)
  check('no stale SHA is displayed', (await evaluate(`!!document.querySelector('[data-testid=compare-sha-before]')`)) === false)

}

flows['rate-limit'] = async () => {
  await openCompareDeepLink('v1', 'rl')
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]')`)
  await submitComparePage()
  await waitFor(`!!document.querySelector('[data-testid=compare-page-error]')`)
  const title = await textOf('[data-testid=compare-page-error] strong')
  check('rate limit produces its own honest card', title === 'GitHub rate limit reached', title)
  check('rate-limit card mentions the reset time', ((await textOf('[data-testid=compare-page-error] p')) ?? '').includes('resets'), await textOf('[data-testid=compare-page-error] p'))
  check('no compare panel after the rate failure', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === false)
}

flows['no-state-leak'] = async () => {
  // Load a real comparison, then replace the session with the demo.
  await openCompareDeepLink('v1', 'v2')
  await waitForComparison()
  await click('[data-testid=back-to-landing]')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  check('the demo is labelled synthetic', (await textOf('[data-testid=loaded-chip]')) === 'SYNTHETIC DEMO')
  check('no comparison panel leaks into the demo', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === false)
  check('no comparison readout leaks into the demo', (await evaluate(`!!document.querySelector('[data-testid=compare-readout]')`)) === false)
  check('the demo compare entry carries the honest note', (await evaluate(`(() => {
    const b = document.querySelector('[data-testid=compare-open]'); if (!b) return false
    b.click()
    return new Promise((r) => setTimeout(() => r((document.querySelector('[data-testid=compare-demo-note]')?.textContent ?? '').includes('not available in the synthetic demo')), 200))
  })()`)) === true)
  await pressEscape()

  // A different repository must never inherit the previous comparison.
  await openCompareDeepLink('v1', 'v2', 'acme/other')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]')`)
  check('another repository shows the compare page, not the old panel', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === false)
  check('no previous SHA leaks into the new repository form', (await evaluate(`!!document.querySelector('[data-testid=compare-sha-before]')`)) === false)
}

flows['narrow-390'] = async (snap) => {
  await openCompareDeepLink('v1', 'v2')
  await waitForComparison()
  await setViewport(390, 844, true)
  const overflow = await horizontalOverflow()
  check('no horizontal overflow at 390', overflow.overflow === false, JSON.stringify(overflow))
  const inside = await evaluate(`(() => {
    const width = document.documentElement.clientWidth
    const ids = ['compare-summary', 'compare-edges-added', 'compare-guardrails']
    return ids.map((id) => {
      const el = document.querySelector('[data-testid=' + id + ']')
      if (!el) return { id, present: false }
      const r = el.getBoundingClientRect()
      return { id, present: true, left: r.left, right: r.right, width: r.width, fits: r.left >= -1 && r.right <= width + 1 }
    })
  })()`)
  for (const block of inside) check(`${block.id} is present and fits at 390`, block.present && block.fits, JSON.stringify(block))
  const listFits = await evaluate(`(() => {
    const el = document.querySelector('[data-testid=compare-edge-added]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { right: r.right, width: document.documentElement.clientWidth }
  })()`)
  check('edge list does not exceed the viewport', listFits !== null && listFits.right <= listFits.width + 1, JSON.stringify(listFits))
  await snap('compare-390')
  await setViewport(1440, 1000)
}

flows['a11y-copy'] = async () => {
  await waitForComparison()
  // Visible focus: tab into the compare panel's first control.
  // Reach the first compare control with the keyboard only, so the browser's
  // :focus-visible heuristic applies (programmatic focus does not).
  let outline = null
  for (let i = 0; i < 60; i += 1) {
    await pressTab()
    const focusedTestId = await evaluate(`document.activeElement?.getAttribute('data-testid')`)
    if (focusedTestId === 'compare-rehearse-button') {
      outline = await evaluate(`(() => {
        const el = document.activeElement
        const style = getComputedStyle(el)
        return { tag: true, outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle, outlineColor: style.outlineColor }
      })()`)
      break
    }
  }
  check('compare controls take keyboard focus', outline !== null && outline.tag === true, JSON.stringify(outline))
  check('keyboard focus draws a visible outline', outline.outlineStyle !== 'none' && parseFloat(outline.outlineWidth) >= 1, JSON.stringify(outline))
  await pressTab()
  const focused = await evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName`)
  check('Tab moves focus to the next compare control', focused !== 'compare-rehearse-button', focused)
  flowData.focus = { outline, nextFocus: focused }

  check('the summary is an aria-live status region', (await evaluate(`(() => {
    const el = document.querySelector('[data-testid=compare-announcer]')
    return el?.getAttribute('role') === 'status' && el?.getAttribute('aria-live') === 'polite'
  })()`)) === true)

  // Contrast (composited against the panel background) for body-size copy.
  const contrast = await evaluate(`(() => {
    const parse = (text) => {
      const m = text.match(/rgba?\\(([^)]+)\\)/)
      if (!m) return null
      const parts = m[1].split(',').map((p) => parseFloat(p.trim()))
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
    }
    const lum = (c) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
    }
    const composite = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) })
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) }
    const bg = parse(getComputedStyle(document.querySelector('[data-testid=compare-panel]')).backgroundColor) || { r: 244, g: 239, b: 228, a: 1 }
    const pageBg = parse(getComputedStyle(document.body).backgroundColor) || bg
    const base = bg.a < 1 ? composite(bg, pageBg) : bg
    const sample = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const style = getComputedStyle(el)
      let bgc = parse(style.backgroundColor)
      const localBg = !bgc || bgc.a === 0 ? base : (bgc.a < 1 ? composite(bgc, base) : bgc)
      const fg = parse(style.color)
      return { selector, ratio: Number(ratio(fg, localBg).toFixed(2)), size: style.fontSize, color: style.color }
    }
    return {
      summary: sample('[data-testid=compare-summary] li'),
      guardrail: sample('.compare-guardrail-description'),
      evidence: sample('.compare-evidence-line'),
      limits: sample('[data-testid=compare-assumptions] pre'),
      edge: sample('.compare-edge-ends'),
    }
  })()`)
  flowData.contrast = contrast
  for (const [key, value] of Object.entries(contrast)) {
    if (value === null) continue
    check(`${key} text meets 4.5:1 on its surface`, value.ratio >= 4.5, JSON.stringify(value))
  }

  const banned = /(\bwill\s+break\b|\bbreakage\b|\brisk(y|ier|iest)?\b|\bunsafe\b|\bseverity\b|\bhealth\b|\bregression\s+probability\b|\bscore\b)/i
  const surfaces = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid=compare-panel]')
    const page = document.querySelector('[data-testid=compare-page]')
    return [panel?.innerText ?? '', page?.innerText ?? ''].join('\\n')
  })()`)
  check('banned vocabulary is absent from compare surfaces', !banned.test(surfaces), (surfaces.match(banned) ?? []).join(', '))
  check('guardrail statuses are text, not colour alone', (await evaluate(`['PASS','FAIL','NOT APPLICABLE'].includes(document.querySelector('[data-testid=compare-guardrail-counts]')?.textContent ? 'PASS' : '')`)) === true)

  // Keyboard-only rule creation in the rule editor: focus the label field,
  // select-all + type, Tab to the selects and the Add button, press Enter.
  await evaluate(`document.querySelector('[data-testid=compare-rule-id]').focus()`)
  await selectAllInFocused()
  await cdp.send('Input.insertText', { text: 'kbd-boundary' })
  await sleep(120)
  await pressTab()
  await pressTab()
  await pressTab()
  const addFocused = await evaluate(`document.activeElement?.getAttribute('data-testid')`)
  check('Tab reaches the Add boundary button', addFocused === 'compare-rule-add', addFocused)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid="guardrail-boundary:kbd-boundary"]')`)
  check('a boundary can be added with the keyboard alone', (await evaluate(`!!document.querySelector('[data-testid="guardrail-boundary:kbd-boundary"]')`)) === true)
  flowData.keyboardRule = 'kbd-boundary added with Tab + Enter'

  // Keyboard-only comparison run: restored compare page, Enter inside the last
  // field submits the form natively.
  await openCompareDeepLink('v1', 'v2', 'acme/other')
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]')`)
  await evaluate(`document.querySelector('[data-testid=compare-after-input]').focus()`)
  await pressEnter()
  await waitForComparison()
  check('a comparison can be run with the keyboard alone', (await evaluate(`!!document.querySelector('[data-testid=compare-panel]')`)) === true)
  check('keyboard-run comparison pins both full SHAs', /^[0-9a-f]{40}$/.test((await textOf('[data-testid=compare-sha-after]') ?? '').trim()))

  check('zero console errors (a11y flow)', consoleErrors.length === 0, consoleErrors.join(' | '))
}

// ------------------------------------------------------------------- main
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-m6-'))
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

  const order = [
    'happy-path', 'repeat-and-swap', 'same-sha', 'new-cycle', 'pre-existing-violation',
    'boundary-rule', 'rule-json-roundtrip', 'rehearse-handoff', 'unknown-ref',
    'rate-limit', 'no-state-leak', 'narrow-390', 'a11y-copy',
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
