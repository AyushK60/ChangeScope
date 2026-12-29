/**
 * rAF-independent camera tween.
 *
 * Sigma's animated* camera helpers rely on requestAnimationFrame, which is
 * throttled or paused in some embedded/headless contexts — leaving zoom and
 * fit permanently frozen there. This tween drives the same camera state via
 * setTimeout so zoom/focus work everywhere, and snaps instantly when the user
 * prefers reduced motion.
 *
 * `renderStep` lets the caller draw each step synchronously (sigma's own
 * scheduler is rAF-based; drawing directly keeps contexts without rAF correct
 * without touching sigma's scheduling internals).
 */

export interface CameraStateTarget {
  x?: number
  y?: number
  ratio?: number
  angle?: number
}

export interface CameraLike {
  getState(): Required<CameraStateTarget>
  setState(state: CameraStateTarget): void
}

const activeTweens = new WeakMap<object, number>()

/**
 * Stop a running tween. Teardown must call this before killing the renderer:
 * a pending tween would otherwise draw into a disposed WebGL context.
 */
export function cancelCameraTween(camera: CameraLike): void {
  const key = camera as unknown as object
  const timer = activeTweens.get(key)
  if (timer !== undefined) {
    window.clearTimeout(timer)
    activeTweens.delete(key)
  }
}

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3)
/** Approach easing: accelerates, then settles — reads as moving INTO a region. */
const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export type CameraEasing = 'standard' | 'approach'

export function tweenCamera(
  camera: CameraLike,
  target: CameraStateTarget,
  options: {
    durationMs: number
    reducedMotion: boolean
    renderStep?: () => void
    onDone?: () => void
    easing?: CameraEasing
  },
): void {
  const key = camera as unknown as object
  const previous = activeTweens.get(key)
  if (previous !== undefined) window.clearTimeout(previous)

  const current = camera.getState()
  const goal = {
    x: target.x ?? current.x,
    y: target.y ?? current.y,
    ratio: target.ratio ?? current.ratio,
    angle: target.angle ?? current.angle,
  }
  const ease = options.easing === 'approach' ? easeInOutCubic : easeOutCubic

  const draw = () => options.renderStep?.()
  const finish = () => {
    activeTweens.delete(key)
    options.onDone?.()
  }

  if (options.reducedMotion || options.durationMs <= 0) {
    camera.setState(goal)
    finish()
    draw()
    return
  }

  const from = { ...current }
  const startedAt = performance.now()
  const step = () => {
    const t = Math.min(1, (performance.now() - startedAt) / options.durationMs)
    const eased = ease(t)
    camera.setState({
      x: from.x + (goal.x - from.x) * eased,
      y: from.y + (goal.y - from.y) * eased,
      ratio: from.ratio + (goal.ratio - from.ratio) * eased,
      angle: from.angle + (goal.angle - from.angle) * eased,
    })
    draw()
    if (t < 1) activeTweens.set(key, window.setTimeout(step, 16))
    else finish()
  }
  step()
}
