import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openDb } from '../src/main/db/db.ts'
import { JobService, type TaskContext } from '../src/main/services/jobs.ts'
import { JobRunner, buildRefs } from '../src/main/services/runner.ts'
import { Library } from '../src/main/services/library.ts'
import { defaultSettings } from '../src/main/services/settings.ts'
import type { EngineInfo } from '../src/main/services/engines.ts'
import { ProviderError, type EditRequest, type EditResult, type ImageProvider } from '../src/main/providers/types.ts'
import type { JobRequest, Settings } from '../src/shared/types.ts'
import { makeImage } from './helpers/images.ts'

const ENGINE: EngineInfo = { kind: 'cloud', label: 'Test engine', model: 'm', maxReferenceImages: 8, maxEdge: 1024, problems: [], free: false }

async function png(color = '#336699'): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).png().toBuffer()
}

class FakeProvider implements ImageProvider {
  readonly id = 'fake'
  readonly label = 'Fake'
  readonly model = 'm'
  maxReferenceImages = 8
  calls: EditRequest[] = []
  inFlight = 0
  maxInFlight = 0
  delayMs = 0
  plan: (call: number, req: EditRequest) => Error | null = () => null
  async test() { return { ok: true, status: 'ok' as const, message: '', models: [] } }
  async edit(req: EditRequest): Promise<EditResult> {
    const n = this.calls.push(req)
    this.inFlight++
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
    try {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.delayMs)
        req.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new ProviderError('canceled', 'Stopped.')) }, { once: true })
      })
      const err = this.plan(n, req)
      if (err) throw err
      return { image: await png(), mime: 'image/png', usage: { n }, costUsd: null }
    } finally {
      this.inFlight--
    }
  }
}

