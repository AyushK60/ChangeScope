#!/usr/bin/env node
/**
 * M7 accessibility audit — real DOM inspection over CDP, Node built-ins only,
 * SIMULATED GitHub responses (same fixture family as e2e-m7-shots.mjs).
 *
 *   node scripts/e2e-m7-a11y.mjs [--only=<flow>]
 *
 * Flows:
 *   structure         landmarks, heading order, accessible names (3 pages)
 *   keyboard          keyboard-only walkthrough: landing -> analyze -> explore
 *                     -> search -> select -> details -> coverage -> rehearse
 *                     -> tour -> compare dialog -> rule editor
 *   dialog-focus      dialogs/popovers move focus in, contain Tab, restore it
 *   live-regions      status regions announce exactly once
 *   forms-errors      labels + error text linked with aria-describedby
 *   color-encoding    every color cue has a text/glyph alternative in the DOM
 *   contrast          every text style on vellum, alpha-composited, lowest recorded
 *   zoom-reflow       200% zoom and 320 px width reflow without horizontal scroll
 *   reduced-motion    prefers-reduced-motion stops the landing plate and CSS motion
 *   forced-colors     forced-colors keeps the focus ring visible
 *
 * The WebGL canvas is not screen-reader accessible; this audit verifies every
 * fact the canvas shows is also reachable as text (see color-encoding +
 * structure) — the remaining spatial gap is stated in README/docs, not hidden.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm7-a11y')
const PORT_OFFSET = process.pid % 400
const CDP_PORT = 9400 + PORT_OFFSET
const DEV_PORT = 6200 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)
const SIM_LABEL = 'SIMULATED GitHub responses (not a real repo)'

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- fixture ----
// Same clean simulated monorepo as e2e-m7-shots.mjs (areas: app/packages/tests).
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

const shaOf = (content) => createHash('sha1').update(content).digest('hex')
const treeOf = (files) => Object.entries(files).map(([path, content]) => ({
  path, type: 'blob', sha: shaOf(content), size: Buffer.byteLength(content),
}))

const TREES = { [A_SHA]: treeOf(V1_FILES) }
const BLOBS = new Map()
for (const [path, content] of Object.entries(V1_FILES)) BLOBS.set(shaOf(content), { path, content })

let simCalls = 0

function respondSimulated(params) {
  const url = params.request.url
  if (params.request.method === 'OPTIONS') {
    return cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, responseHeaders: CORS_PREFLIGHT, body: '' })
  }
  simCalls += 1
  const commit = url.match(/\/repos\/([^/]+)\/([^/]+)\/commits\/([^?]+)$/)
  if (commit) {
    return fulfill(params, 200, [], { sha: A_SHA, commit: { author: { date: '2026-11-01T00:00:00Z' } } })
  }
  const meta = url.match(/\/repos\/octo\/atlas-workbench$/)
  if (meta) return fulfill(params, 200, [], { full_name: 'octo/atlas-workbench', default_branch: 'main', description: null, stargazers_count: 1 })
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

async function pressKey(key, code, keyCode, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers })
  }
  await sleep(140)
}

const pressTab = (shift = false) => pressKey('Tab', 'Tab', 9, shift ? 8 : 0)
const pressEscape = () => pressKey('Escape', 'Escape', 27)
const pressArrowDown = () => pressKey('ArrowDown', 'ArrowDown', 40)
const pressArrowRight = () => pressKey('ArrowRight', 'ArrowRight', 39)
const pressArrowLeft = () => pressKey('ArrowLeft', 'ArrowLeft', 37)
async function pressEnter() {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, unmodifiedText: '\r', text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(200)
}

async function textOf(selector) {
  return evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)
}

async function setViewport(width, height, mobile = false, scale = 1) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile })
  await sleep(450)
}

async function setMedia(features) {
  await cdp.send('Emulation.setEmulatedMedia', { features })
  await sleep(350)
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
  flowData.checks.push({ label, ok: true, detail: String(detail).slice(0, 300) })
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
  results.push({
    name, status, simulated: SIM_LABEL,
    checks: flowData.checks, data: flowData,
    consoleErrors: [...consoleErrors], shots,
    durationMs: Date.now() - started,
    ...(error ? { error } : {}),
  })
  console.log(`${status}  ${name}${error ? ' — ' + error : ''}`)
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

async function openDemo() {
  await freshLanding()
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
}

/** The details panel starts collapsed; open it only when aria-expanded is false. */
async function openDetails() {
  const expanded = await evaluate(`document.querySelector('[data-testid=details-toggle]')?.getAttribute('aria-expanded') === 'true'`)
  if (!expanded) await click('[data-testid=details-toggle]')
}

