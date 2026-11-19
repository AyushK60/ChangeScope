#!/usr/bin/env node
/**
 * M7 README screenshot capture — the CURRENT design through the same E2E
 * harness pattern (CDP, Node built-ins only, SIMULATED GitHub responses).
 *
 *   node scripts/e2e-m7-shots.mjs
 *
 * SIMULATED LABEL: every api.github.com response in this harness is a generated
 * fixture ("SIMULATED GitHub responses (not a real repo)"). The label travels
 * into the console output and the results JSON. No real GitHub request is made
 * by this script; the UI is the shipping one, only the repository content is
 * simulated so the capture spends zero unauthenticated API quota.
 *
 * Captures into docs/screenshots/readme/:
 *   landing · overview · group · focus · coverage · rehearsal · compare
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'readme')
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9600 + PORT_OFFSET
const DEV_PORT = 6000 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// One believable small monorepo, v1 and v2. Direction: A -> B means A imports B.
const A_SHA = 'a'.repeat(40)
const B_SHA = 'b'.repeat(40)

const V1_FILES = {
  'packages/shared/src/types.ts': 'export type Node = { id: string; label: string }\nexport type Point = { x: number; y: number }\n',
  'packages/shared/src/result.ts': "import type { Node } from './types'\nexport type Result<T> = { ok: true; value: T } | { ok: false; message: string }\nexport const fromNode = (node: Node): Result<Node> => ({ ok: true, value: node })\n",
  'packages/shared/src/logger.ts': "import type { Point } from './types'\nexport const log = (event: string, at?: Point) => console.info(event, at ?? '')\n",
  'packages/core/src/tokenize.ts': "import type { Node } from '../../shared/src/types'\nexport type Token = { kind: string; text: string }\nexport const tokenize = (source: string): Token[] => source.split(/\\s+/).map((text) => ({ kind: 'word', text }))\n",
  'packages/core/src/parser.ts': "import { tokenize, type Token } from './tokenize'\nimport type { Node } from '../../shared/src/types'\nexport const parse = (tokens: Token[]): Node => ({ id: 'root', label: tokens[0]?.text ?? '' })\n",
  'packages/core/src/ast.ts': "import type { Node } from '../../shared/src/types'\nexport const describe = (node: Node) => node.label\n",
  'packages/core/src/resolver.ts': "import type { Node } from '../../shared/src/types'\nimport { parse } from './parser'\nexport const resolve = (node: Node) => parse(node.label)\n",
  'packages/core/src/evaluator.ts': "import { parse } from './parser'\nimport { log } from '../../shared/src/logger'\nexport const evaluate = (source: string) => { log('evaluate'); return parse(source) }\n",
  'packages/core/src/formatter.ts': "import { describe } from './ast'\nimport { fromNode } from '../../shared/src/result'\nexport const format = (node: Parameters<typeof fromNode>[0]) => describe(node)\n",
  'packages/core/src/errors.ts': "import { log } from '../../shared/src/logger'\nexport const report = (message: string) => log('error ' + message)\n",
  'packages/render/src/canvas.ts': "import type { Point } from '../../shared/src/types'\nexport const toPixel = (p: Point) => ({ x: p.x, y: p.y })\n",
  'packages/render/src/layout.ts': "import type { Point } from '../../shared/src/types'\nimport { paletteOf } from './palette'\nexport const layout = (ids: string[]): Point[] => ids.map((_, i) => ({ x: i * paletteOf(i).step, y: 0 }))\n",
  'packages/render/src/palette.ts': "import { toPixel } from './canvas'\nexport const paletteOf = (i: number) => ({ hue: i * 37, step: toPixel({ x: 24, y: 0 }).x })\n",
  'packages/render/src/labels.ts': "import type { Node } from '../../shared/src/types'\nexport const labelText = (node: Node) => node.label.slice(0, 16)\n",
  'packages/cli/src/args.ts': "export const readArgs = (argv: string[]) => ({ mode: argv[1] ?? 'serve' })\n",
  'packages/cli/src/serve.ts': "import { readArgs } from './args'\nimport { parse } from '../../core/src/parser'\nimport { report } from '../../core/src/errors'\nexport const serve = (argv: string[]) => { report('serve'); return parse(readArgs(argv).mode) }\n",
  'packages/cli/src/report.ts': "import { format } from '../../core/src/formatter'\nimport { fromNode } from '../../shared/src/result'\nexport const renderReport = (node: Parameters<typeof fromNode>[0]) => format(node)\n",
  'packages/cli/src/main.ts': "import { serve } from './serve'\nimport { renderReport } from './report'\nimport { layout } from '../../render/src/layout'\nimport { evaluate } from '../../core/src/evaluator'\nexport const main = (argv: string[]) => ({ served: serve(argv), rendered: renderReport(evaluate('x')), placed: layout(['a']) })\n",
  'app/entry.ts': "import { main } from '../packages/cli/src/main'\nimport { log } from '../packages/shared/src/logger'\nlog('entry'); export const entry = main([])\n",
  'app/routes/home.ts': "import { entry } from '../entry'\nimport type { Node } from '../../packages/shared/src/types'\nexport const home = (): Node => entry.served\n",
  'app/routes/explore.ts': "import { layout } from '../../packages/render/src/layout'\nimport { labelText } from '../../packages/render/src/labels'\nexport const explore = (ids: string[], node: { label: string }) => ({ placed: layout(ids), label: labelText({ id: 'x', label: node.label }) })\n",
  'app/routes/settings.ts': "import { log } from '../packages/shared/src/logger'\nexport const settings = () => log('settings')\n",
  'tests/parser.test.ts': "import { parse } from '../packages/core/src/parser'\nimport { tokenize } from '../packages/core/src/tokenize'\nexport const t = parse(tokenize('a b'))\n",
  'tests/layout.test.ts': "import { layout } from '../packages/render/src/layout'\nimport { paletteOf } from '../packages/render/src/palette'\nexport const t = layout(['a'])[0].x + paletteOf(0).hue\n",
}

const V2_FILES = {
  ...V1_FILES,
  // content-modified: formatter now goes through the logger too
  'packages/core/src/formatter.ts': "import { describe } from './ast'\nimport { fromNode } from '../../shared/src/result'\nimport { log } from '../../shared/src/logger'\nexport const format = (node: Parameters<typeof fromNode>[0]) => { log('format'); return describe(node) }\n",
  // added module with an added import
  'packages/render/src/minimap.ts': "import { layout } from './layout'\nimport type { Point } from '../../shared/src/types'\nexport const minimap = (ids: string[]): Point[] => layout(ids)\n",
}

const shaOf = (content) => createHash('sha1').update(content).digest('hex')
const treeOf = (files) => Object.entries(files).map(([path, content]) => ({
  path,
  type: 'blob',
  sha: shaOf(content),
  size: Buffer.byteLength(content),
}))

const TREES = { [A_SHA]: treeOf(V1_FILES), [B_SHA]: treeOf(V2_FILES) }
const BLOBS = new Map()
for (const files of [V1_FILES, V2_FILES]) {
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
    const ref = decodeURIComponent(commit[3])
    const sha = ref === 'v2' ? B_SHA : A_SHA // v1, main and the pinned A_SHA all read the base revision
    return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ],
      body: Buffer.from(JSON.stringify({ sha, commit: { author: { date: '2026-11-01T00:00:00Z' } } })).toString('base64'),
    })
  }
  const meta = url.match(/\/repos\/octo\/atlas-workbench$/)
  if (meta) {
    return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ],
      body: Buffer.from(JSON.stringify({ full_name: 'octo/atlas-workbench', default_branch: 'main', description: null, stargazers_count: 1 })).toString('base64'),
    })
  }
  const tree = url.match(/\/git\/trees\/([0-9a-f]{40})/)
  if (tree && TREES[tree[1]]) {
    return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ],
      body: Buffer.from(JSON.stringify({ truncated: false, tree: TREES[tree[1]] })).toString('base64'),
    })
  }
  const blob = url.match(/\/git\/blobs\/([0-9a-f]{40})/)
  if (blob) {
    const entry = BLOBS.get(blob[1])
    if (!entry) {
      return cdp.send('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: 404,
        responseHeaders: [
          { name: 'content-type', value: 'application/json' },
          { name: 'access-control-allow-origin', value: '*' },
          { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
        ],
        body: Buffer.from(JSON.stringify({ message: 'Not Found' })).toString('base64'),
      })
    }
    return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ],
      body: Buffer.from(JSON.stringify({ encoding: 'base64', content: Buffer.from(entry.content).toString('base64') })).toString('base64'),
    })
  }
  return cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' })
}

const CORS_PREFLIGHT = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-methods', value: 'GET, OPTIONS' },
  { name: 'access-control-allow-headers', value: 'accept, authorization, x-github-api-version, content-type' },
  { name: 'content-type', value: 'text/plain' },
]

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
const manifest = { shots: [], simulated: SIM_LABEL }

function attachCapture() {
  cdp.on((message) => {
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'unknown'))
    } else if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
      consoleErrors.push('console.error: ' + (params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' '))
    } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
      consoleErrors.push('log.error: ' + params.entry.text)
    } else if (method === 'Network.loadingFailed' && params?.errorText) {
      consoleErrors.push(`network.failed: ${params.errorText} (type ${params.type ?? '?'})`)
    } else if (method === 'Fetch.requestPaused') {
      void respondSimulated(params).catch(() => undefined)
    }
  })
}

async function enableInterception() {
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api.github.com*', requestStage: 'Request' }] })
}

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

async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
  await sleep(120)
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
  await sleep(180)
}

/** Real mouse click on the first matching element whose text contains `text`. */
async function clickText(selector, text) {
  const found = await evaluate(`(() => {
    const needle = ${JSON.stringify(text.toLowerCase())}
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((node) => (node.textContent ?? '').toLowerCase().includes(needle))
    if (!el) return null
    // behavior:'instant' — the page styles scroll-behavior:smooth, and a
    // smooth animation would leave the element elsewhere by click time.
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    return true
  })()`)
  if (!found) throw new Error(`no ${selector} with text ${text}`)
  await sleep(200)
  const center = await evaluate(`(() => {
    const needle = ${JSON.stringify(text.toLowerCase())}
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((node) => (node.textContent ?? '').toLowerCase().includes(needle))
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: el.textContent.slice(0, 60) }
  })()`)
  if (!center) throw new Error(`no visible ${selector} with text ${text}`)
  await evaluate(`(() => { window.__lastClick = { x: ${center.x}, y: ${center.y}, label: ${JSON.stringify(center.label)} } })()`)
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

async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(200)
}

