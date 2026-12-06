import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Library } from '../src/main/services/library.ts'
import { dims, makeImage } from './helpers/images.ts'

async function rig() {
  const root = await mkdtemp(join(tmpdir(), 'hatil-lib-'))
  const src = join(root, 'src')
  await (await import('node:fs/promises')).mkdir(src)
  const lib = new Library(() => join(root, 'library'), join(root, 'recent.json'))
  return { root, src, lib, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('library: imports pictures, makes a thumbnail, and records the average color', async () => {
  const r = await rig()
  try {
    await makeImage(join(r.src, 'HF-217.jpg'), { color: '#c8402a' })
    await makeImage(join(r.src, 'HF 300.png'), { format: 'png', color: '#2a5fc8' })
    await makeImage(join(r.src, 'wide.webp'), { format: 'webp', width: 5200, height: 3000, color: '#20a050' })
    const progress: number[] = []
    const res = await r.lib.import([join(r.src, 'HF-217.jpg'), join(r.src, 'HF 300.png'), join(r.src, 'wide.webp')], { onProgress: (p) => progress.push(p.done) })
    assert.deepEqual(res.map((x) => x.status), ['added', 'added', 'added'])
    assert.deepEqual(progress, [0, 1, 2, 3])
    const state = await r.lib.list()
    assert.deepEqual(state.fabrics.map((f) => f.code), ['HF 300', 'HF-217', 'wide'])
    const hf = state.fabrics.find((f) => f.code === 'HF-217')!
    assert.ok(hf.avg && Math.abs(hf.avg[0] - 0xc8) < 6 && Math.abs(hf.avg[1] - 0x40) < 6 && Math.abs(hf.avg[2] - 0x2a) < 6, `avg ${hf.avg}`)
    const thumb = await dims(await r.lib.filePath(hf.id, 'thumb'))
    assert.deepEqual([thumb.width, thumb.height, thumb.format], [320, 320, 'jpeg'])
    const wide = state.fabrics.find((f) => f.code === 'wide')!
    assert.equal(Math.max(wide.width, wide.height), 2600, 'large pictures are reduced to 2600 px')
    assert.equal((await dims(await r.lib.filePath(wide.id, 'image'))).format, 'jpeg')
  } finally {
    await r.cleanup()
  }
})

test('library: duplicates are skipped unless replacing, and replacing keeps the same fabric', async () => {
  const r = await rig()
  try {
    const p = join(r.src, 'A-1.jpg')
    await makeImage(p, { color: '#ff0000' })
    await r.lib.import([p])
    const first = (await r.lib.list()).fabrics[0]
    await makeImage(p, { color: '#0000ff' })
    const again = await r.lib.import([p])
    assert.equal(again[0].status, 'skipped')
    const replaced = await r.lib.import([p], { replace: true })
    assert.equal(replaced[0].status, 'replaced')
    const after = (await r.lib.list()).fabrics
    assert.equal(after.length, 1)
    assert.equal(after[0].id, first.id)
    assert.ok(after[0].avg![2] > 200 && after[0].avg![0] < 50, 'the picture was replaced')
    // matching ignores letter case
    await makeImage(join(r.src, 'a-1.png'), { format: 'png' })
    assert.equal((await r.lib.import([join(r.src, 'a-1.png')]))[0].status, 'skipped')
  } finally {
    await r.cleanup()
  }
})

test('library: bad files are reported one by one and do not stop the rest', async () => {
  const r = await rig()
  try {
    await writeFile(join(r.src, 'notes.jpg'), 'this is not a picture')
    await makeImage(join(r.src, 'good.jpg'))
    await makeImage(join(r.src, 'tiny.gif'.replace('gif', 'png')), { format: 'png' })
    const res = await r.lib.import([join(r.src, 'notes.jpg'), join(r.src, 'missing.jpg'), join(r.src, 'good.jpg')])
    assert.equal(res[0].status, 'failed')
    assert.match(res[0].message, /JPEG, PNG or WebP/)
    assert.equal(res[1].status, 'failed')
    assert.match(res[1].message, /could not be found/)
    assert.equal(res[2].status, 'added')
    assert.deepEqual((await r.lib.list()).fabrics.map((f) => f.code), ['good'])
    const leftovers = (await readdir(join(r.root, 'library'))).filter((n) => n.endsWith('.new'))
    assert.deepEqual(leftovers, [])
  } finally {
    await r.cleanup()
  }
})

test('library: turns rotated phone photos upright', async () => {
  const r = await rig()
  try {
    await makeImage(join(r.src, 'rot.jpg'), { width: 400, height: 200, orientation: 6 })
    await r.lib.import([join(r.src, 'rot.jpg')])
    const f = (await r.lib.list()).fabrics[0]
    assert.deepEqual([f.width, f.height], [200, 400])
  } finally {
    await r.cleanup()
  }
})

test('library: a second computer sharing the folder sees the same fabrics; rename and remove work', async () => {
  const r = await rig()
  try {
    await makeImage(join(r.src, 'X-1.jpg'))
    await makeImage(join(r.src, 'X-2.jpg'))
    await r.lib.import([join(r.src, 'X-1.jpg'), join(r.src, 'X-2.jpg')])
    const other = new Library(() => join(r.root, 'library'), join(r.root, 'recent-other.json'))
    const seen = (await other.list()).fabrics
    assert.deepEqual(seen.map((f) => f.code), ['X-1', 'X-2'])
    await assert.rejects(other.rename(seen[0].id, 'x-2'), /already used/)
    await assert.rejects(other.rename(seen[0].id, '  '), /Enter a fabric code/)
    await other.rename(seen[0].id, 'Velvet:Red')
    assert.deepEqual((await r.lib.list()).fabrics.map((f) => f.code).sort(), ['Velvet-Red', 'X-2'])
    await r.lib.remove(seen[1].id)
    assert.equal((await other.list()).fabrics.length, 1)
    await assert.rejects(stat(join(r.root, 'library', seen[1].id)))
    await assert.rejects(r.lib.filePath('../../etc', 'image'), /Unknown fabric/)
  } finally {
    await r.cleanup()
  }
})

test('library: recently used list is per computer, newest first, and ignores removed fabrics', async () => {
  const r = await rig()
  try {
    for (const n of ['a', 'b', 'c']) await makeImage(join(r.src, `${n}.jpg`))
    await r.lib.import(['a', 'b', 'c'].map((n) => join(r.src, `${n}.jpg`)))
    const ids = Object.fromEntries((await r.lib.list()).fabrics.map((f) => [f.code, f.id]))
    await r.lib.touch([ids['a'], ids['b']])
    await r.lib.touch([ids['c']])
    assert.deepEqual((await r.lib.list()).recent, [ids['c'], ids['a'], ids['b']])
    await r.lib.remove(ids['a'])
    assert.deepEqual((await r.lib.list()).recent, [ids['c'], ids['b']])
    await r.lib.touch(['not-a-fabric'])
    assert.deepEqual((await r.lib.list()).recent, [ids['c'], ids['b']])
  } finally {
    await r.cleanup()
  }
})
