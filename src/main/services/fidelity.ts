import type { FidelityResult } from '../../shared/types.ts'
import { open } from './images.ts'

const N = 96 // pictures are compared at 96 × 96, which is plenty for a rough check

interface Px {
  rgb: Uint8Array
}

async function small(input: Buffer): Promise<Px> {
  const { data } = await open(input).rotate().flatten({ background: '#ffffff' }).resize(N, N, { fit: 'contain', background: '#ffffff' }).removeAlpha().toColorspace('srgb').raw().toBuffer({ resolveWithObject: true })
  return { rgb: new Uint8Array(data) }
}

function lab(r: number, g: number, b: number): [number, number, number] {
  const f = (c: number): number => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const R = f(r), G = f(g), B = f(b)
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const t = (v: number): number => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
  return [116 * t(y) - 16, 500 * (t(x) - t(y)), 200 * (t(y) - t(z))]
}

const isBackground = (rgb: Uint8Array, i: number): boolean => rgb[i] > 238 && rgb[i + 1] > 238 && rgb[i + 2] > 238

// Colour difference that cares about hue and chroma much more than brightness, because lighting always changes.
export function colorDelta(a: [number, number, number], b: [number, number, number]): number {
  const la = lab(...a), lb = lab(...b)
  return Math.sqrt((la[1] - lb[1]) ** 2 + (la[2] - lb[2]) ** 2) + 0.25 * Math.abs(la[0] - lb[0])
}

// A rough, honest check of a finished picture. It cannot tell what is wrong, only that something looks off.
export async function checkFidelity(args: { output: Buffer; base: Buffer; swatchAvg: [number, number, number] | null; draft: boolean }): Promise<FidelityResult> {
  const out = await small(args.output)
  const base = await small(args.base)
  const notes: string[] = []
  let shapeDrift: number | null = null
  let colorD: number | null = null

  let inter = 0, union = 0
  const both: number[] = [] // pixels that belong to the product in both pictures
  for (let p = 0; p < N * N; p++) {
    const i = p * 3
    const a = !isBackground(base.rgb, i)
    const b = !isBackground(out.rgb, i)
    if (a && b) { inter++; both.push(i) }
    if (a || b) union++
  }
  if (!args.draft) {
    shapeDrift = union > 0 ? Math.round((1 - inter / union) * 1000) / 1000 : null
    if (shapeDrift !== null && shapeDrift > 0.35) notes.push('The product outline looks quite different from the photo. Check the shape, or retry with “Adjust size or framing”.')
    else if (shapeDrift !== null && shapeDrift > 0.2) notes.push('The product moved or changed size a little compared with the photo.')
  }

  if (args.swatchAvg) {
    // Pixels that changed a lot are the fabric. For a reconstructed view there is no photo to compare, so use the whole product.
    let r = 0, g = 0, b = 0, n = 0
    const pool = args.draft ? outlinePixels(out) : both.filter((i) => Math.hypot(out.rgb[i] - base.rgb[i], out.rgb[i + 1] - base.rgb[i + 1], out.rgb[i + 2] - base.rgb[i + 2]) > 45)
    for (const i of pool) { r += out.rgb[i]; g += out.rgb[i + 1]; b += out.rgb[i + 2]; n++ }
    const minPixels = args.draft ? 40 : Math.max(40, both.length * 0.04)
    if (n >= minPixels) {
      colorD = Math.round(colorDelta([r / n, g / n, b / n], args.swatchAvg) * 10) / 10
      if (colorD > 32) notes.push('The fabric colour looks different from the swatch.')
      else if (colorD > 18) notes.push('The fabric colour is a little off from the swatch. Compare them side by side.')
      if (args.draft) notes.push('This is a reconstructed view, so the colour check is approximate.')
    } else {
      notes.push('Not enough of the product changed to compare the colour.')
    }
  }

  let level: FidelityResult['level'] = 'unknown'
  if (colorD !== null || shapeDrift !== null) {
    level = 'good'
    if ((colorD ?? 0) > 18 || (shapeDrift ?? 0) > 0.2) level = 'check'
    if ((colorD ?? 0) > 32 || (shapeDrift ?? 0) > 0.35) level = 'poor'
  }
  if (level === 'good') notes.push('The colour and shape look consistent with the swatch and photo.')
  return { colorDelta: colorD, shapeDrift, level, notes }
}

function outlinePixels(p: Px): number[] {
  const out: number[] = []
  for (let q = 0; q < N * N; q++) if (!isBackground(p.rgb, q * 3)) out.push(q * 3)
  return out
}
