#!/usr/bin/env node
/**
 * ONE bounded REAL comparison for the M6 evidence table.
 *
 *   node scripts/real-compare.mjs
 *
 * Drives the real Compare UI (headless Edge over CDP) against live
 * api.github.com, read-only, unauthenticated. Refuses to start if GitHub
 * reports fewer than 25 requests remaining, and records the exact number of
 * real API calls it made. Never uses demo data and never fakes a result.
 *
 * Chosen pair: lukeed/clsx v2.0.0 (before) -> v2.1.1 (after). Both refs are
 * pinned to their full 40-hex commit SHA by the product itself.
 */

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm6')
const PORT_OFFSET = process.pid % 300
const CDP_PORT = 9700 + PORT_OFFSET
const DEV_PORT = 6100 + PORT_OFFSET
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER = process.env.E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const REPO = 'lukeed/clsx'
const BEFORE_REF = 'v2.0.0'
const AFTER_REF = 'v2.1.1'
const REAL_CALL_BUDGET = 20

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let cdp = null
let realCalls = 0

async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error('page eval failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text))
  return result.result.value
}

async function waitFor(expression, timeout = 60000, interval = 250) {
  const start = Date.now()
  for (;;) {
    const value = await evaluate(expression)
    if (value) return value
    if (Date.now() - start > timeout) throw new Error(`timeout waiting for: ${expression}`)
    await sleep(interval)
  }
}

async function connectCdp() {
  let targets = null
  for (let i = 0; i < 200; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)
      if (response.ok) { targets = await response.json(); break }
    } catch { /* not up */ }
    await sleep(150)
  }
  if (!targets) throw new Error('could not reach CDP')
  const page = targets.find((target) => target.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('websocket failed')) })
  let nextId = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result)
    } else if (message.method === 'Network.requestWillBeSent') {
      const request = message.params?.request
      if (request?.url?.includes('api.github.com') && request.method !== 'OPTIONS') realCalls += 1
    }
  }
  return {
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    }),
    close: () => ws.close(),
  }
}

async function click(selector) {
  const center = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  if (!center) throw new Error('missing element: ' + selector)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: center.x, y: center.y, button: 'left', clickCount: 1 })
  }
  await sleep(200)
}

const quota = await fetch('https://api.github.com/rate_limit', {
  headers: { accept: 'application/vnd.github+json' },
}).then((response) => response.json()).catch(() => null)
const remaining = quota?.resources?.core?.remaining ?? null
if (remaining !== null && remaining < 25) {
  console.error(`REFUSING TO START: GitHub reports ${remaining} core requests remaining; this run needs up to ${REAL_CALL_BUDGET + 2}.`)
  process.exit(3)
}
console.log(`quota before run: ${remaining ?? 'unknown'} / 60 unauthenticated`)

const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'pipe' })
const profile = mkdtempSync(join(tmpdir(), 'changescope-real-compare-'))
const browser = spawn(BROWSER, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1440,1000',
  'about:blank',
], { stdio: 'ignore' })

