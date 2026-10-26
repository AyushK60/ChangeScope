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
import { edgeColor, FONT_STACK, glowOf, nodeColor, PALETTE } from '../theme'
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
    (target: UniversePresentation, animate: boolean, goingDeeper = true) => {
      const targets = enclosureTargets(target, viewRef.current)
      const alphaPlayer = alphaPlayerRef.current
      const tasks: Parameters<NonNullable<typeof alphaPlayer>['play']>[0] = []
      for (const [groupId, goal] of targets) {
        const from = enclosureAlphaRef.current.get(groupId) ?? 0
        enclosureAlphaRef.current.set(groupId, animate ? from : goal)
        if (animate && Math.abs(goal - from) > 0.01) {
          tasks.push(scalarTask(from, goal, (v) => enclosureAlphaRef.current.set(groupId, v), goingDeeper ? 620 : 480))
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
        const delay = Math.min(330, emergingCount * 30)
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
          scalarTask(anchor.x, node.x, (v) => g.setNodeAttribute(node.id, 'x', v), 500, delay),
          scalarTask(anchor.y, node.y, (v) => g.setNodeAttribute(node.id, 'y', v), 500, delay),
          scalarTask(0.001, finalSize, (v) => g.setNodeAttribute(node.id, 'size', v), 500, delay),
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
        // Aggregate edges carry the "traffic" reading: width follows the
        // compressed import count so trunk corridors visibly thicken.
        baseSize: edge.kind === 'aggregate' ? 1.5 + Math.min(2.6, edge.count * 0.34) : 1.35,
        role: 'cross-group',
      })
    }

    const sigma = new Sigma(g, container, {
      renderEdgeLabels: false,
      labelColor: { color: '#dde7f0' },
      labelFont: FONT_STACK,
      labelSize: 12.5,
      labelWeight: '500',
      // A notch earlier than 3: module labels appear while the directory is
      // still readable — answers "what am I looking at" sooner.
      labelRenderedSizeThreshold: 2.25,
      minCameraRatio: 0.06,
      maxCameraRatio: 6,
      defaultEdgeType: 'line',
      defaultDrawNodeHover: drawHoverInstrument as never,
    })
    sigmaRef.current = sigma

    sigma.on('clickNode', ({ node }: { node: string }) => {
      spawnPulse(node)
      clickRef.current(node)
    })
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

    /** Draw group containment regions beneath the graph.
     *  Observatory treatment: the entered group reads as a precisely bounded
     *  region (solid boundary + dotted graticule ring); context groups are
     *  faint dotted outlines — unmistakably secondary, never decorative blobs. */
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

      interface Region {
        id: string
        color: string
        alpha: number
        entered: boolean
        path: Path2D
        screen: Array<{ x: number; y: number }>
      }
      const regions: Region[] = []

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
        const entered = alpha >= 0.9
        const padUnits = ((entered ? 20 : 24) * ratioNow) / pxPerUnit
        const hullPts = expandHull(convexHull(points), padUnits)
        if (hullPts.length < 2) continue
        const screen = hullPts.map((p) => sigma.framedGraphToViewport(p))
        const path = new Path2D()
        // Rounded blob: quadratic curves through edge midpoints.
        const mid = (i: number) => {
          const p = screen[i]
          const q = screen[(i + 1) % screen.length]
          return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
        }
        path.moveTo(mid(screen.length - 1).x, mid(screen.length - 1).y)
        for (let i = 0; i < screen.length; i += 1) {
          const m = mid(i)
          path.quadraticCurveTo(screen[i].x, screen[i].y, m.x, m.y)
        }
        path.closePath()
        regions.push({
          id: node.id,
          color: colorsRef.current.get(node.id) ?? '#5d7396',
          alpha,
          entered,
          path,
          screen,
        })
      }

      // Context regions first, the entered region last (visual priority).
      regions.sort((r1, r2) => Number(r1.entered) - Number(r2.entered))
      for (const region of regions) {
        // Fill: barely-there shading that never obscures edges or labels;
        // the entered region gets a radial bloom from its own color.
        ctx.globalAlpha = region.alpha
        if (region.entered) {
          const cx = region.screen.reduce((s, p) => s + p.x, 0) / region.screen.length
          const cy = region.screen.reduce((s, p) => s + p.y, 0) / region.screen.length
          const reach = Math.max(...region.screen.map((p) => Math.hypot(p.x - cx, p.y - cy))) || 1
          const bloom = ctx.createRadialGradient(cx, cy, reach * 0.15, cx, cy, reach)
          bloom.addColorStop(0, region.color)
          bloom.addColorStop(1, 'rgba(0, 0, 0, 0)')
          ctx.globalAlpha = region.alpha * 0.14
          ctx.fillStyle = bloom
          ctx.fill(region.path)
        } else {
          ctx.globalAlpha = region.alpha * 0.05
          ctx.fillStyle = region.color
          ctx.fill(region.path)
        }

        if (region.entered) {
          // Solid boundary — the region you are inside.
          ctx.globalAlpha = region.alpha * 0.6
          ctx.strokeStyle = region.color
          ctx.lineWidth = 1.2
          ctx.stroke(region.path)

          // Dotted graticule ring slightly outside the boundary.
          const cx = region.screen.reduce((s, p) => s + p.x, 0) / region.screen.length
          const cy = region.screen.reduce((s, p) => s + p.y, 0) / region.screen.length
          const outer = region.screen.map((p) => {
            const dx = p.x - cx
            const dy = p.y - cy
            const len = Math.hypot(dx, dy) || 1
            const offset = (6 * ratioNow) / pxPerUnit
            return { x: p.x + (dx / len) * offset, y: p.y + (dy / len) * offset }
          })
          const outerPath = new Path2D()
          const mid = (i: number) => {
            const p = outer[i]
            const q = outer[(i + 1) % outer.length]
            return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
          }
          outerPath.moveTo(mid(outer.length - 1).x, mid(outer.length - 1).y)
          for (let i = 0; i < outer.length; i += 1) {
            const m = mid(i)
            outerPath.quadraticCurveTo(outer[i].x, outer[i].y, m.x, m.y)
          }
          outerPath.closePath()
          ctx.globalAlpha = region.alpha * 0.32
          ctx.setLineDash([2, 6])
          ctx.lineWidth = 1
          ctx.stroke(outerPath)
          ctx.setLineDash([])
        } else {
          // Context: dotted hairline only.
          ctx.globalAlpha = region.alpha * 0.3
          ctx.setLineDash([2, 6])
          ctx.strokeStyle = region.color
          ctx.lineWidth = 1
          ctx.stroke(region.path)
          ctx.setLineDash([])
        }
        ctx.globalAlpha = 1
      }
      drawPulses()
    }

    // --- Click feedback: an expanding ripple radiates from the committed
    // node — instant, legible confirmation that the selection landed. ---
    const PULSE_MS = 520
    const pulses: Array<{ x: number; y: number; size: number; color: string; born: number }> = []
    const drawPulses = () => {
      const ctx = hull.getContext('2d')
      if (!ctx || pulses.length === 0) return
      const now = performance.now()
      for (const pulse of pulses) {
        const p = Math.min(1, (now - pulse.born) / PULSE_MS)
        const eased = 1 - Math.pow(1 - p, 3)
        // Outer wave + trailing wave + a one-shot flare.
        ctx.beginPath()
        ctx.arc(pulse.x, pulse.y, pulse.size + eased * 42, 0, Math.PI * 2)
        ctx.globalAlpha = Math.pow(1 - p, 1.5) * 0.5
        ctx.strokeStyle = pulse.color
        ctx.lineWidth = 1.6
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(pulse.x, pulse.y, pulse.size + eased * 24, 0, Math.PI * 2)
        ctx.globalAlpha = Math.pow(1 - p, 1.5) * 0.28
        ctx.lineWidth = 1
        ctx.stroke()
        if (p < 0.5) {
          const flare = ctx.createRadialGradient(
            pulse.x,
            pulse.y,
            pulse.size * 0.5,
            pulse.x,
            pulse.y,
            pulse.size * 2.1,
          )
          flare.addColorStop(0, pulse.color)
          flare.addColorStop(1, 'rgba(0, 0, 0, 0)')
          ctx.globalAlpha = (1 - p * 2) * 0.3
          ctx.fillStyle = flare
          ctx.beginPath()
          ctx.arc(pulse.x, pulse.y, pulse.size * 2.1, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.globalAlpha = 1
    }
    let pulseRaf: number | null = null
    const animatePulses = () => {
      if (pulseRaf !== null) return
      const tick = () => {
        pulseRaf = null
        const now = performance.now()
        for (let i = pulses.length - 1; i >= 0; i -= 1) {
          if (now - pulses[i].born >= PULSE_MS) pulses.splice(i, 1)
        }
        drawEnclosures()
        if (pulses.length > 0) pulseRaf = requestAnimationFrame(tick)
      }
      pulseRaf = requestAnimationFrame(tick)
    }
    const spawnPulse = (nodeId: string) => {
      const display = sigma.getNodeDisplayData(nodeId)
      if (!display) return
      const color =
        (sigma.getGraph().getNodeAttribute(nodeId, 'baseColor') as string | undefined) ??
        PALETTE.accent
      pulses.push({
        x: display.x,
        y: display.y,
        size: Math.max(6, Math.min(24, display.size ?? 10)),
        color,
        born: performance.now(),
      })
      if (pulses.length > 6) pulses.splice(0, pulses.length - 6)
      animatePulses()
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
        if (id) {
          spawnPulse(id)
          clickRef.current(id)
        }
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
      if (pulseRaf !== null) cancelAnimationFrame(pulseRaf)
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
  // Direction-aware choreography: descending into a region accelerates then
  // settles (approach); retreating starts immediately and glides out (standard).
  useEffect(() => {
    const universe = universeRef.current
    const sigma = sigmaRef.current
    if (!universe || !sigma) return
    const target = presentUniverse(view, hops, universe, index)
    applyPresentation(target, !motionRef.current)
    presentationRef.current = target

    const camera = computeFittedCamera(sigma, target)
    hintsRef.current[view.kind] = camera.ratio
    cameraRef.current = camera
    const goingDeeper = camera.ratio < sigma.getCamera().getState().ratio
    setEnclosureAlphas(target, !motionRef.current, goingDeeper)
    tweeningRef.current = !motionRef.current
    tweenCamera(sigma.getCamera(), camera, {
      durationMs: motionRef.current ? 0 : goingDeeper ? 680 : 540,
      reducedMotion: motionRef.current,
      easing: goingDeeper ? 'approach' : 'standard',
      renderStep: () => {
        const s = sigmaRef.current as unknown as { render: () => void } | null
        s?.render()
      },
      onDone: () => {
        tweeningRef.current = false
      },
    })
  }, [view, hops, index, computeFittedCamera, setEnclosureAlphas])

  // Presentation emphasis: legend highlight and hover focus share ONE renderer,
  // so both never fight over the same node colors. Hovering adds a soft
  // neighborhood spotlight — the hovered part and its direct connections keep
  // full color, everything else recedes. Visibility itself is never touched.
  useEffect(() => {
    const sigma = sigmaRef.current
    const universe = universeRef.current
    const presentation = presentationRef.current
    if (!sigma || !universe || !presentation) return
    const g = sigma.getGraph()

    const hovered = hoveredId && g.hasNode(hoveredId) ? hoveredId : null
    g.forEachNode((node) => {
      if (g.getNodeAttribute(node, 'highlighted')) g.setNodeAttribute(node, 'highlighted', false)
    })
    if (hovered) g.setNodeAttribute(hovered, 'highlighted', true)

    // One-hop spotlight in the semantic graph (includes group anchors).
    const spotlight = hovered ? new Set<string>([hovered, ...g.neighbors(hovered)]) : null

    const legendMatches = (edgeId: string): boolean => {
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

    const nodeTouchesLegend = (nodeId: string, baseColor: string): boolean => {
      if (highlight?.kind === 'relationship') return g.edges(nodeId).some((e) => legendMatches(e))
      if (highlight?.kind === 'group')
        return (
          baseColor !== undefined &&
          (g.getNodeAttribute(nodeId, 'groupKey') === highlight.groupId ||
            g.edges(nodeId).some((e) => legendMatches(e)))
        )
      return true
    }

    for (const node of universe.nodes) {
      const present = presentation.nodes.get(node.id)
      if (!present) continue
      const attrs = g.getNodeAttributes(node.id) as { baseColor: string; labelFull: string }
      if (!present.visible) continue
      const legendTouch = highlight == null || nodeTouchesLegend(node.id, attrs.baseColor)
      const spotlightTouch = spotlight == null || spotlight.has(node.id)
      if (legendTouch && spotlightTouch) {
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
      const [source, target] = g.extremities(edge.id)
      const spotlightTouch = spotlight == null || source === hovered || target === hovered
      if (legendMatches(edge.id) && spotlightTouch) {
        g.setEdgeAttribute(edge.id, 'color', present.dimmed ? PALETTE.dimEdge : edgeColor(present.role))
        g.setEdgeAttribute(edge.id, 'size', present.size)
      } else {
        g.setEdgeAttribute(edge.id, 'color', PALETTE.dimEdge)
        g.setEdgeAttribute(edge.id, 'size', Math.max(0.4, present.size * 0.5))
      }
    }

    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }, [highlight, hoveredId, view, hops])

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

      <div
        className={`graph-watermark${graph.repository.source === 'synthetic' ? '' : ' real'}`}
        data-testid="synthetic-watermark"
      >
        {graph.repository.source === 'synthetic'
          ? 'SYNTHETIC DATA — fixture graph, not a real repository'
          : graph.repository.source === 'github'
            ? `ANALYZED FROM GITHUB${' · '}revision ${(graph.repository.revision ?? '').slice(0, 10)} · parse-only, never executed`
            : 'LOCAL ANALYSIS'}
      </div>
    </div>
  )
}

type ViewModelEdgeRole = Parameters<typeof edgeColor>[0]

/**
 * Observatory-style hover treatment: a precise double ring around the node and
 * a dark glass label chip — replaces Sigma's default white hover box.
 */
interface HoverDrawData {
  x: number
  y: number
  size: number
  label: string
  color: string
}
function drawHoverInstrument(
  context: CanvasRenderingContext2D,
  data: HoverDrawData,
  settings: { labelSize: number; labelFont: string; labelWeight: string },
) {
  const { x, y, size, label, color } = data
  // Depth glow: a quiet radial bloom that ties the node to its rings.
  const glowR = size + 16
  const bloom = context.createRadialGradient(x, y, Math.max(2, size * 0.6), x, y, glowR)
  bloom.addColorStop(0, glowOf(color, 0.18))
  bloom.addColorStop(0.55, glowOf(color, 0.07))
  bloom.addColorStop(1, glowOf(color, 0))
  context.beginPath()
  context.arc(x, y, glowR, 0, Math.PI * 2)
  context.fillStyle = bloom
  context.globalAlpha = 1
  context.fill()

  // Emphasis rings — crisp, not glowing.
  context.beginPath()
  context.arc(x, y, size + 3.5, 0, Math.PI * 2)
  context.strokeStyle = color
  context.globalAlpha = 0.9
  context.lineWidth = 1.6
  context.stroke()
  context.beginPath()
  context.arc(x, y, size + 7.5, 0, Math.PI * 2)
  context.globalAlpha = 0.28
  context.lineWidth = 1
  context.stroke()
  context.globalAlpha = 1

  if (!label) return
  const fontSize = settings.labelSize + 1
  context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
  const textWidth = context.measureText(label).width
  const padX = 10
  const padY = 6
  const chipW = textWidth + padX * 2
  const chipH = fontSize + padY * 2
  const chipX = x + size + 9
  const chipY = y - chipH / 2
  context.save()
  context.shadowColor = 'rgba(4, 8, 12, 0.55)'
  context.shadowBlur = 12
  context.shadowOffsetY = 2
  context.beginPath()
  if (typeof context.roundRect === 'function') context.roundRect(chipX, chipY, chipW, chipH, 7)
  else context.rect(chipX, chipY, chipW, chipH)
  context.fillStyle = 'rgba(13, 19, 28, 0.94)'
  context.fill()
  context.restore()
  context.strokeStyle = color
  context.globalAlpha = 0.55
  context.lineWidth = 1
  context.stroke()
  context.globalAlpha = 1
  context.fillStyle = '#e8eef4'
  context.textBaseline = 'middle'
  context.fillText(label, chipX + padX, y + 0.5)
}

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
