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
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { hoverInfoFor } from '../graph/viewModel'
import { buildUniverse, presentUniverse } from '../graph/universe'
import type { UniverseBuild, UniversePresentation } from '../graph/universe'
import type { LegendHighlight } from '../graph/legend'
import { edgeColor, FONT_STACK, nodeColor, PALETTE } from '../theme'
import { tweenCamera } from '../lib/cameraTween'
import { createTransitionPlayer, scalarTask } from '../lib/transitionPlayer'
import type { View } from '../state/navigation'

const OVERVIEW_CAMERA = { x: 0.5, y: 0.5, ratio: 1.08 }
const ZOOM_FACTOR = 1.6
const INVISIBLE = PALETTE.bg

interface GraphViewProps {
  graph: RepositoryGraph
  index: GraphIndex
  groupColorMap: Map<string, string>
  view: View
  hops: 1 | 2
  highlight: LegendHighlight
  reducedMotion: boolean
  onNodeClick: (id: string) => void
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
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sigmaRef = useRef<Sigma | null>(null)
  const universeRef = useRef<UniverseBuild | null>(null)
  const presentationRef = useRef<UniversePresentation | null>(null)
  const cameraRef = useRef<{ x: number; y: number; ratio: number } | null>(null)
  const playerRef = useRef<ReturnType<typeof createTransitionPlayer> | null>(null)
  const visibleRef = useRef<Set<string>>(new Set())
  const visibleEdgesRef = useRef<Set<string>>(new Set())
  const motionRef = useRef(reducedMotion)
  motionRef.current = reducedMotion
  const clickRef = useRef(onNodeClick)
  clickRef.current = onNodeClick

  const mouseRef = useRef({ x: 0, y: 0 })
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })
  const hoverInfo = useMemo(() => (hoveredId ? hoverInfoFor(index, hoveredId) : null), [index, hoveredId])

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

    const renderNow = () => (sigma as unknown as { render: () => void }).render()
    const player = createTransitionPlayer({ onTick: renderNow })
    playerRef.current = player

    // Initial presentation: overview, no animation.
    const initial = presentUniverse({ kind: 'overview' }, 1, universe, index)
    applyPresentation(initial, false)
    presentationRef.current = initial
    tweenCamera(sigma.getCamera(), OVERVIEW_CAMERA, { durationMs: 1, reducedMotion: false, renderStep: renderNow })

    const resizeObserver = new ResizeObserver(() => {
      sigma.resize()
      renderNow()
    })
    resizeObserver.observe(container)

    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__sigma = sigma

    return () => {
      resizeObserver.disconnect()
      player.cancel()
      sigma.kill()
      sigmaRef.current = null
      playerRef.current = null
      visibleRef.current = new Set()
      visibleEdgesRef.current = new Set()
      presentationRef.current = null
      setHoveredId(null)
    }
     
  }, [graph, index, groupColorMap])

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
        // Emerge from the containing group's anchor.
        const anchor = g.getNodeAttribute(node.groupKey, 'x')
          ? { x: g.getNodeAttribute(node.groupKey, 'x') as number, y: g.getNodeAttribute(node.groupKey, 'y') as number }
          : { x: node.x, y: node.y }
        g.setNodeAttribute(node.id, 'x', anchor.x)
        g.setNodeAttribute(node.id, 'y', anchor.y)
        g.setNodeAttribute(node.id, 'size', 0.001)
        g.setNodeAttribute(node.id, 'color', INVISIBLE)
        g.setNodeAttribute(node.id, 'label', '')
        tasks.push(
          scalarTask(anchor.x, node.x, (v) => g.setNodeAttribute(node.id, 'x', v), 460, tasks.length * 18),
          scalarTask(anchor.y, node.y, (v) => g.setNodeAttribute(node.id, 'y', v), 460, tasks.length * 18),
          scalarTask(0.001, finalSize, (v) => g.setNodeAttribute(node.id, 'size', v), 460, tasks.length * 18),
          {
            apply: (t) =>
              g.setNodeAttribute(
                node.id,
                'color',
                t < 1 ? mix(INVISIBLE, finalColor, t) : finalColor,
              ),
            durationMs: 460,
            delayMs: Math.max(0, tasks.length * 18 - 18),
          },
        )
        // Label appears once emerged.
        tasks.push({
          apply: (t) => g.setNodeAttribute(node.id, 'label', t >= 1 ? finalLabel : ''),
          durationMs: 1,
          delayMs: 480 + tasks.length * 18,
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

  // Semantic navigation: present the new level and travel the camera.
  useEffect(() => {
    const universe = universeRef.current
    const sigma = sigmaRef.current
    if (!universe || !sigma) return
    const target = presentUniverse(view, hops, universe, index)
    applyPresentation(target, !motionRef.current)
    presentationRef.current = target
    // Camera anchor comes from sigma's own normalized display data (authoritative
    // mapping); presentUniverse's nx/ny are only hints.
    const anchorId = view.kind === 'group' ? view.groupId : view.kind === 'focus' ? view.moduleId : null
    let camera = target.camera
    if (anchorId && sigma.getGraph().hasNode(anchorId)) {
      const anchor = sigma.getNodeDisplayData(anchorId)
      if (anchor) camera = { x: anchor.x, y: anchor.y, ratio: view.kind === 'group' ? 0.55 : 0.5 }
    }
    cameraRef.current = camera
    tweenCamera(sigma.getCamera(), camera, {
      durationMs: 620,
      reducedMotion: motionRef.current,
      renderStep: () => (sigmaRef.current as unknown as { render: () => void } | null)?.render(),
    })
     
  }, [view, hops, index])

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
    const camera = sigmaRef.current?.getCamera()
    if (!camera) return
    const current = camera.getState().ratio
    const goal = direction === 1 ? current / ZOOM_FACTOR : current * ZOOM_FACTOR
    tweenCamera(camera, { ...camera.getState(), ratio: goal }, {
      durationMs: 220,
      reducedMotion: motionRef.current,
      renderStep: () => (sigmaRef.current as unknown as { render: () => void } | null)?.render(),
    })
  }

  const fit = () => {
    const camera = sigmaRef.current?.getCamera()
    if (!camera) return
    tweenCamera(camera, cameraRef.current ?? OVERVIEW_CAMERA, {
      durationMs: 380,
      reducedMotion: motionRef.current,
      renderStep: () => (sigmaRef.current as unknown as { render: () => void } | null)?.render(),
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
