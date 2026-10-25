/**
 * Graph pane — persistent universe renderer.
 *
 * ONE Sigma instance and ONE graphology graph hold the whole architectural
 * universe (group nodes + module nodes in a single shared coordinate space).
 * Semantic navigation (overview -> group -> focus -> back) never rebuilds the
 * renderer: it applies a presentation (visibility, emphasis, sizes) derived by
 * src/graph/universe.ts and animates the camera plus "emergence" of newly
 * revealed modules from their group anchors. Transitions are cancellable and
 * snap instantly under prefers-reduced-motion.
 *
 * M1.6 additions:
 * - TRUE semantic zoom: wheel/pinch zooming past a documented threshold toward
 *   a group expands it (identical navigation state as clicking); zooming back
 *   out collapses one level, with hysteresis (src/graph/semanticZoom.ts).
 * - Containment enclosures: a translucent hull canvas under the WebGL layers
 *   draws each expanded group's region from its members' convex hull — a
 *   membership visual, entirely separate from import edges.
 * - Bounds-aware camera fitting: every navigation solves for the camera that
 *   keeps the level's important nodes (plus node/label clearance) inside the
 *   viewport area left over after reserving space for overlays
 *   (src/graph/cameraFit.ts) — no more clipped nodes or dead space.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { hoverInfoFor } from '../graph/viewModel'
import { buildUniverse, presentUniverse } from '../graph/universe'
import type { UniverseBuild, UniversePresentation } from '../graph/universe'
import type { LegendHighlight } from '../graph/legend'
import { fitCamera } from '../graph/cameraFit'
import type { FitPoint } from '../graph/cameraFit'
import { semanticZoomAction } from '../graph/semanticZoom'
import type { ZoomLevelHints } from '../graph/semanticZoom'
import { convexHull, expandHull } from '../graph/geometry'
import { edgeColor, FONT_STACK, nodeColor, PALETTE } from '../theme'
import { tweenCamera } from '../lib/cameraTween'
import { createTransitionPlayer, scalarTask } from '../lib/transitionPlayer'
import type { View } from '../state/navigation'

const INVISIBLE = PALETTE.bg
const ZOOM_FACTOR = 1.6
/** Clearance for a node label above its radius, in viewport px. */
const LABEL_PAD = 15
/** Reserved viewport margins for overlays (legend right, card/controls bottom). */
const FRAME_PAD_WIDE = { left: 20, right: 268, top: 16, bottom: 84 }
const FRAME_PAD_NARROW = { left: 14, right: 14, top: 12, bottom: 132 }
const NARROW_BREAKPOINT = 900

interface GraphViewProps {
  graph: RepositoryGraph
  index: GraphIndex
  groupColorMap: Map<string, string>
  view: View
  hops: 1 | 2
  highlight: LegendHighlight
  reducedMotion: boolean
  onNodeClick: (id: string) => void
  /** Semantic zoom-out: one level back (group -> overview, focus -> group). */
  onBack: () => void
}

