/**
 * VISUAL LAB — isolated 3D observatory prototype (#/visual-lab).
 *
 * A standalone proof of concept on React Three Fiber using the EXISTING typed
 * graph data and the SHARED pure presentations (`presentUniverse`). The 2D
 * Sigma explorer and the landing page are untouched; this route exists so the
 * product owner can compare renderers side by side before any migration.
 *
 * Navigation reuses the same reducer semantics as the explorer
 * (overview → group → focus, back/reset), the camera is tweened with safe
 * cancellation, and rendering is on-demand (frameloop="demand") — nothing
 * renders while idle. Hover reveals chips; click navigates. Esc goes back.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, Html, Line } from '@react-three/drei'
import * as THREE from 'three'
import { buildGraphIndex } from '../graph/graphUtils'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'
import { buildUniverse } from '../graph/universe'
import { navigate, goBack, resetNavigation } from '../state/navigation'
import type { NavigationState, View } from '../state/navigation'
import { buildLayout3d } from './layout3d'
import { buildSceneModel } from './sceneModel'
import type { SceneModel, SceneNode, SceneShell } from './sceneModel'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

/** Minimal controls surface the rig needs (avoids coupling to drei internals). */
interface ControlsLike {
  target: THREE.Vector3
  update: () => void
}

/** Camera position for a target, preserving the current approach direction
 *  with a gentle upward bias (scenes never read as edge-on planes). */
function cameraPositionFor(target: THREE.Vector3, distance: number, direction: THREE.Vector3): THREE.Vector3 {
  const dir = direction.clone().normalize()
  if (dir.y < 0.18) dir.y = 0.18
  dir.normalize()
  return target.clone().add(dir.multiplyScalar(distance))
}

interface CameraRigProps {
  target: { x: number; y: number; z: number }
  distance: number
  reducedMotion: boolean
  /** Bumped to re-run the fitted transition even when target/distance repeat. */
  nonce: number
  controlsRef: React.MutableRefObject<ControlsLike | null>
}

/** Tweened camera rig: approach direction preserved, new transitions cancel
 *  the previous one, position and orbit target animate together. */
function CameraRig({ target, distance, reducedMotion, nonce, controlsRef }: CameraRigProps) {
  const { camera, invalidate } = useThree()
  const anim = useRef<{
    fromPos: THREE.Vector3
    toPos: THREE.Vector3
    fromTarget: THREE.Vector3
    toTarget: THREE.Vector3
    startedAt: number
    duration: number
  } | null>(null)
  const key = `${target.x.toFixed(3)}|${target.y.toFixed(3)}|${target.z.toFixed(3)}|${distance.toFixed(2)}|${nonce}`

  useEffect(() => {
    const controls = controlsRef.current
    const desired = new THREE.Vector3(target.x, target.y, target.z)
    const currentTarget = controls ? controls.target.clone() : new THREE.Vector3()
    const direction = camera.position.clone().sub(currentTarget)
    if (direction.lengthSq() < 1e-6) direction.set(0.4, 0.5, 1)
    const toPos = cameraPositionFor(desired, distance, direction)
    if (reducedMotion) {
      camera.position.copy(toPos)
      if (controls) {
        controls.target.copy(desired)
        controls.update()
      }
      camera.lookAt(desired)
      invalidate()
      return
    }
    anim.current = {
      fromPos: camera.position.clone(),
      toPos: toPos,
      fromTarget: currentTarget,
      toTarget: desired,
      startedAt: performance.now(),
      duration: 700,
    }
    invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useFrame(() => {
    const a = anim.current
    if (!a) return
    const t = Math.min(1, (performance.now() - a.startedAt) / a.duration)
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    camera.position.lerpVectors(a.fromPos, a.toPos, eased)
    const look = new THREE.Vector3().lerpVectors(a.fromTarget, a.toTarget, eased)
    camera.lookAt(look)
    const controls = controlsRef.current
    if (controls) {
      controls.target.copy(look)
      controls.update()
    }
    invalidate()
    if (t >= 1) anim.current = null
  })

  return (
    <OrbitControls
      ref={(instance) => {
        controlsRef.current = instance as unknown as ControlsLike | null
      }}
      makeDefault
      enableDamping={false}
      enabled={anim.current === null}
      minDistance={2.6}
      maxDistance={30}
      maxPolarAngle={Math.PI * 0.92}
    />
  )
}

/** Group containment body: faint glass shell + crisp equatorial ring(s) in the
 *  group's disc plane. This shell IS the group's 3D visual body. The shell
 *  surface is click-sensitive only in the overview (entering a group); once
 *  inside, its front wall must not swallow clicks aimed at member modules. */
function GroupShell({ shell, interactive, onSelect }: { shell: SceneShell; interactive: boolean; onSelect: (id: string) => void }) {
  const quaternion = useMemo(() => {
    const normal = new THREE.Vector3(shell.normal.x, shell.normal.y, shell.normal.z)
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
  }, [shell.normal])
  if (!shell.visible) return null
  return (
    <group position={[shell.center.x, shell.center.y, shell.center.z]} quaternion={quaternion}>
      <mesh
        raycast={interactive ? undefined : () => null}
        onClick={(event) => {
          event.stopPropagation()
          onSelect(shell.id)
        }}
      >
        <sphereGeometry args={[shell.radius, 40, 28]} />
        <meshBasicMaterial color={shell.color} transparent opacity={shell.entered ? 0.05 : 0.035} depthWrite={false} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[shell.radius, shell.entered ? 0.016 : 0.01, 8, 96]} />
        <meshBasicMaterial color={shell.color} transparent opacity={shell.entered ? 0.7 : 0.26} />
      </mesh>
      {shell.entered && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[shell.radius + 0.15, 0.008, 8, 96]} />
          <meshBasicMaterial color={shell.color} transparent opacity={0.3} />
        </mesh>
      )}
    </group>
  )
}