async function shot(name) {
  await sleep(500) // let the last animation settle before capture
  const data = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 78 })
  const buffer = Buffer.from(data.data, 'base64')
  const path = join(SHOTS, name + '.jpg')
  writeFileSync(path, buffer)
  if (buffer.length > 400 * 1024) throw new Error(`screenshot ${name} exceeds 400KB (${buffer.length} bytes)`)
  manifest.shots.push({ name, file: `docs/screenshots/readme/${name}.jpg`, bytes: buffer.length, simulated: SIM_LABEL })
  console.log(`shot  ${name}.jpg (${buffer.length} bytes)`)
}

async function freshLanding() {
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
}

/** The details panel starts collapsed; open it only when aria-expanded is false. */
async function openDetails() {
  const expanded = await evaluate(`document.querySelector('[data-testid=details-toggle]')?.getAttribute('aria-expanded') === 'true'`)
  if (!expanded) await click('[data-testid=details-toggle]')
  await waitFor(`!!document.querySelector('[data-testid=inspector-overview]') || !!document.querySelector('[data-testid=inspector-group]') || !!document.querySelector('[data-testid=inspector-module]')`)
}

async function openCoverage() {
  const expanded = await evaluate(`document.querySelector('[data-testid=coverage-toggle]')?.getAttribute('aria-expanded') === 'true'`)
  if (!expanded) await click('[data-testid=coverage-toggle]')
}