async function rig(opts: { concurrency?: number; maxRef?: number; cost?: number | null; format?: 'webp' | 'jpeg' | 'png' | 'avif' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'rw-run-'))
  const src = join(root, 'src')
  await mkdir(src)
  const settings: Settings = defaultSettings()
  settings.cloud.openai.model = 'gpt-image-1'
  settings.output.format = opts.format ?? 'jpeg'
  settings.generation.concurrency = opts.concurrency ?? 1
  settings.cloud.costPerImageUsd = opts.cost === undefined ? 0.04 : opts.cost
  const library = new Library(() => join(root, 'library'), join(root, 'recent.json'))
  const db = openDb(':memory:')
  const jobs = new JobService({
    db, jobsDir: join(root, 'jobs'), getOutputDir: () => join(root, 'out'), getSettings: () => settings, library,
    probe: () => ({ settings, hasKey: async () => true, runtimeInstalled: async () => true, variantInstalled: async () => true, anyVariantInstalled: async () => 'compact' })
  })
  const provider = new FakeProvider()
  provider.maxReferenceImages = opts.maxRef ?? 8
  const updates: string[] = []
  const runner = new JobRunner({
    jobs, settings: () => settings, getProvider: async () => ({ provider, engine: { ...ENGINE, maxReferenceImages: opts.maxRef ?? 8 } }),
    onUpdate: (id) => updates.push(id), sleep: async () => undefined, retryDelaysMs: [1, 1, 1]
  })
  const make = async (name: string, color = '#808080'): Promise<string> => {
    const p = join(src, name)
    await makeImage(p, { color, width: 900, height: 700 })
    return p
  }
  const request = async (over: Partial<JobRequest> = {}): Promise<JobRequest> => ({
    sku: 'Lungwort-351',
    photos: [{ path: await make('side.jpg'), angle: 'A1' }, { path: await make('front.jpg'), angle: 'A2' }],
    fabrics: [{ kind: 'file', path: await make('HF-217.jpg', '#c8402a') }, { kind: 'file', path: await make('HF-218.jpg', '#2a5fc8') }],
    detailPhotos: [], notes: '', texture: 'soft', engine: 'cloud', ...over
  })
  return { root, jobs, runner, provider, updates, settings, request, make, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('runner: makes every image, saves tidy file names, records cost and finishes the job', async () => {
  const r = await rig({ concurrency: 2 })
  try {
    const job = await r.jobs.create(await r.request())
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.equal(done.finished, true)
    assert.ok(done.tasks.every((t) => t.status === 'ready' && t.hasOutput && t.costUsd === 0.04), JSON.stringify(done.tasks.map((t) => [t.status, t.error])))
    assert.equal(done.totalCostUsd, 0.24)
    const files = (await readdir(done.outputDir!)).sort()
    assert.deepEqual(files, ['Lungwort-351_HF-217_A1.jpg', 'Lungwort-351_HF-217_A2.jpg', 'Lungwort-351_HF-217_A3.jpg', 'Lungwort-351_HF-218_A1.jpg', 'Lungwort-351_HF-218_A2.jpg', 'Lungwort-351_HF-218_A3.jpg'])
    const meta = await sharp(join(done.outputDir!, files[0])).metadata()
    assert.equal(meta.format, 'jpeg')
    assert.ok(r.updates.length >= 6)
    assert.equal(r.provider.maxInFlight, 2, 'respects the "images at the same time" setting')
    // the model was asked to edit the matched photo for A1/A2 and rebuild A3
    const a3 = r.provider.calls.find((c) => /rear three-quarter/.test(c.prompt))
    assert.ok(a3, 'the A3 request asks for the rear three-quarter view')
    assert.match(a3.prompt, /SAME furniture product/)
  } finally {
    await r.cleanup()
  }
})

test('runner: a second batch for the same product never overwrites earlier images', async () => {
  const r = await rig()
  try {
    const req = await r.request()
    for (let i = 0; i < 2; i++) {
      const job = await r.jobs.create(req)
      r.runner.start(job.id)
      await r.runner.idle()
    }
    const files = await readdir(join(r.root, 'out', 'Lungwort-351'))
    assert.equal(files.length, 12)
    assert.ok(files.includes('Lungwort-351_HF-217_A1-2.jpg'))
  } finally {
    await r.cleanup()
  }
})

test('runner: temporary errors are retried; the image still succeeds', async () => {
  const r = await rig()
  try {
    let failures = 0
    r.provider.plan = (call) => (call === 1 && failures++ < 2 ? new ProviderError('server', 'busy', 503) : call === 2 && failures++ < 2 ? new ProviderError('rate', 'slow down', 429) : null)
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.ok(done.tasks.every((t) => t.status === 'ready'))
    assert.ok(r.provider.calls.length > 3, 'extra attempts were made')
  } finally {
    await r.cleanup()
  }
})

test('runner: a blocked image fails alone and the others still finish', async () => {
  const r = await rig()
  try {
    r.provider.plan = (call) => (call === 2 ? new ProviderError('moderation', 'Blocked for safety.', 400) : null)
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.deepEqual(done.tasks.map((t) => t.status), ['ready', 'failed', 'ready'])
    assert.match(done.tasks[1].error ?? '', /safety/)
    assert.equal(done.finished, true)
  } finally {
    await r.cleanup()
  }
})

test('runner: a rejected key stops the batch early instead of failing every request', async () => {
  const r = await rig()
  try {
    r.provider.plan = () => new ProviderError('auth', 'The key was rejected.', 401)
    const job = await r.jobs.create(await r.request())
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.equal(r.provider.calls.length, 1, 'only one request was sent')
    assert.equal(done.tasks[0].error, 'The key was rejected.')
    assert.ok(done.tasks.slice(1).every((t) => t.status === 'failed' && /^Not started: /.test(t.error ?? '')))
  } finally {
    await r.cleanup()
  }
})

test('runner: cancel stops the running image and cancels the waiting ones', async () => {
  const r = await rig()
  try {
    r.provider.delayMs = 400
    const job = await r.jobs.create(await r.request())
    r.runner.start(job.id)
    await new Promise((res) => setTimeout(res, 60))
    assert.equal(r.jobs.get(job.id).tasks.filter((t) => t.status === 'generating').length, 1)
    await r.runner.cancel(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    assert.ok(done.tasks.every((t) => t.status === 'canceled'), JSON.stringify(done.tasks.map((t) => t.status)))
    assert.equal(r.provider.calls.length, 1)
    assert.equal(done.finished, true)
  } finally {
    await r.cleanup()
  }
})

test('runner: after a crash, in-progress images are failed (never silently re-billed) and waiting ones stay queued', async () => {
  const r = await rig()
  try {
    r.provider.delayMs = 5000
    const job = await r.jobs.create(await r.request())
    r.runner.start(job.id)
    await new Promise((res) => setTimeout(res, 40))
    // simulate the app dying: a fresh runner and service state, same database
    assert.equal(r.jobs.recoverInterrupted(), 1)
    const after = r.jobs.get(job.id)
    assert.equal(after.tasks.filter((t) => t.status === 'failed').length, 1)
    assert.match(after.tasks.find((t) => t.status === 'failed')!.error ?? '', /app was closed/)
    assert.equal(after.tasks.filter((t) => t.status === 'queued').length, 5)
    await r.runner.cancel(job.id)
    await r.runner.idle()
  } finally {
    await r.cleanup()
  }
})

test('runner: no cost is recorded when no cost per image is set', async () => {
  const r = await rig({ cost: null })
  try {
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    assert.ok(r.jobs.get(job.id).tasks.every((t) => t.costUsd === null))
    assert.equal(r.jobs.get(job.id).totalCostUsd, 0)
  } finally {
    await r.cleanup()
  }
})

test('refs: the photo to edit comes first, then the swatch, then other angles for drafts, supporting and detail photos', async () => {
  const r = await rig()
  try {
    const job = await r.jobs.create(await r.request({
      photos: [{ path: await r.make('a1.jpg'), angle: 'A1' }, { path: await r.make('a2.jpg'), angle: 'A2' }, { path: await r.make('extra.jpg'), angle: null }],
      detailPhotos: [await r.make('stitch.jpg')],
      fabrics: [{ kind: 'file', path: await r.make('one.jpg') }]
    }))
    const ctxOf = (angle: string): TaskContext => r.jobs.getTaskContext(job.tasks.find((t) => t.angle === angle)!.id)
    const names = (c: TaskContext, max = 8): string[] => buildRefs(c, max, 1024).map((x) => x.name)
    assert.deepEqual(names(ctxOf('A1')), ['product.jpg', 'fabric-swatch.jpg', 'product-extra-1.jpg', 'detail-2.jpg'], 'a matched angle gets supporting and detail photos only')
    assert.deepEqual(names(ctxOf('A3')), ['product.jpg', 'fabric-swatch.jpg', 'product-A2.jpg', 'product-extra-2.jpg', 'detail-3.jpg'], 'a draft also gets the other tagged angles')
    assert.deepEqual(names(ctxOf('A3'), 4), ['product.jpg', 'fabric-swatch.jpg', 'product-A2.jpg', 'product-extra-2.jpg'], 'extras are trimmed to what the engine accepts')
    assert.deepEqual(names(ctxOf('A3'), 2), ['product.jpg', 'fabric-swatch.jpg'])
  } finally {
    await r.cleanup()
  }
})

test('prompts: describe every picture, apply texture and notes, and handle retries', async () => {
  const { buildPrompt } = await import('../src/shared/prompts.ts')
  const base = { sku: 'X', notes: 'L985 x W930 mm', texture: 'detailed' as const, target: 'A2' as const, baseAngle: 'A2' as const, draft: false, kind: 'initial' as const, note: '', roles: [{ kind: 'base' as const }, { kind: 'swatch' as const }, { kind: 'detail' as const, fixTarget: false }] }
  const p = buildPrompt(base)
  assert.match(p, /Image 1: the studio photo of the product to edit\./)
  assert.match(p, /Image 2: a flat close-up of the real fabric swatch\./)
  assert.match(p, /Image 3: a close-up of a product detail that must stay exactly as it is\./)
  assert.match(p, /clearly visible weave/)
  assert.match(p, /L985 x W930 mm/)
  assert.match(p, /pure white seamless studio background/)
  assert.doesNotMatch(p, /SAME furniture product/)
  assert.match(buildPrompt({ ...base, kind: 'framing', note: 'make it smaller' }), /Adjust the size and framing: make it smaller/)
  assert.match(buildPrompt({ ...base, kind: 'fabric', note: '' }), /did not match the swatch well/)
  const detail = buildPrompt({ ...base, kind: 'detail', note: 'the button is missing', roles: [{ kind: 'base' }, { kind: 'swatch' }, { kind: 'detail', fixTarget: true }] })
  assert.match(detail, /Fix this product detail: the button is missing/)
  assert.match(detail, /showing exactly how one product detail must look/)
  assert.ok(buildPrompt({ ...base, note: 'x'.repeat(2000), kind: 'framing' }).length < 3000, 'long notes are trimmed')
  void stat
})

test('retry: a framing retry makes a new version, keeps the old picture, and sends the note', async () => {
  const r = await rig()
  try {
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    const first = r.jobs.get(job.id)
    const a1 = first.tasks.find((t) => t.angle === 'A1')!
    await assert.rejects(r.jobs.retry(job.id, 'framing', [a1.id], '  '), /Describe what should change/)
    await assert.rejects(r.jobs.retry(job.id, 'framing', [], 'smaller'), /Select the images/)
    await assert.rejects(r.jobs.retry(job.id, 'framing', ['nope'], 'smaller'), /no longer exists/)
    const queued = await r.jobs.retry(job.id, 'framing', [a1.id], 'make the sofa smaller in the frame')
    assert.equal(queued.tasks.length, 4)
    assert.deepEqual(queued.tasks.filter((t) => t.angle === 'A1').map((t) => [t.version, t.kind, t.status]), [[1, 'initial', 'ready'], [2, 'framing', 'queued']])
    await assert.rejects(r.jobs.retry(job.id, 'fabric', [queued.tasks.find((t) => t.version === 2)!.id], ''), /still waiting/)
    r.provider.calls.length = 0
    r.runner.start(job.id)
    await r.runner.idle()
    const done = r.jobs.get(job.id)
    const v2 = done.tasks.find((t) => t.version === 2)!
    assert.equal(v2.status, 'ready')
    assert.match(r.provider.calls[0].prompt, /Adjust the size and framing: make the sofa smaller in the frame/)
    const files = await readdir(done.outputDir!)
    assert.ok(files.includes('Lungwort-351_one_A1.jpg') && files.includes('Lungwort-351_one_A1_v2.jpg'), 'both versions are kept')
    assert.equal(done.tasks.filter((t) => t.status === 'ready').length, 4)
  } finally {
    await r.cleanup()
  }
})

test('retry: a failed image with no picture is queued again instead of getting a new version', async () => {
  const r = await rig()
  try {
    r.provider.plan = (call) => (call === 1 ? new ProviderError('bad-request', 'Could not use this request.', 400) : null)
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    const failed = r.jobs.get(job.id).tasks.find((t) => t.status === 'failed')!
    const after = await r.jobs.retry(job.id, 'initial', [failed.id], '')
    assert.equal(after.tasks.length, 3, 'no extra version was created')
    assert.equal(after.tasks.find((t) => t.id === failed.id)!.status, 'queued')
    r.runner.start(job.id)
    await r.runner.idle()
    assert.ok(r.jobs.get(job.id).tasks.every((t) => t.status === 'ready' && t.version === 1))
  } finally {
    await r.cleanup()
  }
})

test('retry: a detail retry adds the close-up and asks the model to reproduce it', async () => {
  const r = await rig()
  try {
    const job = await r.jobs.create(await r.request({ fabrics: [{ kind: 'file', path: await r.make('one.jpg') }] }))
    r.runner.start(job.id)
    await r.runner.idle()
    const a2 = r.jobs.get(job.id).tasks.find((t) => t.angle === 'A2')!
    const detail = await r.make('button.jpg', '#552200')
    await r.jobs.retry(job.id, 'detail', [a2.id], 'the buttons are missing', detail)
    r.provider.calls.length = 0
    r.runner.start(job.id)
    await r.runner.idle()
    assert.equal(r.provider.calls.length, 1)
    const call = r.provider.calls[0]
    assert.deepEqual(call.images.map((i) => i.name), ['product.jpg', 'fabric-swatch.jpg', 'detail-to-fix.jpg'])
    assert.match(call.prompt, /Fix this product detail: the buttons are missing/)
    assert.match(call.prompt, /Image 3: a close-up showing exactly how one product detail must look/)
    const view = r.jobs.get(job.id)
    assert.equal(view.photos.filter((p) => p.role === 'detail').length, 1)
    await assert.rejects(r.jobs.retry(job.id, 'detail', [a2.id], 'x', join(r.root, 'missing.jpg')), /could not be found/)
  } finally {
    await r.cleanup()
  }
})