/** Module/group node: refined sphere; scale eases toward the presentation
 *  target so reveals and collapses animate without constant rendering. */
function Node({
  node,
  onSelect,
  onHover,
}: {
  node: SceneNode
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const meshRef = useRef<THREE.Mesh>(null)
  const [hoveredLocal, setHoveredLocal] = useState(false)
  const { invalidate } = useThree()
  const targetScale = node.visible ? (node.hovered || hoveredLocal ? 1.3 : node.selected ? 1.15 : 1) : 0.001
  useFrame(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const next = THREE.MathUtils.lerp(mesh.scale.x, targetScale, 0.22)
    if (Math.abs(next - mesh.scale.x) > 0.003) {
      mesh.scale.setScalar(next)
      invalidate()
    } else if (mesh.scale.x !== targetScale) {
      mesh.scale.setScalar(targetScale)
      invalidate()
    }
  })
  return (
    <group position={[node.position.x, node.position.y, node.position.z]}>
      <mesh
        ref={meshRef}
        scale={0.001}
        visible={node.visible || meshRef.current === null}
        onClick={(event) => {
          event.stopPropagation()
          if (!node.visible) return
          onSelect(node.id)
        }}
        onPointerOver={(event) => {
          if (!node.visible) return
          event.stopPropagation()
          setHoveredLocal(true)
          onHover(node.id)
        }}
        onPointerOut={() => {
          setHoveredLocal(false)
          onHover(null)
        }}
      >
        <sphereGeometry args={[node.radius, 28, 20]} />
        <meshStandardMaterial
          color={node.color}
          emissive={node.color}
          emissiveIntensity={node.kind === 'group' ? (node.dimmed ? 0.06 : 0.3) : node.selected ? 0.55 : node.dimmed ? 0.02 : 0.16}
          roughness={0.38}
          metalness={0.12}
        />
      </mesh>
      {node.selected && node.kind === 'module' && node.visible && (
        <mesh scale={1.4}>
          <sphereGeometry args={[node.radius, 20, 14]} />
          <meshBasicMaterial color={node.color} transparent opacity={0.2} depthWrite={false} />
        </mesh>
      )}
    </group>
  )
}