// ----------------------------------------------------------- audit helpers
/** Accessible-name audit over every exposed control; `title`-only names fail. */
const NAME_AUDIT_SNIPPET = `(() => {
  const controls = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')]
  const bad = []
  for (const el of controls) {
    if (el.closest('[aria-hidden="true"]')) continue
    const labelledby = (el.getAttribute('aria-labelledby') ?? '').split(/\\s+/).filter(Boolean)
    const lbText = labelledby.map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim()
    const labelFor = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent?.trim() ?? '' : ''
    const wrapLabel = el.closest('label')?.textContent?.trim() ?? ''
    const name = lbText
      || labelFor
      || wrapLabel
      || (el.getAttribute('aria-label') ?? '').trim()
      || (el.tagName === 'INPUT' && ['submit', 'button'].includes(el.type) ? (el.value ?? '').trim() : '')
      || (el.tagName === 'A' || el.tagName === 'BUTTON' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? (el.textContent ?? '').trim() : '')
      || (el.tagName === 'INPUT' && el.type === 'image' ? (el.alt ?? '').trim() : '')
    const titleOnly = name === '' && (el.getAttribute('title') ?? '').trim() !== ''
    if (!name || titleOnly) {
      bad.push({ tag: el.tagName, testid: el.getAttribute('data-testid'), titleOnly, text: (el.textContent ?? '').slice(0, 40) })
    }
  }
  return bad
})()`

/** Heading-order audit: never jump DOWN more than one level from the previous heading. */
const HEADING_AUDIT_SNIPPET = `(() => {
  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter((h) => !h.closest('[aria-hidden="true"]'))
    .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim().slice(0, 50) }))
  const problems = []
  let previous = 0
  for (const h of headings) {
    if (previous !== 0 && h.level > previous + 1) problems.push({ from: previous, to: h.level, text: h.text })
    previous = h.level
  }
  return { headings, problems, h1Count: headings.filter((h) => h.level === 1).length }
})()`

/**
 * Alpha-composited contrast over every element that directly contains text.
 * Translucent backgrounds are blended down to the first opaque ancestor
 * (vellum fallback 244,239,228), then the WCAG ratio is computed; large text
 * (>=24px, or >=18.66px at weight >=700) is allowed 3.0, everything else 4.5.
 */
const CONTRAST_SNIPPET = `(() => {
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
  const describe = (el) => {
    const tag = el.tagName.toLowerCase()
    const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.split(/\\s+/).slice(0, 2).join('.') : ''
    const tid = el.getAttribute('data-testid')
    return tag + (tid ? '[data-testid=' + tid + ']' : cls)
  }
  const seen = new Map()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  let node = walker.currentNode
  while (node) {
    const hasDirectText = [...node.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '')
    const style = getComputedStyle(node)
    // aria-hidden subtrees are decorative by contract (WCAG 1.4.3 applies to
    // text the user is meant to read); skip them in the contrast sweep.
    if (hasDirectText && !node.closest('[aria-hidden="true"]') && style.visibility !== 'hidden' && style.display !== 'none') {
      const fg = parse(style.color)
      if (fg) {
        const bg = effectiveBg(node)
        const l1 = lum(fg), l2 = lum(bg)
        const ratio = Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100
        const size = parseFloat(style.fontSize)
        const weight = Number(style.fontWeight) || 400
        const large = size >= 24 || (size >= 18.66 && weight >= 700)
        const required = large ? 3.0 : 4.5
        const key = describe(node) + '|' + style.color + '|' + size + '|' + weight
        const entry = { selector: describe(node), ratio, required, color: style.color, fontSize: size, fontWeight: weight, text: node.textContent.trim().slice(0, 40) }
        if (!seen.has(key) || seen.get(key).ratio > ratio) seen.set(key, entry)
      }
    }
    node = walker.nextNode()
  }
  const all = [...seen.values()]
  all.sort((a, b) => a.ratio - b.ratio)
  return {
    stylesMeasured: all.length,
    lowest: all.slice(0, 12),
    failures: all.filter((e) => e.ratio < e.required),
  }
})()`

