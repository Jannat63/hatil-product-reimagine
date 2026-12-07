import { mkdir, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Settings } from '../../shared/types.ts'
import { outputName } from '../../shared/jobs.ts'
import { buildPrompt, type RefRole } from '../../shared/prompts.ts'
import type { EngineInfo } from './engines.ts'
import { open, toJpeg } from './images.ts'
import type { JobService, TaskContext } from './jobs.ts'
import { ProviderError, type EditImage, type ImageProvider } from '../providers/types.ts'

export interface RunnerProvider {
  provider: ImageProvider
  engine: EngineInfo
}

export interface RunnerDeps {
  jobs: JobService
  settings(): Settings
  getProvider(ctx: TaskContext, signal: AbortSignal): Promise<RunnerProvider>
  onUpdate(jobId: string): void
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  retryDelaysMs?: number[]
}

interface Ref {
  role: RefRole
  file: string
  name: string
  edge: number
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ProviderError('canceled', 'Stopped.'))
    const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = (): void => { clearTimeout(t); reject(new ProviderError('canceled', 'Stopped.')) }
    signal.addEventListener('abort', onAbort, { once: true })
  })

// Chooses which pictures go to the model, in order: the photo to edit, the swatch, then helpful extras.
export function buildRefs(ctx: TaskContext, maxRef: number, maxEdge: number): Ref[] {
  const mains = ctx.photos.filter((p) => p.role === 'main')
  const details = ctx.photos.filter((p) => p.role === 'detail')
  const base = mains.find((p) => p.id === ctx.task.basePhotoId) ?? mains[0]
  const edge = Math.min(1024, maxEdge)
  const refs: Ref[] = [
    { role: { kind: 'base' }, file: base.file, name: 'product.jpg', edge: maxEdge },
    { role: { kind: 'swatch' }, file: ctx.fabric.file, name: 'fabric-swatch.jpg', edge }
  ]
  const extras: Ref[] = []
  const used = new Set<string>([base.id])
  const fix = ctx.task.kind === 'detail' && ctx.task.detailPhotoId ? details.find((d) => d.id === ctx.task.detailPhotoId) : undefined
  if (fix) {
    extras.push({ role: { kind: 'detail', fixTarget: true }, file: fix.file, name: 'detail-to-fix.jpg', edge: maxEdge })
    used.add(fix.id)
  }
  if (ctx.task.draft) {
    for (const p of mains) {
      if (p.angle && !used.has(p.id)) {
        extras.push({ role: { kind: 'angle', angle: p.angle }, file: p.file, name: `product-${p.angle}.jpg`, edge })
        used.add(p.id)
      }
    }
  }
  for (const p of mains) {
    if (!p.angle && !used.has(p.id)) {
      extras.push({ role: { kind: 'supporting' }, file: p.file, name: `product-extra-${extras.length + 1}.jpg`, edge })
      used.add(p.id)
    }
  }
  for (const d of details) {
    if (!used.has(d.id)) {
      extras.push({ role: { kind: 'detail', fixTarget: false }, file: d.file, name: `detail-${extras.length + 1}.jpg`, edge })
      used.add(d.id)
    }
  }
  return [...refs, ...extras.slice(0, Math.max(0, maxRef - 2))]
}

async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let candidate = join(dir, name)
  for (let n = 2; await stat(candidate).then(() => true, () => false); n++) candidate = join(dir, `${stem}-${n}${ext}`)
  return candidate
}

// A finished picture is saved as a plain sRGB JPEG on white, ready for a website.
async function finalize(image: Buffer): Promise<Buffer> {
  return open(image).flatten({ background: '#ffffff' }).toColorspace('srgb').jpeg({ quality: 92 }).toBuffer()
}

export class JobRunner {
  private readonly d: RunnerDeps
  private running = new Map<string, 'cloud' | 'local'>()
  private active = new Map<string, { jobId: string; controller: AbortController }>()
  private idleWaiters: (() => void)[] = []
  private shuttingDown = false
  private readonly delays: number[]
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>

  constructor(deps: RunnerDeps) {
    this.d = deps
    this.delays = deps.retryDelaysMs ?? [4000, 12000, 30000]
    this.sleep = deps.sleep ?? defaultSleep
  }

  isRunning(jobId: string): boolean {
    return this.running.has(jobId)
  }

  // Starts (or resumes) a job: its queued images are made as slots free up.
  start(jobId: string): void {
    const job = this.d.jobs.get(jobId)
    this.running.set(jobId, job.engine)
    this.pump()
  }