let exitCode = 0
try {
  let up = false
  for (let i = 0; i < 160; i += 1) {
    try { const response = await fetch(DEV_URL); if (response.ok) { up = true; break } } catch { /* not up */ }
    await sleep(250)
  }
  if (!up) throw new Error('dev server did not start')

  cdp = await connectCdp()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

  const query = new URLSearchParams({ repo: REPO, before: BEFORE_REF, after: AFTER_REF }).toString()
  await cdp.send('Page.navigate', { url: `${DEV_URL}?real=${Date.now()}#/compare?${query}` })
  await waitFor(`!!document.querySelector('[data-testid=compare-page]')`)
  await waitFor(`!!document.querySelector('[data-testid=compare-cache-prompt]')`)
  const callsBeforeRun = realCalls
  await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`, 180000, 400)
  await waitFor(`!!document.querySelector('[data-testid=compare-sha-after]')`, 30000, 200)
  const callsForComparison = realCalls - callsBeforeRun

  const evidence = await evaluate(`(async () => {
    const mod = await import('/src/graph/compare.ts')
    const comparison = window.__changescope?.comparison
    if (!comparison) return null
    const counts = mod.compareCounts(comparison.diff)
    return {
      counts,
      lines: mod.compareSummaryLines(counts),
      beforeSha: comparison.beforeSha,
      afterSha: comparison.afterSha,
      meta: comparison.meta,
      guardrails: comparison.guardrails.map((g) => ({
        ruleId: g.ruleId,
        status: g.status,
        evidenceCount: g.evidence.length,
        informational: g.informational === true,
        notes: g.notes,
      })),
      addedEdges: comparison.diff.edges.added.map((e) => e.source + ' -> ' + e.target + ' (' + e.relationType + ')'),
      removedEdges: comparison.diff.edges.removed.map((e) => e.source + ' -> ' + e.target + ' (' + e.relationType + ')'),
      addedNodes: comparison.diff.nodes.added.map((n) => n.id),
      removedNodes: comparison.diff.nodes.removed.map((n) => n.id),
      modifiedNodes: comparison.diff.nodes.modified.map((m) => m.id),
      coverage: {
        before: comparison.beforeGraph.coverage,
        after: comparison.beforeGraph ? window.__changescope.graph.coverage : null,
      },
      notes: comparison.meta.notes,
      contentComparison: comparison.diff.nodes.contentComparison,
    }
  })()`)
  if (!evidence) throw new Error('comparison not exposed by the page')

  const shaDom = await evaluate(`({
    before: document.querySelector('[data-testid=compare-sha-before]')?.textContent?.trim(),
    after: document.querySelector('[data-testid=compare-sha-after]')?.textContent?.trim(),
  })`)
  if (!/^[0-9a-f]{40}$/.test(shaDom.before ?? '') || !/^[0-9a-f]{40}$/.test(shaDom.after ?? '')) {
    throw new Error('UI did not display both full SHAs')
  }

  // Repeat the same pair from the explorer dialog: must make zero API calls.
  const callsBeforeRepeat = realCalls
  await click('[data-testid=compare-open]')
  await waitFor(`!!document.querySelector('[data-testid=compare-dialog] [data-testid=compare-form]')`)
  await evaluate(`(() => {
    const set = (selector, value) => {
      const el = document.querySelector(selector)
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    set('[data-testid=compare-before-input]', ${JSON.stringify(BEFORE_REF)})
    set('[data-testid=compare-after-input]', ${JSON.stringify(AFTER_REF)})
  })()`)
  await click('[data-testid=compare-submit]')
  await waitFor(`!!document.querySelector('[data-testid=compare-panel]')`)
  const callsForRepeat = realCalls - callsBeforeRepeat

  const png = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 })
  const buffer = Buffer.from(png.data, 'base64')
  writeFileSync(join(SHOTS, 'real-compare-clsx.jpg'), buffer)

  const record = {
    generatedAt: new Date().toISOString(),
    real: true,
    simulated: false,
    repository: REPO,
    requested: { before: BEFORE_REF, after: AFTER_REF },
    resolved: { before: evidence.beforeSha, after: evidence.afterSha, shownInUi: shaDom },
    realApiCalls: {
      comparison: callsForComparison,
      repeatFromCache: callsForRepeat,
      totalThisRun: realCalls,
      budget: REAL_CALL_BUDGET,
    },
    quotaBefore: remaining,
    diffCounts: evidence.counts,
    summaryLines: evidence.lines,
    contentComparison: evidence.contentComparison,
    addedNodes: evidence.addedNodes,
    removedNodes: evidence.removedNodes,
    modifiedNodes: evidence.modifiedNodes,
    addedEdges: evidence.addedEdges,
    removedEdges: evidence.removedEdges,
    guardrails: evidence.guardrails,
    notes: evidence.notes,
    selection: evidence.meta.facts,
    runCounts: evidence.meta.counts,
    coverage: {
      before: {
        supportedFiles: evidence.coverage.before.supportedFiles,
        repositoryCodeFiles: evidence.coverage.before.stats?.repositoryCodeFiles ?? null,
        unresolved: evidence.coverage.before.stats?.unresolved ?? null,
      },
      after: {
        supportedFiles: evidence.coverage.after.supportedFiles,
        repositoryCodeFiles: evidence.coverage.after.stats?.repositoryCodeFiles ?? null,
        unresolved: evidence.coverage.after.stats?.unresolved ?? null,
      },
    },
    screenshot: 'docs/screenshots/m6/real-compare-clsx.jpg',
    howToReproduce: [
      `open the app, choose Compare revisions`,
      `repository ${REPO}, before ${BEFORE_REF}, after ${AFTER_REF}`,
      'or open #/compare?repo=lukeed%2Fclsx&before=v2.0.0&after=v2.1.1',
      'the first run spends real GitHub calls; repeating it reads the cached pinned snapshots (zero calls)',
    ],
  }
  writeFileSync(join(SHOTS, 'real-comparison.json'), JSON.stringify(record, null, 2))
  console.log(JSON.stringify({ counts: record.diffCounts, calls: record.realApiCalls, guardrails: record.guardrails.map((g) => `${g.ruleId}:${g.status}`) }, null, 2))
  console.log(`screenshot: ${record.screenshot} (${buffer.length} bytes)`)

  if (callsForComparison > REAL_CALL_BUDGET) {
    console.error(`FAIL: real comparison used ${callsForComparison} API calls (budget ${REAL_CALL_BUDGET})`)
    exitCode = 1
  }
  if (callsForRepeat !== 0) {
    console.error(`FAIL: repeat comparison used ${callsForRepeat} API calls instead of 0`)
    exitCode = 1
  }
} catch (error) {
  console.error('REAL COMPARISON FAILED:', error)
  exitCode = 2
} finally {
  try { cdp?.close() } catch { /* closing */ }
  try { browser.kill() } catch { /* dead */ }
  try { devServer.kill() } catch { /* dead */ }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(devServer.pid)], { shell: true, stdio: 'ignore' })
    if (browser.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { shell: true, stdio: 'ignore' })
  }
  await sleep(500)
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* best effort */ }
}
process.exit(exitCode)
