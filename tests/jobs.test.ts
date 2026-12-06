import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/main/db/db.ts'
import { JobService } from '../src/main/services/jobs.ts'
import { Library } from '../src/main/services/library.ts'
import { defaultSettings } from '../src/main/services/settings.ts'
import type { EngineProbe } from '../src/main/services/engines.ts'
import { fileSafe, guessAngle, outputName, pickBase, uniqueLabels } from '../src/shared/jobs.ts'
import type { JobRequest, Settings } from '../src/shared/types.ts'
import { dims, makeImage } from './helpers/images.ts'

test('guessAngle reads clues from file names', () => {
  assert.equal(guessAngle('01-Front.CR3'), 'A2')
  assert.equal(guessAngle('02-Side.CR3'), 'A1')
  assert.equal(guessAngle('03-Back.CR3'), 'A3')
  assert.equal(guessAngle('sofa_front_three_quarter.jpg'), 'A1')
  assert.equal(guessAngle('rear-view.png'), 'A3')
  assert.equal(guessAngle('IMG_2041.jpg'), null)
})

test('pickBase uses the matching photo, otherwise the nearest angle, and marks drafts', () => {
  const photos = [{ angle: 'A2' as const }, { angle: null }]
  assert.deepEqual(pickBase('A2', photos), { index: 0, draft: false })
  assert.deepEqual(pickBase('A1', photos), { index: 0, draft: true })
  assert.deepEqual(pickBase('A3', [{ angle: 'A1' as const }, { angle: 'A2' as const }]), { index: 0, draft: true })
  assert.deepEqual(pickBase('A3', [{ angle: null }, { angle: null }]), { index: 0, draft: true })
  assert.equal(pickBase('A1', []), null)
})

test('file names are safe and unique', () => {
  assert.equal(fileSafe('Sofa: "Lungwort" 3/4?'), 'Sofa- -Lungwort- 3-4-')
  assert.equal(fileSafe('...'), 'item')
  assert.equal(outputName('Lungwort-351', 'HF 217', 'A1', 1), 'Lungwort-351_HF 217_A1.jpg')
  assert.equal(outputName('X', 'Y', 'A3', 2), 'X_Y_A3_v2.jpg')
  assert.deepEqual(uniqueLabels(['A', 'a', 'B', 'A']), ['A', 'a (2)', 'B', 'A (3)'])
})