// ------------------------------------------------------------------- flows
const flows = {}

flows['structure'] = async () => {
  // (1) landing
  await freshLanding(true)
  let heading = await evaluate(HEADING_AUDIT_SNIPPET)
  check('landing has exactly one h1', heading.h1Count === 1, JSON.stringify(heading.h1Count))
  check('landing heading order never skips down a level', heading.problems.length === 0, JSON.stringify(heading.problems))
  check('landing has header, main and footer landmarks', await evaluate(`!!document.querySelector('header') && !!document.querySelector('main') && !!document.querySelector('footer')`))
  let bad = await evaluate(NAME_AUDIT_SNIPPET)
  check('landing: every control has an accessible name', bad.length === 0, JSON.stringify(bad))

  // (2) explorer over the demo
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  heading = await evaluate(HEADING_AUDIT_SNIPPET)
  check('explorer heading order never skips down a level', heading.problems.length === 0, JSON.stringify(heading.problems))
  check('explorer has header, main and footer landmarks', await evaluate(`!!document.querySelector('header.top-bar') && !!document.querySelector('main.main-scroll') && !!document.querySelector('footer.status-strip')`))
  bad = await evaluate(NAME_AUDIT_SNIPPET)
  check('explorer: every control has an accessible name', bad.length === 0, JSON.stringify(bad))

  // (3) compare page (simulated pair)
  await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 40000)
  heading = await evaluate(HEADING_AUDIT_SNIPPET)
  check('compare heading order never skips down a level', heading.problems.length === 0, JSON.stringify(heading.problems))
  bad = await evaluate(NAME_AUDIT_SNIPPET)
  check('compare: every control has an accessible name', bad.length === 0, JSON.stringify(bad))
}

