import sharp from 'sharp'

// "Exact mode": changes a fabric or adds an embroidery design inside a chosen part of a photo, without AI.
// The folds and shadows of the photo are kept, the swatch and the design stay exactly as supplied,
// and pixels outside the part's mask are left alone.

export interface Raster { width: number; height: number; channels: 3 | 4; data: Uint8ClampedArray }
export interface Mask { width: number; height: number; data: Uint8Array } // 0 = outside, 255 = inside
export interface Point { x: number; y: number }
export type Quad = [Point, Point, Point, Point] // top-left, top-right, bottom-right, bottom-left

export interface FabricPart {
  mask: Mask
  swatch: Raster // 3 channels
  tilePx: number // how wide one copy of the swatch appears in the photo
  rotationDeg?: number // direction of the weave
  contrast?: number // 1 keeps the photo's folds as they are
}
export interface DesignPart {
  mask: Mask
  design: Raster // 4 channels, transparent background
  quad: Quad // where the design's corners land in the photo
  stitch?: number // 0 to 1, how strongly the thread texture shows
  recolor?: [number, number, number] // thread colour for one-colour designs
  opacity?: number
}

export async function decode(buf: Buffer, channels: 3 | 4, maxEdge?: number): Promise<Raster> {
  let img = sharp(buf).rotate()
  if (maxEdge) img = img.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
  img = channels === 3 ? img.flatten({ background: '#ffffff' }).removeAlpha() : img.ensureAlpha()
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, channels, data: new Uint8ClampedArray(data) }
}

export function encodePng(r: Raster): Promise<Buffer> {
  return sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: r.channels } }).png().toBuffer()
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
const mod = (n: number, m: number): number => ((n % m) + m) % m
const lum = (r: Raster, i: number): number => {
  const o = i * r.channels
  return 0.299 * r.data[o] + 0.587 * r.data[o + 1] + 0.114 * r.data[o + 2]
}

// Brightness of the photo inside the mask relative to its average: this is what carries folds and shadows.
function shading(photo: Raster, mask: Mask, radius: number, contrast: number): Float32Array {
  const { width: w, height: h } = photo
  const W = w + 1
  const sl = new Float64Array(W * (h + 1))
  const sm = new Float64Array(W * (h + 1))
  let total = 0
  let count = 0
  for (let y = 0; y < h; y++) {
    let rl = 0
    let rm = 0
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const m = mask.data[i] / 255
      const l = lum(photo, i) * m
      rl += l
      rm += m
      total += l
      count += m
      sl[(y + 1) * W + x + 1] = sl[y * W + x + 1] + rl
      sm[(y + 1) * W + x + 1] = sm[y * W + x + 1] + rm
    }
  }
  const mean = Math.max(8, count > 0 ? total / count : 1)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(h, y + radius + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(w, x + radius + 1)
      const m = sm[y1 * W + x1] - sm[y0 * W + x1] - sm[y1 * W + x0] + sm[y0 * W + x0]
      const l = sl[y1 * W + x1] - sl[y0 * W + x1] - sl[y1 * W + x0] + sl[y0 * W + x0]
      const s = m > 0 ? l / m / mean : 1
      out[y * w + x] = clamp(1 + contrast * (s - 1), 0.25, 2.2)
    }
  }
  return out
}

// The mask as 0..1 with a one-pixel soft edge.
function feather(mask: Mask): Float32Array {
  const { width: w, height: h } = mask
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) s += mask.data[clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)]
      out[y * w + x] = s / (9 * 255)
    }
  return out
}

function sampleWrap(r: Raster, u: number, v: number, o: number[]): void {
  const x0 = Math.floor(u)
  const y0 = Math.floor(v)
  const fx = u - x0
  const fy = v - y0
  const xa = mod(x0, r.width)
  const xb = mod(x0 + 1, r.width)
  const ya = mod(y0, r.height)
  const yb = mod(y0 + 1, r.height)
  for (let c = 0; c < 3; c++) {
    const p = (x: number, y: number): number => r.data[(y * r.width + x) * r.channels + c]
    o[c] = (p(xa, ya) * (1 - fx) + p(xb, ya) * fx) * (1 - fy) + (p(xa, yb) * (1 - fx) + p(xb, yb) * fx) * fy
  }
}

const defaultRadius = (r: Raster): number => Math.max(2, Math.round(Math.min(r.width, r.height) * 0.004))

// Puts the swatch inside the mask. `out` is changed; `original` supplies the shading.
export function applyFabric(out: Raster, original: Raster, p: FabricPart): void {
  const { width: w, height: h } = original
  const S = shading(original, p.mask, defaultRadius(original), p.contrast ?? 1)
  const A = feather(p.mask)
  const th = ((p.rotationDeg ?? 0) * Math.PI) / 180
  const cos = Math.cos(th)
  const sin = Math.sin(th)
  const k = p.swatch.width / Math.max(1, p.tilePx)
  const px = [0, 0, 0]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const a = A[i]
      if (a <= 0) continue
      sampleWrap(p.swatch, (x * cos + y * sin) * k, (-x * sin + y * cos) * k, px)
      for (let c = 0; c < 3; c++) out.data[i * 3 + c] = out.data[i * 3 + c] * (1 - a) + clamp(px[c] * S[i], 0, 255) * a
    }
}

