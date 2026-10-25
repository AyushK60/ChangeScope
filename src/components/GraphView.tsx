/**
 * Graph pane: owns the Sigma.js lifecycle for the current view model.
 * One Sigma instance per semantic level (overview / group / focus) — switching
 * views rebuilds the rendered subgraph and refits the camera with a short
 * animation (disabled under prefers-reduced-motion).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import Graph from 'graphology'
import Sigma from 'sigma'
import type { GraphIndex } from '../graph/graphUtils'
import type { ViewModel } from '../graph/viewModel'
import { hoverInfoFor } from '../graph/viewModel'
import { edgeColor, FONT_STACK, nodeColor } from '../theme'
import { tweenCamera } from '../lib/cameraTween'

const FIT_STATE = { x: 0.5, y: 0.5, ratio: 1 }
const ZOOM_FACTOR = 1.6

interface GraphViewProps {
  model: ViewModel
  index: GraphIndex
  reducedMotion: boolean
  onNodeClick: (id: string) => void
}

export function GraphView({ model, index, reducedMotion, onNodeClick }: GraphViewProps) {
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
      graph.addNode(node.id, {
        label: node.label,
        x: node.x,
        y: node.y,
        size: node.size,
        color: nodeColor(node.role, node.groupColorKey),
      })
    }
    for (const edge of model.edges) {
      graph.addEdgeWithKey(edge.id, edge.source, edge.target, {
        color: edgeColor(edge.role),
        size: edge.size,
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
      // Room for edge-of-view labels on fitted views.
      stagePadding: 60,
    })
    sigmaRef.current = sigma

    sigma.on('clickNode', ({ node }: { node: string }) => clickRef.current(node))
    sigma.on('clickStage', () => setHoveredId(null))
    sigma.on('enterNode', ({ node }: { node: string }) => setHoveredId(node))
    sigma.on('leaveNode', () => setHoveredId(null))

    sigma.refresh()
    const renderNow = () => (sigma as unknown as { render: () => void }).render()
    // Draw once immediately: contexts without rAF (embedded preview panes) never
    // run sigma's scheduled render loop, so the first frame must be explicit.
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
  }, [model])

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
    // Draw synchronously so contexts without rAF (embedded preview panes) still show it.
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
            <span>imports {hoverInfo.outDegree}</span>
            <span aria-hidden>·</span>
            <span>imported by {hoverInfo.inDegree}</span>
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