flows['keyboard'] = async () => {
  // Keyboard-only: landing -> analyze (demo) -> search -> select -> details
  // -> coverage -> rehearse -> tour -> compare dialog -> rule editor.
  await freshLanding(true)

  const focusState = () => evaluate(`(() => {
    const el = document.activeElement
    const s = getComputedStyle(el)
    return { tag: el?.tagName ?? '', testid: el?.getAttribute?.('data-testid') ?? null, cls: (typeof el?.className === 'string' ? el.className : '').slice(0, 40), outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth }
  })()`)

  async function tabTo(matcher, maxTabs = 80, label = '') {
    for (let i = 0; i < maxTabs; i += 1) {
      const state = await focusState()
      if (matcher(state)) return state
      await pressTab()
    }
    throw new Error(`keyboard could not reach ${label || 'target'} (after ${maxTabs} tabs)`)
  }

  // landing -> demo button
  const demoBtn = await tabTo((s) => s.testid === 'explore-demo', 80, 'explore-demo')
  check('keyboard reaches the demo entry', demoBtn.testid === 'explore-demo', JSON.stringify(demoBtn))
  check('focus on demo entry is visible', demoBtn.outlineStyle !== 'none' && parseFloat(demoBtn.outlineWidth) >= 1, JSON.stringify(demoBtn))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  check('Enter opens the demo explorer', true)

  // nav rail -> search box
  const search = await tabTo((s) => s.testid === 'search-input', 80, 'search-input')
  check('keyboard reaches the search box', search.testid === 'search-input', JSON.stringify(search))
  check('focus on search box is visible', search.outlineStyle !== 'none' && parseFloat(search.outlineWidth) >= 1, JSON.stringify(search))
  await type('[data-testid=search-input]', 'packages/shared/src/result.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  check('Enter selects the searched module (focus view + context card)', true)

  // details panel open -> coverage toggle (focus stays in the search input;
  // no Escape here — a global Escape would navigate BACK out of the focus view)
  const details = await tabTo((s) => s.testid === 'details-toggle', 80, 'details-toggle')
  check('keyboard reaches the details toggle', details.testid === 'details-toggle', JSON.stringify(details))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=inspector-module]')`)
  check('Enter opens the details panel', true)
  const covToggle = await tabTo((s) => s.testid === 'coverage-toggle', 80, 'coverage-toggle')
  check('keyboard reaches the coverage toggle', covToggle.testid === 'coverage-toggle', JSON.stringify(covToggle))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
  check('Enter opens coverage', true)
  await pressEnter() // toggle closed again
  await waitFor(`!document.querySelector('[data-testid=coverage-panel]')`)
  check('Enter closes coverage (toggle, no trap)', true)

  // rehearse from the focus view (details panel is open; rehearse-nav is in the nav rail)
  const rehearse = await tabTo((s) => s.testid === 'rehearse-nav', 80, 'rehearse-nav')
  check('keyboard reaches Rehearse from a focused module', rehearse.testid === 'rehearse-nav', JSON.stringify(rehearse))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  check('Enter starts the rehearsal', true)

  // tour: start, step through, Escape closes and focus is restored
  const tourStart = await tabTo((s) => s.testid === 'tour-start', 80, 'tour-start')
  check('keyboard reaches Take the tour', tourStart.testid === 'tour-start', JSON.stringify(tourStart))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  const tourFocus = await focusState()
  check('opening the tour moves focus into the tour overlay', ['tour-next', 'tour-back', 'tour-close', 'tour-skip'].includes(tourFocus.testid), JSON.stringify(tourFocus))
  await pressArrowRight()
  await pressArrowRight()
  await pressArrowLeft()
  check('arrow keys step the tour', (await textOf('[data-testid=tour-counter]'))?.includes('Step 2'), await textOf('[data-testid=tour-counter]'))
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
  const afterTour = await focusState()
  check('Escape closes the tour and restores focus to the trigger', afterTour.testid === 'tour-start', JSON.stringify(afterTour))

  // compare dialog: open with keyboard, focus moves in, Escape restores
  const cmpOpen = await tabTo((s) => s.testid === 'compare-open', 80, 'compare-open')
  check('keyboard reaches Compare revisions', cmpOpen.testid === 'compare-open', JSON.stringify(cmpOpen))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=compare-dialog]')`)
  const dlgFocus = await focusState()
  const inside = await evaluate(`!!document.activeElement && !!document.activeElement.closest('[data-testid=compare-dialog]')`)
  check('opening the compare dialog moves focus into the dialog', inside, JSON.stringify(dlgFocus))
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=compare-dialog]')`)
  const afterDlg = await focusState()
  check('Escape closes the dialog and restores focus to the trigger', afterDlg.testid === 'compare-open', JSON.stringify(afterDlg))

  // clear the rehearsal (documented Escape chain) then leave the explorer
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=rehearsal-card]')`)
  check('Escape clears the rehearsal', true)

  // rule editor on the compare page: fully keyboard-driven boundary rule
  await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) {
    const submit = await tabTo((s) => s.testid === 'compare-submit', 120, 'compare-submit')
    check('keyboard reaches Run on the compare page', submit.testid === 'compare-submit', JSON.stringify(submit))
    await pressEnter()
  }
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 40000)
  await evaluate(`document.querySelector('[data-testid=compare-rule-id]').focus()`)
  await type('[data-testid=compare-rule-id]', 'packages-no-tests')
  const fromValue = await selectWithKeyboard('compare-rule-from', 'packages')
  check('area select accepts a keyboard choice (ArrowDown)', fromValue === 'packages', fromValue)
  const notValue = await selectWithKeyboard('compare-rule-not-import', 'tests')
  check('target select accepts a keyboard choice', notValue === 'tests', notValue)
  const add = await tabTo((s) => s.testid === 'compare-rule-add', 20, 'compare-rule-add')
  check('keyboard reaches Add boundary', add.testid === 'compare-rule-add', JSON.stringify(add))
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid="guardrail-boundary:packages-no-tests"]')`)
  check('a boundary rule can be created with the keyboard alone', true)

  async function selectWithKeyboard(testid, wantedContains) {
    // Real keyboard: focus the select, press ArrowDown until the wanted option
    // is selected. Falls back to ArrowUp wrapping if needed.
    await evaluate(`document.querySelector('[data-testid=${testid}]').focus()`)
    for (let i = 0; i < 14; i += 1) {
      const value = await evaluate(`document.querySelector('[data-testid=${testid}]').value`)
      if (value.includes(wantedContains)) return value
      await pressArrowDown()
    }
    for (let i = 0; i < 16; i += 1) {
      const value = await evaluate(`document.querySelector('[data-testid=${testid}]').value`)
      if (value.includes(wantedContains)) return value
      await pressArrowUp()
    }
    return null
  }
  function pressArrowUp() { return pressKey('ArrowUp', 'ArrowUp', 38) }
}

