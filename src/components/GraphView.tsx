/**
 * Graph pane — persistent universe renderer on a warm-paper canvas.
 *
 * ONE Sigma instance and ONE graphology graph hold the whole architectural
 * universe. Semantic navigation (overview -> group -> focus -> back) never
 * rebuilds the renderer: it applies a presentation derived by
 * src/graph/universe.ts — positions, visibility, sizes — and animates the
 * constellation re-forming while the camera travels.
 *
 * Visual system ("Drafting Table"):
 * - warm paper canvas with a survey grid;
 * - group hubs sit inside dashed survey rings with module ticks and hand-drawn
 *   mono labels (the cartographic layer below);
 * - import direction is always explicit: aggregate trunks are arrowed, every
 *   hover draws flow markers along the connected edges;
 * - vermilion is reserved for impact + selection, blueprint blue for usage.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './GraphView.css'
import { useDialogFocus } from '../lib/dialogFocus'
import { drawLocator } from './GraphLocator'
import { intersects, labelBudget, placeLabel, type Box } from '../graph/plateLabels'
import Graph from 'graphology'
import Sigma from 'sigma'
import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import type { DiffOverlay } from '../graph/compare'
import { hoverInfoFor } from '../graph/viewModel'
import { buildUniverse, overviewDensity, presentUniverse } from '../graph/universe'
import type { UniverseBuild, UniversePresentation } from '../graph/universe'
import type { LegendHighlight } from '../graph/legend'
import { fitCamera } from '../graph/cameraFit'
import type { FitPoint } from '../graph/cameraFit'
import { semanticZoomAction } from '../graph/semanticZoom'
import type { ZoomLevelHints } from '../graph/semanticZoom'
import { convexHull, expandHull } from '../graph/geometry'
import { neighborhood } from '../graph/traversal'
import { edgeColor, glowOf, MONO_STACK, nodeColor, PALETTE } from '../theme'
import { cancelCameraTween, tweenCamera } from '../lib/cameraTween'
import { createTransitionPlayer, scalarTask } from '../lib/transitionPlayer'
import { webglAvailable, webglCreationFailedMessage, webglUnavailableMessage } from '../lib/webgl'
import type { View } from '../state/navigation'

const INVISIBLE = PALETTE.bg
const ZOOM_FACTOR = 1.6
/** Clearance for a node label above its radius, in viewport px. */
const LABEL_PAD = 15
/** Reserved viewport margins for overlays (marginalia rail right, controls bottom). */
const FRAME_PAD_WIDE = { left: 26, right: 300, top: 22, bottom: 92 }
const FRAME_PAD_NARROW = { left: 14, right: 14, top: 14, bottom: 140 }
/** Phone labels can now use either side. Keep the plate below the metadata. */
const FRAME_PAD_PHONE = { left: 10, right: 10, top: 116, bottom: 84 }
const NARROW_BREAKPOINT = 900

interface GraphViewProps {
  providedUniverse?: UniverseBuild
  graph: RepositoryGraph
  index: GraphIndex
  groupColorMap: Map<string, string>
  view: View
  hops: 1 | 2
  highlight: LegendHighlight
  reducedMotion: boolean
  /**
   * M5 rehearsal emphasis: changed modules (vermilion — the reserved impact +
   * selection hue), candidates by hop distance (undimmed; 1-hop candidates
   * keep labels), everything else dimmed. Derived from the pure engine plan.
   */
  rehearsalView: { changed: string[]; candidateHops: Map<string, number> } | null
  /**
   * M6 comparison marks, drawn on the cartography layer: added nodes (moss ring
   * + "+"), content-modified nodes (ochre dashed ring + "~"), added import
   * edges (moss dashed arrow) and removed import edges (ghosted ink dashes with
   * an arrowhead on the before side). Ghosts are overlay only — they are not
   * part of the after graph and never participate in traversal.
   */
  diffOverlay?: DiffOverlay | null
  onNodeClick: (id: string) => void
  /** Semantic zoom-out: one level back (group -> overview, focus -> group). */
  onBack: () => void
}

interface FocusRings {
  one: string[]
  two: string[]
}

