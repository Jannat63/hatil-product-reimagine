import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { checkFidelity, colorDelta } from '../src/main/services/fidelity.ts'

// A plain "sofa" block on white, in a chosen colour and position.
async function sofa(color: string, o: { x?: number; y?: number; w?: number; h?: number } = {}): Promise<Buffer> {
  const w = o.w ?? 500, h = o.h ?? 320
  const block = await sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()
  return sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#ffffff' } }).composite([{ input: block, left: o.x ?? 262, top: o.y ?? 350 }]).png().toBuffer()
}

test('colour difference ignores brightness but notices a different hue', () => {
  assert.ok(colorDelta([200, 64, 42], [160, 51, 34]) < 18, 'same red, in shade')
  assert.ok(colorDelta([200, 64, 42], [40, 90, 200]) > 40, 'red versus blue')
})

test('fidelity: the right colour in the same place is "good"', async () => {
  const f = await checkFidelity({ output: await sofa('#c8402a'), base: await sofa('#999999'), swatchAvg: [200, 64, 42], draft: false })
  assert.equal(f.level, 'good', JSON.stringify(f))
  assert.ok(f.colorDelta! < 8)
  assert.ok(f.shapeDrift! < 0.02)
})

test('fidelity: the wrong colour is flagged as different from the swatch', async () => {
  const f = await checkFidelity({ output: await sofa('#2a5fc8'), base: await sofa('#999999'), swatchAvg: [200, 64, 42], draft: false })
  assert.equal(f.level, 'poor')
  assert.ok(f.notes.some((n) => /colour looks different/.test(n)))
})

test('fidelity: a product that moved or changed size is flagged', async () => {
  const f = await checkFidelity({ output: await sofa('#c8402a', { x: 100, y: 200, w: 300, h: 200 }), base: await sofa('#999999'), swatchAvg: [200, 64, 42], draft: false })
  assert.ok(f.shapeDrift! > 0.35, `drift ${f.shapeDrift}`)
  assert.equal(f.level, 'poor')
  assert.ok(f.notes.some((n) => /outline/.test(n)))
})

test('fidelity: a reconstructed view skips the shape check and says the colour check is approximate', async () => {
  const f = await checkFidelity({ output: await sofa('#c8402a', { x: 100, y: 200, w: 300, h: 200 }), base: await sofa('#999999'), swatchAvg: [200, 64, 42], draft: true })
  assert.equal(f.shapeDrift, null)
  assert.equal(f.level, 'good')
  assert.ok(f.notes.some((n) => /approximate/.test(n)))
})

test('fidelity: with nothing to compare it says so instead of guessing', async () => {
  const same = await sofa('#999999')
  const f = await checkFidelity({ output: same, base: same, swatchAvg: [200, 64, 42], draft: false })
  assert.equal(f.colorDelta, null)
  assert.ok(f.notes.some((n) => /Not enough/.test(n)))
})