async function closeCoverage() {
  const expanded = await evaluate(`document.querySelector('[data-testid=coverage-toggle]')?.getAttribute('aria-expanded') === 'true'`)
  if (expanded) await click('[data-testid=coverage-toggle]')
}

// ------------------------------------------------------------------- capture
const steps = {
  async landing() {
    await freshLanding()
    await shot('landing')
  },

  async overview() {
    await freshLanding()
    await type('[data-testid=landing-url-input]', 'https://github.com/octo/atlas-workbench')
    await click('[data-testid=landing-url-submit]')
    await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 40000)
    await waitFor(`!!document.querySelector('[data-testid=context-card]')`)
    await shot('overview')
  },

  async group() {
    await openDetails()
    await click('[data-testid=reset-view]')
    await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
    const groups = await evaluate(`[...document.querySelectorAll('.group-list .list-label')].map((el) => el.textContent)`)
    console.log(`  group labels: ${JSON.stringify(groups)}`)
    // drill into a group that actually contains files (the root group is empty)
    await clickText('.group-list .list-link', 'packages')
    await sleep(600)
    const state = await evaluate(`(() => ({
      inspectors: ['inspector-overview', 'inspector-group', 'inspector-module'].filter((t) => !!document.querySelector('[data-testid=' + t + ']')),
      breadcrumb: document.querySelector('[data-testid=breadcrumbs]')?.textContent ?? null,
      view: window.__changescope ? (window.__changescope.view ?? null) : null,
      hover: window.__lastClick ? { at: window.__lastClick, hit: document.elementFromPoint(window.__lastClick.x, window.__lastClick.y)?.className ?? null } : null,
    }))()`)
    console.log(`  after click: ${JSON.stringify(state)}`)
    await waitFor(`!!document.querySelector('[data-testid=inspector-group]')`)
    await shot('group')
  },

  async focus() {
    await openDetails()
    await click('[data-testid=reset-view]')
    await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
    await type('[data-testid=search-input]', 'packages/cli/src/main.ts')
    await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
    await pressEnter()
    await waitFor(`!!document.querySelector('[data-testid=inspector-module]')`)
    await click('[data-testid=edge-evidence] summary')
    await waitFor(`!!document.querySelector('[data-testid=edge-evidence-item]')`)
    await shot('focus')
  },

  async coverage() {
    await openDetails()
    await click('[data-testid=reset-view]')
    await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
    await openCoverage()
    await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
    await shot('coverage')
  },

  async rehearsal() {
    await closeCoverage()
    await type('[data-testid=search-input]', 'packages/cli/src/main.ts')
    await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
    await pressEnter()
    await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
    await click('[data-testid=rehearse-nav]')
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
    await click('[data-testid=rehearse-open-details]')
    await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]'), !!document.querySelector('[data-testid=rehearsal-add-input]')`)
    await shot('rehearsal')
  },

  async compare() {
    await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
    await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`, 60000)
    if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) {
      await click('[data-testid=compare-submit]')
    }
    await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 60000)
    // open the added/removed import lists so the evidence is visible
    for (const sel of ['[data-testid=compare-edges-added] summary', '[data-testid=compare-edges-removed] summary']) {
      try { await click(sel) } catch { /* list may be empty */ }
    }
    // the map with the diff overlay is the headline: back to the top before capture
    await evaluate(`document.querySelector('[data-testid=main-scroll]')?.scrollTo({ top: 0, behavior: 'instant' })`)
    await sleep(400)
    await shot('compare')
  },
}

// ------------------------------------------------------------------- main
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-shots-'))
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
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await enableInterception()

  for (const [name, fn] of Object.entries(steps)) {
    try {
      await fn()
    } catch (caught) {
      console.error(`FAIL ${name}: ${caught.message ?? caught}`)
      exitCode = 1
    }
  }

  if (consoleErrors.length > 0) {
    console.error(`console errors during capture: ${consoleErrors.length}`)
    console.error(consoleErrors.join('\n'))
    exitCode = 1
  }
  manifest.consoleErrors = consoleErrors
  manifest.simulatedApiCalls = simCalls
  manifest.generatedAt = new Date().toISOString()
  writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(manifest, null, 2))
  console.log(`\n${manifest.shots.length} shots · simulated API calls: ${simCalls} → ${join(SHOTS, 'e2e-results.json')}`)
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