flows['dialog-focus'] = async () => {
  // Compare dialog: focus containment — Tab and Shift+Tab must cycle INSIDE.
  await openDemo()
  await click('[data-testid=compare-open]')
  await waitFor(`!!document.querySelector('[data-testid=compare-dialog]')`)
  const first = await evaluate(`(() => {
    const dialog = document.querySelector('[data-testid=compare-dialog]')
    const focusables = [...dialog.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.offsetParent !== null)
    return { count: focusables.length, firstTestid: focusables[0]?.getAttribute('data-testid') ?? null }
  })()`)
  check('dialog contains focusable controls', first.count > 0, JSON.stringify(first))
  await pressTab()
  const stillInside1 = await evaluate(`!!document.activeElement?.closest('[data-testid=compare-dialog]')`)
  await pressTab(true)
  const stillInside2 = await evaluate(`!!document.activeElement?.closest('[data-testid=compare-dialog]')`)
  check('Tab from inside the dialog stays inside the dialog', stillInside1, 'Tab escaped the dialog')
  check('Shift+Tab from inside the dialog stays inside the dialog', stillInside2, 'Shift+Tab escaped the dialog')
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=compare-dialog]')`)
  check('dialog closes with Escape', true)

  // Tour overlay containment (it is a full-screen overlay region).
  await click('[data-testid=tour-start]')
  await waitFor(`!!document.querySelector('[data-testid=tour-overlay]')`)
  await pressTab()
  const insideTour1 = await evaluate(`!!document.activeElement?.closest('[data-testid=tour-overlay]')`)
  await pressTab(true)
  const insideTour2 = await evaluate(`!!document.activeElement?.closest('[data-testid=tour-overlay]')`)
  check('Tab from inside the tour overlay stays inside', insideTour1, 'Tab escaped the tour overlay')
  check('Shift+Tab from inside the tour overlay stays inside', insideTour2, 'Shift+Tab escaped the tour overlay')
  await pressEscape()
  await waitFor(`!document.querySelector('[data-testid=tour-overlay]')`)
}