export function quadFor(cx: number, cy: number, width: number, height: number, rotationDeg = 0): Quad {
  const th = (rotationDeg * Math.PI) / 180
  const cos = Math.cos(th)
  const sin = Math.sin(th)
  const at = (dx: number, dy: number): Point => ({ x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos })
  return [at(-width / 2, -height / 2), at(width / 2, -height / 2), at(width / 2, height / 2), at(-width / 2, height / 2)]
}

// Maps the unit square onto the four corners (so the design can be tilted to match a pillow's angle).
function squareToQuad(q: Quad): number[] {
  const [p0, p1, p2, p3] = q
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y
  let g = 0
  let hh = 0
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1
    g = (dx3 * dy2 - dx2 * dy3) / den
    hh = (dx1 * dy3 - dx3 * dy1) / den
  }
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + hh * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + hh * p3.y, p0.y, g, hh, 1]
}

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det)
}

// Lays the design inside the mask, with shading, a raised-thread edge and a stitch texture.
export function applyDesign(out: Raster, original: Raster, p: DesignPart): void {
  const { width: w, height: h } = original
  const inv = invert3(squareToQuad(p.quad))
  const S = shading(original, p.mask, defaultRadius(original), 1)
  const A = feather(p.mask)
  const stitch = p.stitch ?? 0.6
  const opacity = p.opacity ?? 1
  const xs = p.quad.map((q) => q.x)
  const ys = p.quad.map((q) => q.y)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)) + 2)
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)) + 2)
  const D = new Float32Array(w * h) // design coverage in photo space
  const col = new Float32Array(w * h * 3)
  const d = p.design
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const t = inv[6] * x + inv[7] * y + inv[8]
      const u = (inv[0] * x + inv[1] * y + inv[2]) / t
      const v = (inv[3] * x + inv[4] * y + inv[5]) / t
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) continue
      const fx = u * (d.width - 1), fy = v * (d.height - 1)
      const xa = Math.floor(fx), ya = Math.floor(fy)
      const xb = Math.min(d.width - 1, xa + 1), yb = Math.min(d.height - 1, ya + 1)
      const wx = fx - xa, wy = fy - ya
      const at = (px: number, py: number, c: number): number => d.data[(py * d.width + px) * 4 + c]
      const mix = (c: number): number => (at(xa, ya, c) * (1 - wx) + at(xb, ya, c) * wx) * (1 - wy) + (at(xa, yb, c) * (1 - wx) + at(xb, yb, c) * wx) * wy
      const a = mix(3) / 255
      if (a <= 0) continue
      const i = y * w + x
      D[i] = a
      for (let c = 0; c < 3; c++) col[i * 3 + c] = p.recolor ? p.recolor[c] : mix(c) / Math.max(a, 1e-3) * a
    }
  const designW = Math.hypot(p.quad[1].x - p.quad[0].x, p.quad[1].y - p.quad[0].y)
  const period = Math.max(2.5, designW / 60)
  const phi = Math.atan2(p.quad[1].y - p.quad[0].y, p.quad[1].x - p.quad[0].x) + 0.6
  const kx = Math.cos(phi) / period
  const ky = Math.sin(phi) / period
  for (let y = Math.max(1, y0); y <= Math.min(h - 2, y1); y++)
    for (let x = Math.max(1, x0); x <= Math.min(w - 2, x1); x++) {
      const i = y * w + x
      const cover = D[i] * opacity * A[i]
      if (cover <= 0) continue
      const edge = (D[i + 1] - D[i - 1] + (D[i + w] - D[i - w])) * 0.5 // thread rises at the design's edges
      const f = clamp(1 + stitch * (0.5 * edge + 0.12 * Math.sin(2 * Math.PI * (x * kx + y * ky))), 0.6, 1.5) * S[i]
      const a = clamp(cover, 0, 1)
      for (let c = 0; c < 3; c++) {
        const own = D[i] > 0 ? col[i * 3 + c] / D[i] : 0 // un-premultiplied thread colour
        out.data[i * 3 + c] = out.data[i * 3 + c] * (1 - a) + clamp(own * f, 0, 255) * a
      }
    }
}

export function renderLook(photo: Raster, fabrics: FabricPart[], designs: DesignPart[]): Raster {
  const out: Raster = { ...photo, data: new Uint8ClampedArray(photo.data) }
  for (const f of fabrics) applyFabric(out, photo, f)
  for (const d of designs) applyDesign(out, photo, d)
  return out
}
