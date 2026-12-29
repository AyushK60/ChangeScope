import type Sigma from 'sigma'
import { PALETTE } from '../theme'

/** Project visible stations and the canvas rectangle together. Using screen space
 * keeps the inset aligned even when the main view is rotated or panned off-map. */
export function drawLocator(canvas: HTMLCanvasElement | null, sigma: Sigma, ids: Set<string>) {
  if (!canvas?.clientWidth) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = sigma.getDimensions()
  let left = 0, top = 0, right = width, bottom = height
  const points = []
  for (const id of ids) {
    const node = sigma.getNodeDisplayData(id)
    if (!node) continue
    const { x, y } = sigma.framedGraphToViewport(node)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
    points.push({ x, y, color: node.color, radius: node.size > 10 ? 2.3 : 1.2 })
  }
  const scale = Math.min(148 / Math.max(1, right - left), 88 / Math.max(1, bottom - top))
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  ctx.clearRect(0, 0, 160, 100)
  ctx.translate(80 - (left + right) * scale / 2, 50 - (top + bottom) * scale / 2)
  for (const p of points) {
    ctx.fillStyle = p.color
    ctx.beginPath()
    ctx.arc(p.x * scale, p.y * scale, p.radius, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.strokeStyle = PALETTE.accent
  ctx.strokeRect(0, 0, width * scale, height * scale)
}
