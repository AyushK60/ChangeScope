// Optional browser benchmark. See docs/BENCHMARKS.md for setup.
import { preview } from 'vite'
import { chromium } from '../tmp/node_modules/playwright-core/index.mjs'
import { zipSync, strToU8 } from '../tmp/node_modules/fflate/esm/index.mjs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'

const name = i => 'g' + (i % 10) + '/module' + String(i).padStart(4, '0') + '.ts'

function fixture(base, size) {
  const folder = resolve(base, String(size))
  const files = {}
  let bytes = 0
  for (let i = 0; i < size; i++) {
    // A chain, a shared hub, one cycle and isolated modules.
    const target = i < size / 2 ? i - 1 : i < size * .75 ? 0 :
      i < size * .85 ? (i + 1 === size * .85 ? size * .75 : i + 1) : -1
    const imports = target >= 0 ? "import '../" + name(target).slice(0, -3) + "'\n" : ''
    const source = imports + Array.from({ length: 16 }, (_, j) =>
      'export function sum' + j + '(items: number[]) { return items.filter(x => x > ' +
        (i + j) + ').reduce((a,b) => a+b, 0) }\n').join('')
    const path = resolve(folder, name(i))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, source)
    files[name(i)] = strToU8(source)
    bytes += Buffer.byteLength(source)
  }
  const zip = folder + '.zip'
  writeFileSync(zip, zipSync(files, { level: 1 }))
  return { folder, zip, bytes }
}

async function sample(browser, url, path, kind, size) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    // Use the same clock for every observation. Include worker startup and transfer.
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({ data }) => {
          if (data.result) window.times.processing = performance.now() - window.start
        })
      }
    }
    window.times = {}
    function observe(event, id, key, selector) {
      document.addEventListener(event, e => {
        if (!e.target.closest('[data-testid="' + id + '"]')) return
        const start = performance.now()
        if (key === 'graph') window.start = start
        function check() {
          if (!document.querySelector(selector)) return requestAnimationFrame(check)
          requestAnimationFrame(() => { window.times[key] = performance.now() - start })
        }
        requestAnimationFrame(check)
      }, true)
    }
    observe('change', 'local-folder', 'graph', '.graph-canvas canvas')
    observe('change', 'local-zip', 'graph', '.graph-canvas canvas')
    observe('input', 'search-input', 'search', '.search-hit')
    observe('click', 'rehearse-nav', 'rehearsal', '[data-testid="rehearsal-card-counts"]')
  })
  await page.goto(url)
  const id = key => page.getByTestId(key)
  await id('local-' + kind).setInputFiles(path)
  try {
    await page.waitForFunction(() => window.times.graph, null, { timeout: 40000 })
  } catch (error) {
    console.error(size, kind, errors, await page.locator('body').innerText())
    throw error
  }
  const edges = size * .85 - 1
  assert((await id('graph-pane').getAttribute('aria-label')).includes(size + ' modules and ' + edges + ' imports'))
  await id('search-input').fill(name(0))
  await page.waitForFunction(() => window.times.search)
  await id('search-input').press('Enter')
  await id('rehearse-nav').click()
  await page.waitForFunction(() => window.times.rehearsal)
  const candidates = size * .75 - 1
  assert((await id('rehearsal-card-counts').textContent()).startsWith('Up to ' + candidates + ' parts'))
  const times = await page.evaluate(() => window.times)
  assert(times.processing > 0)
  assert.deepEqual(errors, [])
  await page.close()
  return times
}

mkdirSync('tmp/perf', { recursive: true })
const base = mkdtempSync(resolve('tmp/perf/run-'))
const server = await preview({ preview: { host: '127.0.0.1', port: 4291, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] })
  console.log(process.version, 'Edge', browser.version())
  for (const size of [100, 500, 1000, 3000]) {
    const files = fixture(base, size)
    const runs = { folder: [], zip: [] }
    for (let round = 0; round < 3; round++) {
      for (const kind of Object.keys(runs)) {
        const times = await sample(browser, 'http://127.0.0.1:4291/', files[kind], kind, size)
        runs[kind].push(times)
      }
    }
    for (const [kind, samples] of Object.entries(runs)) {
      const median = key => Math.round(samples.map(s => s[key]).sort((a, b) => a - b)[1])
      console.log(size, kind, files.bytes, ...['processing', 'graph', 'search', 'rehearsal'].map(median))
    }
  }
} finally {
  await browser?.close()
  server.httpServer.close()
  rmSync(base, { recursive: true, force: true })
}