export function GraphView({
  graph,
  index,
  groupColorMap,
  view,
  hops,
  highlight,
  reducedMotion,
  onNodeClick,
  onBack,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sigmaRef = useRef<Sigma | null>(null)
  const universeRef = useRef<UniverseBuild | null>(null)
  const presentationRef = useRef<UniversePresentation | null>(null)
  const cameraRef = useRef<{ x: number; y: number; ratio: number } | null>(null)
  const playerRef = useRef<ReturnType<typeof createTransitionPlayer> | null>(null)
  const alphaPlayerRef = useRef<ReturnType<typeof createTransitionPlayer> | null>(null)
  const visibleRef = useRef<Set<string>>(new Set())
  const visibleEdgesRef = useRef<Set<string>>(new Set())
  const motionRef = useRef(reducedMotion)
  motionRef.current = reducedMotion
  const clickRef = useRef(onNodeClick)
  clickRef.current = onNodeClick
  const backRef = useRef(onBack)
  backRef.current = onBack

  // Semantic zoom + enclosure state.
  const viewRef = useRef(view)
  viewRef.current = view
  const hintsRef = useRef<ZoomLevelHints>({ overview: 1.08, group: 0.55, focus: 0.5 })
  const tweeningRef = useRef(false)
  const cooldownUntilRef = useRef(0)
  const wheelCheckRef = useRef<number | null>(null)
  const enclosureAlphaRef = useRef<Map<string, number>>(new Map())
  const hullCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const colorsRef = useRef(groupColorMap)
  colorsRef.current = groupColorMap
  /** GPU picking probe: 'native' in real browsers; some embedded panes cannot
   *  read back the picking framebuffer, so a CPU fallback takes over there. */
  const pickingModeRef = useRef<'probing' | 'native' | 'fallback'>('probing')
  const hoveredIdRef = useRef<string | null>(null)

  const mouseRef = useRef({ x: 0, y: 0 })
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })
  const hoverInfo = useMemo(() => (hoveredId ? hoverInfoFor(index, hoveredId) : null), [index, hoveredId])

  /** Viewport-space projector for normalized coordinates under a hypothetical camera. */
  const project = useCallback(
    (sigma: Sigma, point: { x: number; y: number }, camera: { x: number; y: number; ratio: number }) =>
      sigma.framedGraphToViewport(point, { cameraState: { ...camera, angle: 0 } }),
    [],
  )

  /** Bounds-aware camera for a presentation: fit the level's undimmed nodes
   *  (plus dim group anchors for surrounding context) with overlay reserves. */
  const computeFittedCamera = useCallback(
    (sigma: Sigma, target: UniversePresentation): { x: number; y: number; ratio: number } => {
      const universe = universeRef.current
      if (!universe) return { x: 0.5, y: 0.5, ratio: 1.08 }
      const container = containerRef.current
      const width = container?.clientWidth ?? 1200
      const height = container?.clientHeight ?? 640
      const narrow = width < NARROW_BREAKPOINT
      const pad = narrow ? FRAME_PAD_NARROW : FRAME_PAD_WIDE

      const points: FitPoint[] = []
      for (const node of universe.nodes) {
        const present = target.nodes.get(node.id)
        if (!present || !present.visible || present.dimmed) continue
        // Node radius grows as the camera approaches; estimate for the target
        // zoom (validated + relaxed by fitCamera's projection check).
        points.push({ x: node.nx, y: node.ny, pad: present.size * 1.9 + LABEL_PAD })
      }
      return fitCamera(points, {
        width,
        height,
        ...pad,
        minRatio: 0.16,
        maxRatio: 1.2,
      }, (p, cam) => project(sigma, p, cam))
    },
    [project],
  )

  /** Target enclosure opacity per group for a presentation (containment cue).
   *  The expanded group reads strongest; context regions stay clearly secondary. */
  const enclosureTargets = useCallback((target: UniversePresentation, viewNow: View): Map<string, number> => {
    const universe = universeRef.current
    const targets = new Map<string, number>()
    if (!universe) return targets
    const focusGroup = viewNow.kind === 'focus' ? universe.nodes.find((n) => n.id === viewNow.moduleId)?.groupKey : null
    for (const node of universe.nodes) {
      if (node.kind !== 'group') continue
      let alpha = 0
      const anyMemberVisible = universe.nodes.some(
        (m) => m.kind === 'module' && m.groupKey === node.id && target.nodes.get(m.id)?.visible,
      )
      if (anyMemberVisible) {
        if (viewNow.kind === 'group') alpha = viewNow.groupId === node.id ? 1 : 0.28
        else if (viewNow.kind === 'focus') alpha = focusGroup === node.id ? 0.72 : 0.22
        else alpha = 0.4
      }
      targets.set(node.id, alpha)
    }
    return targets
  }, [])

  const setEnclosureAlphas = useCallback(
    (target: UniversePresentation, animate: boolean) => {
      const targets = enclosureTargets(target, viewRef.current)
      const alphaPlayer = alphaPlayerRef.current
      const tasks: Parameters<NonNullable<typeof alphaPlayer>['play']>[0] = []
      for (const [groupId, goal] of targets) {
        const from = enclosureAlphaRef.current.get(groupId) ?? 0
        enclosureAlphaRef.current.set(groupId, animate ? from : goal)
        if (animate && Math.abs(goal - from) > 0.01) {
          tasks.push(scalarTask(from, goal, (v) => enclosureAlphaRef.current.set(groupId, v), 420))
        }
      }
      if (animate && tasks.length > 0 && alphaPlayer) alphaPlayer.play(tasks)
    },
    [enclosureTargets],
  )

  /** Apply a presentation target; animate emergence of newly visible modules. */
  function applyPresentation(target: UniversePresentation, animate: boolean) {
    const sigma = sigmaRef.current
    const universe = universeRef.current
    if (!sigma || !universe) return
    const g = sigma.getGraph()
    const player = playerRef.current
    const nextVisible = new Set<string>()
    const nextVisibleEdges = new Set<string>()
    const tasks = [] as Parameters<NonNullable<typeof player>['play']>[0]
    // Bounded stagger: per emerging NODE (not per task), capped so the last
    // module never waits for a growing queue.
    let emergingCount = 0

    for (const node of universe.nodes) {
      const present = target.nodes.get(node.id)
      if (!present) continue
      const attrs = g.getNodeAttributes(node.id) as {
        baseColor: string
        baseSize: number
        labelFull: string
      }
      if (present.visible) nextVisible.add(node.id)
      const finalColor = present.visible ? (present.dimmed ? PALETTE.dimNode : attrs.baseColor) : INVISIBLE
      const finalSize = present.visible ? present.size : 0.001
      const finalLabel = present.visible ? present.label : ''

      const emerging = animate && present.visible && !visibleRef.current.has(node.id) && node.kind === 'module'
      if (emerging) {
        const delay = Math.min(360, emergingCount * 36)
        emergingCount += 1
        // Emerge from the containing group's anchor.
        const anchor =
          g.hasNode(node.groupKey) && Number.isFinite(g.getNodeAttribute(node.groupKey, 'x'))
            ? { x: g.getNodeAttribute(node.groupKey, 'x') as number, y: g.getNodeAttribute(node.groupKey, 'y') as number }
            : { x: node.x, y: node.y }
        g.setNodeAttribute(node.id, 'x', anchor.x)
        g.setNodeAttribute(node.id, 'y', anchor.y)
        g.setNodeAttribute(node.id, 'size', 0.001)
        g.setNodeAttribute(node.id, 'color', INVISIBLE)
        g.setNodeAttribute(node.id, 'label', '')
        tasks.push(
          scalarTask(anchor.x, node.x, (v) => g.setNodeAttribute(node.id, 'x', v), 460, delay),
          scalarTask(anchor.y, node.y, (v) => g.setNodeAttribute(node.id, 'y', v), 460, delay),
          scalarTask(0.001, finalSize, (v) => g.setNodeAttribute(node.id, 'size', v), 460, delay),
          {
            apply: (t) =>
              g.setNodeAttribute(
                node.id,
                'color',
                t < 1 ? mix(INVISIBLE, finalColor, t) : finalColor,
              ),
            durationMs: 460,
            delayMs: delay,
          },
        )
        // Label appears once emerged.
        tasks.push({
          apply: (t) => g.setNodeAttribute(node.id, 'label', t >= 1 ? finalLabel : ''),
          durationMs: 1,
          delayMs: delay + 470,
        })
      } else {
        g.setNodeAttribute(node.id, 'x', node.x)
        g.setNodeAttribute(node.id, 'y', node.y)
        g.setNodeAttribute(node.id, 'size', finalSize)
        g.setNodeAttribute(node.id, 'color', finalColor)
        g.setNodeAttribute(node.id, 'label', finalLabel)
      }
    }

    for (const edge of universe.edges) {
      const present = target.edges.get(edge.id)
      if (!present) continue
      if (present.visible) nextVisibleEdges.add(edge.id)
      // Edges are hidden outright (they do not affect the node extent, so the
      // shared coordinate space stays stable); solid-bg lines would otherwise
      // ghost against the tinted background gradient.
      g.setEdgeAttribute(edge.id, 'hidden', !present.visible)
      g.setEdgeAttribute(edge.id, 'role', present.role)
      g.setEdgeAttribute(edge.id, 'color', present.visible ? (present.dimmed ? PALETTE.dimEdge : edgeColor(present.role)) : INVISIBLE)
      g.setEdgeAttribute(edge.id, 'size', present.visible ? present.size : 0.05)
    }

    visibleRef.current = nextVisible
    visibleEdgesRef.current = nextVisibleEdges

    if (animate && tasks.length > 0 && player) {
      player.play(tasks)
    } else {
      player?.cancel()
    }
    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }

  // Mount once per explorer session: build the universe and the renderer.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const universe = buildUniverse(graph, index)
    universeRef.current = universe

    const g = new Graph({ multi: true })
    for (const node of universe.nodes) {
      const color = nodeColor(node.kind === 'group' ? 'group' : 'module', node.groupKey, groupColorMap)
      g.addNode(node.id, {
        label: '',
        x: node.x,
        y: node.y,
        size: 0.001,
        color: INVISIBLE,
        baseColor: color,
        baseSize: node.baseSize,
        groupKey: node.groupKey,
        labelFull: node.label,
      })
    }
    for (const edge of universe.edges) {
      g.addEdgeWithKey(edge.id, edge.source, edge.target, {
        color: INVISIBLE,
        size: 0.05,
        baseSize: edge.kind === 'aggregate' ? 1 + Math.min(3, edge.count * 0.4) : 1.2,
        role: 'cross-group',
      })
    }

    const sigma = new Sigma(g, container, {
      renderEdgeLabels: false,
      labelColor: { color: '#d9e3ec' },
      labelFont: FONT_STACK,
      labelSize: 12,
      labelWeight: '500',
      labelRenderedSizeThreshold: 3,
      minCameraRatio: 0.06,
      maxCameraRatio: 6,
      defaultEdgeType: 'line',
    })
    sigmaRef.current = sigma

    sigma.on('clickNode', ({ node }: { node: string }) => clickRef.current(node))
    sigma.on('clickStage', () => setHoveredId(null))
    sigma.on('enterNode', ({ node }: { node: string }) => setHoveredId(node))
    sigma.on('leaveNode', () => setHoveredId(null))

    // Containment hull layer: a 2D canvas beneath the WebGL layers.
    const hull = document.createElement('canvas')
    hull.setAttribute('data-testid', 'group-enclosures')
    Object.assign(hull.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      width: '100%',
      height: '100%',
    } satisfies Partial<CSSStyleDeclaration>)
    container.insertBefore(hull, container.firstChild)
    hullCanvasRef.current = hull
    const sizeHullCanvas = () => {
      const dpr = window.devicePixelRatio || 1
      hull.width = Math.max(1, Math.round(container.clientWidth * dpr))
      hull.height = Math.max(1, Math.round(container.clientHeight * dpr))
      const ctx = hull.getContext('2d')
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    sizeHullCanvas()

    /** Draw translucent group enclosures beneath the graph. */
    const drawEnclosures = () => {
      const ctx = hull.getContext('2d')
      const presentation = presentationRef.current
      if (!ctx || !presentation) return
      const width = container.clientWidth
      const height = container.clientHeight
      ctx.clearRect(0, 0, width, height)
      // px-per-normalized-unit at the current camera (for pad conversion).
      const a = sigma.framedGraphToViewport({ x: 0, y: 0.5 })
      const b = sigma.framedGraphToViewport({ x: 1, y: 0.5 })
      const pxPerUnit = Math.abs(b.x - a.x) || 1
      const ratioNow = sigma.getCamera().getState().ratio

      for (const node of universe.nodes) {
        if (node.kind !== 'group') continue
        const alpha = enclosureAlphaRef.current.get(node.id) ?? 0
        if (alpha <= 0.02) continue
        const anchor = sigma.getNodeDisplayData(node.id)
        if (!anchor) continue
        const points = [{ x: anchor.x, y: anchor.y }]
        let memberCount = 0
        for (const member of universe.nodes) {
          if (member.kind !== 'module' || member.groupKey !== node.id) continue
          const present = presentation.nodes.get(member.id)
          if (!present || !present.visible) continue
          const display = sigma.getNodeDisplayData(member.id)
          if (!display) continue
          points.push({ x: display.x, y: display.y })
          memberCount += 1
        }
        if (memberCount === 0) continue
        const padUnits = (30 * ratioNow) / pxPerUnit
        const hullPts = expandHull(convexHull(points), padUnits)
        if (hullPts.length < 2) continue
        const screen = hullPts.map((p) => sigma.framedGraphToViewport(p))
        const color = colorsRef.current.get(node.id) ?? '#5d7396'

        ctx.beginPath()
        // Rounded blob: quadratic curves through edge midpoints.
        const mid = (i: number) => {
          const p = screen[i]
          const q = screen[(i + 1) % screen.length]
          return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
        }
        ctx.moveTo(mid(screen.length - 1).x, mid(screen.length - 1).y)
        for (let i = 0; i < screen.length; i += 1) {
          const m = mid(i)
          ctx.quadraticCurveTo(screen[i].x, screen[i].y, m.x, m.y)
        }
        ctx.closePath()
        ctx.globalAlpha = alpha * 0.13
        ctx.fillStyle = color
        ctx.fill()
        ctx.globalAlpha = alpha * 0.4
        ctx.strokeStyle = color
        ctx.lineWidth = 1.3
        ctx.stroke()
        ctx.globalAlpha = 1
      }
    }

    const renderNow = () => {
      ;(sigma as unknown as { render: () => void }).render()
      drawEnclosures()
    }
    sigma.on('afterRender', drawEnclosures)
    const player = createTransitionPlayer({ onTick: renderNow })
    playerRef.current = player
    // Separate player for enclosure alphas: sharing one player would cancel
    // the node-emergence tasks mid-flight (a play() cancels the previous one).
    const alphaPlayer = createTransitionPlayer({ onTick: renderNow })
    alphaPlayerRef.current = alphaPlayer

    // --- Semantic zoom: wheel/pinch crosses a threshold -> navigate. ---
    // The capture point is where the user is zooming: the pointer position for
    // wheel/trackpad (fresh wheel events), the camera center otherwise (pinch).
    let lastWheelAt = 0
    const onWheelRecord = (event: WheelEvent) => {
      lastWheelAt = performance.now()
      const rect = container.getBoundingClientRect()
      mouseRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    container.addEventListener('wheel', onWheelRecord, { passive: true })
    const checkSemanticZoom = () => {
      if (tweeningRef.current) return
      if (performance.now() < cooldownUntilRef.current) return
      const state = sigma.getCamera().getState()
      const pointerFramed =
        performance.now() - lastWheelAt < 1500 ? sigma.viewportToFramedGraph(mouseRef.current) : null
      const capture = pointerFramed ?? { x: state.x, y: state.y }
      const action = semanticZoomAction(
        viewRef.current,
        state.ratio,
        hintsRef.current,
        universe.nodes.filter((n) => n.kind === 'group').map((n) => ({ id: n.id, nx: n.nx, ny: n.ny })),
        capture,
      )
      if (!action) return
      cooldownUntilRef.current = performance.now() + 700
      if (action.kind === 'expand') clickRef.current(action.groupId)
      else backRef.current()
    }
    const onCameraUpdated = () => {
      if (wheelCheckRef.current !== null) window.clearTimeout(wheelCheckRef.current)
      wheelCheckRef.current = window.setTimeout(checkSemanticZoom, 150)
    }
    sigma.getCamera().on('updated', onCameraUpdated)

    // --- GPU-picking probe + CPU fallback --------------------------------
    // Sigma hit-tests by reading a pixel from its WebGL picking framebuffer.
    // Some embedded preview panes return empty readbacks there, killing all
    // hover/click on the canvas. We probe once: if a synthetic pointermove at
    // a visible node's exact projected center produces no enterNode, the pane
    // cannot pick, and a small CPU fallback (nearest visible node within its
    // display radius) drives hover/click instead. In real browsers the probe
    // passes and this code stays dormant.
    const nodeAtPx = (px: number, py: number): string | null => {
      const presentation = presentationRef.current
      if (!presentation) return null
      let best: { id: string; d2: number } | null = null
      for (const node of universe.nodes) {
        const present = presentation.nodes.get(node.id)
        if (!present || !present.visible) continue
        const display = sigma.getNodeDisplayData(node.id)
        if (!display) continue
        const v = sigma.framedGraphToViewport({ x: display.x, y: display.y })
        const radius = Math.max(11, (display.size ?? 4) * 1.15 + 4)
        const d2 = (v.x - px) * (v.x - px) + (v.y - py) * (v.y - py)
        if (d2 <= radius * radius && (!best || d2 < best.d2)) best = { id: node.id, d2 }
      }
      return best?.id ?? null
    }
    let cleanupPickingFallback: (() => void) | null = null
    const probePicking = () => {
      const firstVisible = universe.nodes.find((n) => n.kind === 'group')
      const display = firstVisible ? sigma.getNodeDisplayData(firstVisible.id) : null
      if (!firstVisible || !display) return
      const entered = { value: false }
      const onEnter = () => {
        entered.value = true
      }
      sigma.on('enterNode', onEnter)
      const rect = container.getBoundingClientRect()
      const target = (container.querySelector('.sigma-mouse') as HTMLElement | null) ?? container
      const pointerAt = (px: number, py: number) =>
        new PointerEvent('pointermove', {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: rect.left + px,
          clientY: rect.top + py,
          pointerId: 1,
          isPrimary: true,
        })
      // Clear any existing hover first so the probe move causes a real transition.
      target.dispatchEvent(pointerAt(2, 2))
      const projected = sigma.framedGraphToViewport({ x: display.x, y: display.y })
      target.dispatchEvent(pointerAt(projected.x, projected.y))
      sigma.off('enterNode', onEnter)
      if (entered.value) {
        pickingModeRef.current = 'native'
        return
      }
      pickingModeRef.current = 'fallback'
      const onMove = (event: PointerEvent) => {
        const liveRect = container.getBoundingClientRect()
        const px = event.clientX - liveRect.left
        const py = event.clientY - liveRect.top
        mouseRef.current = { x: px, y: py }
        const id = nodeAtPx(px, py)
        if (id !== hoveredIdRef.current) {
          hoveredIdRef.current = id
          setHoveredId(id)
        }
      }
      const onClick = (event: MouseEvent) => {
        const liveRect = container.getBoundingClientRect()
        const id = nodeAtPx(event.clientX - liveRect.left, event.clientY - liveRect.top)
        if (id) clickRef.current(id)
      }
      container.addEventListener('pointermove', onMove)
      container.addEventListener('click', onClick)
      cleanupPickingFallback = () => {
        container.removeEventListener('pointermove', onMove)
        container.removeEventListener('click', onClick)
      }
    }
    const probeTimer = window.setTimeout(probePicking, 400)


    // Initial presentation: overview, no animation; camera fitted to groups.
    const initial = presentUniverse({ kind: 'overview' }, 1, universe, index)
    applyPresentation(initial, false)
    presentationRef.current = initial
    setEnclosureAlphas(initial, false)
    const initialCamera = computeFittedCamera(sigma, initial)
    hintsRef.current.overview = initialCamera.ratio
    cameraRef.current = initialCamera
    tweenCamera(sigma.getCamera(), initialCamera, {
      durationMs: 1,
      reducedMotion: false,
      renderStep: renderNow,
      onDone: () => {
        tweeningRef.current = false
      },
    })

    const resizeObserver = new ResizeObserver(() => {
      sigma.resize()
      sizeHullCanvas()
      // Refit the current level so a window resize never clips the scene.
      const presentation = presentationRef.current
      if (presentation) {
        const fitted = computeFittedCamera(sigma, presentation)
        cameraRef.current = fitted
        hintsRef.current[viewRef.current.kind === 'focus' ? 'focus' : viewRef.current.kind] = fitted.ratio
        tweenCamera(sigma.getCamera(), fitted, {
          durationMs: 260,
          reducedMotion: motionRef.current,
          renderStep: renderNow,
          onDone: () => {
            tweeningRef.current = false
          },
        })
      }
      renderNow()
    })
    resizeObserver.observe(container)

    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__sigma = sigma

    return () => {
      resizeObserver.disconnect()
      if (wheelCheckRef.current !== null) window.clearTimeout(wheelCheckRef.current)
      window.clearTimeout(probeTimer)
      cleanupPickingFallback?.()
      container.removeEventListener('wheel', onWheelRecord)
      sigma.getCamera().removeListener('updated', onCameraUpdated)
      player.cancel()
      alphaPlayerRef.current?.cancel()
      hull.remove()
      hullCanvasRef.current = null
      sigma.kill()
      sigmaRef.current = null
      playerRef.current = null
      alphaPlayerRef.current = null
      visibleRef.current = new Set()
      visibleEdgesRef.current = new Set()
      presentationRef.current = null
      enclosureAlphaRef.current = new Map()
      setHoveredId(null)
    }
  }, [graph, index, groupColorMap, computeFittedCamera, setEnclosureAlphas])

  // Semantic navigation: present the new level and travel the fitted camera.
  useEffect(() => {
    const universe = universeRef.current
    const sigma = sigmaRef.current
    if (!universe || !sigma) return
    const target = presentUniverse(view, hops, universe, index)
    applyPresentation(target, !motionRef.current)
    presentationRef.current = target
    setEnclosureAlphas(target, !motionRef.current)

    const camera = computeFittedCamera(sigma, target)
    hintsRef.current[view.kind] = camera.ratio
    cameraRef.current = camera
    tweeningRef.current = !motionRef.current
    tweenCamera(sigma.getCamera(), camera, {
      durationMs: 620,
      reducedMotion: motionRef.current,
      renderStep: () => {
        const s = sigmaRef.current as unknown as { render: () => void } | null
        s?.render()
        // Enclosures track the camera during the tween.
      },
      onDone: () => {
        tweeningRef.current = false
      },
    })
  }, [view, hops, index, computeFittedCamera, setEnclosureAlphas])

  // Legend emphasis: dims visible elements without touching visibility itself.
  useEffect(() => {
    const sigma = sigmaRef.current
    const universe = universeRef.current
    const presentation = presentationRef.current
    if (!sigma || !universe || !presentation) return
    const g = sigma.getGraph()

    const edgeMatches = (edgeId: string): boolean => {
      if (highlight == null) return true
      if (!visibleEdgesRef.current.has(edgeId)) return false
      const attrs = g.getEdgeAttributes(edgeId) as { role: ViewModelEdgeRole }
      if (highlight.kind === 'relationship') {
        if (highlight.key === 'other') return attrs.role === 'internal' || attrs.role === 'default'
        return attrs.role === highlight.key
      }
      const [source, target] = g.extremities(edgeId)
      return (
        g.getNodeAttribute(source, 'groupKey') === highlight.groupId ||
        g.getNodeAttribute(target, 'groupKey') === highlight.groupId
      )
    }

    for (const node of universe.nodes) {
      const present = presentation.nodes.get(node.id)
      if (!present) continue
      const attrs = g.getNodeAttributes(node.id) as { baseColor: string; labelFull: string }
      const touches =
        highlight?.kind === 'relationship'
          ? g.edges(node.id).some((e) => edgeMatches(e))
          : highlight?.kind === 'group'
            ? attrs.baseColor !== undefined &&
              (node.groupKey === highlight.groupId || g.edges(node.id).some((e) => edgeMatches(e)))
            : true
      if (!present.visible) continue
      if (highlight == null || touches) {
        g.setNodeAttribute(node.id, 'color', present.dimmed ? PALETTE.dimNode : attrs.baseColor)
        g.setNodeAttribute(node.id, 'label', present.label)
      } else {
        g.setNodeAttribute(node.id, 'color', PALETTE.dimNode)
        g.setNodeAttribute(node.id, 'label', node.kind === 'group' ? attrs.labelFull : '')
      }
    }

    for (const edge of universe.edges) {
      const present = presentation.edges.get(edge.id)
      if (!present || !present.visible) continue
      if (highlight == null || edgeMatches(edge.id)) {
        g.setEdgeAttribute(edge.id, 'color', present.dimmed ? PALETTE.dimEdge : edgeColor(present.role))
        g.setEdgeAttribute(edge.id, 'size', present.size)
      } else {
        g.setEdgeAttribute(edge.id, 'color', PALETTE.dimEdge)
        g.setEdgeAttribute(edge.id, 'size', Math.max(0.4, present.size * 0.5))
      }
    }

    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }, [highlight, view, hops])

  // Hover emphasis via sigma's `highlighted` node attribute.
  useEffect(() => {
    const sigma = sigmaRef.current
    if (!sigma) return
    const g = sigma.getGraph()
    g.forEachNode((node) => {
      if (g.getNodeAttribute(node, 'highlighted')) g.setNodeAttribute(node, 'highlighted', false)
    })
    if (hoveredId && g.hasNode(hoveredId)) g.setNodeAttribute(hoveredId, 'highlighted', true)
    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }, [hoveredId, view, hops])

  const trackMouse = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    mouseRef.current = { x, y }
    if (hoveredId) {
      setTooltipPos({
        x: Math.min(x, Math.max(0, rect.width - 370)),
        y: Math.min(y, Math.max(0, rect.height - 170)),
      })
    }
  }

  const zoom = (direction: 1 | -1) => {
    const sigma = sigmaRef.current
    const camera = sigma?.getCamera()
    if (!sigma || !camera) return
    const current = camera.getState().ratio
    const goal = direction === 1 ? current / ZOOM_FACTOR : current * ZOOM_FACTOR
    // Buttons respect the same semantic thresholds via the camera listener;
    // mark the tween so the debounced check reads the settled state.
    tweeningRef.current = !motionRef.current
    tweenCamera(camera, { ...camera.getState(), ratio: goal }, {
      durationMs: 220,
      reducedMotion: motionRef.current,
      renderStep: () => {
        const s = sigmaRef.current as unknown as { render: () => void } | null
        s?.render()
      },
      onDone: () => {
        tweeningRef.current = false
      },
    })
  }

  const fit = () => {
    const sigma = sigmaRef.current
    const camera = sigma?.getCamera()
    const presentation = presentationRef.current
    if (!sigma || !camera || !presentation) return
    const home = cameraRef.current ?? computeFittedCamera(sigma, presentation)
    tweeningRef.current = !motionRef.current
    tweenCamera(camera, home, {
      durationMs: 380,
      reducedMotion: motionRef.current,
      renderStep: () => {
        const s = sigmaRef.current as unknown as { render: () => void } | null
        s?.render()
      },
      onDone: () => {
        tweeningRef.current = false
      },
    })
  }

  return (
    <div className="graph-pane" data-testid="graph-pane" role="img" aria-label={`Dependency graph, ${view.kind} view`}>
      <div ref={containerRef} className="graph-canvas" onMouseMove={trackMouse} data-testid="graph-canvas" />

      {hoveredId && hoverInfo && (
        <div className="graph-tooltip" data-testid="graph-tooltip" style={{ left: tooltipPos.x, top: tooltipPos.y }}>
          <div className="tooltip-title">{hoverInfo.label}</div>
          <div className="tooltip-path">{hoverInfo.path}</div>
          <div className="tooltip-detail">{hoverInfo.detail}</div>
          <div className="tooltip-counts">
            <span>uses {hoverInfo.outDegree}</span>
            <span aria-hidden>·</span>
            <span>used by {hoverInfo.inDegree}</span>
          </div>
        </div>
      )}

      <div className="graph-controls" role="group" aria-label="Zoom controls">
        <button type="button" onClick={() => zoom(1)} aria-label="Zoom in" data-testid="zoom-in">+</button>
        <button type="button" onClick={() => zoom(-1)} aria-label="Zoom out" data-testid="zoom-out">−</button>
        <button type="button" onClick={fit} aria-label="Fit graph to view" data-testid="zoom-fit">
          <span aria-hidden>⤢</span> Fit
        </button>
      </div>

      <div className="graph-watermark" data-testid="synthetic-watermark">
        SYNTHETIC DATA — fixture graph, not a real repository
      </div>
    </div>
  )
}

type ViewModelEdgeRole = Parameters<typeof edgeColor>[0]

function mix(from: string, to: string, t: number): string {
  const parse = (hex: string) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
  const a = parse(from)
  const b = parse(to)
  const c = a.map((av, i) => Math.round(av + (b[i] - av) * t))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}