/** Direction cone on emphasized links — restrained, meaningful, from→target. */
function DirectionCone({ from, to, color }: { from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number }; color: string }) {
  const { quaternion, position } = useMemo(() => {
    const a = new THREE.Vector3(from.x, from.y, from.z)
    const b = new THREE.Vector3(to.x, to.y, to.z)
    const dir = b.clone().sub(a).normalize()
    const pos = a.clone().lerp(b, 0.86)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
    return { quaternion: q, position: pos }
  }, [from, to])
  return (
    <mesh position={position} quaternion={quaternion}>
      <coneGeometry args={[0.05, 0.16, 12]} />
      <meshBasicMaterial color={color} transparent opacity={0.95} />
    </mesh>
  )
}

function Label({ node, strong }: { node: SceneNode; strong: boolean }) {
  return (
    <Html
      position={[node.position.x, node.position.y + node.radius + 0.18, node.position.z]}
      center
      zIndexRange={[20, 0]}
      style={{ pointerEvents: 'none' }}
    >
      <span
        className={`lab-label${strong ? ' lab-label-strong' : ''}${node.dimmed ? ' lab-label-dim' : ''}`}
        style={{ '--lab-accent': node.color } as React.CSSProperties}
      >
        {node.label}
      </span>
    </Html>
  )
}

/** On-demand rendering helper: re-render when the tab becomes visible again
 *  and shortly after mount (backgrounded tabs stall rAF before first paint). */
