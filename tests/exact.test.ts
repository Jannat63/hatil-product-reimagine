import assert from 'node:assert/strict'
import test from 'node:test'
import { decode, encodePng } from '../src/main/exact/io.ts'
import { applyDesign, applyFabric, quadFor, renderLook, type Mask, type Raster } from '../src/shared/exact.ts'

const solid = (w: number, h: number, rgb: number[], ch: 3 | 4 = 3): Raster => {
  const data = new Uint8ClampedArray(w * h * ch)
  for (let i = 0; i < w * h; i++) for (let c = 0; c < ch; c++) data[i * ch + c] = c < 3 ? rgb[c] : 255
  return { width: w, height: h, channels: ch, data }
}
const maskOf = (w: number, h: number, inside: (x: number, y: number) => boolean): Mask => {
  const data = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = inside(x, y) ? 255 : 0
  return { width: w, height: h, data }
}
const px = (r: Raster, x: number, y: number): number[] => Array.from(r.data.slice((y * r.width + x) * r.channels, (y * r.width + x) * r.channels + 3))

test('fabric swap keeps the folds and leaves everything outside the part alone', () => {
  const W = 60, H = 40
  const photo = solid(W, H, [200, 200, 200])
  for (let y = 5; y < 35; y++) for (let x = 10; x < 50; x++) { const s = 60 + ((x - 10) * 140) / 40; photo.data.set([s, s * 0.3, s * 0.3], (y * W + x) * 3) } // red, darker on the left
  const mask = maskOf(W, H, (x, y) => x >= 10 && x < 50 && y >= 5 && y < 35)
  const out = renderLook(photo, [{ mask, swatch: solid(4, 4, [30, 160, 60]), tilePx: 8 }], [])
  const left = px(out, 16, 20), right = px(out, 44, 20)
  assert.ok(left[1] > left[0] && left[1] > left[2], 'new colour is green')
  assert.ok(left[0] + left[1] + left[2] < right[0] + right[1] + right[2], 'the dark side of the fold stays darker')
  assert.deepEqual(px(out, 2, 2), px(photo, 2, 2))
  assert.deepEqual(px(out, 7, 20), px(photo, 7, 20))
})

test('a design lands only inside its part, at the chosen place', () => {
  const W = 80
  const photo = solid(W, W, [180, 170, 160])
  const design = solid(20, 20, [200, 0, 0], 4)
  const mask = maskOf(W, W, (x) => x >= 40) // right half only
  const out = renderLook(photo, [], [{ mask, design, quad: quadFor(40, 40, 20, 20), stitch: 0 }])
  assert.ok(px(out, 46, 40)[0] > 150 && px(out, 46, 40)[1] < 80, 'thread colour inside the part')
  assert.deepEqual(px(out, 34, 40), px(photo, 34, 40)) // inside the design box but outside the part
  assert.deepEqual(px(out, 5, 5), px(photo, 5, 5))
})

test('a one-colour design can be recoloured and tilted', () => {
  const W = 80
  const photo = solid(W, W, [180, 170, 160])
  const out = solid(W, W, [0, 0, 0])
  out.data.set(photo.data)
  applyDesign(out, photo, { mask: maskOf(W, W, () => true), design: solid(20, 20, [255, 255, 255], 4), quad: quadFor(40, 40, 24, 24, 30), stitch: 0, recolor: [10, 40, 200] })
  assert.ok(px(out, 40, 40)[2] > px(out, 40, 40)[0], 'blue thread')
  applyFabric(out, photo, { mask: maskOf(W, W, () => false), swatch: solid(2, 2, [0, 0, 0]), tilePx: 4 })
})

test('pictures can be read and written', async () => {
  const r = solid(6, 4, [10, 20, 30])
  const back = await decode(await encodePng(r), 3)
  assert.equal(back.width, 6)
  assert.deepEqual(px(back, 3, 2), [10, 20, 30])
})

test('mirror tiling, brightness, warmth and flip are applied', () => {
  const W = 40
  const photo = solid(W, W, [150, 150, 150])
  const swatch = solid(4, 2, [100, 100, 100])
  swatch.data.set([255, 255, 255], 0) // one bright pixel so tiling shows
  const all = maskOf(W, W, () => true)
  const a = renderLook(photo, [{ mask: all, swatch, tilePx: 16, brightness: 1 }], [])
  const b = renderLook(photo, [{ mask: all, swatch, tilePx: 16, brightness: 1.5, warmth: 1, mirror: true }], [])
  assert.ok(px(b, 20, 20)[0] > px(a, 20, 20)[0], 'brighter and warmer')
  assert.ok(px(b, 20, 20)[0] > px(b, 20, 20)[2], 'warm means more red than blue')
  const design = solid(10, 10, [10, 10, 10], 4)
  design.data.set([250, 0, 0], 0) // red only in the top-left pixel of the design
  const plain = solid(W, W, [180, 180, 180])
  const normal = renderLook(plain, [], [{ mask: all, design, quad: quadFor(20, 20, 20, 20), stitch: 0 }])
  const flipped = renderLook(plain, [], [{ mask: all, design, quad: quadFor(20, 20, 20, 20), stitch: 0, flip: true }])
  assert.notDeepEqual(px(normal, 11, 11), px(flipped, 11, 11))
})