  async cancel(jobId: string): Promise<void> {
    this.running.delete(jobId)
    this.d.jobs.cancelQueued(jobId)
    for (const a of this.active.values()) if (a.jobId === jobId) a.controller.abort()
    this.d.onUpdate(jobId)
    this.checkIdle()
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true
    for (const a of this.active.values()) a.controller.abort()
    await this.idle()
  }

  idle(): Promise<void> {
    if (this.active.size === 0 && !this.hasQueued()) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  private hasQueued(): boolean {
    return !this.shuttingDown && this.d.jobs.queuedTasks([...this.running.keys()]).length > 0
  }

  private limit(): number {
    if ([...this.running.values()].includes('local')) return 1
    return Math.max(1, this.d.settings().generation.concurrency)
  }

  private pump(): void {
    if (this.shuttingDown) return
    while (this.active.size < this.limit()) {
      const next = this.d.jobs.queuedTasks([...this.running.keys()]).find((t) => !this.active.has(t.id))
      if (!next) break
      this.d.jobs.setGenerating(next.id) // synchronous, so the next loop pass cannot pick it again
      const controller = new AbortController()
      this.active.set(next.id, { jobId: next.jobId, controller })
      this.d.onUpdate(next.jobId)
      void this.run(next.id, next.jobId, controller)
    }
    this.checkIdle()
  }

  private checkIdle(): void {
    if (this.active.size > 0 || this.hasQueued()) return
    for (const jobId of [...this.running.keys()]) if (this.d.jobs.queuedTasks([jobId]).length === 0) this.running.delete(jobId)
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const w of waiters) w()
  }

  private async run(taskId: string, jobId: string, controller: AbortController): Promise<void> {
    const signal = controller.signal
    try {
      const ctx = this.d.jobs.getTaskContext(taskId)
      const { provider, engine } = await this.d.getProvider(ctx, signal)
      const refs = buildRefs(ctx, Math.min(provider.maxReferenceImages, engine.maxReferenceImages), engine.maxEdge)
      const baseAngle = ctx.photos.find((p) => p.id === ctx.task.basePhotoId)?.angle ?? null
      const prompt = buildPrompt({
        sku: ctx.job.sku,
        notes: ctx.job.notes,
        texture: ctx.job.texture,
        target: ctx.task.angle,
        baseAngle,
        draft: ctx.task.draft,
        kind: ctx.task.kind,
        note: ctx.task.note,
        roles: refs.map((r) => r.role)
      })
      const images: EditImage[] = []
      for (const r of refs) images.push({ name: r.name, mime: 'image/jpeg', data: (await toJpeg(r.file, r.edge, 90)).data })

      let result
      for (let attempt = 0; ; attempt++) {
        try {
          result = await provider.edit({
            prompt,
            images,
            size: (ctx.job.size === 'auto' ? 'auto' : ctx.job.size) as `${number}x${number}` | 'auto',
            quality: ctx.job.quality as 'auto' | 'low' | 'medium' | 'high',
            inputFidelity: ctx.job.inputFidelity as 'auto' | 'high' | 'low' | 'off',
            signal,
            timeoutMs: engine.kind === 'local' ? 30 * 60_000 : undefined
          })
          break
        } catch (error) {
          if (signal.aborted) throw error
          const retryable = error instanceof ProviderError && error.retryable
          if (!retryable || attempt >= this.delays.length) throw error
          await this.sleep(this.delays[attempt], signal)
        }
      }

      const jpeg = await finalize(result.image)
      const fabricLabel = ctx.fabric.label
      await mkdir(ctx.job.outputDir, { recursive: true })
      const file = await uniquePath(ctx.job.outputDir, outputName(ctx.job.sku, fabricLabel, ctx.task.angle, ctx.task.version))
      await writeFile(file, jpeg)
      const settings = this.d.settings()
      const cost = result.costUsd ?? (engine.kind === 'cloud' ? settings.cloud.costPerImageUsd : 0)
      this.d.jobs.setReady(taskId, { outputFile: file, costUsd: cost, usage: result.usage, prompt })
    } catch (error) {
      if (signal.aborted) {
        if (!this.shuttingDown) this.d.jobs.setCanceled(taskId)
      } else {
        const message = error instanceof ProviderError ? error.message : `Something went wrong: ${error instanceof Error ? error.message : String(error)}`
        this.d.jobs.setFailed(taskId, message)
        // A rejected key or an empty account will fail every image, so stop before wasting more requests.
        if (error instanceof ProviderError && (error.kind === 'auth' || error.kind === 'billing')) {
          this.d.jobs.failQueued(jobId, `Not started: ${message}`)
        }
      }
    } finally {
      this.active.delete(taskId)
      this.d.onUpdate(jobId)
      this.pump()
    }
  }
}