export function GraphView({
  providedUniverse,
  graph,
  index,
  groupColorMap,
  view,
  hops,
  highlight,
  reducedMotion,
  rehearsalView,
  diffOverlay = null,
  onNodeClick,
  onBack,
}: GraphViewProps) {
  const paneRef = useRef<HTMLDivElement>(null)
  const locatorRef = useRef<HTMLCanvasElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [locator, setLocator] = useState(false)
  const rehearsing = !!rehearsalView
  useLayoutEffect(() => {
    const pane = paneRef.current
    const card = pane?.parentElement?.querySelector<HTMLElement>('.rehearsal-card')
    if (!pane || !card || !rehearsing) return
    const observer = new ResizeObserver(() => {
      pane.style.setProperty('--card-space', (card.offsetHeight + 20) + 'px')
    })
    observer.observe(card)
    return () => {
      observer.disconnect()
      pane.style.removeProperty('--card-space')
    }
  }, [rehearsing])
  useDialogFocus(expanded, paneRef)
  useEffect(() => {
    if (!expanded) return
    const siblings: HTMLElement[] = []
    for (let el: HTMLElement | null = paneRef.current; el?.parentElement && el !== document.body; el = el.parentElement) {
      for (const sibling of el.parentElement.children) {
        if (sibling !== el && sibling instanceof HTMLElement && !sibling.inert) {
          siblings.push(sibling)
          sibling.inert = true
        }
      }
    }
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === '/') {
        event.stopPropagation()
        event.preventDefault()
        if (event.key === 'Escape') setExpanded(false)
      }
    }
    window.addEventListener('keydown', handle, true)
    return () => {
      window.removeEventListener('keydown', handle, true)
      for (const sibling of siblings) sibling.inert = false
    }
  }, [expanded])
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
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const colorsRef = useRef(groupColorMap)
  colorsRef.current = groupColorMap
  const diffRef = useRef<DiffOverlay | null>(null)
  diffRef.current = diffOverlay
  /** GPU picking probe: 'native' in real browsers; some embedded panes cannot
   *  read back the picking framebuffer, so a CPU fallback takes over there. */
  const pickingModeRef = useRef<'probing' | 'native' | 'fallback'>('probing')
  const hoveredIdRef = useRef<string | null>(null)
  const overlayTickRef = useRef<(() => void) | null>(null)
  const focusRingsRef = useRef<FocusRings | null>(null)
  /** Screen radius of each visible area plate, filled by the cartography pass. */
  const groupRadiusRef = useRef<Map<string, number>>(new Map())

  const mouseRef = useRef({ x: 0, y: 0 })
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })
  /** Non-null when the WebGL renderer cannot start on this machine/browser. */
  const [rendererUnavailable, setRendererUnavailable] = useState<string | null>(null)
  /** Screen-space leader from a hovered hub to its annotation. Drawn on the
   *  cartography layer so label plates cover it instead of being struck by it. */
  const hoverLeaderRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const hoverInfo = useMemo(() => (hoveredId ? hoverInfoFor(index, hoveredId) : null), [index, hoveredId])
  const density = useMemo(
    () => overviewDensity(graph.nodes.length, graph.edges.length, Math.max(0, ...graph.groups.map((g) => g.nodeIds.length))),
    [graph],
  )

  /**
   * Place the hover annotation beside its node in the quadrant with the fewest
   * neighbours under it, then clamp to the plate. The old fixed `+18/+16`
   * offset always covered whatever happened to sit to the lower-right, which is
   * exactly where most imported modules are drawn.
   */
  useLayoutEffect(() => {
    const tooltip = tooltipRef.current
    const sigma = sigmaRef.current
    const container = containerRef.current
    const presentation = presentationRef.current
    const universe = universeRef.current
    if (!hoveredId) {
      hoverLeaderRef.current = null
      return
    }
    if (!tooltip || !sigma || !container || !presentation || !universe) return
    const display = sigma.getNodeDisplayData(hoveredId)
    if (!display) return
    const anchor = sigma.framedGraphToViewport({ x: display.x, y: display.y })
    const width = container.clientWidth
    const height = container.clientHeight
    const w = tooltip.offsetWidth
    const h = tooltip.offsetHeight
    if (w === 0 || h === 0) return
    const margin = 8
    const gap = Math.max(6, display.size ?? 6) + 14
    const isHub = universe.nodes.find((node) => node.id === hoveredId)?.kind === 'group'
    const ring = isHub ? groupRadiusRef.current.get(hoveredId) : undefined
    // A hub sits inside its own survey ring; place its annotation outside that
    // territory, where there are no member files to cover. File nodes use a
    // close offset and let the overlap score choose the quadrant.
    const reach = isHub && ring ? ring + 14 : gap
    // Wide plates reserve the right-hand marginalia rail for the legend and the
    // selection card; an annotation under that rail would be unreadable.
    const rightEdge = width >= NARROW_BREAKPOINT ? width - 296 : width - margin
    const maxX = Math.max(margin, rightEdge - w)
    const maxY = Math.max(margin, height - h - margin)
    const clampX = (x: number) => Math.min(Math.max(margin, x), maxX)
    const clampY = (y: number) => Math.min(Math.max(margin, y), maxY)
    const candidates: { x: number; y: number }[] = []
    // Near ring first, then a wider ring, so a crowded neighbourhood can still
    // find paper that covers neither a node nor its label.
    for (const r of [reach, reach + 28, reach + 64]) {
      candidates.push(
        { x: anchor.x + r, y: anchor.y - h / 2 },
        { x: anchor.x - r - w, y: anchor.y - h / 2 },
        { x: anchor.x - w / 2, y: anchor.y - r - h },
        { x: anchor.x - w / 2, y: anchor.y + r },
        { x: anchor.x + r, y: anchor.y - r - h },
        { x: anchor.x - r - w, y: anchor.y - r - h },
        { x: anchor.x + r, y: anchor.y + r },
        { x: anchor.x - r - w, y: anchor.y + r },
      )
    }
    // Every visible node is an obstacle rectangle: its dot plus the label drawn
    // to its right. The hovered node counts too: clamping can otherwise slide
    // the note back over the very node it describes.
    const obstacles: { x0: number; y0: number; x1: number; y1: number; own: boolean }[] = []
    for (const node of universe.nodes) {
      const present = presentation.nodes.get(node.id)
      if (!present?.visible) continue
      const other = sigma.getNodeDisplayData(node.id)
      if (!other) continue
      const p = sigma.framedGraphToViewport({ x: other.x, y: other.y })
      const radius = Math.max(4, (other.size ?? 4) * 0.75) + 5
      const labelW = present.label ? Math.min(present.label.length * 7.4, 150) + 10 : 0
      obstacles.push({
        x0: p.x - radius,
        y0: p.y - Math.max(radius, 9),
        x1: p.x + radius + labelW,
        y1: p.y + Math.max(radius, 9),
        own: node.id === hoveredId,
      })
    }
    let best = { x: clampX(candidates[0].x), y: clampY(candidates[0].y), score: Number.POSITIVE_INFINITY }
    // The plate readout is an opaque overlay; do not park the annotation on it.
    const uiRects = [{ x: 14, y: 12, w: 286, h: 96 }]
    for (const candidate of candidates) {
      const x = clampX(candidate.x)
      const y = clampY(candidate.y)
      // Moving away from the chosen side costs a little; covering a neighbour
      // costs a lot, so the annotation prefers empty paper over a tidy offset.
      let score = (Math.abs(x - candidate.x) + Math.abs(y - candidate.y)) * 3
      for (const rect of uiRects) {
        const overlap =
          Math.max(0, Math.min(x + w, rect.x + rect.w) - Math.max(x, rect.x)) *
          Math.max(0, Math.min(y + h, rect.y + rect.h) - Math.max(y, rect.y))
        score += overlap * 0.4
      }
      for (const o of obstacles) {
        const ox = Math.min(x + w, o.x1) - Math.max(x, o.x0)
        const oy = Math.min(y + h, o.y1) - Math.max(y, o.y0)
        if (ox > 0 && oy > 0) score += (o.own ? 4000 : 150) + ox * oy * 0.5
      }
      // Prefer the nearer ring when two spots are otherwise equally clear.
      score += (candidates.indexOf(candidate) / 8) | 0

      if (score < best.score) best = { x, y, score }
    }
    setTooltipPos((previous) =>
      previous.x === best.x && previous.y === best.y ? previous : { x: best.x, y: best.y },
    )
    // A hub's annotation has to leave the survey ring, so it can land well away
    // from the station it describes. Draftsmen solve that with a leader line:
    // a thin rule from the node to the note, so the association is explicit.
    const nearestX = Math.min(Math.max(anchor.x, best.x), best.x + w)
    const nearestY = Math.min(Math.max(anchor.y, best.y), best.y + h)
    const distance = Math.hypot(nearestX - anchor.x, nearestY - anchor.y)
    const rim = Math.max(5, display.size ?? 5)
    if (isHub && distance > rim + 22) {
      const ux = (nearestX - anchor.x) / distance
      const uy = (nearestY - anchor.y) / distance
      hoverLeaderRef.current = {
        x1: anchor.x + ux * (rim + 3),
        y1: anchor.y + uy * (rim + 3),
        x2: nearestX - ux * 3,
        y2: nearestY - uy * 3,
      }
    } else {
      hoverLeaderRef.current = null
    }
  }, [hoveredId])

  /** Viewport-space projector for normalized coordinates under a hypothetical camera. */
  const project = useCallback(
    (sigma: Sigma, point: { x: number; y: number }, camera: { x: number; y: number; ratio: number }) =>
      sigma.framedGraphToViewport(point, { cameraState: { ...camera, angle: 0 } }),
    [],
  )

  /** Bounds-aware camera for a presentation: fit the nodes marked for framing
   *  (the composed constellation) with overlay reserves and territory clearance. */
  const computeFittedCamera = useCallback(
    (sigma: Sigma, target: UniversePresentation): { x: number; y: number; ratio: number } => {
      const universe = universeRef.current
      if (!universe) return { x: 0.5, y: 0.5, ratio: 1.08 }
      const container = containerRef.current
      const width = container?.clientWidth ?? 1200
      const height = container?.clientHeight ?? 640
      const narrow = width < NARROW_BREAKPOINT
      const full = paneRef.current?.classList.contains('expanded')
      const pad = full ? { left: 18, right: 18, top: 56, bottom: 76 }
        : width < 640 ? FRAME_PAD_PHONE : narrow ? FRAME_PAD_NARROW : FRAME_PAD_WIDE
      const groupView = viewRef.current.kind === 'group'

      const points: FitPoint[] = []
      const span = universe.frame.maxSpan || 1
      for (const node of universe.nodes) {
        const present = target.nodes.get(node.id)
        if (!present || !present.visible || !present.fit) continue
        // An entered area encloses its members in a surveyed ring: reserve the
        // ring and label instead of framing only the file centres.
        const clearance = groupView && node.kind === 'module' ? 38 : LABEL_PAD
        points.push({ x: present.nx, y: present.ny, pad: present.size * 1.9 + clearance })
        // Group plates carry a survey ring + label below: reserve that footprint
        // so framing never clips the cartography.
        if (node.kind === 'group' && !groupView) {
          const reach = ((universe.territory.get(node.id) ?? 0.3) + (narrow ? 0.04 : 0.12)) / span
          points.push(
            { x: present.nx + reach, y: present.ny, pad: 6 },
            { x: present.nx - reach, y: present.ny, pad: 6 },
            { x: present.nx, y: present.ny + reach, pad: 8 },
            { x: present.nx, y: present.ny - reach, pad: 6 },
          )
        }
      }
      const fitted = fitCamera(
        points,
        {
          width,
          height,
          ...pad,
          minRatio: 0.16,
          maxRatio: 6,
        },
        (p, cam) => project(sigma, p, cam),
      )
      return fitted
    },
    [project],
  )

  /** Target enclosure opacity per group for a presentation (containment cue). */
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
        if (viewNow.kind === 'group') alpha = viewNow.groupId === node.id ? 1 : 0.24
        else if (viewNow.kind === 'focus') alpha = focusGroup === node.id ? 0.62 : 0.18
        else alpha = 0.5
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
          tasks.push(scalarTask(from, goal, (v) => enclosureAlphaRef.current.set(groupId, v), goingDeeper ? 680 : 520))
        }
      }
      if (animate && tasks.length > 0 && alphaPlayer) alphaPlayer.play(tasks)
    },
    [enclosureTargets],
  )

  /** Apply a presentation target; animate re-composition of the constellation. */
  function applyPresentation(target: UniversePresentation, animate: boolean) {
    const sigma = sigmaRef.current
    const universe = universeRef.current
    if (!sigma || !universe) return
    const g = sigma.getGraph()
    const player = playerRef.current
    const nextVisible = new Set<string>()
    const nextVisibleEdges = new Set<string>()
    const tasks = [] as Parameters<NonNullable<typeof player>['play']>[0]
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
      const isFocusNode =
        viewRef.current.kind === 'focus' && viewRef.current.moduleId === node.id
      const finalColor = present.visible
        ? isFocusNode
          ? PALETTE.ink
          : present.dimmed
            ? PALETTE.dimNode
            : attrs.baseColor
        : INVISIBLE
      const finalSize = present.visible ? present.size : 0.001
      const finalLabel = present.visible ? present.label : ''

      const currentX = g.getNodeAttribute(node.id, 'x') as number
      const currentY = g.getNodeAttribute(node.id, 'y') as number
      const emerging = animate && present.visible && !visibleRef.current.has(node.id)
      const moving = Math.hypot(present.x - currentX, present.y - currentY) > 0.0005

      if (emerging) {
        const delay = Math.min(360, emergingCount * 26)
        emergingCount += 1
        const anchor =
          g.hasNode(node.groupKey) && Number.isFinite(g.getNodeAttribute(node.groupKey, 'x'))
            ? {
                x: g.getNodeAttribute(node.groupKey, 'x') as number,
                y: g.getNodeAttribute(node.groupKey, 'y') as number,
              }
            : { x: node.x, y: node.y }
        g.setNodeAttribute(node.id, 'x', anchor.x)
        g.setNodeAttribute(node.id, 'y', anchor.y)
        g.setNodeAttribute(node.id, 'size', 0.001)
        g.setNodeAttribute(node.id, 'color', INVISIBLE)
        g.setNodeAttribute(node.id, 'label', '')
        tasks.push(
          scalarTask(anchor.x, present.x, (v) => g.setNodeAttribute(node.id, 'x', v), 560, delay),
          scalarTask(anchor.y, present.y, (v) => g.setNodeAttribute(node.id, 'y', v), 560, delay),
          scalarTask(0.001, finalSize, (v) => g.setNodeAttribute(node.id, 'size', v), 520, delay),
          {
            apply: (t) => g.setNodeAttribute(node.id, 'color', t < 1 ? mix(INVISIBLE, finalColor, t) : finalColor),
            durationMs: 480,
            delayMs: delay,
          },
        )
        tasks.push({
          apply: (t) => g.setNodeAttribute(node.id, 'label', t >= 1 ? finalLabel : ''),
          durationMs: 1,
          delayMs: delay + 500,
        })
      } else if (animate && present.visible && moving) {
        const delay = Math.min(180, emergingCount * 10)
        tasks.push(
          scalarTask(currentX, present.x, (v) => g.setNodeAttribute(node.id, 'x', v), 620, delay),
          scalarTask(currentY, present.y, (v) => g.setNodeAttribute(node.id, 'y', v), 620, delay),
          {
            apply: (t) => {
              g.setNodeAttribute(node.id, 'size', 0.001 + (finalSize - 0.001) * t)
              g.setNodeAttribute(node.id, 'color', t < 1 ? mix(INVISIBLE, finalColor, t) : finalColor)
            },
            durationMs: 420,
            delayMs: delay,
          },
        )
        tasks.push({
          apply: (t) => g.setNodeAttribute(node.id, 'label', t >= 1 ? finalLabel : ''),
          durationMs: 1,
          delayMs: delay + 430,
        })
      } else {
        g.setNodeAttribute(node.id, 'x', present.x)
        g.setNodeAttribute(node.id, 'y', present.y)
        g.setNodeAttribute(node.id, 'size', finalSize)
        g.setNodeAttribute(node.id, 'color', finalColor)
        g.setNodeAttribute(node.id, 'label', finalLabel)
      }
    }

    for (const edge of universe.edges) {
      const present = target.edges.get(edge.id)
      if (!present) continue
      if (present.visible) nextVisibleEdges.add(edge.id)
      g.setEdgeAttribute(edge.id, 'hidden', !present.visible)
      g.setEdgeAttribute(edge.id, 'role', present.role)
      g.setEdgeAttribute(
        edge.id,
        'color',
        present.visible ? (present.dimmed ? PALETTE.dimEdge : edgeColor(present.role)) : INVISIBLE,
      )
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

  // Disconnect Sigma before React detaches the canvas on revision changes.
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    // A browser can refuse WebGL entirely (disabled, blocklisted driver,
    // locked-down embed). Sigma would throw while creating its renderer, which
    // would leave a blank pane. Say so plainly and keep the text surfaces.
    if (!webglAvailable()) {
      setRendererUnavailable(webglUnavailableMessage())
      return
    }
    const universe = providedUniverse ?? buildUniverse(graph, index)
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
        kind: node.kind,
        labelFull: node.label,
      })
    }
    for (const edge of universe.edges) {
      g.addEdgeWithKey(edge.id, edge.source, edge.target, {
        color: INVISIBLE,
        size: 0.05,
        type: edge.kind === 'aggregate' ? 'arrow' : 'line',
        baseSize: edge.kind === 'aggregate' ? 1.5 + Math.min(2.6, edge.count * 0.34) : 1.35,
        role: 'cross-group',
      })
    }

    const busy = () => viewRef.current.kind === 'focus' && visibleEdgesRef.current.size > 52
    let labelBoxes: Box[] = []
    let labelCount = 0
    let overlayCount = 0
    let frame: Box
    let sigma: Sigma
    try {
      sigma = new Sigma(g, container, {
        renderEdgeLabels: false,
        nodeReducer: (id, data) => {
          const current = viewRef.current
          if (current.kind === 'focus' && presentationRef.current?.nodes.get(id)?.dimmed) {
            return { ...data, size: Math.min(1.6, data.size * 0.4), color: 'rgba(92,83,69,0.18)' }
          }
          if (!busy() || current.kind !== 'focus' || current.moduleId === id) return data
          return { ...data, size: data.size * 0.31 }
        },
        edgeReducer: (_, data) => busy() ? { ...data, size: data.size * 0.32 } : data,
        minEdgeThickness: 0.35,
        labelColor: { color: PALETTE.label },
        labelFont: MONO_STACK,
        labelSize: 11.5,
        labelWeight: '500',
        labelRenderedSizeThreshold: 2.1,
        minCameraRatio: 0.06,
        maxCameraRatio: 6,
        defaultEdgeType: 'line',
        defaultDrawNodeHover: drawHoverInstrument as never,
        defaultDrawNodeLabel: (ctx, data, settings) => {
          if (!frame || labelCount >= labelBudget(frame.x1, frame.y1)) return
          if (drawPlatedNodeLabel(ctx, data, settings, frame, labelBoxes)) labelCount++
        },
      })
    } catch (error) {
      // Context creation can also fail after the probe (lost context, driver
      // reset). Same honest fallback instead of a blank plate.
      setRendererUnavailable(
        webglCreationFailedMessage(error instanceof Error ? error.message : String(error)),
      )
      return
    }
    sigmaRef.current = sigma
    sigma.on('beforeRender', () => {
      const { width, height } = sigma.getDimensions()
      const rail = width >= NARROW_BREAKPOINT && !paneRef.current?.classList.contains('expanded')
      frame = { x0: 8, x1: width - (rail ? 300 : 8), y0: 8, y1: height - 58 }
      labelCount = 0
      labelBoxes = []
      const origin = container.getBoundingClientRect()
      for (const el of paneRef.current?.querySelectorAll('.canvas-readout,.graph-watermark,.graph-controls,.locator') ?? []) {
        const r = el.getBoundingClientRect()
        labelBoxes.push({ x0: r.left - origin.left, y0: r.top - origin.top, x1: r.right - origin.left, y1: r.bottom - origin.top })
      }
      overlayCount = labelBoxes.length
      for (const id of visibleRef.current) {
        const node = sigma.getNodeDisplayData(id)
        if (!node || node.size < 1) continue
        const { x, y } = sigma.framedGraphToViewport(node)
        const r = Math.max(0, sigma.scaleSize(node.size) - 2)
        labelBoxes.push({ x0: x - r, x1: x + r, y0: y - r, y1: y + r })
      }
    })

    // One fixed coordinate frame for every semantic level. Without this Sigma
    // re-normalizes against the CURRENT node extent whenever the graph is
    // refreshed, so a camera fitted after a group/focus layout would use that
    // layout's tiny bounding box and settle at a different zoom than the same
    // view fitted on first entry. The custom bbox keeps framed coordinates
    // stable while nodes animate between compositions.
    sigma.setCustomBBox({
      x: [universe.frame.minX, universe.frame.maxX],
      y: [universe.frame.minY, universe.frame.maxY],
    })

    sigma.on('clickNode', ({ node, event }) => {
      if (pickingModeRef.current === 'fallback') return
      node = nodeAtPx(event.x, event.y) ?? node
      // The node under the cursor is about to be re-composed; keeping hover
      // would show a stale annotation and dim the new view around the old hub.
      hoveredIdRef.current = null
      setHoveredId(null)
      spawnPulse(node)
      clickRef.current(node)
    })
    sigma.on('clickStage', () => {
      hoveredIdRef.current = null
      setHoveredId(null)
    })
    sigma.on('enterNode', ({ node, event }) => {
      node = nodeAtPx(event.x, event.y) ?? node
      hoveredIdRef.current = node
      setHoveredId(node)
    })
    sigma.on('leaveNode', () => {
      hoveredIdRef.current = null
      setHoveredId(null)
    })

    // ---- 2D cartographic layers -------------------------------------------
    // Under the WebGL nodes: territory washes. Above: survey rings, group
    // labels, flow markers, click pulses. Both are pointer-transparent.
    const hull = document.createElement('canvas')
    hull.setAttribute('data-testid', 'group-enclosures')
    Object.assign(hull.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      width: '100%',
      height: '100%',
      zIndex: '0',
    } satisfies Partial<CSSStyleDeclaration>)

    const overlay = document.createElement('canvas')
    overlay.setAttribute('data-testid', 'graph-cartography')
    Object.assign(overlay.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      width: '100%',
      height: '100%',
    } satisfies Partial<CSSStyleDeclaration>)

    container.insertBefore(hull, container.firstChild)
    // Sigma paints edges, nodes and labels on separate stacked canvases. The
    // cartography layer must sit above the edges/nodes (rings, spokes and flow
    // marks describe them) but BELOW the labels canvas, so no drawn line can
    // ever strike through a file name. Hover rings move under the labels for
    // the same reason; the mouse layer stays on top for picking.
    const labelsLayer = container.querySelector('.sigma-labels')
    const hoversLayer = container.querySelector('.sigma-hovers')
    const hoverNodesLayer = container.querySelector('.sigma-hoverNodes')
    if (labelsLayer) container.insertBefore(overlay, labelsLayer)
    else container.appendChild(overlay)
    if (labelsLayer && hoversLayer) container.insertBefore(hoversLayer, labelsLayer)
    if (labelsLayer && hoverNodesLayer) container.insertBefore(hoverNodesLayer, labelsLayer)
    hullCanvasRef.current = hull
    overlayCanvasRef.current = overlay

    const sizeCanvases = () => {
      const dpr = window.devicePixelRatio || 1
      for (const canvas of [hull, overlay]) {
        canvas.width = Math.max(1, Math.round(container.clientWidth * dpr))
        canvas.height = Math.max(1, Math.round(container.clientHeight * dpr))
        canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
    }
    sizeCanvases()

    /** Territory washes under the nodes — bounded, tinted, unmistakably a place. */
    const drawEnclosures = () => {
      const ctx = hull.getContext('2d')
      const presentation = presentationRef.current
      if (!ctx || !presentation) return
      const width = container.clientWidth
      const height = container.clientHeight
      ctx.clearRect(0, 0, width, height)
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
        const entered = alpha >= 0.8
        const padUnits = ((entered ? 22 : 26) * ratioNow) / pxPerUnit
        const hullPts = expandHull(convexHull(points), padUnits)
        if (hullPts.length < 2) continue
        const screen = hullPts.map((p) => sigma.framedGraphToViewport(p))
        const path = new Path2D()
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
          color: colorsRef.current.get(node.id) ?? '#7A7162',
          alpha,
          entered,
          path,
          screen,
        })
      }

      regions.sort((r1, r2) => Number(r1.entered) - Number(r2.entered))
      for (const region of regions) {
        if (region.entered) {
          const cx = region.screen.reduce((s, p) => s + p.x, 0) / region.screen.length
          const cy = region.screen.reduce((s, p) => s + p.y, 0) / region.screen.length
          const reach = Math.max(...region.screen.map((p) => Math.hypot(p.x - cx, p.y - cy))) || 1
          const wash = ctx.createRadialGradient(cx, cy, reach * 0.1, cx, cy, reach)
          wash.addColorStop(0, region.color)
          wash.addColorStop(1, 'rgba(255,255,255,0)')
          ctx.globalAlpha = region.alpha * 0.09
          ctx.fillStyle = wash
          ctx.fill(region.path)
          ctx.globalAlpha = region.alpha * 0.05
          ctx.fillStyle = region.color
          ctx.fill(region.path)
          // Entered plates take their boundary from the drafted survey ring in
          // the cartography layer; a second hull outline would double it.
        } else {
          ctx.globalAlpha = region.alpha * 0.05
          ctx.fillStyle = region.color
          ctx.fill(region.path)
          ctx.globalAlpha = region.alpha * 0.3
          ctx.setLineDash([3, 6])
          ctx.strokeStyle = region.color
          ctx.lineWidth = 1
          ctx.stroke(region.path)
          ctx.setLineDash([])
        }
        ctx.globalAlpha = 1
      }
    }

    // ---- cartography: rings, drafted labels, flow markers -----------------
    const labelFont = (size: number, weight = 600) => `${weight} ${size}px ${MONO_STACK}`
    const setLetterSpacing = (ctx: CanvasRenderingContext2D, value: string) => {
      const target = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
      if ('letterSpacing' in target) target.letterSpacing = value
    }
    const inkLabel = (
      ctx: CanvasRenderingContext2D,
      text: string,
      x: number,
      y: number,
      color: string,
      size = 10,
      align: CanvasTextAlign = 'center',
    ) => {
      ctx.font = labelFont(size)
      setLetterSpacing(ctx, '0.12em')
      ctx.textAlign = align
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 3.5
      ctx.strokeStyle = PALETTE.paper
      ctx.globalAlpha = 0.92
      ctx.strokeText(text, x, y)
      ctx.globalAlpha = 1
      ctx.fillStyle = color
      ctx.fillText(text, x, y)
      setLetterSpacing(ctx, '0px')
    }
    const dashedCircle = (
      ctx: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      radius: number,
      color: string,
      alpha: number,
      dash: number[] = [2, 5],
    ) => {
      ctx.beginPath()
      ctx.arc(cx, cy, radius, 0, Math.PI * 2)
      ctx.setLineDash(dash)
      ctx.strokeStyle = color
      ctx.globalAlpha = alpha
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }
    const crosshair = (ctx: CanvasRenderingContext2D, cx: number, cy: number, reach: number, color: string) => {
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.globalAlpha = 0.55
      ctx.beginPath()
      ctx.moveTo(cx - reach, cy)
      ctx.lineTo(cx + reach, cy)
      ctx.moveTo(cx, cy - reach)
      ctx.lineTo(cx, cy + reach)
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    interface ScreenPoint {
      x: number
      y: number
      size: number
    }
    const screenOf = (id: string): ScreenPoint | null => {
      const display = sigma.getNodeDisplayData(id)
      if (!display) return null
      const v = sigma.framedGraphToViewport({ x: display.x, y: display.y })
      return { x: v.x, y: v.y, size: display.size ?? 6 }
    }
    /** M6 diff marks. Overlay only: nothing here changes graph structure. */
    const arrowHead = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      angle: number,
      size: number,
      color: string,
      alpha: number,
    ) => {
      ctx.save()
      ctx.fillStyle = color
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x - Math.cos(angle - 0.42) * size, y - Math.sin(angle - 0.42) * size)
      ctx.lineTo(x - Math.cos(angle + 0.42) * size, y - Math.sin(angle + 0.42) * size)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
    const drawDiffOverlay = (ctx: CanvasRenderingContext2D) => {
      const diff = diffRef.current
      const presentation = presentationRef.current
      if (!diff || !presentation) return
      const visible = (id: string) => presentation.nodes.get(id)?.visible === true &&
        (!providedUniverse || !presentation.nodes.get(id)?.dimmed)

      // Removed imports: a ghost rule with an arrowhead pointing at the module
      // the before revision imported. Drawn under the after graph's own marks.
      for (const edge of diff.removedEdges) {
        if (!visible(edge.source) || !visible(edge.target)) continue
        const a = screenOf(edge.source)
        const b = screenOf(edge.target)
        if (!a || !b) continue
        const angle = Math.atan2(b.y - a.y, b.x - a.x)
        ctx.save()
        ctx.setLineDash([2, 5])
        ctx.strokeStyle = PALETTE.text3
        ctx.globalAlpha = 0.5
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.moveTo(a.x + Math.cos(angle) * (a.size + 3), a.y + Math.sin(angle) * (a.size + 3))
        ctx.lineTo(b.x - Math.cos(angle) * (b.size + 7), b.y - Math.sin(angle) * (b.size + 7))
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
      }

      // Added imports: moss dashed rule, arrow at the imported module.
      for (const edge of diff.addedEdges) {
        if (!visible(edge.source) || !visible(edge.target)) continue
        const a = screenOf(edge.source)
        const b = screenOf(edge.target)
        if (!a || !b) continue
        const angle = Math.atan2(b.y - a.y, b.x - a.x)
        ctx.save()
        ctx.setLineDash([5, 4])
        ctx.strokeStyle = PALETTE.ok
        ctx.globalAlpha = 0.9
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.moveTo(a.x + Math.cos(angle) * (a.size + 3), a.y + Math.sin(angle) * (a.size + 3))
        ctx.lineTo(b.x - Math.cos(angle) * (b.size + 4), b.y - Math.sin(angle) * (b.size + 4))
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
        arrowHead(ctx, b.x - Math.cos(angle) * (b.size + 4), b.y - Math.sin(angle) * (b.size + 4), angle, 7, PALETTE.ok, 0.95)
      }

      // Node marks: glyph + ring, never colour alone.
      for (const id of diff.addedNodes) {
        if (!visible(id)) continue
        const p = screenOf(id)
        if (!p) continue
        ctx.save()
        ctx.strokeStyle = PALETTE.ok
        ctx.globalAlpha = 0.95
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size + 3.5, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
        inkLabel(ctx, '+', p.x + p.size + 9, p.y - p.size - 8, PALETTE.ok, 11)
      }
      for (const id of diff.modifiedNodes) {
        if (!visible(id)) continue
        const p = screenOf(id)
        if (!p) continue
        dashedCircle(ctx, p.x, p.y, p.size + 5.5, PALETTE.synthetic, 0.9, [2, 3])
        inkLabel(ctx, '~', p.x + p.size + 9, p.y - p.size - 8, PALETTE.synthetic, 11)
      }
    }

    const meanRadius = (center: { x: number; y: number }, points: ScreenPoint[]) => {
      if (points.length === 0) return 0
      const sum = points.reduce((acc, p) => acc + Math.hypot(p.x - center.x, p.y - center.y), 0)
      return sum / points.length
    }
    const maxRadius = (center: { x: number; y: number }, points: ScreenPoint[]) => {
      let max = 0
      for (const p of points) max = Math.max(max, Math.hypot(p.x - center.x, p.y - center.y))
      return max
    }
    const medianRadius = (center: { x: number; y: number }, points: ScreenPoint[]) => {
      if (points.length === 0) return 0
      const sorted = points.map((p) => Math.hypot(p.x - center.x, p.y - center.y)).sort((a, b) => a - b)
      return sorted[Math.floor(sorted.length / 2)]
    }

    const drawCartography = () => {
      const ctx = overlay.getContext('2d')
      const presentation = presentationRef.current
      const universeNow = universeRef.current
      if (!ctx || !presentation || !universeNow) return
      const width = container.clientWidth
      const height = container.clientHeight
      ctx.clearRect(0, 0, width, height)
      groupRadiusRef.current.clear()
      const viewNow = viewRef.current

      // Leader rule from a hovered hub to its DOM annotation. Drawn first, so
      // survey rings, hub marks and every label plate sit on top of it: an
      // annotation rule must never strike through type.
      const leader = hoverLeaderRef.current
      if (leader) {
        ctx.save()
        ctx.strokeStyle = PALETTE.text2
        ctx.globalAlpha = 0.8
        ctx.lineWidth = 1.1
        ctx.setLineDash([2.5, 3.5])
        ctx.beginPath()
        ctx.moveTo(leader.x1, leader.y1)
        ctx.lineTo(leader.x2, leader.y2)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = PALETTE.text2
        ctx.beginPath()
        ctx.arc(leader.x2, leader.y2, 2.1, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      const groupPositions = new Map<string, ScreenPoint & { color: string }>()
      for (const node of universeNow.nodes) {
        if (node.kind !== 'group') continue
        const present = presentation.nodes.get(node.id)
        if (!present?.visible) continue
        const screen = screenOf(node.id)
        if (!screen) continue
        groupPositions.set(node.id, { ...screen, color: colorsRef.current.get(node.id) ?? PALETTE.text3 })
      }

      // Label placement: measurements use the same font/spacing as inkLabel, so
      // clamps and collision boxes match what is actually painted.
      const textWidth = (ctx: CanvasRenderingContext2D, text: string, size: number) => {
        ctx.font = labelFont(size)
        setLetterSpacing(ctx, '0.12em')
        const w = ctx.measureText(text).width
        setLetterSpacing(ctx, '0px')
        return w
      }
      interface LabelBox {
        x0: number
        y0: number
        x1: number
        y1: number
      }
      const boxOf = (x: number, y: number, w: number, align: CanvasTextAlign, h = 27): LabelBox => {
        const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
        return { x0, y0: y - 13, x1: x0 + w, y1: y + h - 13 }
      }
      const overlaps = (a: LabelBox, b: LabelBox) =>
        a.x0 < b.x1 + 4 && a.x1 > b.x0 - 4 && a.y0 < b.y1 + 3 && a.y1 > b.y0 - 3
      const overviewNodePoints: ScreenPoint[] = []
      for (const node of universeNow.nodes) {
        const present = presentation.nodes.get(node.id)
        if (!present?.visible) continue
        const screen = screenOf(node.id)
        if (screen) overviewNodePoints.push(screen)
      }
      const placedLabels: LabelBox[] = labelBoxes.slice(0, overlayCount)
      let areaLabels = 0

      // Each group plate: survey ring through its members, spokes, ticks, label.
      // In an area view only that area is surveyed; the rest are not on the plate.
      for (const [groupId, hub] of groupPositions) {
        const present = presentation.nodes.get(groupId)
        if (!present?.visible) continue
        const isGroupView = viewNow.kind === 'group'
        if (isGroupView && groupId !== viewNow.groupId) continue
        const group = index.groupById.get(groupId)
        const members: ScreenPoint[] = []
        for (const member of universeNow.nodes) {
          if (member.kind !== 'module' || member.groupKey !== groupId) continue
          if (!presentation.nodes.get(member.id)?.visible) continue
          const screen = screenOf(member.id)
          if (screen) members.push(screen)
        }
        const isFocusView = viewNow.kind !== 'overview' && !isGroupView
        if (isFocusView) {
          // Only the focused file's own area keeps a whisper of a plate; the
          // other areas are context, not targets.
          const focusGroup = universeNow.nodes.find((n) => n.id === viewNow.moduleId)?.groupKey
          if (groupId === focusGroup) {
            dashedCircle(ctx, hub.x, hub.y, Math.max(hub.size * 2.6, 46), hub.color, 0.18, [1, 7])
          }
          continue
        }

        // An area plate encloses its members: the ring passes outside the
        // outermost file with clearance for ticks. On the overview the ring
        // rides through the constellation instead, so plates stay compact.
        const radius = isGroupView
          ? Math.max(hub.size + 24, maxRadius(hub, members) + 26)
          : Math.max(hub.size + 16, meanRadius(hub, members) + 10)
        groupRadiusRef.current.set(groupId, radius)
        dashedCircle(ctx, hub.x, hub.y, radius, hub.color, present.dimmed ? 0.18 : 0.42, [2, 6])
        // Survey ticks (alternating long/short) around the plate.
        ctx.strokeStyle = hub.color
        ctx.globalAlpha = present.dimmed ? 0.18 : 0.34
        ctx.lineWidth = 1
        for (let i = 0; i < 20; i += 1) {
          const angle = (i / 20) * Math.PI * 2
          const inner = radius + 4
          const outer = radius + (i % 5 === 0 ? 12 : 7)
          ctx.beginPath()
          ctx.moveTo(hub.x + Math.cos(angle) * inner, hub.y + Math.sin(angle) * inner)
          ctx.lineTo(hub.x + Math.cos(angle) * outer, hub.y + Math.sin(angle) * outer)
          ctx.stroke()
        }
        ctx.globalAlpha = 1
        // Spokes: the area physically contains its members. Beyond roughly
        // thirty files the spokes become a grey mat rather than a containment
        // cue, so dense overview territories rely on the survey ring alone.
        if (members.length > 0 && !present.dimmed && (isGroupView || members.length <= 32)) {
          ctx.setLineDash([1, 4])
          ctx.strokeStyle = hub.color
          ctx.globalAlpha = 0.12
          ctx.lineWidth = 1
          for (const member of members) {
            ctx.beginPath()
            ctx.moveTo(hub.x, hub.y)
            ctx.lineTo(member.x, member.y)
            ctx.stroke()
          }
          ctx.setLineDash([])
          ctx.globalAlpha = 1
        }

        // The hub is a surveyed station, not another dot: a paper disc, an
        // inked rim and inner survey ring in the area colour, a solid centre
        // seated in a paper gap, and four cardinal station ticks outside the
        // rim. The old full crosshair read as a stray plus through the disc.
        const disc = hub.size + (viewNow.kind === 'group' ? 6 : 2.5)
        const dim = present.dimmed ? 0.4 : 1
        ctx.beginPath()
        ctx.arc(hub.x, hub.y, disc, 0, Math.PI * 2)
        ctx.fillStyle = PALETTE.paper
        ctx.globalAlpha = 0.94 * dim
        ctx.fill()
        ctx.globalAlpha = 0.95 * dim
        ctx.strokeStyle = hub.color
        ctx.lineWidth = 1.6
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(hub.x, hub.y, disc * 0.62, 0, Math.PI * 2)
        ctx.globalAlpha = 0.34 * dim
        ctx.lineWidth = 1
        ctx.stroke()
        const core = Math.max(3.1, hub.size * 0.26)
        ctx.beginPath()
        ctx.arc(hub.x, hub.y, core + 2.2, 0, Math.PI * 2)
        ctx.fillStyle = PALETTE.paper
        ctx.globalAlpha = 0.96 * dim
        ctx.fill()
        ctx.beginPath()
        ctx.arc(hub.x, hub.y, core, 0, Math.PI * 2)
        ctx.fillStyle = hub.color
        ctx.globalAlpha = dim
        ctx.fill()
        ctx.strokeStyle = hub.color
        ctx.lineWidth = 1.3
        ctx.globalAlpha = 0.82 * dim
        for (let i = 0; i < 4; i += 1) {
          const angle = (i / 4) * Math.PI * 2
          ctx.beginPath()
          ctx.moveTo(hub.x + Math.cos(angle) * (disc + 3), hub.y + Math.sin(angle) * (disc + 3))
          ctx.lineTo(hub.x + Math.cos(angle) * (disc + 9), hub.y + Math.sin(angle) * (disc + 9))
          ctx.stroke()
        }
        ctx.globalAlpha = 1

        if (present.label === '' && !present.dimmed && groupId !== hoveredIdRef.current) {
          const rawLabel = group?.label ?? groupId
          const leafLabel = rawLabel.split('/').map((part) => part.trim()).filter(Boolean).pop() ?? rawLabel
          // On a phone the full path is wider than the space between areas;
          // the leaf name is what the reader needs at that scale.
          const name = (width < 640 ? leafLabel : rawLabel).replace(/\s*\/\s*/g, ' / ').toUpperCase()
          const limit = width < 640 ? 16 : 36
          const label = name.length > limit ? name.slice(0, limit - 1) + '…' : name
          const countText = group
            ? `${group.nodeIds.length} ${group.nodeIds.length === 1 ? 'FILE' : 'FILES'}`
            : ''
          if (isGroupView) {
            // The area plate is a station: its name sits under the hub, in the
            // open centre. The outside count joins the stack instead of
            // floating across the survey ring, where it collided with the
            // boundary files it was describing.
            const labelY = hub.y + Math.max(disc + 24, width < 520 ? 44 : 64)
            inkLabel(ctx, label, hub.x, labelY, PALETTE.ink, 10)
            // Phone plates keep only the name: the count line landed on the
            // label of the boundary file sitting just below it, and the readout
            // at the top-left already states the counts.
            if (countText && width >= 520) inkLabel(ctx, countText, hub.x, labelY + 13, PALETTE.text3, 8.5)
            let outsideCount = 0
            for (const node of universeNow.nodes) {
              if (node.kind !== 'module' || node.groupKey === viewNow.groupId) continue
              if (presentation.nodes.get(node.id)?.visible) outsideCount += 1
            }
            if (outsideCount > 0 && width >= 520) {
              inkLabel(
                ctx,
                `OUTSIDE · ${outsideCount} ${outsideCount === 1 ? 'FILE' : 'FILES'} ON THE RIM`,
                hub.x,
                labelY + 27,
                PALETTE.text3,
                8,
              )
            }
          } else {
            // On the overview the label radiates outward and then picks the
            // first candidate slot that does not sit on a file or another
            // label. This is what keeps dense maps legible when they shrink.
            const boxW = Math.max(textWidth(ctx, label, 10), textWidth(ctx, countText, 8.5))
            const rightBound = frame?.x1 ?? width - 16
            let dx = hub.x - width / 2
            let dy = hub.y - height / 2
            const dist = Math.hypot(dx, dy) || 1
            dx /= dist
            dy /= dist
            const outwardAlign: CanvasTextAlign = Math.abs(dx) < 0.32 ? 'center' : dx > 0 ? 'left' : 'right'
            const candidates: Array<{ x: number; y: number; align: CanvasTextAlign }> = [
              { x: hub.x + dx * (radius + 26), y: hub.y + dy * (radius + 28), align: outwardAlign },
              { x: hub.x, y: hub.y - radius - 30, align: 'center' },
              { x: hub.x, y: hub.y + radius + 32, align: 'center' },
              { x: hub.x + radius + 22, y: hub.y, align: 'left' },
              { x: hub.x - radius - 22, y: hub.y, align: 'right' },
            ]
            for (const distance of [radius + 48, radius + 80]) {
              for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4
                candidates.push({ x: hub.x + distance * Math.cos(a), y: hub.y + distance * Math.sin(a), align: 'center' })
              }
            }
            let best = candidates[0]
            let bestScore = Infinity
            for (const candidate of candidates) {
              let x = candidate.x
              const y = Math.max(30, Math.min(height - 70, candidate.y))
              const align = candidate.align
              const rawLeft = align === 'left' ? x : align === 'right' ? x - boxW : x - boxW / 2
              if (rawLeft < 16) x += 16 - rawLeft
              else if (rawLeft + boxW > rightBound) x -= rawLeft + boxW - rightBound
              const box = boxOf(x, y, boxW, align)
              let score = 0
              for (const point of overviewNodePoints) {
                if (point.x > box.x0 - 12 && point.x < box.x1 + 12 && point.y > box.y0 - 10 && point.y < box.y1 + 10) {
                  score += 1
                }
              }
              for (const placed of placedLabels) if (overlaps(box, placed)) score += 6
              // Prefer the radial slot when scores tie: cartographic order.
              if (score < bestScore) {
                bestScore = score
                best = { x, y, align }
              }
              if (score === 0) break
            }
            const chosen = boxOf(best.x, best.y, boxW, best.align)
            if (bestScore > 0 || areaLabels >= labelBudget(rightBound, height) || chosen.x0 < 4 ||
              placedLabels.some(box => intersects(box, chosen))) continue
            areaLabels++
            placedLabels.push(chosen)
            // Leader tick from the plate rim toward the label.
            const leadAngle = Math.atan2(best.y - hub.y, best.x - hub.x)
            ctx.strokeStyle = hub.color
            ctx.globalAlpha = 0.45
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(hub.x + Math.cos(leadAngle) * (radius + 5), hub.y + Math.sin(leadAngle) * (radius + 5))
            ctx.lineTo(hub.x + Math.cos(leadAngle) * (radius + 17), hub.y + Math.sin(leadAngle) * (radius + 17))
            ctx.stroke()
            ctx.globalAlpha = 1
            inkLabel(ctx, label, best.x, best.y, PALETTE.ink, 10, best.align)
            if (countText) inkLabel(ctx, countText, best.x, best.y + 13, PALETTE.text3, 8.5, best.align)
          }
        }
      }

      // Focus view: hop rings around the focused file.
      if (viewNow.kind === 'focus') {
        const focus = screenOf(viewNow.moduleId)
        const rings = focusRingsRef.current
        if (focus && rings) {
          const one = rings.one.map(screenOf).filter((p): p is ScreenPoint => p !== null)
          const two = rings.two.map(screenOf).filter((p): p is ScreenPoint => p !== null)
          const r1 = medianRadius(focus, one)
          const r2 = medianRadius(focus, two)
          const blocked = universeNow.nodes
            .filter((n) => presentation.nodes.get(n.id)?.visible)
            .map((n) => screenOf(n.id))
            .filter((p): p is ScreenPoint => p !== null)
          const ringLabels: LabelBox[] = labelBoxes.slice()
          // A hop count is an annotation, not a node: put it where the ring is
          // empty. Pinning it due east used to write "1 HOP" straight through
          // whichever file happened to sit there.
          const placeRingLabel = (text: string, radius: number, color: string) => {
            const size = 8.5
            const boxW = textWidth(ctx, text, size) + 8
            let best: { x: number; y: number; box: LabelBox; score: number } | null = null
            for (let i = 0; i < 16; i += 1) {
              const angle = (i / 16) * Math.PI * 2
              const x = focus.x + Math.cos(angle) * (radius + 18)
              const y = focus.y + Math.sin(angle) * (radius + 18)
              const box = boxOf(x, y, boxW, 'center')
              let score = 0
              if (box.x0 < 6 || box.x1 > width - 6 || box.y0 < 6 || box.y1 > height - 6) score += 600
              for (const p of blocked) {
                const dx = Math.max(box.x0 - p.x, 0, p.x - box.x1)
                const dy = Math.max(box.y0 - p.y, 0, p.y - box.y1)
                const clearance = Math.hypot(dx, dy)
                const need = p.size + 14
                if (clearance < need) score += (need - clearance) * 12
              }
              for (const other of ringLabels) {
                if (box.x0 < other.x1 + 6 && box.x1 > other.x0 - 6 && box.y0 < other.y1 + 6 && box.y1 > other.y0 - 6) {
                  score += 240
                }
              }
              if (!best || score < best.score) best = { x, y, box, score }
            }
            if (!best || best.score >= 240) return
            ringLabels.push(best.box)
            inkLabel(ctx, text, best.x, best.y, color, size)
          }
          if (r1 > focus.size + 10) {
            dashedCircle(ctx, focus.x, focus.y, r1, PALETTE.blueprint, 0.32, [2, 6])
            placeRingLabel('1 HOP', r1, PALETTE.blueprint)
          }
          if (r2 > r1 + 8) {
            dashedCircle(ctx, focus.x, focus.y, r2, PALETTE.text3, 0.26, [2, 7])
            placeRingLabel('2 HOPS', r2, PALETTE.text3)
          }
          crosshair(ctx, focus.x, focus.y, focus.size + 5, PALETTE.accent)
        }
      }

      drawDiffOverlay(ctx)
      drawSignals(ctx)
    }

    // Flow markers: while hovering, small ink dots travel source -> target
    // along every visible connected edge. Direction is the product contract
    // (A -> B means A imports B), so the cue is literal, not decorative.
    const drawSignals = (ctx: CanvasRenderingContext2D) => {
      const hovered = hoveredIdRef.current
      const presentation = presentationRef.current
      if (!hovered || !presentation || !g.hasNode(hovered)) return
      if (motionRef.current) return
      const now = performance.now()
      for (const edgeId of g.edges(hovered)) {
        const present = presentation.edges.get(edgeId)
        if (!present?.visible || present.dimmed) continue
        const [source, target] = g.extremities(edgeId)
        const a = screenOf(source)
        const b = screenOf(target)
        if (!a || !b) continue
        const length = Math.hypot(b.x - a.x, b.y - a.y)
        if (length < 26) continue
        let hash = 0
        for (let i = 0; i < edgeId.length; i += 1) hash = (hash * 31 + edgeId.charCodeAt(i)) >>> 0
        const phase = (now / 1700 + (hash % 100) / 100) % 1
        const x = a.x + (b.x - a.x) * phase
        const y = a.y + (b.y - a.y) * phase
        ctx.beginPath()
        ctx.arc(x, y, 2.9, 0, Math.PI * 2)
        ctx.fillStyle = PALETTE.paper
        ctx.globalAlpha = 0.9
        ctx.fill()
        ctx.beginPath()
        ctx.arc(x, y, 1.7, 0, Math.PI * 2)
        ctx.fillStyle = present.role === 'incoming' ? PALETTE.edgeIncoming : present.role === 'outgoing' ? PALETTE.edgeOutgoing : PALETTE.ink
        ctx.globalAlpha = 0.95
        ctx.fill()
        ctx.globalAlpha = 1
      }
    }

    // Click feedback: expanding survey rings radiate from the committed node.
    const PULSE_MS = 560
    const pulses: Array<{ x: number; y: number; size: number; color: string; born: number }> = []
    const drawPulses = () => {
      const ctx = overlay.getContext('2d')
      if (!ctx || pulses.length === 0) return
      const now = performance.now()
      for (const pulse of pulses) {
        const p = Math.min(1, (now - pulse.born) / PULSE_MS)
        const eased = 1 - Math.pow(1 - p, 3)
        ctx.beginPath()
        ctx.arc(pulse.x, pulse.y, pulse.size + eased * 46, 0, Math.PI * 2)
        ctx.globalAlpha = Math.pow(1 - p, 1.6) * 0.55
        ctx.strokeStyle = PALETTE.ink
        ctx.lineWidth = 1.3
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(pulse.x, pulse.y, pulse.size + eased * 28, 0, Math.PI * 2)
        ctx.globalAlpha = Math.pow(1 - p, 1.6) * 0.32
        ctx.strokeStyle = pulse.color
        ctx.lineWidth = 1
        ctx.stroke()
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
        drawCartography()
        drawPulses()
        if (pulses.length > 0) pulseRaf = requestAnimationFrame(tick)
      }
      pulseRaf = requestAnimationFrame(tick)
    }
    const spawnPulse = (nodeId: string) => {
      const display = screenOf(nodeId)
      if (!display) return
      const color = (g.getNodeAttribute(nodeId, 'baseColor') as string | undefined) ?? PALETTE.accent
      pulses.push({
        x: display.x,
        y: display.y,
        size: Math.max(6, Math.min(24, display.size)),
        color,
        born: performance.now(),
      })
      if (pulses.length > 6) pulses.splice(0, pulses.length - 6)
      animatePulses()
    }
    overlayTickRef.current = () => {
      drawCartography()
      drawPulses()
    }

    const renderNow = () => {
      ;(sigma as unknown as { render: () => void }).render()
    }
    const drawAllLayers = () => {
      drawLocator(locatorRef.current, sigma, visibleRef.current)
      drawEnclosures()
      drawCartography()
      drawPulses()
    }
    sigma.on('afterRender', drawAllLayers)
    const player = createTransitionPlayer({ onTick: renderNow })
    playerRef.current = player
    const alphaPlayer = createTransitionPlayer({ onTick: renderNow })
    alphaPlayerRef.current = alphaPlayer

    // --- Semantic zoom: wheel/pinch crosses a threshold -> navigate. ---
    let lastWheelAt = -1e9
    const onWheelRecord = (event: WheelEvent) => {
      lastWheelAt = performance.now()
      const rect = container.getBoundingClientRect()
      mouseRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    // Capture phase: Sigma's mouse captor stops wheel propagation as it
    // applies its own zoom, so a bubbling listener on the pane would never see
    // the gesture.
    container.addEventListener('wheel', onWheelRecord, { passive: true, capture: true })
    // Trackpad/touch pinch is a navigation gesture too; touch drag is not.
    const onTouchRecord = (event: TouchEvent) => {
      if (event.touches.length < 2) return
      lastWheelAt = performance.now()
      const rect = container.getBoundingClientRect()
      let x = 0
      let y = 0
      for (const touch of Array.from(event.touches)) {
        x += touch.clientX
        y += touch.clientY
      }
      mouseRef.current = {
        x: x / event.touches.length - rect.left,
        y: y / event.touches.length - rect.top,
      }
    }
    container.addEventListener('touchmove', onTouchRecord, { passive: true, capture: true })
    const checkSemanticZoom = () => {
      if (tweeningRef.current) return
      // Camera updates also come from fit tweens, the zoom buttons, resize and
      // navigation. Those must never change the semantic level: a single press
      // on "−" should zoom the current plate, not silently leave it. Only a
      // recent wheel/pinch gesture may cross a level.
      if (performance.now() - lastWheelAt > 1200) return
      if (performance.now() < cooldownUntilRef.current) return
      const state = sigma.getCamera().getState()
      const capture = sigma.viewportToFramedGraph(mouseRef.current)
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
        const radius = Math.max(9, sigma.scaleSize(display.size) + 3)
        const d2 = (v.x - px) * (v.x - px) + (v.y - py) * (v.y - py)
        if (node.kind === 'group' && viewRef.current.kind === 'overview' && d2 <= (display.size + 2.5) ** 2) return node.id
        if (d2 <= radius * radius && (!best || d2 < best.d2)) best = { id: node.id, d2 }
      }
      return best?.id ?? null
    }
    pickingModeRef.current = 'probing'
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
          hoveredIdRef.current = null
          setHoveredId(null)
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

    // A resize invalidates both the pointer's graph position and the tooltip's
    // clamped x/y; drop the hover rather than pin it to a stale spot.
    const onViewportResize = () => {
      hoveredIdRef.current = null
      setHoveredId(null)
    }
    window.addEventListener('resize', onViewportResize)

    // Initial presentation: overview, no animation; camera fitted to the map.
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
      sizeCanvases()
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

    if (import.meta.env.DEV && !providedUniverse) (window as unknown as Record<string, unknown>).__sigma = sigma

    return () => {
      resizeObserver.disconnect()
      if (wheelCheckRef.current !== null) window.clearTimeout(wheelCheckRef.current)
      if (pulseRaf !== null) cancelAnimationFrame(pulseRaf)
      window.clearTimeout(probeTimer)
      cleanupPickingFallback?.()
      container.removeEventListener('wheel', onWheelRecord, { capture: true } as EventListenerOptions)
      container.removeEventListener('touchmove', onTouchRecord, { capture: true } as EventListenerOptions)
      window.removeEventListener('resize', onViewportResize)
      sigma.getCamera().removeListener('updated', onCameraUpdated)
      cancelCameraTween(sigma.getCamera())
      player.cancel()
      alphaPlayerRef.current?.cancel()
      hull.remove()
      overlay.remove()
      hullCanvasRef.current = null
      overlayCanvasRef.current = null
      overlayTickRef.current = null
      sigma.kill()
      sigmaRef.current = null
      playerRef.current = null
      alphaPlayerRef.current = null
      visibleRef.current = new Set()
      visibleEdgesRef.current = new Set()
      presentationRef.current = null
      enclosureAlphaRef.current = new Map()
      hoveredIdRef.current = null
      setHoveredId(null)
    }
  }, [graph, index, groupColorMap, computeFittedCamera, setEnclosureAlphas, providedUniverse])

  // Semantic navigation: present the new level and travel the fitted camera.
  // Direction-aware choreography: descending accelerates then settles; retreat
  // glides out. Positions are re-composed by the presentation itself.
  useEffect(() => {
    const universe = universeRef.current
    const sigma = sigmaRef.current
    if (!universe || !sigma) return
    // A view change re-composes the sheet under the pointer; an annotation
    // pinned to the old composition would describe the wrong place.
    hoveredIdRef.current = null
    setHoveredId(null)
    const target = presentUniverse(view, hops, universe, index)
    applyPresentation(target, !motionRef.current)
    presentationRef.current = target

    // Hop-ring geometry for the cartographic layer.
    if (view.kind === 'focus') {
      const nb = neighborhood(index, view.moduleId, hops)
      const one: string[] = []
      const two: string[] = []
      for (const node of nb.nodes.values()) {
        if (node.distance === 1) one.push(node.id)
        else if (node.distance === 2) two.push(node.id)
      }
      focusRingsRef.current = { one, two }
    } else {
      focusRingsRef.current = null
    }

    const camera = computeFittedCamera(sigma, target)
    hintsRef.current[view.kind] = camera.ratio
    cameraRef.current = camera
    const goingDeeper = camera.ratio < sigma.getCamera().getState().ratio
    setEnclosureAlphas(target, !motionRef.current, goingDeeper)
    tweeningRef.current = !motionRef.current
    tweenCamera(sigma.getCamera(), camera, {
      durationMs: motionRef.current ? 0 : goingDeeper ? 760 : 600,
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

  // Flow-marker animation while hovering (skipped for reduced motion).
  useEffect(() => {
    if (!hoveredId || reducedMotion) return
    let raf: number | null = null
    const tick = () => {
      overlayTickRef.current?.()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [hoveredId, reducedMotion])

  // M6: redraw the cartography layer when the comparison marks change. The
  // marks live on the 2D overlay (drawDiffOverlay), so a Sigma refresh plus an
  // overlay tick is enough; graph structure is untouched.
  useEffect(() => {
    const sigma = sigmaRef.current
    if (!sigma) return
    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
    overlayTickRef.current?.()
  }, [diffOverlay])

  // Presentation emphasis: legend highlight, hover focus and the rehearsal
  // share ONE renderer, so they never fight over the same node colors.
  // Hovering adds a soft neighbourhood spotlight — the hovered part and its
  // direct connections keep full ink, everything else recedes. Visibility
  // itself is never touched.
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

    // Rehearsal emphasis takes precedence: changed modules in the reserved
    // vermilion, candidates at full ink by hop distance, non-candidates dim.
    if (rehearsalView != null) {
      const changedSet = new Set(rehearsalView.changed)
      const inRehearsal = (id: string) => changedSet.has(id) || rehearsalView.candidateHops.has(id)
      for (const node of universe.nodes) {
        const present = presentation.nodes.get(node.id)
        if (!present || !present.visible) continue
        const attrs = g.getNodeAttributes(node.id) as { baseColor: string; labelFull: string }
        const hop = rehearsalView.candidateHops.get(node.id)
        if (changedSet.has(node.id)) {
          g.setNodeAttribute(node.id, 'color', PALETTE.accent)
          g.setNodeAttribute(node.id, 'label', attrs.labelFull)
        } else if (hop !== undefined) {
          g.setNodeAttribute(node.id, 'color', attrs.baseColor)
          g.setNodeAttribute(node.id, 'label', hop === 1 ? attrs.labelFull : present.label)
        } else {
          g.setNodeAttribute(node.id, 'color', PALETTE.dimNode)
          g.setNodeAttribute(node.id, 'label', '')
        }
      }
      for (const edge of universe.edges) {
        const present = presentation.edges.get(edge.id)
        if (!present || !present.visible) continue
        const [source, target] = g.extremities(edge.id)
        if (inRehearsal(source) && inRehearsal(target)) {
          // Impact chains keep the incoming (vermilion) import hue.
          g.setEdgeAttribute(edge.id, 'color', edgeColor('incoming'))
          g.setEdgeAttribute(edge.id, 'size', 2.1)
        } else {
          g.setEdgeAttribute(edge.id, 'color', PALETTE.dimEdge)
          g.setEdgeAttribute(edge.id, 'size', Math.max(0.4, present.size * 0.5))
        }
      }
      sigma.refresh()
      ;(sigma as unknown as { render: () => void }).render()
      return
    }

    // Hovering an area hub means the area, not a hub with no edges: spotlight
    // every member (and every edge that touches the area) instead of dimming
    // the whole plate because the hub itself has no direct imports.
    const hoveredIsGroup = hovered != null && g.getNodeAttribute(hovered, 'kind') === 'group'
    const spotlight = hovered
      ? hoveredIsGroup
        ? new Set(
            universe.nodes
              .filter((n) => n.id === hovered || n.groupKey === hovered)
              .map((n) => n.id),
          )
        : new Set<string>([hovered, ...g.neighbors(hovered)])
      : null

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
        const isFocusNode = view.kind === 'focus' && view.moduleId === node.id
        g.setNodeAttribute(
          node.id,
          'color',
          isFocusNode ? PALETTE.ink : present.dimmed ? PALETTE.dimNode : attrs.baseColor,
        )
        // Hovering a part (or an area) reveals names inside its spotlight, not
        // every name on the sheet. Unrelated files stay quiet so the annotation
        // answers "what is this connected to?", not "what is everything?".
        g.setNodeAttribute(
          node.id,
          'label',
          node.kind === 'group' ? '' : spotlight != null ? attrs.labelFull : present.label,
        )
      } else {
        g.setNodeAttribute(node.id, 'color', PALETTE.dimNode)
        g.setNodeAttribute(node.id, 'label', '')
      }
    }

    for (const edge of universe.edges) {
      const present = presentation.edges.get(edge.id)
      if (!present || !present.visible) continue
      const [source, target] = g.extremities(edge.id)
      const spotlightTouch =
        spotlight == null ||
        source === hovered ||
        target === hovered ||
        (hoveredIsGroup &&
          (g.getNodeAttribute(source, 'groupKey') === hovered ||
            g.getNodeAttribute(target, 'groupKey') === hovered))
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
  }, [highlight, hoveredId, view, hops, rehearsalView])

  const trackMouse = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    mouseRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const zoom = (direction: 1 | -1) => {
    const sigma = sigmaRef.current
    const camera = sigma?.getCamera()
    if (!sigma || !camera) return
    const current = camera.getState().ratio
    const goal = direction === 1 ? current / ZOOM_FACTOR : current * ZOOM_FACTOR
    tweeningRef.current = !motionRef.current
    tweenCamera(camera, { ...camera.getState(), ratio: goal }, {
      durationMs: 240,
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
      durationMs: 420,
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

  const plateLabel =
    view.kind === 'overview'
      ? 'THE ARCHIPELAGO'
      : view.kind === 'group'
        ? (index.groupById.get(view.groupId)?.label ?? 'AREA').replace(/\s*\/\s*/g, ' / ').toUpperCase()
        : (index.nodeById.get(view.moduleId)?.path.split('/').pop() ?? 'FILE').toUpperCase()

  /** Plate subtitle: describe THIS plate, not the whole repository. */
  const plateMeta = useMemo(() => {
    if (view.kind === 'overview') {
      return `${graph.nodes.length} modules · ${graph.edges.length} imports · ${graph.groups.length} areas`
    }
    if (view.kind === 'group') {
      const members = new Set(index.groupById.get(view.groupId)?.nodeIds ?? [])
      let inside = 0
      const outside = new Set<string>()
      for (const edge of graph.edges) {
        const sourceIn = members.has(edge.source)
        const targetIn = members.has(edge.target)
        if (sourceIn && targetIn) inside += 1
        else if (sourceIn) outside.add(edge.target)
        else if (targetIn) outside.add(edge.source)
      }
      return `${members.size} files · ${inside} connections inside · ${outside.size} outside`
    }
    const uses = index.edgesOut.get(view.moduleId)?.length ?? 0
    const usedBy = index.edgesIn.get(view.moduleId)?.length ?? 0
    const parts = neighborhood(index, view.moduleId, hops).nodes.size
    return `${parts} parts within ${hops} ${hops === 1 ? 'hop' : 'hops'} · ${uses} uses · ${usedBy} used by`
  }, [view, hops, graph, index])

  return (
    <div
      ref={paneRef}
      className={`graph-pane view-${view.kind}${expanded ? ' expanded' : ''}`}
      data-testid="graph-pane"
      role={expanded ? 'dialog' : 'region'}
      aria-modal={expanded || undefined}
      aria-label={`Dependency graph, ${view.kind} view, ${graph.nodes.length} modules and ${graph.edges.length} imports`}
    >
      <div ref={containerRef} className="graph-canvas" onMouseMove={trackMouse} data-testid="graph-canvas" />
      {rendererUnavailable && (
        <div className="renderer-fallback" data-testid="renderer-fallback" role="note">
          <div className="renderer-fallback-card">
            <h3>The map cannot be drawn here</h3>
            <p data-testid="renderer-fallback-message">{rendererUnavailable}</p>
            <p>
              Everything the map shows is also available as text: the module list below, the search field in the top
              bar (press <kbd>/</kbd>), the context card, and the details and coverage sections beneath the plate.
            </p>
            <ul className="renderer-fallback-list" data-testid="renderer-fallback-list" aria-label="Modules in this repository">
              {graph.nodes.slice(0, 40).map((node) => (
                <li key={node.id}>
                  <button type="button" className="ghost-button" onClick={() => onNodeClick(node.id)}>
                    {node.path}
                  </button>
                  <span className="fineprint">
                    {index.edgesOut.get(node.id)?.length ?? 0} imports · {index.edgesIn.get(node.id)?.length ?? 0} imported by
                  </span>
                </li>
              ))}
            </ul>
            {graph.nodes.length > 40 && (
              <p className="fineprint">
                Showing the first 40 of {graph.nodes.length} modules; search finds the rest.
              </p>
            )}
          </div>
        </div>
      )}
      <div className="canvas-register" aria-hidden>
        <i />
        <i />
        <i />
        <i />
      </div>

      {hoveredId && hoverInfo && (
        <div
          ref={tooltipRef}
          className="graph-tooltip"
          data-testid="graph-tooltip"
          style={{ left: tooltipPos.x, top: tooltipPos.y }}
        >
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

      <div className="graph-controls" role="group" aria-label="Graph controls">
        <button type="button" onClick={() => zoom(1)} aria-label="Zoom in" data-testid="zoom-in">+</button>
        <button type="button" onClick={() => zoom(-1)} aria-label="Zoom out" data-testid="zoom-out">−</button>
        <button type="button" onClick={fit} aria-label="Fit graph to view" data-testid="zoom-fit">
          <span aria-hidden>⤢</span>
        </button>
        {!rendererUnavailable && <>
          <button type="button" className="sheet-tool locator-toggle" data-testid="map-toggle"
            aria-expanded={locator} aria-label="Minimap" onClick={() => {
              setLocator(!locator)
              sigmaRef.current?.scheduleRender()
            }}>Inset</button>
          {locator && <canvas className="locator" ref={locatorRef} width={320} height={200}
            role="img" aria-label="Minimap with current viewport outlined" />}
          <button type="button" className="sheet-tool" data-testid="graph-expand"
            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Restore' : 'Expand'}
          </button>
        </>}
      </div>

      <div className="canvas-direction" aria-hidden>
        <span>A</span>
        <span className="direction-rule" />
        <span className="direction-arrow">→</span>
        <span>B</span>
        <span className="direction-note">A imports B</span>
      </div>
      <div className="plate-caption">
      <div className="canvas-readout" aria-hidden>
        <span className="readout-kicker">PLATE {view.kind === 'overview' ? 'I' : view.kind === 'group' ? 'II' : 'III'}</span>
        <span className="readout-title">{plateLabel}</span>
        <span className="readout-meta">
          {plateMeta}
        </span>
        {view.kind === 'overview' && density.mode !== 'full' && (
          <span className="readout-scale" data-testid="overview-density">
            {density.mode === 'aggregate'
              ? 'FULL AGGREGATE · TRUNKS ONLY'
              : 'DENSE SCALE · HAIRLINES AGGREGATED'}
          </span>
        )}
        {rehearsalView != null && (
          <span className="readout-scale rehearsal-readout" data-testid="rehearsal-readout">
            REHEARSAL · {rehearsalView.changed.length} CHANGED · {rehearsalView.candidateHops.size} CANDIDATES
          </span>
        )}
        {diffOverlay != null && (
          <span className="readout-scale compare-readout" data-testid="compare-readout">
            {providedUniverse ? <>SAMPLE · FILES +{diffOverlay.addedNodes.length} −{diffOverlay.removedNodeIds.length} · EDGES +{diffOverlay.addedEdges.length} −{diffOverlay.removedEdges.length + diffOverlay.removedEdgesUnplaceable}</> : <>COMPARE · {diffOverlay.addedNodes.length} ADDED · {diffOverlay.modifiedNodes.length} MODIFIED ·{' '}
            {diffOverlay.addedEdges.length} IMPORTS ADDED · {diffOverlay.removedEdges.length} REMOVED</>}
          </span>
        )}
      </div>

      <div
        className={`graph-watermark${graph.repository.source === 'synthetic' ? '' : ' real'}`}
        data-testid="synthetic-watermark"
      >
        {graph.repository.source === 'synthetic'
          ? 'SYNTHETIC FIXTURE — NOT A REAL REPOSITORY'
          : graph.repository.source === 'github'
            ? `GITHUB · ${graph.repository.identity} @ ${(graph.repository.revision ?? '').slice(0, 10)} · PARSE-ONLY`
            : 'LOCAL ANALYSIS · PARSE-ONLY'}
      </div>
      </div>
    </div>
  )
}

type ViewModelEdgeRole = Parameters<typeof edgeColor>[0]

interface LabelDrawData {
  label?: string | null
  x: number
  y: number
  size: number
}

interface LabelDrawSettings {
  labelSize: number
  labelFont: string
  labelWeight: string | number
  labelColor: { color?: string; attribute?: string }
}

/**
 * Sigma's stock label paints straight onto the sheet, so an import hairline or
 * a survey spoke running behind the name reads as a strikethrough. A draughtsman
 * puts a paper patch under an annotation: fill a small vellum plate, then set
 * the type. Positions and metrics deliberately mirror Sigma's default.
 */
function drawPlatedNodeLabel(
  context: CanvasRenderingContext2D,
  data: LabelDrawData,
  settings: LabelDrawSettings,
  frame: Box,
  occupied: Box[],
) {
  const label = data.label
  if (!label) return
  const size = settings.labelSize
  context.font = `${settings.labelWeight} ${size}px ${settings.labelFont}`
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  const width = context.measureText(label).width + 6
  const box = placeLabel(data.x, data.y, data.size, width, size * 1.2, frame, occupied)
  if (!box) return false
  occupied.push(box)
  fillLabelPlate(context, box.x0, box.y0, width, size * 1.2)
  const color = settings.labelColor.color ?? PALETTE.label
  context.fillStyle = color
  context.fillText(label, box.x0 + 3, box.y0 + size * 0.9)
  return true
}

function fillLabelPlate(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  context.globalAlpha = 0.92
  context.fillStyle = PALETTE.paper
  context.beginPath()
  if (typeof context.roundRect === 'function') context.roundRect(x, y, w, h, 2)
  else context.rect(x, y, w, h)
  context.fill()
  context.globalAlpha = 1
}

/**
 * Draughtsman's hover treatment: a survey ring around the node. Text lives in
 * the DOM annotation (one place, selectable, correctly positioned), so Sigma's
 * default box label is deliberately not drawn.
 */
interface HoverDrawData {
  x: number
  y: number
  size: number
  color: string
}
function drawHoverInstrument(context: CanvasRenderingContext2D, data: HoverDrawData) {
  const { x, y, size, color } = data
  const glowR = size + 18
  const bloom = context.createRadialGradient(x, y, Math.max(2, size * 0.6), x, y, glowR)
  bloom.addColorStop(0, glowOf(color, 0.12))
  bloom.addColorStop(0.6, glowOf(color, 0.045))
  bloom.addColorStop(1, glowOf(color, 0))
  context.beginPath()
  context.arc(x, y, glowR, 0, Math.PI * 2)
  context.fillStyle = bloom
  context.globalAlpha = 1
  context.fill()

  context.beginPath()
  context.arc(x, y, size + 4, 0, Math.PI * 2)
  context.strokeStyle = color
  context.globalAlpha = 0.95
  context.lineWidth = 1.5
  context.stroke()
  context.beginPath()
  context.arc(x, y, size + 8.5, 0, Math.PI * 2)
  context.globalAlpha = 0.3
  context.lineWidth = 1
  context.stroke()
  context.globalAlpha = 1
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