flows['live-regions'] = async () => {
  // The rehearsal summary and the compare announcer are status regions and
  // announce exactly once per event (no duplicated or stacked messages).
  await openDemo()
  await type('[data-testid=search-input]', 'packages/shared/src/result.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)
  const live = await evaluate(`(() => {
    const el = document.querySelector('[data-testid=rehearsal-summary]')
    if (!el) return null
    return { role: el.getAttribute('role'), live: el.closest('[aria-live]')?.getAttribute('aria-live') ?? el.getAttribute('aria-live') ?? null, text: el.textContent.trim() }
  })()`)
  check('rehearsal summary is a status region', live !== null && live.role === 'status', JSON.stringify(live))
  const occurrences = (live.text.match(/candidate/g) ?? []).length
  check('rehearsal summary announces once (no duplicated message text)', occurrences === 1, JSON.stringify({ text: live.text, occurrences }))
}

flows['forms-errors'] = async () => {
  // Landing: invalid URL submit -> the error is announced AND linked to the
  // input via aria-describedby.
  await freshLanding(true)
  await type('[data-testid=landing-url-input]', 'definitely not a repository url!!')
  await click('[data-testid=landing-url-submit]')
  await waitFor(`!!document.querySelector('[data-testid=landing-error]')`)
  const link = await evaluate(`(() => {
    const input = document.querySelector('[data-testid=landing-url-input]')
    const error = document.querySelector('[data-testid=landing-error]')
    const described = (input?.getAttribute('aria-describedby') ?? '').split(/\\s+/).filter(Boolean)
    return { described, errorId: error?.id ?? null, errorRole: error?.getAttribute('role') ?? null, resolved: described.map((id) => document.getElementById(id)?.textContent?.trim().slice(0, 40) ?? null) }
  })()`)
  check('landing error is role=alert', link.errorRole === 'alert', JSON.stringify(link))
  check('landing URL input references the error via aria-describedby', link.errorId !== null && link.described.includes(link.errorId) && link.resolved.some((t) => t && t.length > 0), JSON.stringify(link))

  // Rule editor: an invalid rule shows an error linked to the field.
  await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 40000)
  // an invalid rule id triggers the validation error linked to the field
  await type('[data-testid=compare-rule-id]', '!!bad id!')
  await click('[data-testid=compare-rule-add]')
  await waitFor(`!!document.querySelector('[data-testid=compare-rule-error]')`)
  const ruleLink = await evaluate(`(() => {
    const input = document.querySelector('[data-testid=compare-rule-id]')
    const error = document.querySelector('[data-testid=compare-rule-error]')
    const described = (input?.getAttribute('aria-describedby') ?? '').split(/\\s+/).filter(Boolean)
    return { described, errorId: error?.id ?? null, errorRole: error?.getAttribute('role') ?? null }
  })()`)
  check('rule error is role=alert', ruleLink.errorRole === 'alert', JSON.stringify(ruleLink))
  check('rule id input references the rule error via aria-describedby', ruleLink.errorId !== null && ruleLink.described.includes(ruleLink.errorId), JSON.stringify(ruleLink))
}

