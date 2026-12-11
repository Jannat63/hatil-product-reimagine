import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/main/db/db.ts'
import { JobService } from '../src/main/services/jobs.ts'
import { Library } from '../src/main/services/library.ts'
import { defaultSettings } from '../src/main/services/settings.ts'
import { makeImage } from './helpers/images.ts'

async function rig() {
  const root = await mkdtemp(join(tmpdir(), 'rw-stock-'))
  const src = join(root, 'src')
  await mkdir(src)
  const shared = join(root, 'shared-library')
  // Two computers: two Library objects looking at the same folder, each with its own "recently used" file.
  const alice = new Library(() => shared, join(root, 'alice-recent.json'))
  const bob = new Library(() => shared, join(root, 'bob-recent.json'))
  const add = async (code: string): Promise<string> => {
    const p = join(src, `${code}.jpg`)
    await makeImage(p, { color: '#8a3b2f' })
    await alice.import([p])
    return (await alice.list()).fabrics.find((f) => f.code === code)!.id
  }
  return { root, src, alice, bob, add, shared, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('stock: new fabrics are in stock', async () => {
  const r = await rig()
  try {
    await r.add('HF-1')
    const f = (await r.alice.list()).fabrics[0]
    assert.deepEqual([f.inStock, f.stockUpdatedAt, f.stockUpdatedBy], [true, null, null])
  } finally {
    await r.cleanup()
  }
})

test('stock: when one person marks a fabric out of stock, the other sees it without doing anything', async () => {
  const r = await rig()
  try {
    const a = await r.add('HF-1')
    const b = await r.add('HF-2')
    // Bob has already looked at the library (so his copy is cached).
    const before = await r.bob.list()
    assert.ok(before.fabrics.every((f) => f.inStock))
    await r.alice.setStock([a], false, 'Alice')
    const after = await r.bob.list()
    assert.notEqual(after.version, before.version, 'the version changes so screens know to refresh')
    const fa = after.fabrics.find((f) => f.id === a)!
    assert.equal(fa.inStock, false)
    assert.equal(fa.stockUpdatedBy, 'Alice')
    assert.ok(fa.stockUpdatedAt! > 0)
    assert.equal(after.fabrics.find((f) => f.id === b)!.inStock, true)
    // and back again
    await r.bob.setStock([a], true, 'Bob')
    const again = (await r.alice.list()).fabrics.find((f) => f.id === a)!
    assert.deepEqual([again.inStock, again.stockUpdatedBy], [true, 'Bob'])
  } finally {
    await r.cleanup()
  }
})

test('stock: two people changing different fabrics at the same moment never overwrite each other', async () => {
  const r = await rig()
  try {
    const ids = []
    for (let i = 1; i <= 6; i++) ids.push(await r.add(`F-${i}`))
    await Promise.all([r.alice.setStock(ids.slice(0, 3), false, 'Alice'), r.bob.setStock(ids.slice(3), false, 'Bob')])
    const final = (await r.alice.list()).fabrics
    assert.ok(final.every((f) => !f.inStock))
    assert.deepEqual(final.filter((f) => f.stockUpdatedBy === 'Alice').length, 3)
    assert.deepEqual(final.filter((f) => f.stockUpdatedBy === 'Bob').length, 3)
  } finally {
    await r.cleanup()
  }
})

test('stock: unknown ids are ignored and replacing a picture keeps the stock status', async () => {
  const r = await rig()
  try {
    const id = await r.add('HF-9')
    await r.alice.setStock([id, 'does-not-exist'], false, 'Alice')
    await makeImage(join(r.src, 'HF-9.jpg'), { color: '#0000ff' })
    await r.alice.import([join(r.src, 'HF-9.jpg')], { replace: true })
    const f = (await r.bob.list()).fabrics[0]
    assert.equal(f.inStock, false, 'a new picture of an out-of-stock fabric is still out of stock')
    assert.equal(f.stockUpdatedBy, 'Alice')
    assert.ok(f.avg![2] > 200)
  } finally {
    await r.cleanup()
  }
})

test('stock: renaming and removing by one person are seen by the other', async () => {
  const r = await rig()
  try {
    const id = await r.add('OLD-1')
    await r.bob.list()
    await r.alice.rename(id, 'NEW-1')
    assert.equal((await r.bob.list()).fabrics[0].code, 'NEW-1')
    await r.alice.remove(id)
    assert.equal((await r.bob.list()).fabrics.length, 0)
  } finally {
    await r.cleanup()
  }
})

test('stock: using an out-of-stock fabric in a batch is allowed but clearly warned about', async () => {
  const r = await rig()
  try {
    const id = await r.add('HF-OOS')
    const ok = await r.add('HF-OK')
    await r.alice.setStock([id], false, 'Alice')
    const settings = defaultSettings()
    settings.cloud.openai.model = 'm'
    const jobs = new JobService({
      db: openDb(':memory:'), jobsDir: join(r.root, 'jobs'), getOutputDir: () => join(r.root, 'out'), getSettings: () => settings, library: r.bob,
      probe: () => ({ settings, hasKey: async () => true, runtimeInstalled: async () => true, variantInstalled: async () => true, anyVariantInstalled: async () => null })
    })
    const photo = join(r.src, 'p.jpg')
    await makeImage(photo, { width: 900, height: 700 })
    const p = await jobs.preview({ sku: 'S', photos: [{ path: photo, angle: 'A2' }], fabrics: [{ kind: 'library', id }, { kind: 'library', id: ok }], detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud' })
    assert.equal(p.ok, true)
    assert.ok(p.warnings.some((w) => /HF-OOS is marked out of stock/.test(w)), p.warnings.join(' | '))
    assert.ok(!p.warnings.some((w) => /HF-OK is marked/.test(w)))
  } finally {
    await r.cleanup()
  }
})
