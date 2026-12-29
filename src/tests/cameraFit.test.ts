import { describe, expect, it } from 'vitest'
import { fitCamera } from '../graph/cameraFit'
import type { FitPoint } from '../graph/cameraFit'

/** Linear projector matching sigma's framing: px = (p - cam) * scale / ratio, y flipped. */
function linearProjector(scale: number, width: number, height: number) {
  return (p: { x: number; y: number }, cam: { x: number; y: number; ratio: number }) => ({
    x: width / 2 + (p.x - cam.x) * (scale / cam.ratio),
    y: height / 2 - (p.y - cam.y) * (scale / cam.ratio),
  })
}

const frame = (over: Partial<Parameters<typeof fitCamera>[1]> = {}) => ({
  width: 1200,
  height: 600,
  left: 20,
  right: 268,
  top: 16,
  bottom: 84,
  minRatio: 0.16,
  maxRatio: 1.2,
  ...over,
})

describe('fitCamera (bounds-aware, overlay-reserving)', () => {
  it('lands the bbox center on the center of the overlay-free area', () => {
    const points: FitPoint[] = [
      { x: 0.2, y: 0.3, pad: 0 },
      { x: 0.6, y: 0.7, pad: 0 },
    ]
    const f = frame()
    const project = linearProjector(500, 1200, 600)
    const cam = fitCamera(points, f, project)
    const center = project({ x: 0.4, y: 0.5 }, cam)
    const rectCx = f.left + (f.width - f.left - f.right) / 2
    const rectCy = f.top + (f.height - f.top - f.bottom) / 2
    expect(center.x).toBeCloseTo(rectCx, 1)
    expect(center.y).toBeCloseTo(rectCy, 1)
  })

  it('zooms in far enough that every point (plus pad) fits the padded frame', () => {
    // Wide spread on x: the solve must pick a small enough ratio.
    const points: FitPoint[] = [
      { x: 0.05, y: 0.5, pad: 0 },
      { x: 0.95, y: 0.5, pad: 0 },
    ]
    const cam = fitCamera(points, frame(), linearProjector(500, 1200, 600))
    // px offset at solution: 0.45*500/cam.ratio must be <= (1200-20-268)/2
    const offset = 0.45 * 500 / cam.ratio
    expect(offset).toBeLessThanOrEqual((1200 - 20 - 268) / 2 + 1e-6)
    // And it should not be absurdly far below the need (no huge dead space).
    expect(cam.ratio).toBeGreaterThan(0.2)
  })

  it('reserves node padding: a point with a large pad forces a larger (wider) ratio', () => {
    // Larger ratio = zoomed further out (more normalized units visible), so
    // extra clearance must push the solved ratio up, not down.
    const points = (pad: number): FitPoint[] => [
      { x: 0.5, y: 0.2, pad: 0 },
      { x: 0.5, y: 0.4, pad },
    ]
    const noPad = fitCamera(points(0), frame(), linearProjector(500, 1200, 600))
    const withPad = fitCamera(points(90), frame(), linearProjector(500, 1200, 600))
    expect(withPad.ratio).toBeGreaterThan(noPad.ratio)
  })

  it('reserves overlay space: larger side margins force a larger (wider) ratio', () => {
    const points: FitPoint[] = [
      { x: 0.1, y: 0.5, pad: 0 },
      { x: 0.9, y: 0.5, pad: 0 },
    ]
    const narrow = fitCamera(points, frame({ right: 500 }), linearProjector(500, 1200, 600))
    const wide = fitCamera(points, frame({ right: 100 }), linearProjector(500, 1200, 600))
    expect(narrow.ratio).toBeGreaterThan(wide.ratio)
  })

  it('clamps to minRatio/maxRatio', () => {
    const tiny = fitCamera([{ x: 0.5, y: 0.5, pad: 0 }], frame(), linearProjector(500, 1200, 600))
    expect(tiny.ratio).toBeLessThanOrEqual(1.2)
    const huge = fitCamera(
      [
        { x: -10, y: 0.5, pad: 0 },
        { x: 10, y: 0.5, pad: 0 },
      ],
      frame(),
      linearProjector(500, 1200, 600),
    )
    expect(huge.ratio).toBeGreaterThanOrEqual(0.16)
  })

  it('is deterministic', () => {
    const points: FitPoint[] = [
      { x: 0.2, y: 0.3, pad: 12 },
      { x: 0.7, y: 0.6, pad: 30 },
    ]
    const a = fitCamera(points, frame(), linearProjector(500, 1200, 600))
    const b = fitCamera(points, frame(), linearProjector(500, 1200, 600))
    expect(a).toEqual(b)
  })

  it('returns the max-ratio overview for an empty point set', () => {
    expect(fitCamera([], frame(), linearProjector(500, 1200, 600))).toEqual({ x: 0.5, y: 0.5, ratio: 1.2 })
  })
})
