/**
 * Graph pane: owns the Sigma.js lifecycle for the current view model.
 * One Sigma instance per semantic level (overview / group / focus) — switching
 * views rebuilds the rendered subgraph and refits the camera with a short
 * animation (disabled under prefers-reduced-motion).
 *
 * Legend emphasis is applied by direct attribute mutation (color/size), the
 * same mechanism Sigma uses for hover emphasis — reliable across browsers and
 * embedded panes. Matching rules are pure functions from src/graph/legend.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import type { GraphIndex } from '../graph/graphUtils'
import type { ViewModel } from '../graph/viewModel'
import { hoverInfoFor } from '../graph/viewModel'
import { edgeMatchesHighlight } from '../graph/legend'
import type { LegendHighlight } from '../graph/legend'
import { edgeColor, FONT_STACK, nodeColor, PALETTE } from '../theme'
import { tweenCamera } from '../lib/cameraTween'

const FIT_STATE = { x: 0.5, y: 0.5, ratio: 1 }
const ZOOM_FACTOR = 1.6

interface GraphViewProps {
  model: ViewModel
  index: GraphIndex
  reducedMotion: boolean
  groupColorMap: Map<string, string>
  highlight: LegendHighlight
  onNodeClick: (id: string) => void
}

type EdgeRoleOf = ViewModel['edges'][number]['role']

export function GraphView({ model, index, reducedMotion, groupColorMap, highlight, onNodeClick }: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sigmaRef = useRef<Sigma | null>(null)
  const clickRef = useRef(onNodeClick)
  clickRef.current = onNodeClick
  const motionRef = useRef(reducedMotion)
  motionRef.current = reducedMotion
  // Sigma event coordinates are normalized; track real pixel position for the tooltip.
  const mouseRef = useRef({ x: 0, y: 0 })
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })
  const hoverInfo = useMemo(() => (hoveredId ? hoverInfoFor(index, hoveredId) : null), [index, hoveredId])

  // (Re)create the Sigma instance whenever the semantic view changes.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const graph = new Graph({ multi: true })
    for (const node of model.nodes) {
      const color = nodeColor(node.role, node.groupColorKey, groupColorMap)
      graph.addNode(node.id, {
        label: node.label,
        x: node.x,
        y: node.y,
        size: node.size,
        color,
        groupKey: node.groupColorKey,
        baseColor: color,
        baseSize: node.size,
      })
    }
    for (const edge of model.edges) {
      const color = edgeColor(edge.role)
      graph.addEdgeWithKey(edge.id, edge.source, edge.target, {
        color,
        size: edge.size,
        role: edge.role,
        baseColor: color,
        baseSize: edge.size,
      })
    }

    const sigma = new Sigma(graph, container, {
      renderEdgeLabels: false,
      labelColor: { color: '#d9e3ec' },
      labelFont: FONT_STACK,
      labelSize: 12,
      labelWeight: '500',
      // Our semantic graphs are small (tens of nodes); labels always render.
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

    sigma.refresh()
    // Draw immediately: in rAF-less contexts (embedded preview panes) sigma's
    // scheduled render never runs, so the first frame must be explicit.
    // NOTE: deliberately refresh()+render() only — an explicit process() here
    // desynchronizes sigma's hit-testing from the presented frame.
    const renderNow = () => (sigma as unknown as { render: () => void }).render()
    renderNow()
    tweenCamera(sigma.getCamera(), FIT_STATE, {
      durationMs: 420,
      reducedMotion: motionRef.current,
      renderStep: renderNow,
    })
    // Dev debugging hook: lets acceptance tooling inspect camera/graph state.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__sigma = sigma

    // Redraw synchronously on container resize (drawer toggles, viewport changes).
    // Sigma's own resize redraw goes through rAF, which never fires in some
    // embedded panes, leaving a stretched stale frame.
    const resizeObserver = new ResizeObserver(() => {
      sigma.resize()
      renderNow()
    })
    resizeObserver.observe(container)

    return () => {
      resizeObserver.disconnect()
      sigma.kill()
      sigmaRef.current = null
      setHoveredId(null)
    }
  }, [model, groupColorMap])

  // Legend emphasis: mutate attributes directly, then redraw. Matching elements
  // keep their color and grow slightly; the rest dim (stay visible, no hiding).
  useEffect(() => {
    const sigma = sigmaRef.current
    if (!sigma) return
    const graph = sigma.getGraph()
    const active = highlight

    const edgeMatches = (edge: string, source: string, target: string): boolean => {
      if (active == null) return true
      const attrs = graph.getEdgeAttributes(edge) as { role: EdgeRoleOf }
      return edgeMatchesHighlight(attrs, {
        sourceGroup: graph.getNodeAttribute(source, 'groupKey') as string,
        targetGroup: graph.getNodeAttribute(target, 'groupKey') as string,
      }, active)
    }

    graph.forEachNode((node) => {
      const attrs = graph.getNodeAttributes(node) as {
        baseColor: string
        baseSize: number
        groupKey: string
      }
      const matches =
        active == null ||
        (active.kind === 'group'
          ? attrs.groupKey === active.groupId || graph.edges(node).some((e) => {
              const [s, t] = graph.extremities(e)
              return edgeMatches(e, s, t)
            })
          : graph.edges(node).some((e) => {
              const [s, t] = graph.extremities(e)
              return edgeMatches(e, s, t)
            }))
      if (matches) {
        graph.setNodeAttribute(node, 'color', attrs.baseColor)
        graph.setNodeAttribute(node, 'size', attrs.baseSize * (active == null ? 1 : 1.1))
      } else {
        graph.setNodeAttribute(node, 'color', PALETTE.dimNode)
        graph.setNodeAttribute(node, 'size', Math.max(3, attrs.baseSize * 0.55))
      }
    })

    graph.forEachEdge((edge) => {
      const attrs = graph.getEdgeAttributes(edge) as { baseColor: string; baseSize: number }
      const [source, target] = graph.extremities(edge)
      if (edgeMatches(edge, source, target)) {
        graph.setEdgeAttribute(edge, 'color', attrs.baseColor)
        graph.setEdgeAttribute(edge, 'size', attrs.baseSize * (active == null ? 1 : 1.5))
      } else {
        graph.setEdgeAttribute(edge, 'color', PALETTE.dimEdge)
        graph.setEdgeAttribute(edge, 'size', Math.max(0.4, attrs.baseSize * 0.5))
      }
    })

    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }, [highlight, model])

  // Hover emphasis via sigma's `highlighted` node attribute.
  useEffect(() => {
    const sigma = sigmaRef.current
    if (!sigma) return
    const graph = sigma.getGraph()
    graph.forEachNode((node) => {
      if (graph.getNodeAttribute(node, 'highlighted')) graph.setNodeAttribute(node, 'highlighted', false)
    })
    if (hoveredId && graph.hasNode(hoveredId)) graph.setNodeAttribute(hoveredId, 'highlighted', true)
    sigma.refresh()
    ;(sigma as unknown as { render: () => void }).render()
  }, [hoveredId, model])

  const trackMouse = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    mouseRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    if (hoveredId) setTooltipPos(mouseRef.current)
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
    tweenCamera(camera, FIT_STATE, {
      durationMs: 380,
      reducedMotion: motionRef.current,
      renderStep: () => (sigmaRef.current as unknown as { render: () => void } | null)?.render(),
    })
  }

  return (
    <div className="graph-pane" data-testid="graph-pane" role="img" aria-label={`Dependency graph, ${model.kind} view`}>
      <div ref={containerRef} className="graph-canvas" onMouseMove={trackMouse} data-testid="graph-canvas" />

      {model.nodes.length === 0 && <div className="graph-empty">Nothing to render for this view.</div>}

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
