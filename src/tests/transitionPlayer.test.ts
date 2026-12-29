import { describe, expect, it, vi } from 'vitest'
import { createTransitionPlayer, easeOutCubic, scalarTask } from '../lib/transitionPlayer'

/** Deterministic clock/scheduler harness. */
function createHarness() {
  let time = 0
  const scheduled: Array<{ at: number; fn: () => void; id: number }> = []
  let nextId = 1
  const cancelled = new Set<number>()
  const player = createTransitionPlayer({
    now: () => time,
    schedule: (fn, ms) => {
      const id = nextId++
      scheduled.push({ at: time + ms, fn, id })
      return id
    },
    cancelScheduled: (handle) => cancelled.add(handle as number),
  })
  return {
    player,
    advance: (ms: number) => {
      time += ms
      for (const entry of [...scheduled].sort((a, b) => a.at - b.at)) {
        if (entry.at <= time && !cancelled.has(entry.id)) {
          cancelled.add(entry.id)
          entry.fn()
        }
      }
    },
  }
}

describe('easeOutCubic', () => {
  it('maps 0 to 0 and 1 to 1 with deceleration', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5)
  })
})

describe('createTransitionPlayer', () => {
  it('applies tasks progressively and completes', () => {
    const harness = createHarness()
    const seen: number[] = []
    harness.player.play([scalarTask(0, 10, (v) => seen.push(v), 100)])
    harness.advance(50)
    harness.advance(60)
    expect(seen.length).toBeGreaterThanOrEqual(2)
    expect(seen[seen.length - 1]).toBe(10)
    expect(harness.player.running).toBe(false)
  })

  it('delays tasks until their delay has elapsed', () => {
    const harness = createHarness()
    const seen: number[] = []
    harness.player.play([scalarTask(0, 1, (v) => seen.push(v), 50, 100)])
    harness.advance(50)
    expect(seen).toHaveLength(0)
    harness.advance(120)
    expect(seen[seen.length - 1]).toBe(1)
  })

  it('cancels the previous transition when a new one plays (rapid navigation safety)', () => {
    const harness = createHarness()
    const first: number[] = []
    const second: number[] = []
    harness.player.play([scalarTask(0, 100, (v) => first.push(v), 500)])
    harness.advance(100)
    const countBefore = first.length
    expect(countBefore).toBeGreaterThan(0)
    harness.player.play([scalarTask(0, 1, (v) => second.push(v), 100)])
    harness.advance(600)
    // The first transition made no further progress after being superseded.
    expect(first.length).toBe(countBefore)
    expect(second[second.length - 1]).toBe(1)
  })

  it('cancel() stops progress immediately', () => {
    const harness = createHarness()
    const seen: number[] = []
    harness.player.play([scalarTask(0, 10, (v) => seen.push(v), 200)])
    harness.advance(50)
    harness.player.cancel()
    const count = seen.length
    harness.advance(400)
    expect(seen.length).toBe(count)
  })

  it('fires onTick once per tick (single render per frame)', () => {
    const onTick = vi.fn()
    let time = 0
    const scheduled: Array<{ at: number; fn: () => void; id: number }> = []
    let nextId = 1
    const cancelled = new Set<number>()
    const player = createTransitionPlayer({
      now: () => time,
      onTick,
      schedule: (fn, ms) => {
        const id = nextId++
        scheduled.push({ at: time + ms, fn, id })
        return id
      },
      cancelScheduled: (handle) => cancelled.add(handle as number),
    })
    player.play([scalarTask(0, 1, () => {}, 100)])
    time = 200
    for (const entry of [...scheduled].sort((a, b) => a.at - b.at)) {
      if (entry.at <= time && !cancelled.has(entry.id)) {
        cancelled.add(entry.id)
        entry.fn()
      }
    }
    expect(onTick.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
})