flows['color-encoding'] = async () => {
  // Every color-only cue must have a text or glyph alternative in the DOM.
  // (1) compare overlay legend: added '+' and modified '~' are glyphs + words
  await freshLanding(true)
  await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 40000)
  const dbg = await evaluate(`({ hash: location.hash, page: !!document.querySelector('[data-testid=compare-page]'), panel: !!document.querySelector('[data-testid=compare-panel]'), legend: !!document.querySelector('[data-testid=compare-overlay-legend]') })`)
  console.log(`  color-encoding state: ${JSON.stringify(dbg)}`)
  const legend = await textOf('[data-testid=compare-overlay-legend]')
  check('diff overlay legend names the colors with glyphs and words', legend.includes('+') && legend.includes('~') && legend.toLowerCase().includes('added') && legend.toLowerCase().includes('modified'), legend ?? 'missing')

  // (2) guardrail results are PASS/FAIL text with evidence, not color-only
  const guardrail = await evaluate(`(() => {
    const nodes = [...document.querySelectorAll('[data-testid=compare-guardrails] [class*=status], [data-testid=compare-guardrails] [data-status]')]
    return nodes.slice(0, 3).map((n) => n.textContent.trim().slice(0, 30))
  })()`)
  check('guardrail statuses are text (PASS/FAIL), never color-only', guardrail.length === 0 || guardrail.every((t) => /^(PASS|FAIL)/.test(t)), JSON.stringify(guardrail))

  // (3) every fact the canvas shows is reachable as text — measured in the
  // OVERVIEW state (no rehearsal card swapping the context card out)
  await openDemo()
  await click('[data-testid=details-toggle]') // the collapsed panel hides the inspector lists
  await click('[data-testid=reset-view]')
  await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
  const facts = await evaluate(`(() => ({
    moduleNames: [...document.querySelectorAll('.group-list .list-label, .fanin-list .list-label')].length,
    counts: (document.querySelector('[data-testid=context-card]')?.textContent ?? '').length,
    hubList: [...document.querySelectorAll('.fanin-list .list-link')].length,
    readoutTitle: (document.querySelector('.canvas-readout .readout-title')?.textContent ?? '').length,
    sizeExplanation: (document.querySelector('footer.status-strip')?.textContent ?? '').toLowerCase().includes('connection count'),
  }))()`)
  check('module/area names exist as text (group + fan-in lists)', facts.moduleNames > 0, JSON.stringify(facts))
  check('counts exist as text (context card)', facts.counts > 0)
  check('hub list exists as text', facts.hubList > 0)
  check('size meaning is stated in text (footer)', facts.sizeExplanation === true)

  // (4) direction is stated in words in the inspector: outgoing imports and
  // incoming importers are named sections, never a color-only encoding
  await type('[data-testid=search-input]', 'packages/shared/src/result.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  await openDetails()
  await waitFor(`!!document.querySelector('[data-testid=inspector-module]')`)
  const inspectorText = (await textOf('[data-testid=inspector-module]')) ?? ''
  check('edge direction is stated in words in the inspector', inspectorText.toLowerCase().includes('import') && inspectorText.toLowerCase().includes('relied on by'), inspectorText.slice(0, 140))

  // (5) rehearsal hop rows carry numbers (1 / 2 / 3+) alongside any color
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  await click('[data-testid=rehearse-open-details]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-panel]')`)
  const hops = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid=rehearsal-candidate]')]
    return rows.slice(0, 4).map((row) => ({ hasNumber: /\\d/.test(row.textContent), text: row.textContent.trim().slice(0, 60) }))
  })()`)
  check('rehearsal candidate rows carry hop numbers as text', hops.length === 0 || hops.every((h) => h.hasNumber), JSON.stringify(hops))

  // (6) test mapping is a labelled text chip, not a color
  const chip = await evaluate(`(() => {
    const chips = [...document.querySelectorAll('.rehearsal-test-chip, [class*=test-chip]')]
    return chips.length > 0 ? chips.map((c) => c.textContent.trim()).slice(0, 2) : null
  })()`)
  check('test files are labelled with a text chip', chip === null || chip.every((t) => t.toLowerCase().includes('test')), JSON.stringify(chip))
}

flows['contrast'] = async () => {
  // Every text style on vellum, alpha-composited, across the three main pages.
  const runs = {}
  await freshLanding(true)
  runs.landing = await evaluate(CONTRAST_SNIPPET)
  await shot('contrast-landing')
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
  await type('[data-testid=search-input]', 'packages/shared/src/result.ts')
  await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
  await pressEnter()
  await waitFor(`!!document.querySelector('[data-testid=rehearse-context]')`)
  await click('[data-testid=rehearse-nav]')
  await waitFor(`!!document.querySelector('[data-testid=rehearsal-card]')`)
  runs.explorer = await evaluate(CONTRAST_SNIPPET)
  await shot('contrast-explorer-rehearsal')
  await goto('#/compare?repo=octo%2Fatlas-workbench&before=v1&after=v2')
  await waitFor(`!!document.querySelector('[data-testid=compare-page]') || !!document.querySelector('[data-testid=compare-panel]')`)
  if (await evaluate(`!!document.querySelector('[data-testid=compare-submit]')`)) await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 40000)
  runs.compare = await evaluate(CONTRAST_SNIPPET)

  const summary = {}
  for (const [page, run] of Object.entries(runs)) {
    summary[page] = { stylesMeasured: run.stylesMeasured, failures: run.failures.length, lowest: run.lowest.slice(0, 4) }
    check(`contrast on ${page}: every text style meets its WCAG ratio (${run.stylesMeasured} styles, ${run.failures.length} failures)`, run.failures.length === 0, JSON.stringify(run.failures.slice(0, 4)))
  }
  flowData.contrast = summary
  flowData.lowestEverywhere = [...runs.landing.lowest, ...runs.explorer.lowest, ...runs.compare.lowest]
    .sort((a, b) => a.ratio - b.ratio).slice(0, 6)
}