function VisibilityInvalidator() {
  const { invalidate } = useThree()
  useEffect(() => {
    const onVisible = () => invalidate()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    window.addEventListener('pointerdown', onVisible)
    const timers = [200, 600, 1400, 3000].map((ms) => window.setTimeout(onVisible, ms))
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('pointerdown', onVisible)
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [invalidate])
  return null
}

function SceneContents({
  model,
  reducedMotion,
  resetNonce,
  onSelect,
  onHover,
}: {
  model: SceneModel
  reducedMotion: boolean
  resetNonce: number
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const controlsRef = useRef<ControlsLike | null>(null)
  return (
    <>
      <color attach="background" args={['#0a0e13']} />
      <VisibilityInvalidator />
      <ambientLight intensity={0.55} />
      <directionalLight position={[6, 10, 6]} intensity={1.15} />
      <directionalLight position={[-6, -4, -6]} intensity={0.25} />
      <CameraRig
        target={model.camera.target}
        distance={model.camera.distance}
        reducedMotion={reducedMotion}
        nonce={resetNonce}
        controlsRef={controlsRef}
      />
      {model.shells.map((shell) => (
        <GroupShell key={shell.id} shell={shell} interactive={model.viewKind === 'overview'} onSelect={onSelect} />
      ))}
      {model.links.map((link) =>
        link.visible ? (
          <group key={link.id}>
            <Line
              points={[
                [link.from.x, link.from.y, link.from.z],
                [link.to.x, link.to.y, link.to.z],
              ]}
              color={link.color}
              lineWidth={link.width}
              transparent
              opacity={link.opacity}
            />
            {link.emphasis && <DirectionCone from={link.from} to={link.to} color={link.color} />}
          </group>
        ) : null,
      )}
      {model.nodes.map((node) => (
        <Node key={node.id} node={node} onSelect={onSelect} onHover={onHover} />
      ))}
      {model.nodes
        .filter((n) => n.visible && !n.dimmed)
        .map((node) => (
          <Label key={`label-${node.id}`} node={node} strong={node.kind === 'group' || node.selected} />
        ))}
      {model.nodes
        .filter((n) => n.visible && n.dimmed && n.kind === 'group')
        .map((node) => (
          <Label key={`label-dim-${node.id}`} node={node} strong={false} />
        ))}
    </>
  )
}

export function VisualLab() {
  const reducedMotion = useReducedMotion()
  const [nav, dispatchNav] = useReducer(
    (state: NavigationState, action: { type: 'navigate'; view: View } | { type: 'back' } | { type: 'reset' }) => {
      if (action.type === 'navigate') return navigate(state, action.view)
      if (action.type === 'back') return goBack(state)
      return resetNavigation()
    },
    { current: { kind: 'overview' } as View, history: [] },
  )
  const [hops, setHops] = useState<1 | 2>(1)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [resetNonce, setResetNonce] = useState(0)

  const index = useMemo(() => buildGraphIndex(SYNTHETIC_GRAPH), [])
  const universe = useMemo(() => buildUniverse(SYNTHETIC_GRAPH, index), [index])
  const layout = useMemo(() => buildLayout3d(SYNTHETIC_GRAPH, index), [index])
  const view = nav.current
  const model = useMemo(
    () => buildSceneModel(SYNTHETIC_GRAPH, index, layout, universe, view, hops, hoveredId),
    [view, index, layout, universe, hops, hoveredId],
  )

  const viewName =
    view.kind === 'overview'
      ? 'Repository'
      : view.kind === 'group'
        ? (SYNTHETIC_GRAPH.groups.find((g) => g.id === view.groupId)?.label ?? 'Group')
        : 'Module focus'

  const handleSelect = useCallback(
    (id: string) => {
      if (index.groupById.has(id)) {
        dispatchNav({ type: 'navigate', view: { kind: 'group', groupId: id } })
        return
      }
      dispatchNav({ type: 'navigate', view: { kind: 'focus', moduleId: id } })
    },
    [index],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (event.key === 'Escape') dispatchNav({ type: 'back' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Dev-only control hook for browser verification (same pattern as __sigma).
  useEffect(() => {
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__lab = {
        select: handleSelect,
        back: () => dispatchNav({ type: 'back' }),
        overview: () => dispatchNav({ type: 'reset' }),
        setHops: (value: 1 | 2) => setHops(value),
      }
    }
  }, [handleSelect])

  const hoveredNode = hoveredId ? model.nodes.find((n) => n.id === hoveredId) : null

  return (
    <div className="lab-shell" data-testid="visual-lab">
      <header className="lab-topbar">
        <div className="lab-brand">
          <span className="brand-mark" aria-hidden>
            ◈
          </span>
          <span className="brand-name">ChangeScope · 3D Visual Lab</span>
          <span className="chip chip-synthetic">PROTOTYPE</span>
        </div>
        <div className="lab-crumbs" aria-live="polite">
          {viewName}
        </div>
        <div className="lab-actions">
          {view.kind === 'focus' && (
            <div className="lab-hops" role="group" aria-label="Neighborhood depth">
              <button type="button" className={hops === 1 ? 'active' : ''} onClick={() => setHops(1)} aria-pressed={hops === 1}>
                1-hop
              </button>
              <button type="button" className={hops === 2 ? 'active' : ''} onClick={() => setHops(2)} aria-pressed={hops === 2}>
                2-hop
              </button>
            </div>
          )}
          <button type="button" className="lab-button" onClick={() => dispatchNav({ type: 'reset' })} data-testid="lab-overview">
            Overview
          </button>
          <button type="button" className="lab-button" onClick={() => (window.location.hash = '#/demo')} data-testid="lab-to-demo">
            Classic demo
          </button>
        </div>
      </header>

      <div className="lab-stage" data-testid="lab-stage">
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          camera={{ fov: 50, position: [5, 6, 12], near: 0.1, far: 200 }}
          onPointerMissed={() => setHoveredId(null)}
        >
          <SceneContents
            model={model}
            reducedMotion={reducedMotion}
            resetNonce={resetNonce}
            onSelect={handleSelect}
            onHover={setHoveredId}
          />
        </Canvas>

        {hoveredNode && (
          <div className="lab-tooltip" data-testid="lab-tooltip">
            <div className="lab-tooltip-title">{hoveredNode.label}</div>
            {hoveredNode.path && <div className="lab-tooltip-path">{hoveredNode.path}</div>}
            <div className="lab-tooltip-kind">{hoveredNode.kind === 'group' ? 'architectural group' : 'module'}</div>
          </div>
        )}

        <div className="lab-controls" role="group" aria-label="Scene controls">
          <button type="button" className="lab-button" onClick={() => dispatchNav({ type: 'back' })} data-testid="lab-back">
            ← Back
          </button>
          <button
            type="button"
            className="lab-button"
            onClick={() => {
              dispatchNav({ type: 'reset' })
              setResetNonce((n) => n + 1)
            }}
            data-testid="lab-reset-camera"
          >
            Reset camera
          </button>
        </div>

        <div className="lab-hint">
          Click a group to enter · click a module to focus · drag to orbit · wheel to zoom · Esc goes back
        </div>
        <div className="lab-watermark">SYNTHETIC DATA — fixture graph, not a real repository</div>
      </div>
    </div>
  )
}
