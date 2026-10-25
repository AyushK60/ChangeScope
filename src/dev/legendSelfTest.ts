/**
 * Dev-only browser self-test: scripted legend interactions against the live
 * explorer (hover / pin / unpin / clear / rapid fire / role sync). Runs only
 * when the app is loaded with ?selftest=1 in a DEV build. It reports one
 * PASS/FAIL line per case into a DOM overlay, the console and
 * window.__selfTestResults so humans and automation can both read the verdict.
 *
 * This is a regression harness for M1.6 (legend blank-screen); Playwright E2E
 * remains planned for M7 per STATUS.md.
 */

interface SelfTestResult {
  name: string
  pass: boolean
  detail: string
}

interface SigmaWindow {
  __sigma?: {
    getGraph: () => {
      forEachEdge: (cb: (edge: string, attrs: Record<string, unknown>) => void) => void
      edges: (node: string) => string[]
      getNodeAttribute: (node: string, key: string) => unknown
      hasNode: (node: string) => boolean
    }
    emit: (event: string, payload: unknown) => void
  }
  __csErrors?: Array<{ type: string; msg?: string }>
  __selfTestResults?: SelfTestResult[]
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function sigmaWindow(): SigmaWindow {
  return window as unknown as SigmaWindow
}

function rootAlive(): boolean {
  const root = document.getElementById('root')
  return !!root && root.childElementCount > 0
}

function fireEnterLeave(el: Element, kind: 'enter' | 'leave') {
  // React synthesizes onMouseEnter/Leave from bubbling mouseover/mouseout.
  const type = kind === 'enter' ? 'mouseover' : 'mouseout'
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }))
}

function legendEntries(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.floating-legend .legend-entry')]
}

