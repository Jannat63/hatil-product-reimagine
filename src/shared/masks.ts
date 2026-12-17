import type { Mask, Raster } from './exact.ts'

export const emptyMask = (w: number, h: number): Mask => ({ width: w, height: h, data: new Uint8Array(w * h) })

// Adds the connected area whose colour is close to the clicked spot.
export function wand(photo: Raster, mask: Mask, x: number, y: number, tolerance: number): void {
  const { width: w, height: h } = photo
  const sx = Math.round(x)
  const sy = Math.round(y)
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return
  const seed = [0, 0, 0]
  let n = 0
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const px = sx + dx, py = sy + dy
      if (px < 0 || py < 0 || px >= w || py >= h) continue
      for (let c = 0; c < 3; c++) seed[c] += photo.data[(py * w + px) * photo.channels + c]
      n++
    }
  for (let c = 0; c < 3; c++) seed[c] /= n
  const limit = tolerance * tolerance
  const seen = new Uint8Array(w * h)
  // Close to the clicked colour, or only a small step from the pixel it was reached from (so smooth shading is followed
  // but a sharp edge stops the selection), within four times the range.
  const step = (tolerance / 4) ** 2
  const far = (tolerance * 4) ** 2
  const stack = [sy * w + sx, -1]
  seen[stack[0]] = 1
  while (stack.length) {
    const from = stack.pop() as number
    const i = stack.pop() as number
    const o = i * photo.channels
    const d0 = photo.data[o] - seed[0], d1 = photo.data[o + 1] - seed[1], d2 = photo.data[o + 2] - seed[2]
    const dist = d0 * d0 + d1 * d1 + d2 * d2
    if (dist > limit) {
      if (from < 0 || dist > far) continue
      const q = from * photo.channels
      const e0 = photo.data[o] - photo.data[q], e1 = photo.data[o + 1] - photo.data[q + 1], e2 = photo.data[o + 2] - photo.data[q + 2]
      if (e0 * e0 + e1 * e1 + e2 * e2 > step) continue
    }
    mask.data[i] = 255
    const px = i % w
    const py = (i - px) / w
    for (const [nx, ny] of [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const j = ny * w + nx
      if (!seen[j]) {
        seen[j] = 1
        stack.push(j, i)
      }
    }
  }
}

// Paints (or erases) a round brush along a line from one point to the next.
export function brush(mask: Mask, x0: number, y0: number, x1: number, y1: number, radius: number, erase: boolean): void {
  const { width: w, height: h } = mask
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, radius / 2)))
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + ((x1 - x0) * s) / steps
    const cy = y0 + ((y1 - y0) * s) / steps
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++)
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) mask.data[y * w + x] = erase ? 0 : 255
  }
}

export interface Bounds { minX: number; maxX: number; minY: number; maxY: number; cx: number; cy: number; area: number }
export function bounds(mask: Mask): Bounds | null {
  let minX = mask.width, maxX = -1, minY = mask.height, maxY = -1, area = 0, sx = 0, sy = 0
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++)
      if (mask.data[y * mask.width + x]) {
        area++
        sx += x
        sy += y
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
  return area === 0 ? null : { minX, maxX, minY, maxY, cx: sx / area, cy: sy / area, area }
}

// Spreads (grow) or pulls in (shrink) the outline by r pixels.
export function morph(mask: Mask, r: number, grow: boolean): void {
  const { width: w, height: h } = mask
  const pass = (src: Uint8Array, dst: Uint8Array, horizontal: boolean): void => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let hit = grow ? 0 : 255
        for (let d = -r; d <= r; d++) {
          const xx = horizontal ? x + d : x
          const yy = horizontal ? y : y + d
          const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? (grow ? 0 : 255) : src[yy * w + xx]
          hit = grow ? Math.max(hit, v) : Math.min(hit, v)
        }
        dst[y * w + x] = hit
      }
  }
  const tmp = new Uint8Array(w * h)
  pass(mask.data, tmp, true)
  pass(tmp, mask.data, false)
}

// Rounds off ragged edges.
export function smooth(mask: Mask, r: number): void {
  const { width: w, height: h } = mask
  const tmp = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0
      let n = 0
      for (let d = -r; d <= r; d++) {
        const xx = x + d
        if (xx >= 0 && xx < w) {
          s += mask.data[y * w + xx]
          n++
        }
      }
      tmp[y * w + x] = s / n
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0
      let n = 0
      for (let d = -r; d <= r; d++) {
        const yy = y + d
        if (yy >= 0 && yy < h) {
          s += tmp[yy * w + x]
          n++
        }
      }
      mask.data[y * w + x] = s / n >= 128 ? 255 : 0
    }
}

// Fills gaps that are completely surrounded by the outline.
export function fillHoles(mask: Mask): void {
  const { width: w, height: h } = mask
  const outside = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (x: number, y: number): void => {
    const i = y * w + x
    if (x >= 0 && y >= 0 && x < w && y < h && !outside[i] && !mask.data[i]) {
      outside[i] = 1
      stack.push(i)
    }
  }
  for (let x = 0; x < w; x++) {
    push(x, 0)
    push(x, h - 1)
  }
  for (let y = 0; y < h; y++) {
    push(0, y)
    push(w - 1, y)
  }
  while (stack.length) {
    const i = stack.pop() as number
    const x = i % w
    const y = (i - x) / w
    push(x + 1, y)
    push(x - 1, y)
    push(x, y + 1)
    push(x, y - 1)
  }
  for (let i = 0; i < w * h; i++) if (!outside[i]) mask.data[i] = 255
}

export function invert(mask: Mask): void {
  for (let i = 0; i < mask.data.length; i++) mask.data[i] = mask.data[i] ? 0 : 255
}
