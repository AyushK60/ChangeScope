#!/usr/bin/env node
import { summarizeFlows } from './flow-summary.mjs'
/**
 * M4 repeatable browser E2E — real DOM interaction over CDP, Node built-ins
 * only (no Playwright, no new npm dependencies), headless Edge or Chrome on
 * port 9333 driving the real Vite dev server.
 *
 *   node scripts/e2e-m4.mjs [--skip-real]
 *
 * Flows (each prints PASS/FAIL and the script exits non-zero on any FAIL):
 *   - real cold ingest of lukeed/clsx (JS), pallets/itsdangerous (Python),
 *     unjs/defu (TypeScript, 7 code files): chip, counts, coverage panel,
 *     node details, edge evidence, search, group drill, zero console errors,
 *     no horizontal overflow at 1440 and 390 wide;
 *   - negative flows (quota-free except one 404): invalid text, non-GitHub
 *     URL, nonexistent repo (simulated with --skip-real), simulated rate limit, simulated
 *     network failure, simulated truncated tree (CDP Fetch interception);
 *   - demo flow: synthetic labelled in chip + watermark + coverage panel,
 *     then a real session replaces it completely.
 *
 * Screenshots + docs/screenshots/m4/e2e-results.json. Nothing is mocked in
 * the real ingest flows; if GitHub quota runs out mid-run the affected flow
 * reports PARTIAL honestly (never faked).
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'docs', 'screenshots', 'm4')
const CDP_PORT = 9333
const DEV_PORT = 5176
const DEV_URL = `http://localhost:${DEV_PORT}/`
const BROWSER =
  process.env.E2E_BROWSER ??
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const SKIP_REAL = process.argv.includes('--skip-real')
const SKIP_DEMO = process.argv.includes('--skip-demo')
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7)

const REPOS = [
  { url: 'lukeed/clsx', language: 'JavaScript/TypeScript', searchModule: 'index' },
  { url: 'pallets/itsdangerous', language: 'Python', searchModule: 'signer' },
  { url: 'unjs/defu', language: 'TypeScript (7 code files)', searchModule: 'defu' },
]

const SELECTED = ONLY ? REPOS.filter((repo) => repo.url === ONLY) : REPOS
if (SELECTED.length === 0) { console.error(`no repo matches --only=${ONLY}`); process.exit(2) }
mkdirSync(SHOTS, { recursive: true })
const results = []
const consoleErrors = []
let flowData = {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- CDP client
async function connectCdp() {
  let targets = null
  for (let i = 0; i < 100; i += 1) {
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

const networkLogs = []
function attachConsoleCapture() {
  consoleListener = cdp.on((message) => {
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'unknown'))
    } else if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
      consoleErrors.push('console.error: ' + (params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '))
    } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
      // Browser network-failure logs are expected precisely when a flow
      // simulates/induces a failing request; tracked separately from app errors.
      networkLogs.push(params.entry.text)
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
  // Cache-buster: a same-URL + hash-only navigate would NOT reload the page,
  // leaking error state from the previous flow into the next one.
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
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
  await sleep(100)
  const center = await centerOf(selector)
  if (!center) throw new Error('element not found or not visible: ' + selector)
  await clickAt(center.x, center.y)
}

async function pressEnter() {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', {
      type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
    })
  }
  await sleep(200)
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

async function coverageRows() {
  return evaluate(`[...document.querySelectorAll('.coverage-row')].map((row) => ({
    label: row.querySelector('dt')?.textContent ?? '',
    value: row.querySelector('dd')?.textContent ?? '',
    recorded: row.getAttribute('data-recorded') === 'yes',
  }))`)
}

async function landingErrorText() {
  return evaluate(`(() => {
    const el = document.querySelector('[data-testid=landing-error]')
    return el ? el.textContent : null
  })()`)
}

async function startInterception() {
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api.github.com*', requestStage: 'Request' }] })
}

const CORS_PREFLIGHT = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-methods', value: 'GET, OPTIONS' },
  { name: 'access-control-allow-headers', value: 'accept, authorization, x-github-api-version, content-type' },
  { name: 'content-type', value: 'text/plain' },
]

async function fulfillJson(params, status, headers, bodyObject) {
  // The page's fetch sends custom headers (X-GitHub-Api-Version), so a CORS
  // preflight OPTIONS arrives first — answer it correctly or the browser
  // turns the real response into a TypeError before our status is seen.
  if (params.request.method === 'OPTIONS') {
    await cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 204,
      responseHeaders: CORS_PREFLIGHT,
      body: '',
    })
    return
  }
  await cdp.send('Fetch.fulfillRequest', {
    requestId: params.requestId,
    responseCode: status,
    responseHeaders: [
      { name: 'content-type', value: 'application/json' },
      { name: 'access-control-allow-origin', value: '*' },
      // Without expose-headers the page's response.headers.get() cannot see
      // the x-ratelimit-* values the app reads — real GitHub sends these too.
      { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' },
      ...headers,
    ],
    body: Buffer.from(JSON.stringify(bodyObject)).toString('base64'),
  })
}

async function stopInterception() {
  if (SKIP_REAL) return
  try { await cdp.send('Fetch.disable') } catch { /* already disabled */ }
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
  const entry = { name, status, data: { chip: flowData.chip, counts: flowData.counts, languages: flowData.languages, coverage: flowData.coverage, truncation: flowData.truncation, focusedModule: flowData.focusedModule, hubModule: flowData.hubModule, drilledGroup: flowData.drilledGroup, evidenceSample: flowData.evidenceSample }, checks: flowData.checks, consoleErrors: [...consoleErrors], networkLogs: [...networkLogs], shots, durationMs: Date.now() - started }
  if (error) entry.error = error
  results.push(entry)
  console.log(`${status === 'PASS' ? 'PASS' : 'FAIL'}  ${name}${error ? ' — ' + error : ''}`)
  return entry
}