function entryByTestId(testId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

async function runLegendSelfTest(): Promise<SelfTestResult[]> {
  const results: SelfTestResult[] = []
  const record = (name: string, pass: boolean, detail = '') => {
    results.push({ name, pass, detail })
    console.log(`[selftest] ${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`)
  }
  const errorBaseline = (sigmaWindow().__csErrors ?? []).length
  const errorsSince = () => (sigmaWindow().__csErrors ?? []).slice(errorBaseline)

  // Open the legend if it starts collapsed (default compact state).
  if (legendEntries().length === 0) {
    const pill = entryByTestId('legend-toggle')
    pill?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    await wait(300)
  }

  // Case 1: hover every legend entry — the page must survive each one.
  const entries = legendEntries()
  if (entries.length === 0) {
    record('legend opens with entries', false, 'no .legend-entry found')
  } else {
    let allAlive = true
    const dead: string[] = []
    for (const entry of entries) {
      fireEnterLeave(entry, 'enter')
      await wait(90)
      if (!rootAlive()) {
        allAlive = false
        dead.push((entry.textContent ?? '').slice(0, 24))
        break
      }
      fireEnterLeave(entry, 'leave')
      await wait(40)
    }
    record(
      'hover every legend entry without blank screen',
      allAlive && rootAlive(),
      allAlive ? `${entries.length} entries hovered` : `page died at: ${dead.join(', ')}`,
    )
  }

  // Case 2: group highlight actually emphasizes (some entry dims, page alive).
  const firstGroup = entryByTestId('legend-group-g\\:apps/web') ?? legendEntries()[0]
  if (firstGroup) {
    fireEnterLeave(firstGroup, 'enter')
    await wait(120)
    const dimmed = document.querySelectorAll('.floating-legend .legend-entry.dim').length
    record('group hover emphasizes (legend dims other entries)', dimmed > 0 && rootAlive(), `${dimmed} dimmed entries`)
    fireEnterLeave(firstGroup, 'leave')
    await wait(60)
  }

  // Case 3: pin survives mouse-leave; unpin restores.
  const pinTarget = entryByTestId('legend-group-g\\:apps/api') ?? legendEntries()[1]
  if (pinTarget) {
    pinTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    await wait(80)
    const pinnedAfterClick = pinTarget.classList.contains('pinned')
    fireEnterLeave(pinTarget, 'leave')
    await wait(80)
    const survivesLeave = rootAlive() && (entryByTestId('legend-unpin') != null)
    const unpin = entryByTestId('legend-unpin')
    unpin?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    await wait(80)
    const clearedAfterUnpin = entryByTestId('legend-unpin') == null
    record(
      'pin survives leave, unpin clears',
      pinnedAfterClick && survivesLeave && clearedAfterUnpin && rootAlive(),
      `pinned=${pinnedAfterClick} survived=${survivesLeave} cleared=${clearedAfterUnpin}`,
    )
  }

  // Case 4: rapid alternating hovers (and a click mid-storm) — no crash.
  const rapidEntries = legendEntries()
  let rapidAlive = true
  for (let i = 0; i < 3 && rapidAlive; i += 1) {
    for (const entry of rapidEntries) {
      fireEnterLeave(entry, 'enter')
      await wait(25)
      if (!rootAlive()) {
        rapidAlive = false
        break
      }
    }
    const rel = rapidEntries[rapidEntries.length - 1]
    rel?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    await wait(30)
  }
  record('rapid legend interaction (hovers + clicks)', rapidAlive && rootAlive())

  // Case 5: edge-role metadata is synchronized with the presentation.
  // Navigate to a group view through the same handler Sigma's clickNode uses,
  // then compare live edge roles against visible-edge legend counts.
  const sigma = sigmaWindow().__sigma
  if (sigma) {
    const firstGroupId = 'g:packages/data'
    sigma.emit('clickNode', { node: firstGroupId })
    await wait(900)
    const g = sigma.getGraph()
    let internal = 0
    let crossGroup = 0
    const visibleCounts: Record<string, number> = {}
    g.forEachEdge((_edge, attrs) => {
      if (attrs.hidden) return
      const role = String(attrs.role)
      visibleCounts[role] = (visibleCounts[role] ?? 0) + 1
      if (role === 'internal') internal += 1
      if (role === 'cross-group') crossGroup += 1
    })
    const hasGroupView = g.hasNode(firstGroupId)
    const legendText = document.querySelector('.floating-legend')?.textContent ?? ''
    const legendSaysInternal = /internal|within the area/i.test(legendText)
    record(
      'group view: internal edges carry role=internal (legend role sync)',
      hasGroupView && internal > 0 && legendSaysInternal,
      `internal=${internal} crossGroup=${crossGroup} legendShowsOtherKind=${legendSaysInternal}`,
    )
    // Legend counts must equal visible edge counts (no hidden inflation).
    const otherCount = (visibleCounts['default'] ?? 0) + (visibleCounts['internal'] ?? 0)
    const crossCount = visibleCounts['cross-group'] ?? 0
    const legendOtherMatch = !legendSaysInternal || new RegExp(`\\(${otherCount}\\)`).test(legendText)
    const legendCrossMatch = crossCount === 0 || new RegExp(`\\(${crossCount}\\)`).test(legendText)
    record(
      'group view: legend counts match visible edges only',
      legendOtherMatch && legendCrossMatch,
      `visible other=${otherCount} cross=${crossCount}`,
    )
    // Navigate back via Escape (same path as the keyboard affordance).
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wait(700)
    record('escape returns to overview alive', rootAlive())
  } else {
    record('role sync (needs __sigma dev hook)', false, 'window.__sigma missing')
  }

  const errors = errorsSince()
  record('no console errors during self-test', errors.length === 0, errors.map((e) => e.msg ?? e.type).join(' | ').slice(0, 200))

  return results
}

export function mountLegendSelfTest() {
  // StrictMode mounts effects twice in DEV; interleaved runs would corrupt
  // each other's navigation state. Run exactly once per page load.
  const w = window as unknown as Record<string, unknown>
  if (w.__selfTestStarted) return
  w.__selfTestStarted = true
  void (async () => {
    try {
      await wait(600) // let the initial presentation settle
      const results = await runLegendSelfTest()
      sigmaWindow().__selfTestResults = results
      const failed = results.filter((r) => !r.pass)
      console.log(
        `[selftest] ${results.length - failed.length}/${results.length} passed${failed.length ? ` — FAILED: ${failed.map((f) => f.name).join('; ')}` : ''}`,
      )
      const panel = document.createElement('div')
      panel.id = 'selftest-panel'
      panel.style.cssText =
        'position:fixed;left:12px;bottom:34px;z-index:9999;background:#10161f;border:1px solid #2d3c4f;border-radius:8px;padding:10px 14px;font:12px monospace;color:#e8eef4;max-width:520px;'
      panel.textContent = `SELFTEST ${results.length - failed.length}/${results.length} — ${failed.length ? 'FAIL' : 'PASS'}`
      document.body.appendChild(panel)
    } catch (error) {
      console.error('[selftest] crashed:', error)
      const panel = document.createElement('div')
      panel.id = 'selftest-panel'
      panel.style.cssText =
        'position:fixed;left:12px;bottom:34px;z-index:9999;background:#3a1f1f;border:1px solid #f0b7b7;border-radius:8px;padding:10px 14px;font:12px monospace;color:#f0b7b7;max-width:520px;'
      panel.textContent = `SELFTEST CRASHED: ${error instanceof Error ? error.message : String(error)}`
      document.body.appendChild(panel)
    }
  })()
}
