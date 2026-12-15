import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzip } from '../src/main/services/unzip.ts'
import sharp from 'sharp'
import { openDb } from '../src/main/db/db.ts'
import { encode } from '../src/main/services/images.ts'
import { JobService } from '../src/main/services/jobs.ts'
import { JobRunner } from '../src/main/services/runner.ts'
import { Library } from '../src/main/services/library.ts'
import { defaultSettings, mergeSettings, validate } from '../src/main/services/settings.ts'
import { manifestCsv, writeZip } from '../src/main/services/export.ts'
import type { EditRequest, EditResult, ImageProvider } from '../src/main/providers/types.ts'
import type { OutputFormat } from '../src/shared/types.ts'
import { makeImage } from './helpers/images.ts'

async function sample(w = 1200, h = 900): Promise<Buffer> {
  // a picture with some detail, so quality settings actually change the size
  const noise = Buffer.alloc(w * h * 3)
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7 + ((i / 3) | 0) * 13) % 256
  return sharp(noise, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
}

const KIND: Record<OutputFormat, string> = { webp: 'webp', jpeg: 'jpeg', png: 'png', avif: 'heif' }

test('encode: every format is produced correctly and metadata is dropped', async () => {
  const src = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#aa5533' } }).withMetadata({ exif: { IFD0: { Copyright: 'secret' } } }).jpeg().toBuffer()
  for (const format of ['webp', 'jpeg', 'png', 'avif'] as const) {
    const out = await encode(src, { format, quality: 80, maxEdge: null })
    const meta = await sharp(out).metadata()
    assert.equal(meta.format, KIND[format], format)
    assert.deepEqual([meta.width, meta.height], [800, 600])
    assert.equal(meta.exif, undefined, `${format} has no EXIF`)
  }
})

test('encode: quality changes the file size, PNG ignores it, and size limits only shrink', async () => {
  const src = await sample()
  const lo = await encode(src, { format: 'webp', quality: 30, maxEdge: null })
  const hi = await encode(src, { format: 'webp', quality: 95, maxEdge: null })
  assert.ok(lo.length < hi.length, `${lo.length} < ${hi.length}`)
  const p1 = await encode(src, { format: 'png', quality: 10, maxEdge: null })
  const p2 = await encode(src, { format: 'png', quality: 100, maxEdge: null })
  assert.equal(p1.length, p2.length)
  const small = await sharp(await encode(src, { format: 'jpeg', quality: 80, maxEdge: 600 })).metadata()
  assert.deepEqual([small.width, small.height], [600, 450])
  const same = await sharp(await encode(src, { format: 'jpeg', quality: 80, maxEdge: 4000 })).metadata()
  assert.deepEqual([same.width, same.height], [1200, 900], 'a picture is never enlarged')
})

test('encode: transparent pictures are placed on white', async () => {
  const src = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
  for (const format of ['webp', 'jpeg', 'png'] as const) {
    const { data } = await sharp(await encode(src, { format, quality: 90, maxEdge: null })).raw().toBuffer({ resolveWithObject: true })
    assert.ok(data[0] > 245 && data[1] > 245 && data[2] > 245, `${format} background is white`)
  }
})

test('settings: output options are checked and clamped', () => {
  const d = defaultSettings()
  assert.equal(d.output.format, 'webp')
  const s = validate(mergeSettings(d, { output: { format: 'tiff', quality: 500, maxEdge: 20 } }, d))
  assert.deepEqual(s.output, { format: 'webp', quality: 100, maxEdge: null })
  const t = validate(mergeSettings(d, { output: { format: 'avif', quality: 0, maxEdge: 1600 } }, d))
  assert.deepEqual(t.output, { format: 'avif', quality: 1, maxEdge: 1600 })
  const cleared = validate(mergeSettings(t, { output: { maxEdge: null } }, d))
  assert.equal(cleared.output.maxEdge, null)
})

class Fake implements ImageProvider {
  readonly id = 'fake'; readonly label = 'Fake'; readonly model = 'm'; maxReferenceImages = 8
  async test() { return { ok: true, status: 'ok' as const, message: '', models: [] } }
  async edit(_req: EditRequest): Promise<EditResult> {
    return { image: await sample(1024, 1024), mime: 'image/png', usage: null, costUsd: null }
  }
}

