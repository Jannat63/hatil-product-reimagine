import assert from 'node:assert/strict'
import test from 'node:test'
import type { Raster } from '../src/shared/exact.ts'
import { bounds, brush, emptyMask, wand } from '../src/shared/masks.ts'

const photo = (): Raster => {
  const data = new Uint8ClampedArray(40 * 20 * 3)
  for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) data.set(x < 20 ? [200, 30, 30] : [30, 30, 200], (y * 40 + x) * 3)
  return { width: 40, height: 20, channels: 3, data }
}

test('the wand selects only the area that matches the clicked colour', () => {
  const m = emptyMask(40, 20)
  wand(photo(), m, 5, 5, 40)
  const b = bounds(m)
  assert.equal(b?.area, 20 * 20)
  assert.equal(b?.maxX, 19)
})

test('the brush paints and the eraser removes', () => {
  const m = emptyMask(40, 20)
  brush(m, 5, 10, 30, 10, 3, false)
  assert.ok((bounds(m)?.area ?? 0) > 100)
  brush(m, 0, 10, 40, 10, 6, true)
  assert.equal(bounds(m), null)
})

test('the wand follows smooth shading but stops at a sharp edge', () => {
  const data = new Uint8ClampedArray(60 * 10 * 3)
  for (let y = 0; y < 10; y++) for (let x = 0; x < 60; x++) data.set(x < 40 ? [60 + x, 60 + x, 60 + x] : [20, 120, 20], (y * 60 + x) * 3) // grey gradient, then a green block
  const m = emptyMask(60, 10)
  wand({ width: 60, height: 10, channels: 3, data }, m, 2, 5, 20)
  assert.equal(bounds(m)?.maxX, 39)
})