// ------------------------------------------------------------ process setup
const devServer = spawn('npm', ['run', 'dev', '--', '--port', String(DEV_PORT), '--strictPort'], {
  cwd: ROOT, shell: true, stdio: 'pipe',
})
const profile = mkdtempSync(join(tmpdir(), 'changescope-e2e-'))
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
  // Wait for the dev server.
  let devUp = false
  for (let i = 0; i < 120; i += 1) {
    try { const response = await fetch(DEV_URL); if (response.ok) { devUp = true; break } } catch { /* not up */ }
    await sleep(250)
  }
  if (!devUp) throw new Error(`dev server did not start on port ${DEV_PORT}`)
  console.log(`dev server: ${DEV_URL}`)

  cdp = await connectCdp()
  attachConsoleCapture()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')

  // Paused-request plumbing for the simulated-failure flows.
  // Intercept throughout offline runs, including gaps between fixtures.
  let respondToPaused = null
  cdp.on(async (message) => {
    if (message.method !== 'Fetch.requestPaused') return
    if (respondToPaused) await respondToPaused(message.params)
    else if (SKIP_REAL) await cdp.send('Fetch.failRequest', { requestId: message.params.requestId, errorReason: 'BlockedByClient' })
    else await cdp.send('Fetch.continueRequest', { requestId: message.params.requestId }).catch(() => undefined)
  })
  if (SKIP_REAL) await startInterception()

  const freshLanding = async (clearStorage = false) => {
    await goto('#/')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    if (clearStorage) {
      await evaluate('localStorage.clear()')
      await goto('#/')
      await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    }
  }

  const assertNoSession = async () => {
    check('no explorer graph rendered', (await evaluate(`!!document.querySelector('[data-testid=graph-hero]')`)) === false)
    check('no synthetic watermark anywhere', (await evaluate(`document.body.textContent.includes('SYNTHETIC FIXTURE — NOT A REAL REPOSITORY')`)) === false)
    check('landing stays usable', (await evaluate(`(() => { const b = document.querySelector('[data-testid=landing-url-submit]'); return !!b && !b.disabled })()`)) === true)
    check('no stale provenance chip', (await evaluate(`!!document.querySelector('[data-testid=loaded-chip]')`)) === false)
  }

  const errorCardShows = async (needle) => {
    const text = await waitFor(`(() => { const el = document.querySelector('[data-testid=landing-error]'); return el ? el.textContent : null })()`)
    check(`error card mentions "${needle}"`, text.includes(needle), `got: ${text.slice(0, 140)}`)
  }

  // ------------------------------------------------ real cold ingest flows
  for (const repo of SELECTED) {
    if (SKIP_REAL) {
      results.push({name: 'real cold ingest — '+repo.url, status: 'SKIP', checks: []})
      console.log(`SKIP   real cold ingest — ${repo.url} (--skip-real)`)
      continue
    }
    await flow(`real cold ingest — ${repo.url} (${repo.language})`, async (snap) => {
      await freshLanding(true)
      await type('[data-testid=landing-url-input]', repo.url)
      await click('[data-testid=landing-url-submit]')
      // Honest partial: if GitHub quota is exhausted mid-run, say so.
      await sleep(1500)
      const earlyError = await landingErrorText()
      if (earlyError && /rate limit/i.test(earlyError)) {
        const hasRecent = await evaluate(`!!document.querySelector('[data-testid=landing-recents]')`)
        if (hasRecent) {
          flowData.partial = 'GitHub unauthenticated quota exhausted — figures below come from the cached snapshot, NOT a cold ingest'
          flowData.checks.push({ label: 'PARTIAL fallback: quota exhausted, opening the cached snapshot instead of faking a cold ingest', ok: true })
          await click('[data-testid=landing-recents] .landing-recent')
        } else {
          flowData.partial = 'GitHub unauthenticated quota exhausted; no cached snapshot in this fresh browser profile'
          return
        }
      }
      await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`, 45000)
      const chip = await textOf('[data-testid=loaded-chip]')
      flowData.chip = chip
      check('provenance chip shows owner/repo @ short sha', /@ [0-9a-f]{10}$/i.test(chip.trim()), chip)
      check('chip never claims synthetic', !chip.toLowerCase().includes('synthetic'))

      const watermark = await evaluate(`document.querySelector('[data-testid=synthetic-watermark]')?.textContent ?? ''`)
      check('watermark is the real GITHUB plate', watermark.includes('GITHUB ·') && watermark.includes('PARSE-ONLY'), watermark)

      const summary = await textOf('[data-testid=context-card]')
      const counts = summary.match(/(\d+) parts? (?:of the application )?· (\d+) connections? · (\d+) areas?/)
      check('context card shows modules/connections/areas', counts !== null, summary.slice(0, 120))
      if (counts) {
        flowData.counts = { modules: Number(counts[1]), connections: Number(counts[2]), areas: Number(counts[3]) }
        check('modules > 0', flowData.counts.modules > 0)
      }
      // Coverage panel via the details header toggle.
      await click('[data-testid=details-toggle]')
      await click('[data-testid=coverage-toggle]')
      await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
      const pinned = await textOf('[data-testid=coverage-pinned]')
      check('coverage panel pins the full 40-hex SHA', /[0-9a-f]{40}/i.test(pinned), pinned.slice(0, 120))
      flowData.languages = await evaluate(`[...document.querySelectorAll('.meta-list div')].find((d) => d.querySelector('dt')?.textContent === 'languages')?.querySelector('dd')?.textContent ?? null`)
      const rows = await coverageRows()
      flowData.coverage = rows
      const analyzed = rows.find((row) => row.label === 'Files analyzed')
      check('coverage "Files analyzed" recorded', analyzed !== undefined && analyzed.recorded && Number(analyzed.value) > 0, JSON.stringify(analyzed))
      const perLanguage = rows.find((row) => row.label === 'Files analyzed per language')
      check('coverage shows per-language counts', perLanguage !== undefined && perLanguage.recorded && /: \d+/.test(perLanguage.value), JSON.stringify(perLanguage))
      const importsRow = rows.find((row) => row.label === 'Import statements analyzed')
      check('coverage shows import statements analyzed', importsRow !== undefined && Number(importsRow.value) >= 0, JSON.stringify(importsRow))
      flowData.truncation = await textOf('[data-testid=coverage-truncation]')
      flowData.checks.push({ label: 'coverage truncation sentence (null = not truncated)', ok: true, detail: flowData.truncation })
      await snap(`coverage-${repo.url.replace('/', '-')}`)

      // Zero console errors so far.
      check('zero console errors during ingest + coverage', consoleErrors.length === 0, consoleErrors.join(' | '))

      // Search a real module name and open its details (Enter picks the
      // first hit — real typing, real keyboard event, real navigation).
      await type('[data-testid=search-input]', repo.searchModule)
      await waitFor(`(() => { const r = document.querySelector('[data-testid=search-results]'); return r && r.querySelectorAll('.search-hit').length > 0 })()`)
      await pressEnter()
      await waitFor(`!!document.querySelector('[data-testid=inspector-module]')`)
      flowData.focusedModule = await textOf('.module-title')

      // Open one edge's evidence: importing file, real line, origin.
      // A searched module may legitimately have no edges, so open the top
      // fan-in hub from the overview (guaranteed direct dependents).
      await click('[data-testid=reset-view]')
      await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
      await click('.fanin-list .list-link')
      await waitFor(`!!document.querySelector('[data-testid=inspector-module]')`)
      flowData.hubModule = await textOf('.module-title')
      const evidenceCount = await evaluate(`document.querySelectorAll('[data-testid=edge-evidence]').length`)
      check('focus view offers edge evidence', evidenceCount > 0, `found ${evidenceCount}`)
      if (evidenceCount > 0) {
        await click('[data-testid=edge-evidence] summary')
        await waitFor(`!!document.querySelector('[data-testid=edge-evidence-item]')`)
        const evidenceText = await evaluate(`document.querySelector('[data-testid=edge-evidence-item]')?.textContent ?? ''`)
        check('evidence names an importing file', /\/|\.([jt]sx?|py)/.test(evidenceText), evidenceText.slice(0, 160))
        check('evidence carries a real line number (@L)', /@L\d+/.test(evidenceText), evidenceText.slice(0, 160))
        check('evidence carries the parser origin', /(js-ts-importer|py-importer)@/.test(evidenceText), evidenceText.slice(0, 160))
        flowData.evidenceSample = evidenceText.slice(0, 300)
        await snap(`edge-evidence-${repo.url.replace('/', '-')}`)
      }

      // Drill into a group from the overview list.
      await click('[data-testid=reset-view]')
      await waitFor(`!!document.querySelector('[data-testid=inspector-overview]')`)
      await click('.group-list .list-link')
      await waitFor(`!!document.querySelector('[data-testid=inspector-group]')`)
      flowData.drilledGroup = await evaluate(`document.querySelector('[data-testid=inspector-group] h2')?.textContent ?? ''`)
      check('group drill-down reached the group view', flowData.drilledGroup.trim().length > 0, flowData.drilledGroup)
      check('zero console errors across details/search/evidence/drill', consoleErrors.length === 0, consoleErrors.join(' | '))

      // No horizontal overflow at 1440 and 390.
      const wide = await horizontalOverflow()
      check('no horizontal overflow at 1440', wide.overflow === false, JSON.stringify(wide))
      await snap(`overview-${repo.url.replace('/', '-')}-1440`)
      await setViewport(390, 844, true)
      const narrow = await horizontalOverflow()
      check('no horizontal overflow at 390', narrow.overflow === false, JSON.stringify(narrow))
      await snap(`overview-${repo.url.replace('/', '-')}-390`)
      await setViewport(1440, 1000)
    })
  }

  // ------------------------------------------------------- negative flows
  await flow('negative — invalid URL text (no network)', async (snap) => {
    await freshLanding()
    await type('[data-testid=landing-url-input]', 'definitely not a repository url!!')
    await click('[data-testid=landing-url-submit]')
    await errorCardShows('Not a public GitHub URL')
    await assertNoSession()
    await snap('error-invalid-url')
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  await flow('negative — non-GitHub URL (no network)', async (snap) => {
    await freshLanding()
    await type('[data-testid=landing-url-input]', 'https://gitlab.com/some/repo')
    await click('[data-testid=landing-url-submit]')
    await errorCardShows('Not a public GitHub URL')
    await assertNoSession()
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  await flow(SKIP_REAL ? 'negative — simulated repository 404' : 'negative — nonexistent owner/repo (1 real API call)', async () => {
    await freshLanding()
    if (SKIP_REAL) respondToPaused = params => fulfillJson(params, 404, [], { message: 'Not Found' })
    await type('[data-testid=landing-url-input]', 'octo/definitely-not-a-real-repo-e2e')
    await click('[data-testid=landing-url-submit]')
    await errorCardShows('Repository not found')
    respondToPaused = null
    await assertNoSession()
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  await flow('negative — simulated rate limit (CDP Fetch: 403 + remaining 0)', async (snap) => {
    await freshLanding()
    respondToPaused = async (params) => {
      await fulfillJson(params, 403, [
        { name: 'x-ratelimit-remaining', value: '0' },
        { name: 'x-ratelimit-reset', value: String(Math.floor(Date.now() / 1000) + 600) },
      ], { message: 'API rate limit exceeded' })
    }
    await startInterception()
    try {
      await type('[data-testid=landing-url-input]', 'octo/anything')
      await click('[data-testid=landing-url-submit]')
      await errorCardShows('GitHub rate limit reached')
      await assertNoSession()
      await snap('error-rate-limit-simulated')
    } finally {
      await stopInterception()
      respondToPaused = null
    }
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  await flow('negative — simulated network failure (CDP Fetch: request failed)', async (snap) => {
    await freshLanding()
    respondToPaused = async (params) => {
      await cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' })
    }
    await startInterception()
    try {
      await type('[data-testid=landing-url-input]', 'octo/anything')
      await click('[data-testid=landing-url-submit]')
      await errorCardShows('Analysis failed')
      await assertNoSession()
      await snap('error-network-failure-simulated')
    } finally {
      await stopInterception()
      respondToPaused = null
    }
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  await flow('negative — simulated truncated tree (CDP Fetch: truncated:true)', async (snap) => {
    await freshLanding()
    respondToPaused = async (params) => {
      const url = params.request.url
      let body = null
      if (url.endsWith('/repos/octo/anything')) {
        body = { full_name: 'octo/anything', default_branch: 'main', description: null, stargazers_count: 1 }
      } else if (url.includes('/commits/')) {
        body = { sha: 'a'.repeat(40), commit: { author: { date: '2026-06-01T00:00:00Z' } } }
      } else if (url.includes('/git/trees/')) {
        body = { truncated: true, tree: [{ path: 'src/index.js', type: 'blob', sha: 'b1', size: 10 }] }
      }
      if (body) await fulfillJson(params, 200, [], body)
      else await cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' })
    }
    await startInterception()
    try {
      await type('[data-testid=landing-url-input]', 'octo/anything')
      await click('[data-testid=landing-url-submit]')
      await errorCardShows('Repository too large')
      await assertNoSession()
      await snap('error-truncated-tree-simulated')
    } finally {
      await stopInterception()
      respondToPaused = null
    }
    check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | '))
  })

  // ------------------------------------------------------------ demo flow
  if (SKIP_DEMO) {
    results.push({name: 'demo flow', status: 'SKIP', checks: []})
    console.log('SKIP   demo flow (--skip-demo)')
  } else
  await flow('demo flow — synthetic labels everywhere, then real session replaces it', async (snap) => {
    await freshLanding()
    // Recents are read when the session starts. Seed before opening the demo
    // so the cached replacement is exercised in the same running session.
    let hasRecent = await evaluate(`!!document.querySelector('[data-testid="landing-recent-lukeed/clsx"]')`)
    if (!hasRecent) {
      // M5-era quota-safe fallback: no cached snapshot in this fresh profile
      // (--skip-real skipped the cold ingests), so seed one from the committed
      // M5 capture (a real cold ingest of lukeed/clsx; SHA recorded in the
      // seed). The assertions below are unchanged — a real session must still
      // fully replace the demo, with zero synthetic wording left.
      try {
        const { readFileSync } = await import('node:fs')
        const seedPath = join(ROOT, 'docs', 'screenshots', 'm5', 'seed-clsx.json')
        const seed = JSON.parse(readFileSync(seedPath, 'utf8'))
        const identity = seed.graph.repository.identity
        const revision = seed.graph.repository.revision
        const key = `changescope:graph:v1:github:${identity}@${revision}`
        const payload = JSON.stringify({ key, savedAt: seed.savedAt, source: 'github', identity, revision, graph: seed.graph, notes: seed.notes })
        const indexEntry = JSON.stringify({ key, source: 'github', identity, revision, savedAt: seed.savedAt, nodeCount: seed.graph.nodes.length, edgeCount: seed.graph.edges.length })
        await evaluate(`(() => {
          localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(payload)})
          const raw = localStorage.getItem('changescope:index:v1')
          const next = [${indexEntry}, ...(raw ? JSON.parse(raw) : []).filter((entry) => entry.key !== ${JSON.stringify(key)})]
          localStorage.setItem('changescope:index:v1', JSON.stringify(next))
        })()`)
        flowData.demoReplacement = 'seeded snapshot from docs/screenshots/m5/seed-clsx.json (captured from a real cold ingest; zero API calls)'
        await freshLanding()
        hasRecent = await evaluate(`!!document.querySelector('[data-testid="landing-recent-lukeed/clsx"]')`)
      } catch (seedError) {
        flowData.demoReplacement = 'seed unavailable: ' + String(seedError.message ?? seedError)
      }
    }
    await click('[data-testid=explore-demo]')
    await waitFor(`!!document.querySelector('[data-testid=loaded-chip]')`)
    const chip = await textOf('[data-testid=loaded-chip]')
    check('demo chip says SYNTHETIC DEMO', chip.includes('SYNTHETIC DEMO'), chip)
    const watermark = await textOf('[data-testid=synthetic-watermark]')
    check('demo watermark says SYNTHETIC FIXTURE', watermark.includes('SYNTHETIC FIXTURE'), watermark)
    await click('[data-testid=details-toggle]')
    await click('[data-testid=coverage-toggle]')
    await waitFor(`!!document.querySelector('[data-testid=coverage-panel]')`)
    const coverageNote = await textOf('[data-testid=coverage-synthetic-label]')
    check('demo coverage panel is labelled synthetic', coverageNote.includes('SYNTHETIC DEMO'), coverageNote.slice(0, 120))
    await snap('demo-synthetic-labelled')
    check('zero console errors in demo', consoleErrors.length === 0, consoleErrors.join(' | '))

    // A real session replaces the demo completely: reopen the cached clsx
    // analysis from the landing recents (quota-free; the fresh cold analysis
    // of the same repository already happened above in this profile).
    await click('[data-testid=back-to-landing]')
    await waitFor(`!!document.querySelector('[data-testid=landing]')`)
    if (hasRecent) {
      await click('[data-testid="landing-recent-lukeed/clsx"]')
    } else {
      if (SKIP_REAL) throw Error('Missing offline recent: '+flowData.demoReplacement)
      // No cached snapshot in this profile: replace the demo with a fresh
      // real analysis of the same repository (spends GitHub quota honestly).
      await type('[data-testid=landing-url-input]', 'lukeed/clsx')
      await click('[data-testid=landing-url-submit]')
      flowData.demoReplacement = flowData.demoReplacement ?? 'fresh analysis (no cached snapshot available)'
    }
    await waitFor(`(() => { const c = document.querySelector('[data-testid=loaded-chip]'); return c && !c.textContent.includes('SYNTHETIC') })()`)
    const realChip = await textOf('[data-testid=loaded-chip]')
    check('real chip shows the repository, not synthetic', /lukeed\/clsx @ [0-9a-f]{10}$/i.test(realChip), realChip)
    const realWatermark = await textOf('[data-testid=synthetic-watermark]')
    check('real watermark is the GITHUB plate', realWatermark.includes('GITHUB ·') && realWatermark.includes('PARSE-ONLY'), realWatermark)
    const bodyHasSynthetic = await evaluate(`document.body.textContent.includes('SYNTHETIC')`)
    check('no SYNTHETIC wording left in the real explorer', bodyHasSynthetic === false)
    check('zero console errors in replacement', consoleErrors.length === 0, consoleErrors.join(' | '))
    await snap('demo-replaced-by-real-session')
  })

  // ------------------------------------------------------------- finalize
  const failed = results.filter((entry) => entry.status === 'FAIL')
  const report = {
    generatedAt: new Date().toISOString(),
    devServer: DEV_URL,
    browser: BROWSER,
    repos: SELECTED,
    offline: SKIP_REAL,
    flows: results,
    summary: summarizeFlows(results),
  }
  writeFileSync(join(SHOTS, 'e2e-results.json'), JSON.stringify(report, null, 2))
  console.log(`\nresults: ${report.summary.pass} pass, ${report.summary.fail} fail, ${report.summary.partial} partial, ${report.summary.skip} skipped → ${join(SHOTS, 'e2e-results.json')}`)
  if (failed.length > 0) exitCode = 1
} catch (fatal) {
  console.error('FATAL:', fatal)
  exitCode = 2
} finally {
  try { cdp?.close() } catch { /* closing */ }
  browser.on('exit', () => { browserClosed = true })
  try { browser.kill() } catch { /* already dead */ }
  try { devServer.kill() } catch { /* already dead */ }
  // On Windows the npm shell wrapper survives; kill the process tree politely.
  if (process.platform === 'win32') {
    spawn('taskkill', ['/F', '/T', '/PID', String(devServer.pid)], { shell: true, stdio: 'ignore' })
    if (browser.pid && !browserClosed) spawn('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { shell: true, stdio: 'ignore' })
  }
  await sleep(800)
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* best effort */ }
}
process.exit(exitCode)