async function rig(format?: OutputFormat) {
  const root = await mkdtemp(join(tmpdir(), 'rw-out-'))
  const src = join(root, 'src')
  await mkdir(src)
  const settings = defaultSettings()
  settings.cloud.openai.model = 'm'
  if (format) settings.output.format = format
  const library = new Library(() => join(root, 'library'), join(root, 'recent.json'))
  const jobs = new JobService({
    db: openDb(':memory:'), jobsDir: join(root, 'jobs'), getOutputDir: () => join(root, 'out'), getSettings: () => settings, library,
    probe: () => ({ settings, hasKey: async () => true, runtimeInstalled: async () => true, variantInstalled: async () => true, anyVariantInstalled: async () => 'compact' })
  })
  const runner = new JobRunner({ jobs, settings: () => settings, getProvider: async () => ({ provider: new Fake(), engine: { kind: 'cloud', label: 'Fake', model: 'm', maxReferenceImages: 8, maxEdge: 1024, problems: [], free: false } }), onUpdate: () => undefined, sleep: async () => undefined })
  const photo = async (n: string): Promise<string> => { const p = join(src, n); await makeImage(p, { width: 900, height: 700 }); return p }
  return { root, jobs, runner, photo, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('jobs: pictures are saved in the chosen format, size and quality, with a lossless master kept', async () => {
  const r = await rig()
  try {
    const job = await r.jobs.create({
      sku: 'Sofa-1', photos: [{ path: await r.photo('f.jpg'), angle: 'A2' }], fabrics: [{ kind: 'file', path: await r.photo('HF-1.jpg') }], detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud',
      output: { format: 'avif', quality: 60, maxEdge: 512 }
    })
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.ok(done.tasks.every((t) => t.status === 'ready'))
    const files = (await readdir(done.outputDir!)).sort()
    assert.deepEqual(files, ['Sofa-1_HF-1_A1.avif', 'Sofa-1_HF-1_A2.avif', 'Sofa-1_HF-1_A3.avif'])
    const meta = await sharp(join(done.outputDir!, files[0])).metadata()
    assert.equal(meta.format, 'heif')
    assert.deepEqual([meta.width, meta.height], [512, 512])
    const master = await sharp(r.jobs.masterPath(job.id, done.tasks[0].id)).metadata()
    assert.deepEqual([master.format, master.width], ['png', 1024], 'the master is full size and lossless')
    assert.deepEqual(r.jobs.jobOutput(job.id), { format: 'avif', quality: 60, maxEdge: 512 })

    // The batch format comes from Settings when the request does not say.
    const job2 = await r.jobs.create({ sku: 'Sofa-2', photos: [{ path: await r.photo('f2.jpg'), angle: 'A2' }], fabrics: [{ kind: 'file', path: await r.photo('HF-2.jpg') }], detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud' })
    assert.equal(r.jobs.jobOutput(job2.id).format, 'webp')
  } finally {
    await r.cleanup()
  }
})

test('export: a picture can be converted to another format from its master, and ZIPs hold the converted files', async () => {
  const r = await rig('webp')
  try {
    const job = await r.jobs.create({ sku: 'Sofa-3', photos: [{ path: await r.photo('f.jpg'), angle: 'A2' }], fabrics: [{ kind: 'file', path: await r.photo('HF-3.jpg') }], detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud' })
    r.runner.start(job.id)
    await r.runner.idle()
    const t = r.jobs.get(job.id).tasks.find((x) => x.angle === 'A2')!
    const same = await r.jobs.renderImage(job.id, t.id)
    assert.equal(same.fileName, 'Sofa-3_HF-3_A2.webp')
    assert.deepEqual(same.data, await readFile(r.jobs.taskOutputFile(job.id, t.id)!), 'the original format is returned untouched')
    const png = await r.jobs.renderImage(job.id, t.id, 'png')
    assert.equal(png.fileName, 'Sofa-3_HF-3_A2.png')
    assert.equal((await sharp(png.data).metadata()).format, 'png')
    const jpg = await r.jobs.renderImage(job.id, t.id, 'jpeg')
    assert.equal(jpg.fileName, 'Sofa-3_HF-3_A2.jpg')
    assert.equal((await sharp(jpg.data).metadata()).format, 'jpeg')

    const entries = []
    for (const x of r.jobs.get(job.id).tasks) {
      const { data, fileName } = await r.jobs.renderImage(job.id, x.id, 'jpeg')
      entries.push({ name: fileName, data })
    }
    const zipPath = join(r.root, 'out.zip')
    await writeZip(zipPath, entries, [{ name: 'manifest.csv', data: Buffer.from(manifestCsv(r.jobs.manifestRows(r.jobs.outputDirOf(job.id)!)), 'utf8') }])
    const dest = join(r.root, 'unzipped')
    await unzip(zipPath, dest)
    const names = (await readdir(dest)).sort()
    assert.deepEqual(names, ['Sofa-3_HF-3_A1.jpg', 'Sofa-3_HF-3_A2.jpg', 'Sofa-3_HF-3_A3.jpg', 'manifest.csv'])
    assert.equal((await sharp(join(dest, names[0])).metadata()).format, 'jpeg')
    assert.ok((await stat(zipPath)).size > 1000)
    const csv = await readFile(join(dest, 'manifest.csv'), 'utf8')
    assert.ok(csv.startsWith('\ufefffile,format,sku,fabric,angle'))
  } finally {
    await r.cleanup()
  }
})

test('manifest: quotes, formulas and the format column are handled', () => {
  const csv = manifestCsv([{ file: 'a.webp', sku: 'X "Big", Sofa', fabric: '=HYPERLINK("x")', angle: 'A1', version: 2, draft: true, status: 'ready', engine: 'E', model: 'm', costUsd: 0.04, createdAt: 0, note: 'line1\nline2' }])
  const lines = csv.split('\r\n')
  assert.ok(lines[0].includes('format'))
  assert.match(lines[1], /^a\.webp,webp,"X ""Big"", Sofa",'=HYPERLINK\("x"\)/.source ? /^a\.webp,webp,"X ""Big"", Sofa","'=HYPERLINK\(""x""\)"/ : /./)
  assert.ok(lines[1].includes('DRAFT'))
})