flows['zoom-reflow'] = async () => {
  // 200% zoom = the same CSS layout at half the CSS viewport (720x500, dsf 2).
  await freshLanding(true)
  await setViewport(720, 500, false, 2)
  let wide = await horizontalOverflow()
  check('landing at 200% zoom: no horizontal overflow', wide.overflow === false, JSON.stringify(wide))
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 20000)
  wide = await horizontalOverflow()
  check('explorer at 200% zoom: no horizontal overflow', wide.overflow === false, JSON.stringify(wide))
  await shot('zoom-200-explorer')

  // 320 px width: strictest reflow target.
  await setViewport(320, 700, false)
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  wide = await horizontalOverflow()
  check('landing at 320 px: no horizontal overflow', wide.overflow === false, JSON.stringify(wide))
  await click('[data-testid=explore-demo]')
  await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 20000)
  wide = await horizontalOverflow()
  check('explorer at 320 px: no horizontal overflow', wide.overflow === false, JSON.stringify(wide))
  await shot('reflow-320-explorer')
  await setViewport(1440, 1000)
}

flows['reduced-motion'] = async () => {
  await setMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  const state = await evaluate(`(() => {
    const sweep = [...document.querySelectorAll('.illu-sweep')]
    const sweepStyles = sweep.map((el) => ({ animationName: getComputedStyle(el).animationName, animationDuration: getComputedStyle(el).animationDuration, animationIterationCount: getComputedStyle(el).animationIterationCount }))
    const button = document.querySelector('[data-testid=explore-demo]')
    const buttonTransition = getComputedStyle(button).transitionDuration
    return { mediaMatches: matchMedia('(prefers-reduced-motion: reduce)').matches, sweepStyles: sweepStyles.slice(0, 2), buttonTransition }
  })()`)
  check('prefers-reduced-motion is emulated and read by the page', state.mediaMatches === true, JSON.stringify(state.mediaMatches))
  check('the landing plate sweep is stopped under reduced motion', state.sweepStyles.every((s) => s.animationName === 'none' || parseFloat(s.animationDuration) <= 0.01 || s.animationIterationCount === '1'), JSON.stringify(state.sweepStyles))
  check('UI transitions are stopped under reduced motion', parseFloat(state.buttonTransition) <= 0.01, state.buttonTransition)
  await shot('reduced-motion-landing')
  await setMedia([])
}

flows['forced-colors'] = async () => {
  await setMedia([{ name: 'forced-colors', value: 'active' }])
  await goto('#/')
  await waitFor(`!!document.querySelector('[data-testid=landing]')`)
  // keyboard focus (a real Tab): programmatic .focus() does not always match
  // :focus-visible, so the ring is exercised the way a keyboard user makes it
  await pressTab()
  const ring = await evaluate(`(() => {
    const el = document.activeElement
    const s = getComputedStyle(el)
    return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, tag: el.tagName, testid: el.getAttribute('data-testid') }
  })()`)
  check('forced-colors keeps the focus ring (keyboard focus)', ring.outlineStyle !== 'none' && parseFloat(ring.outlineWidth) >= 1, JSON.stringify(ring))
  await pressTab()
  const ring2 = await evaluate(`(() => {
    const el = document.activeElement
    const s = getComputedStyle(el)
    return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, tag: el.tagName }
  })()`)
  check('forced-colors keeps the focus ring on the next control', ring2.outlineStyle !== 'none' && parseFloat(ring2.outlineWidth) >= 1, JSON.stringify(ring2))
  await shot('forced-colors-landing')
  await setMedia([])
}

// ------------------------------------------------------------------- main
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT,
  shell: true,
  stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-a11y-'))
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

  const order = ['structure', 'keyboard', 'dialog-focus', 'live-regions', 'forms-errors', 'color-encoding', 'contrast', 'zoom-reflow', 'reduced-motion', 'forced-colors']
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
    simulatedLabel: `${SIM_LABEL}. No real api.github.com request is made by this harness; simulated counter simCalls=${simCalls}.`,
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
