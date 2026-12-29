/**
 * Cancellable attribute-transition player.
 *
 * Drives node/edge presentation changes (emergence positions, size/visibility)
 * with setTimeout steps so transitions work where requestAnimationFrame is
 * throttled or absent (embedded preview panes). A new transition cancels the
 * previous one; the player also exposes cancel() for unmount cleanup. The
 * clock and scheduler are injectable for deterministic tests.
 */

export interface TransitionTask {
  /** Called with eased progress [0,1] each tick. */
  apply: (progress: number) => void
  durationMs: number
  delayMs?: number
}

export interface TransitionPlayer {
  /** Starts a transition, cancelling any running one. Returns a token. */
  play(tasks: TransitionTask[]): number
  cancel(): void
  readonly running: boolean
}

export interface TransitionPlayerOptions {
  /** Default 16ms tick. */
  tickMs?: number
  now?: () => number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelScheduled?: (handle: unknown) => void
  /** Called once per tick after all tasks applied (single render per tick). */
  onTick?: () => void
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

export function createTransitionPlayer(options: TransitionPlayerOptions = {}): TransitionPlayer {
  const tickMs = options.tickMs ?? 16
  const now = options.now ?? (() => performance.now())
  const schedule = options.schedule ?? ((fn: () => void, ms: number) => window.setTimeout(fn, ms))
  const cancelScheduled = options.cancelScheduled ?? ((handle: unknown) => window.clearTimeout(handle as number))
  const onTick = options.onTick

  let generation = 0
  let pending: Array<{ handle: unknown; cancel: () => void }> = []
  let running = false

  const clearPending = () => {
    for (const entry of pending) cancelScheduled(entry.handle)
    pending = []
  }

  const player: TransitionPlayer = {
    play(tasks: TransitionTask[]): number {
      player.cancel()
      if (tasks.length === 0) return generation
      running = true
      const gen = ++generation
      const startedAt = now()

      const tick = () => {
        if (gen !== generation) return
        const elapsed = now() - startedAt
        let allDone = true
        for (const task of tasks) {
          const delay = task.delayMs ?? 0
          const taskElapsed = elapsed - delay
          if (taskElapsed < 0) {
            allDone = false
            continue
          }
          const raw = task.durationMs <= 0 ? 1 : Math.min(1, taskElapsed / task.durationMs)
          task.apply(easeOutCubic(raw))
          if (raw < 1) allDone = false
        }
        onTick?.()
        if (allDone) {
          running = false
          return
        }
        pending.push({ handle: schedule(tick, tickMs), cancel: () => {} })
      }

      pending.push({ handle: schedule(tick, 0), cancel: () => {} })
      return gen
    },

    cancel() {
      generation += 1
      running = false
      clearPending()
    },

    get running() {
      return running
    },
  }

  return player
}

/** Build a scalar task: interpolates from->to and hands each value to set(). */
export function scalarTask(
  from: number,
  to: number,
  set: (value: number) => void,
  durationMs: number,
  delayMs = 0,
): TransitionTask {
  return {
    apply: (progress) => set(from + (to - from) * progress),
    durationMs,
    delayMs,
  }
}
