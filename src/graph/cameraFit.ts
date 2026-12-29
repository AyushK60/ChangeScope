/**
 * Bounds-aware camera fitting (pure, injectable projection).
 *
 * The renderer supplies a projector that maps normalized [0,1] coordinates
 * under a HYPOTHETICAL camera state to viewport pixels (Sigma's
 * `framedGraphToViewport` with a cameraState override). This module then solves
 * for the camera that keeps every important point — with its on-screen padding
 * (node radius + label room) — inside the viewport rectangle that remains after
 * reserving space for overlays (legend, context card, zoom controls).
 *
 * Pure and deterministic: identical input always yields an identical camera.
 */

export interface FitPoint {
  /** Normalized [0,1] coordinates (Sigma framing space, y flipped). */
  x: number
  y: number
  /** Required clearance around the point, in viewport px (node + label). */
  pad: number
}

export interface FitFrame {
  width: number
  height: number
  left: number
  right: number
  top: number
  bottom: number
  minRatio: number
  maxRatio: number
}

export type Projector = (
  point: { x: number; y: number },
  camera: { x: number; y: number; ratio: number },
) => { x: number; y: number }

export interface FittedCamera {
  x: number
  y: number
  ratio: number
}

/**
 * Fit the camera so every point (plus its pad) lies within the padded frame.
 * Approach: center on the bounding box of the points, solve the exact ratio
 * per axis from the projector's linear scale, then verify by projection and
 * relax if any point still overflows (covers non-linear edge cases).
 */
export function fitCamera(points: FitPoint[], frame: FitFrame, project: Projector): FittedCamera {
  if (points.length === 0) return { x: 0.5, y: 0.5, ratio: frame.maxRatio }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2

  const availW = frame.width - frame.left - frame.right
  const availH = frame.height - frame.top - frame.bottom
  const halfW = Math.max(40, availW) / 2
  const halfH = Math.max(40, availH) / 2

  // Solve: at camera (cx, cy, r), the projector is linear: offset_px = |p - c| * S / r
  // (S = full-extent scale). Measure S from two probes, then solve exactly.
  const probeA = project({ x: 0, y: 0 }, { x: 0.5, y: 0.5, ratio: 1 })
  const probeB = project({ x: 1, y: 0.5 }, { x: 0.5, y: 0.5, ratio: 1 })
  const scale = Math.abs(probeB.x - probeA.x) // px per normalized unit at ratio 1

  let ratio = frame.maxRatio
  if (scale > 0) {
    let need = frame.minRatio
    for (const p of points) {
      const padW = Math.min(p.pad, halfW * 0.8)
      const padH = Math.min(p.pad, halfH * 0.8)
      need = Math.max(need, (Math.abs(p.x - cx) * scale) / Math.max(1, halfW - padW))
      need = Math.max(need, (Math.abs(p.y - cy) * scale) / Math.max(1, halfH - padH))
    }
    ratio = Math.min(frame.maxRatio, Math.max(frame.minRatio, need))
  }

  // Verify with real projections (handles y-flip and any framing quirks).
  // Each iteration: re-center so the bbox center lands on the AVAILABLE rect's
  // center (overlays may reserve asymmetric space), then relax the ratio while
  // any point (with its pad) still overflows.
  const rectCenter = { x: frame.left + availW / 2, y: frame.top + availH / 2 }
  let cam = { x: cx, y: cy, ratio }

  const recenter = (camera: { x: number; y: number; ratio: number }) => {
    // Numeric derivative of the projector w.r.t. camera x/y (affine ⇒ exact).
    const eps = 0.01
    const probePoint = { x: 0.37, y: 0.73 }
    const v0 = project(probePoint, camera)
    const vx = project(probePoint, { ...camera, x: camera.x + eps })
    const vy = project(probePoint, { ...camera, y: camera.y + eps })
    const dxx = (vx.x - v0.x) / eps
    const dyx = (vx.y - v0.y) / eps
    const dxy = (vy.x - v0.x) / eps
    const dyy = (vy.y - v0.y) / eps
    const det = dxx * dyy - dxy * dyx
    if (Math.abs(det) <= 1e-9) return camera
    const centerPx = project({ x: cx, y: cy }, camera)
    const wantX = rectCenter.x - centerPx.x
    const wantY = rectCenter.y - centerPx.y
    return {
      ...camera,
      x: camera.x + (wantX * dyy - wantY * dxy) / det,
      y: camera.y + (dxx * wantY - dyx * wantX) / det,
    }
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    cam = recenter(cam)
    let overflow = 0
    for (const p of points) {
      const v = project(p, cam)
      const dx = Math.abs(v.x - rectCenter.x) - availW / 2
      const dy = Math.abs(v.y - rectCenter.y) - availH / 2
      const slack = Math.max(dx + p.pad, dy + p.pad)
      if (slack > 0) overflow = Math.max(overflow, slack)
    }
    if (overflow <= 0) break
    cam = {
      ...cam,
      ratio: Math.max(
        frame.minRatio,
        cam.ratio * (1 + Math.min(0.5, overflow / Math.max(1, Math.min(availW, availH))) * 1.2 + 0.06),
      ),
    }
  }

  return cam
}