async function rig(over: { settings?: (s: Settings) => void; keys?: string[]; runtime?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hatil-job-'))
  const src = join(root, 'src')
  await mkdir(src)
  const settings = defaultSettings()
  over.settings?.(settings)
  const library = new Library(() => join(root, 'library'), join(root, 'recent.json'))
  const probe: EngineProbe = {
    settings,
    hasKey: async (n) => (over.keys ?? ['openai']).includes(n),
    runtimeInstalled: async () => over.runtime ?? false,
    variantInstalled: async () => over.runtime ?? false,
    anyVariantInstalled: async () => (over.runtime ? 'compact' : null)
  }
  settings.cloud.openai.model = settings.cloud.openai.model || 'gpt-image-1'
  const db = openDb(':memory:')
  const jobs = new JobService({ db, jobsDir: join(root, 'jobs'), getOutputDir: () => join(root, 'out'), getSettings: () => settings, library, probe: () => probe })
  const photo = async (name: string, color = '#808080', w = 900, h = 700): Promise<string> => {
    const p = join(src, name)
    await makeImage(p, { color, width: w, height: h })
    return p
  }
  return { root, src, library, jobs, db, settings, photo, cleanup: () => rm(root, { recursive: true, force: true }) }
}

const base = (over: Partial<JobRequest> = {}): JobRequest => ({ sku: 'Lungwort-351', photos: [], fabrics: [], detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud', ...over })

test('jobs: an empty request lists every missing piece in plain language', async () => {
  const r = await rig({ keys: [] })
  try {
    const p = await r.jobs.preview(base({ sku: '  ' }))
    assert.equal(p.ok, false)
    assert.ok(p.errors.some((e) => /product name or SKU/.test(e)))
    assert.ok(p.errors.some((e) => /at least one product photo/.test(e)))
    assert.ok(p.errors.some((e) => /at least one fabric/.test(e)))
    assert.ok(p.errors.some((e) => /API key/.test(e)))
  } finally {
    await r.cleanup()
  }
})

test('jobs: limits, unreadable files and local engine problems are reported', async () => {
  const r = await rig()
  try {
    const photos = []
    for (let i = 0; i < 6; i++) photos.push({ path: await r.photo(`p${i}.jpg`), angle: null })
    const p = await r.jobs.preview(base({ photos, fabrics: [{ kind: 'file', path: join(r.src, 'nope.jpg') }] }))
    assert.ok(p.errors.some((e) => /up to 5 product photos/.test(e)))
    assert.ok(p.errors.some((e) => /nope: The file could not be found/.test(e)))
    const local = await r.jobs.preview(base({ photos: photos.slice(0, 1), fabrics: [{ kind: 'file', path: await r.photo('f.jpg') }], engine: 'local' }))
    assert.ok(local.errors.some((e) => /Install the engine program/.test(e)))
    assert.ok(local.errors.some((e) => /Download a local model/.test(e)))
  } finally {
    await r.cleanup()
  }
})

test('jobs: tagged angles give matched images, missing ones become drafts, and the plan is shown', async () => {
  const r = await rig({ settings: (s) => { s.cloud.costPerImageUsd = 0.04 } })
  try {
    const photos = [{ path: await r.photo('side.jpg'), angle: 'A1' as const }, { path: await r.photo('front.jpg'), angle: 'A2' as const }, { path: await r.photo('detail-supporting.jpg', '#999', 800, 800), angle: null }]
    const f1 = await r.photo('HF-217.jpg', '#c8402a')
    const f2 = await r.photo('HF-217.png', '#2a5fc8')
    const p = await r.jobs.preview(base({ photos, fabrics: [{ kind: 'file', path: f1 }, { kind: 'file', path: f2 }] }))
    assert.equal(p.ok, true, p.errors.join(' | '))
    assert.equal(p.imageCount, 6)
    assert.deepEqual(p.fabricLabels, ['HF-217', 'HF-217 (2)'])
    assert.deepEqual(p.angles.map((a) => [a.angle, a.photoName, a.draft]), [['A1', 'side.jpg', false], ['A2', 'front.jpg', false], ['A3', 'side.jpg', true]])
    assert.ok(p.warnings.some((w) => /A3 will be reconstructed drafts/.test(w)))
    assert.equal(p.estimatedCostUsd, 0.24)
    assert.match(p.costNote, /\$0\.24/)
  } finally {
    await r.cleanup()
  }
})

test('jobs: warns about small photos and when nothing is tagged', async () => {
  const r = await rig()
  try {
    const p = await r.jobs.preview(base({ photos: [{ path: await r.photo('small.jpg', '#777', 500, 400), angle: null }], fabrics: [{ kind: 'file', path: await r.photo('f.jpg') }] }))
    assert.ok(p.warnings.some((w) => /small/.test(w)))
    assert.ok(p.warnings.some((w) => /No photo is tagged/.test(w)))
    assert.match(p.costNote, /No cost estimate/)
  } finally {
    await r.cleanup()
  }
})

test('jobs: create saves normalized inputs, queues one task per fabric and angle, and survives a restart', async () => {
  const r = await rig({ settings: (s) => { s.cloud.costPerImageUsd = 0.02 } })
  try {
    await makeImage(join(r.src, 'LIB-1.jpg'), { color: '#336699' })
    await r.library.import([join(r.src, 'LIB-1.jpg')])
    const lib = (await r.library.list()).fabrics[0]
    const photos = [{ path: await r.photo('side.jpg', '#888', 4000, 3000), angle: 'A1' as const }, { path: await r.photo('front.jpg'), angle: 'A2' as const }]
    const detail = await r.photo('stitch.jpg')
    const own = await r.photo('Own swatch.jpg', '#aa3300')
    const job = await r.jobs.create(base({ photos, detailPhotos: [detail], fabrics: [{ kind: 'library', id: lib.id }, { kind: 'file', path: own }], notes: 'L985 x W930 mm' }))
    assert.equal(job.sku, 'Lungwort-351')
    assert.equal(job.tasks.length, 6)
    assert.ok(job.tasks.every((t) => t.status === 'queued' && t.version === 1 && t.kind === 'initial'))
    assert.deepEqual(job.fabrics.map((f) => f.label), ['LIB-1', 'Own swatch'])
    assert.deepEqual(job.tasks.filter((t) => t.draft).map((t) => `${t.fabricLabel}:${t.angle}`), ['LIB-1:A3', 'Own swatch:A3'])
    assert.equal(job.finished, false)
    assert.equal(job.estimatedCostUsd, 0.12)
    assert.equal(job.outputDir, join(r.root, 'out', 'Lungwort-351'))
    assert.equal(job.photos.filter((p) => p.role === 'main').length, 2)
    assert.equal(job.photos.filter((p) => p.role === 'detail').length, 1)
    const inputs = await readdir(join(r.root, 'jobs', job.id, 'inputs'))
    assert.deepEqual(inputs.sort(), ['detail-1.jpg', 'fabric-1.jpg', 'fabric-2.jpg', 'photo-1.jpg', 'photo-2.jpg'])
    const big = await dims(join(r.root, 'jobs', job.id, 'inputs', 'photo-1.jpg'))
    assert.equal(Math.max(big.width, big.height), 2048, 'big photos are reduced to 2048 px')
    const avg = job.fabrics[1].avg!
    assert.ok(avg[0] > 150 && avg[2] < 40, 'the average color of a one-off swatch is recorded')
    assert.equal(r.jobs.photoFile(job.id, job.photos[0].id)?.endsWith('photo-1.jpg'), true)
    assert.equal(r.jobs.photoFile('other', job.photos[0].id), null, 'files are only served for the job they belong to')
    assert.deepEqual((await r.library.list()).recent, [lib.id])

    const list = r.jobs.list()
    assert.equal(list.length, 1)
    assert.deepEqual([list[0].fabricCount, list[0].imageCount, list[0].readyCount, list[0].finished], [2, 6, 0, false])

    // The job stays usable even if the library fabric is removed later.
    await r.library.remove(lib.id)
    assert.equal(r.jobs.get(job.id).fabrics[0].label, 'LIB-1')
    assert.equal(r.jobs.fabricFile(job.id, job.fabrics[0].id) !== null, true)

    await r.jobs.remove(job.id)
    assert.equal(r.jobs.list().length, 0)
    await assert.rejects(stat(join(r.root, 'jobs', job.id)))
    assert.throws(() => r.jobs.get(job.id), /Unknown job/)
  } finally {
    await r.cleanup()
  }
})

test('jobs: create refuses an invalid request and leaves nothing behind', async () => {
  const r = await rig({ keys: [] })
  try {
    await assert.rejects(r.jobs.create(base({ photos: [{ path: await r.photo('a.jpg'), angle: 'A1' }], fabrics: [{ kind: 'file', path: await r.photo('f.jpg') }] })), /API key/)
    assert.equal(r.jobs.list().length, 0)
    await assert.rejects(stat(join(r.root, 'jobs')))
  } finally {
    await r.cleanup()
  }
})

test('jobs: local engine jobs are free and ready once the engine and a model are installed', async () => {
  const r = await rig({ runtime: true, settings: (s) => { s.local.packId = 'flux2-klein-4b'; s.local.variantId = 'compact' } })
  try {
    const p = await r.jobs.preview(base({ engine: 'local', photos: [{ path: await r.photo('a.jpg'), angle: 'A2' }], fabrics: [{ kind: 'file', path: await r.photo('f.jpg') }] }))
    assert.equal(p.ok, true, p.errors.join(' | '))
    assert.equal(p.estimatedCostUsd, 0)
    assert.match(p.engineLabel, /FLUX\.2 \[klein\] 4B \(Compact/)
    assert.match(p.costNote, /Free/)
  } finally {
    await r.cleanup()
  }
})
