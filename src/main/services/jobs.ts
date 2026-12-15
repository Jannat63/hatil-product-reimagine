import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type {
  Angle, FidelityResult, JobFabricInput, JobListItem, JobPreview, JobRequest, JobView, ManifestRow, PreviewTask, OutputFormat, OutputSettings, RetryKind, Settings, TaskStatus, TaskView, UsageSummary
} from '../../shared/types.ts'
import { ANGLES } from '../../shared/types.ts'
import { MAX_DETAIL_PHOTOS, MAX_FABRICS, MAX_PHOTOS, extFor, fileSafe, pickBase, uniqueLabels } from '../../shared/jobs.ts'
import { type Db, tx } from '../db/db.ts'
import { describeEngine, type EngineInfo, type EngineProbe } from './engines.ts'
import { inspectFile } from './inspect.ts'
import { averageColor, encode, toJpeg } from './images.ts'
import type { Library } from './library.ts'

export interface JobDeps {
  db: Db
  jobsDir: string
  getOutputDir(): string
  getSettings(): Settings
  library: Library
  probe(): EngineProbe
}

interface ResolvedFabric {
  input: JobFabricInput
  label: string
  path: string // a picture to read (library image or the chosen file)
  libraryId: string | null
  avg: [number, number, number] | null
  inStock: boolean
}

export const newId = (): string => randomBytes(8).toString('hex')

function rows<T>(stmt: ReturnType<Db['prepare']>, ...params: (string | number | null)[]): T[] {
  return stmt.all(...params) as unknown as T[]
}

// The views the person asked for; all three when they did not choose.
function wantedAngles(req: { angles?: Angle[] }): (typeof ANGLES)[number][] {
  return ANGLES.filter((a) => !req.angles || req.angles.includes(a.code))
}

export class JobService {
  private readonly d: JobDeps

  probe(): EngineProbe {
    return this.d.probe()
  }

  constructor(deps: JobDeps) {
    this.d = deps
  }

  // ───────── checking a request before anything is saved ─────────

  private async resolveFabrics(req: JobRequest): Promise<{ fabrics: ResolvedFabric[]; errors: string[] }> {
    const errors: string[] = []
    const out: ResolvedFabric[] = []
    for (const input of req.fabrics) {
      if (input.kind === 'library') {
        const f = await this.d.library.find(input.id)
        if (!f) {
          errors.push('A fabric you chose is no longer in the library. Choose it again.')
          continue
        }
        out.push({ input, label: f.code, path: await this.d.library.filePath(f.id, 'image'), libraryId: f.id, avg: f.avg, inStock: f.inStock })
      } else {
        const label = fileSafe(basename(input.path, extname(input.path)), 'fabric')
        out.push({ input, label, path: input.path, libraryId: null, avg: null, inStock: true })
      }
    }
    const labels = uniqueLabels(out.map((f) => f.label))
    out.forEach((f, i) => (f.label = labels[i]))
    return { fabrics: out, errors }
  }

  async preview(req: JobRequest): Promise<JobPreview> {
    const errors: string[] = []
    const warnings: string[] = []
    const sku = req.sku.trim()
    if (!sku) errors.push('Enter the product name or SKU.')
    if (sku.length > 80) errors.push('The product name or SKU is longer than 80 characters.')
    if (req.photos.length === 0) errors.push('Choose at least one product photo.')
    if (req.photos.length > MAX_PHOTOS) errors.push(`Choose up to ${MAX_PHOTOS} product photos.`)
    if (req.fabrics.length === 0) errors.push('Choose at least one fabric.')
    if (req.fabrics.length > MAX_FABRICS) errors.push(`Choose up to ${MAX_FABRICS} fabrics in one batch.`)
    if (req.detailPhotos.length > MAX_DETAIL_PHOTOS) errors.push(`Choose up to ${MAX_DETAIL_PHOTOS} detail photos.`)
    if (req.notes.length > 1000) errors.push('The notes are longer than 1000 characters.')

    const engine = await describeEngine(req.engine, this.d.probe())
    errors.push(...engine.problems)

    const photoInfos = await Promise.all(req.photos.map((p) => inspectFile(p.path)))
    photoInfos.forEach((i) => i.error && errors.push(`${i.name}: ${i.error}`))
    const detailInfos = await Promise.all(req.detailPhotos.map((p) => inspectFile(p)))
    detailInfos.forEach((i) => i.error && errors.push(`${i.name}: ${i.error}`))
    photoInfos.forEach((i) => {
      if (!i.error && Math.min(i.width, i.height) < 700) warnings.push(`${i.name} is small (${i.width} × ${i.height}). Results look better from larger photos.`)
    })

    const { fabrics, errors: fabricErrors } = await this.resolveFabrics(req)
    errors.push(...fabricErrors)
    const oos = fabrics.filter((f) => !f.inStock).map((f) => f.label)
    if (oos.length > 0) warnings.push(`${oos.join(', ')} ${oos.length === 1 ? 'is' : 'are'} marked out of stock. Customers may not be able to order ${oos.length === 1 ? 'it' : 'them'}.`)
    for (const f of fabrics.filter((x) => x.input.kind === 'file')) {
      const info = await inspectFile(f.path)
      if (info.error) errors.push(`${f.label}: ${info.error}`)
    }

    const tagged = req.photos.map((p) => ({ angle: p.angle }))
    const angles = wantedAngles(req).map((a) => {
      const pick = pickBase(a.code, tagged)
      return { angle: a.code, photoName: pick ? basename(req.photos[pick.index].path) : null, draft: pick ? pick.draft : true }
    })
    if (req.photos.length > 0) {
      const seen = new Set<Angle>()
      for (const p of req.photos) {
        if (p.angle && seen.has(p.angle)) warnings.push(`More than one photo is tagged ${p.angle}. Only the first one is used for that angle.`)
        if (p.angle) seen.add(p.angle)
      }
      const drafts = angles.filter((a) => a.draft)
      if (drafts.length === angles.length && angles.length > 1) warnings.push('No photo is tagged with an angle, so all images will be reconstructed drafts. Tag the photos with their angle for the best match.')
      else if (drafts.length > 0) warnings.push(`${drafts.map((d) => d.angle).join(' and ')} will be reconstructed drafts because no photo is tagged with that angle. Check them against the real product before using them.`)
      const room = Math.max(0, engine.maxReferenceImages - 2)
      const extras = req.detailPhotos.length + req.photos.filter((p) => !p.angle).length
      if (extras > room) warnings.push(`This engine can look at ${engine.maxReferenceImages} pictures per image. Only the first ${room} extra picture${room === 1 ? '' : 's'} (detail and supporting photos) will be used.`)
    }

    const tasks: PreviewTask[] = []
    for (const f of fabrics) {
      for (const a of angles) tasks.push({ angle: a.angle, fabricLabel: f.label, draft: a.draft, basePhotoName: a.photoName ?? '' })
    }
    if (angles.length === 0) errors.push('Choose at least one view to make.')
    const imageCount = req.fabrics.length * angles.length
    const s = this.d.getSettings()
    let estimatedCostUsd: number | null = null
    let costNote = ''
    if (engine.free) {
      estimatedCostUsd = 0
      costNote = 'Free: the local engine runs on this computer.'
    } else if (s.cloud.costPerImageUsd !== null) {
      estimatedCostUsd = Math.round(imageCount * s.cloud.costPerImageUsd * 1000) / 1000
      costNote = `About $${estimatedCostUsd.toFixed(2)} (your cost per image × ${imageCount}). Actual cost may differ; retries are extra.`
    } else {
      costNote = 'No cost estimate: set a cost per image in Settings to see one. Cloud images are billed by the provider; retries are extra.'
    }

    return {
      ok: errors.length === 0,
      errors: [...new Set(errors)],
      warnings,
      sku,
      engineLabel: engine.label,
      imageCount,
      fabricLabels: fabrics.map((f) => f.label),
      angles,
      tasks,
      estimatedCostUsd,
      costNote
    }
  }

  private cleanOutput(o: OutputSettings | undefined): OutputSettings {
    const d = this.d.getSettings().output
    const x = o ?? d
    const format = (['webp', 'jpeg', 'png', 'avif'] as const).includes(x.format) ? x.format : d.format
    const quality = Number.isFinite(x.quality) ? Math.min(100, Math.max(1, Math.round(x.quality))) : d.quality
    const maxEdge = x.maxEdge !== null && x.maxEdge >= 256 && x.maxEdge <= 8192 ? Math.round(x.maxEdge) : null
    return { format, quality, maxEdge }
  }

  // ───────── creating a job ─────────

  async create(req: JobRequest): Promise<JobView> {
    const preview = await this.preview(req)
    if (!preview.ok) throw new Error(preview.errors.join(' '))
    const settings = this.d.getSettings()
    const engine: EngineInfo = await describeEngine(req.engine, this.d.probe())
    const { fabrics } = await this.resolveFabrics(req)

    const id = newId()
    const dir = join(this.d.jobsDir, id, 'inputs')
    await mkdir(dir, { recursive: true })
    try {
      const photos: { id: string; role: 'main' | 'detail'; angle: Angle | null; file: string; name: string; ord: number }[] = []
      for (const [i, p] of req.photos.entries()) {
        const out = await toJpeg(p.path, 2048, 92)
        const file = join(dir, `photo-${i + 1}.jpg`)
        await writeFile(file, out.data)
        photos.push({ id: newId(), role: 'main', angle: p.angle, file, name: basename(p.path), ord: i })
      }
      for (const [i, path] of req.detailPhotos.entries()) {
        const out = await toJpeg(path, 2048, 92)
        const file = join(dir, `detail-${i + 1}.jpg`)
        await writeFile(file, out.data)
        photos.push({ id: newId(), role: 'detail', angle: null, file, name: basename(path), ord: i })
      }
      const savedFabrics: { id: string; label: string; file: string; libraryId: string | null; avg: [number, number, number] | null; ord: number }[] = []
      for (const [i, f] of fabrics.entries()) {
        const out = await toJpeg(f.path, 2600, 93)
        const file = join(dir, `fabric-${i + 1}.jpg`)
        await writeFile(file, out.data)
        savedFabrics.push({ id: newId(), label: f.label, file, libraryId: f.libraryId, avg: f.avg ?? (await averageColor(out.data)), ord: i })
      }

      const outFmt = this.cleanOutput(req.output)
      const mains = photos.filter((p) => p.role === 'main')
      const model = engine.kind === 'cloud' ? engine.model : ''
      const now = Date.now()
      tx(this.d.db, () => {
        this.d.db
          .prepare('INSERT INTO jobs (id, sku, notes, texture, engine, engine_label, provider, model, size, quality, input_fidelity, output_format, output_quality, output_max_edge, output_dir, estimated_cost_usd, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, req.sku.trim(), req.notes.trim(), req.texture, req.engine, engine.label, req.engine === 'cloud' ? settings.cloud.provider : '', model, settings.cloud.size, settings.cloud.quality, settings.cloud.inputFidelity, outFmt.format, outFmt.quality, outFmt.maxEdge, join(this.d.getOutputDir(), fileSafe(req.sku.trim(), 'product')), preview.estimatedCostUsd, now)
        const addPhoto = this.d.db.prepare('INSERT INTO job_photos (id, job_id, role, angle, file, original_name, ord) VALUES (?,?,?,?,?,?,?)')
        for (const p of photos) addPhoto.run(p.id, id, p.role, p.angle, p.file, p.name, p.ord)
        const addFabric = this.d.db.prepare('INSERT INTO job_fabrics (id, job_id, label, file, library_id, avg_r, avg_g, avg_b, ord) VALUES (?,?,?,?,?,?,?,?,?)')
        for (const f of savedFabrics) addFabric.run(f.id, id, f.label, f.file, f.libraryId, f.avg?.[0] ?? null, f.avg?.[1] ?? null, f.avg?.[2] ?? null, f.ord)
        const addTask = this.d.db.prepare("INSERT INTO tasks (id, job_id, fabric_id, angle, version, kind, status, draft, base_photo_id, created_at) VALUES (?,?,?,?,1,'initial','queued',?,?,?)")
        for (const f of savedFabrics) {
          for (const a of wantedAngles(req)) {
            const pick = pickBase(a.code, mains.map((m) => ({ angle: m.angle })))
            if (!pick) continue
            addTask.run(newId(), id, f.id, a.code, pick.draft ? 1 : 0, mains[pick.index].id, now)
          }
        }
      })
    } catch (error) {
      await rm(join(this.d.jobsDir, id), { recursive: true, force: true })
      throw error
    }
    const libraryIds = fabrics.map((f) => f.libraryId).filter((x): x is string => Boolean(x))
    if (libraryIds.length) await this.d.library.touch(libraryIds).catch(() => undefined)
    return this.get(id)
  }

  // ───────── reading ─────────

  get(id: string): JobView {
    const job = this.d.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!job) throw new Error('Unknown job.')
    const photos = rows<{ id: string; original_name: string; angle: Angle | null; role: 'main' | 'detail' }>(this.d.db.prepare("SELECT id, original_name, angle, role FROM job_photos WHERE job_id = ? ORDER BY CASE role WHEN 'main' THEN 0 ELSE 1 END, ord"), id)
    const fabrics = rows<{ id: string; label: string; library_id: string | null; avg_r: number | null; avg_g: number | null; avg_b: number | null }>(this.d.db.prepare('SELECT * FROM job_fabrics WHERE job_id = ? ORDER BY ord'), id)
    const tasks = rows<Record<string, unknown>>(
      this.d.db.prepare('SELECT t.*, f.label AS fabric_label, f.ord AS fabric_ord FROM tasks t JOIN job_fabrics f ON f.id = t.fabric_id WHERE t.job_id = ? ORDER BY f.ord, t.angle, t.version'),
      id
    )
    const views: TaskView[] = tasks.map((t) => ({
      id: t.id as string,
      fabricId: t.fabric_id as string,
      fabricLabel: t.fabric_label as string,
      angle: t.angle as Angle,
      version: t.version as number,
      kind: t.kind as TaskView['kind'],
      note: t.note as string,
      status: t.status as TaskStatus,
      draft: Boolean(t.draft),
      basePhotoId: (t.base_photo_id as string | null) ?? null,
      hasOutput: Boolean(t.output_file),
      error: (t.error as string | null) ?? null,
      costUsd: (t.cost_usd as number | null) ?? null,
      fidelity: t.fidelity_json ? (JSON.parse(t.fidelity_json as string) as FidelityResult) : null,
      createdAt: t.created_at as number,
      finishedAt: (t.finished_at as number | null) ?? null,
      startedAt: (t.started_at as number | null) ?? null
    }))
    return {
      id,
      sku: job['sku'] as string,
      notes: job['notes'] as string,
      texture: job['texture'] as JobView['texture'],
      engine: job['engine'] as JobView['engine'],
      engineLabel: job['engine_label'] as string,
      model: job['model'] as string,
      createdAt: job['created_at'] as number,
      finished: !views.some((t) => t.status === 'queued' || t.status === 'generating'),
      photos: photos.map((p) => ({ id: p.id, name: p.original_name, angle: p.angle, role: p.role })),
      fabrics: fabrics.map((f) => ({ id: f.id, label: f.label, libraryId: f.library_id, avg: f.avg_r === null || f.avg_g === null || f.avg_b === null ? null : [f.avg_r, f.avg_g, f.avg_b] })),
      tasks: views,
      estimatedCostUsd: (job['estimated_cost_usd'] as number | null) ?? null,
      totalCostUsd: Math.round(views.reduce((n, t) => n + (t.costUsd ?? 0), 0) * 10000) / 10000,
      outputDir: (job['output_dir'] as string | null) ?? null
    }
  }

  list(): JobListItem[] {
    const jobs = rows<{ id: string; sku: string; created_at: number; engine_label: string }>(this.d.db.prepare('SELECT id, sku, created_at, engine_label FROM jobs ORDER BY created_at DESC'))
    return jobs.map((j) => {
      const t = this.d.db
        .prepare("SELECT COUNT(DISTINCT fabric_id) AS fabrics, COUNT(DISTINCT fabric_id || angle) AS images, SUM(CASE WHEN status='ready' THEN 1 ELSE 0 END) AS ready, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status IN ('queued','generating') THEN 1 ELSE 0 END) AS open, COALESCE(SUM(cost_usd),0) AS cost FROM tasks WHERE job_id = ?")
        .get(j.id) as { fabrics: number; images: number; ready: number; failed: number; open: number; cost: number }
      return { id: j.id, sku: j.sku, createdAt: j.created_at, fabricCount: t.fabrics, imageCount: t.images, readyCount: t.ready, failedCount: t.failed, finished: t.open === 0, engineLabel: j.engine_label, totalCostUsd: t.cost }
    })
  }

  async remove(id: string): Promise<void> {
    this.d.db.prepare('DELETE FROM jobs WHERE id = ?').run(id)
    await rm(join(this.d.jobsDir, id), { recursive: true, force: true })
  }

  // Files of a job that the interface may display, resolved on our side from ids.
  photoFile(jobId: string, photoId: string): string | null {
    const r = this.d.db.prepare('SELECT file FROM job_photos WHERE id = ? AND job_id = ?').get(photoId, jobId) as { file: string } | undefined
    return r?.file ?? null
  }

  fabricFile(jobId: string, fabricId: string): string | null {
    const r = this.d.db.prepare('SELECT file FROM job_fabrics WHERE id = ? AND job_id = ?').get(fabricId, jobId) as { file: string } | undefined
    return r?.file ?? null
  }

  taskOutputFile(jobId: string, taskId: string): string | null {
    const r = this.d.db.prepare('SELECT output_file FROM tasks WHERE id = ? AND job_id = ?').get(taskId, jobId) as { output_file: string | null } | undefined
    return r?.output_file ?? null
  }

  // ───────── retries ─────────

  // Queues new versions of chosen images. Failed images with no picture are simply queued again.
  async retry(jobId: string, kind: RetryKind, taskIds: string[], noteRaw: string, detailPath?: string): Promise<JobView> {
    const job = this.get(jobId)
    const note = noteRaw.trim().slice(0, 500)
    if (taskIds.length === 0) throw new Error('Select the images to retry.')
    if ((kind === 'framing' || kind === 'detail') && !note) throw new Error(kind === 'framing' ? 'Describe what should change about the size or framing.' : 'Describe the product detail that should be fixed.')
    const chosen = taskIds.map((id) => job.tasks.find((t) => t.id === id))
    if (chosen.some((t) => !t)) throw new Error('One of the selected images no longer exists.')
    const tasks = chosen as TaskView[]
    if (tasks.some((t) => t.status === 'queued' || t.status === 'generating')) throw new Error('Choose images that have finished. Some of the selected ones are still waiting or being made.')

    let detailPhotoId: string | null = null
    if (kind === 'detail' && detailPath) {
      const info = await inspectFile(detailPath)
      if (info.error) throw new Error(`${info.name}: ${info.error}`)
      const out = await toJpeg(detailPath, 2048, 92)
      const n = job.photos.filter((p) => p.role === 'detail').length + 1
      const file = join(this.d.jobsDir, jobId, 'inputs', `detail-fix-${n}-${newId().slice(0, 4)}.jpg`)
      await mkdir(join(this.d.jobsDir, jobId, 'inputs'), { recursive: true })
      await writeFile(file, out.data)
      detailPhotoId = newId()
      const ord = this.d.db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM job_photos WHERE job_id = ? AND role = 'detail'").get(jobId) as { n: number }
      this.d.db.prepare('INSERT INTO job_photos (id, job_id, role, angle, file, original_name, ord) VALUES (?,?,?,?,?,?,?)').run(detailPhotoId, jobId, 'detail', null, file, basename(detailPath), ord.n)
    }

    const now = Date.now()
    tx(this.d.db, () => {
      const nextVersion = this.d.db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS v FROM tasks WHERE job_id = ? AND fabric_id = ? AND angle = ?')
      const add = this.d.db.prepare('INSERT INTO tasks (id, job_id, fabric_id, angle, version, kind, note, status, draft, base_photo_id, detail_photo_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      const requeue = this.d.db.prepare("UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL, created_at = ? WHERE id = ?")
      for (const t of tasks) {
        if (kind === 'initial' && !t.hasOutput) {
          requeue.run(now, t.id)
          continue
        }
        const v = (nextVersion.get(jobId, t.fabricId, t.angle) as { v: number }).v
        add.run(newId(), jobId, t.fabricId, t.angle, v, kind, kind === 'initial' ? '' : note, 'queued', t.draft ? 1 : 0, t.basePhotoId, detailPhotoId, now)
      }
    })
    return this.get(jobId)
  }

  // Every picture made into one output folder, from every batch, for the website team's manifest.
  manifestRows(outputDir: string): ManifestRow[] {
    const r = rows<Record<string, unknown>>(
      this.d.db.prepare("SELECT t.output_file, t.angle, t.version, t.draft, t.status, t.cost_usd, t.created_at, t.note, f.label, j.sku, j.engine_label, j.model FROM tasks t JOIN jobs j ON j.id = t.job_id JOIN job_fabrics f ON f.id = t.fabric_id WHERE j.output_dir = ? AND t.output_file IS NOT NULL AND t.status = 'ready' ORDER BY j.created_at, f.ord, t.angle, t.version"),
      outputDir
    )
    return r.map((x) => ({
      file: basename(x['output_file'] as string),
      sku: x['sku'] as string,
      fabric: x['label'] as string,
      angle: x['angle'] as Angle,
      version: x['version'] as number,
      draft: Boolean(x['draft']),
      status: x['status'] as TaskStatus,
      engine: x['engine_label'] as string,
      model: x['model'] as string,
      costUsd: (x['cost_usd'] as number | null) ?? null,
      createdAt: x['created_at'] as number,
      note: x['note'] as string
    }))
  }

  usage(now = Date.now()): UsageSummary {
    const d = new Date(now)
    const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime()
    const q = (extra: string, ...p: number[]): { n: number; c: number } =>
      this.d.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS c FROM tasks WHERE status = 'ready' ${extra}`).get(...p) as { n: number; c: number }
    const all = q('')
    const month = q('AND finished_at >= ?', monthStart)
    const jobs = (this.d.db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as { n: number }).n
    const r4 = (n: number): number => Math.round(n * 10000) / 10000
    return { monthImages: month.n, monthCostUsd: r4(month.c), totalImages: all.n, totalCostUsd: r4(all.c), jobs }
  }

  // Where the lossless master of a finished picture is kept.
  masterPath(jobId: string, taskId: string): string {
    return join(this.d.jobsDir, jobId, 'masters', `${taskId}.png`)
  }

  // The picture as bytes, converted to another format when asked. Converting starts from the lossless master.
  async renderImage(jobId: string, taskId: string, format?: OutputFormat): Promise<{ data: Buffer; fileName: string }> {
    const file = this.taskOutputFile(jobId, taskId)
    if (!file) throw new Error('This image has not been made yet.')
    const out = this.jobOutput(jobId)
    const current = basename(file)
    if (!format || extFor(format) === extname(current).slice(1)) return { data: await readFile(file), fileName: current }
    const master = this.masterPath(jobId, taskId)
    const source = await stat(master).then(() => master, () => file)
    const data = await encode(await readFile(source), { ...out, format })
    return { data, fileName: current.replace(/\.[^.]+$/, `.${extFor(format)}`) }
  }

  jobOutput(jobId: string): OutputSettings {
    const r = this.d.db.prepare('SELECT output_format, output_quality, output_max_edge FROM jobs WHERE id = ?').get(jobId) as { output_format: OutputSettings['format']; output_quality: number; output_max_edge: number | null } | undefined
    if (!r) throw new Error('Unknown job.')
    return { format: r.output_format, quality: r.output_quality, maxEdge: r.output_max_edge }
  }

  outputDirOf(jobId: string): string | null {
    const r = this.d.db.prepare('SELECT output_dir FROM jobs WHERE id = ?').get(jobId) as { output_dir: string | null } | undefined
    return r?.output_dir ?? null
  }

  // ───────── running (used by the generation runner) ─────────

  getTaskContext(taskId: string): TaskContext {
    const t = this.d.db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined
    if (!t) throw new Error('Unknown task.')
    const job = this.d.db.prepare('SELECT * FROM jobs WHERE id = ?').get(t['job_id'] as string) as Record<string, unknown>
    const fabricRow = this.d.db.prepare('SELECT id, label, file, avg_r, avg_g, avg_b FROM job_fabrics WHERE id = ?').get(t['fabric_id'] as string) as { id: string; label: string; file: string; avg_r: number | null; avg_g: number | null; avg_b: number | null }
    const fabric = { id: fabricRow.id, label: fabricRow.label, file: fabricRow.file, avg: fabricRow.avg_r === null || fabricRow.avg_g === null || fabricRow.avg_b === null ? null : ([fabricRow.avg_r, fabricRow.avg_g, fabricRow.avg_b] as [number, number, number]) }
    const photos = rows<{ id: string; role: 'main' | 'detail'; angle: Angle | null; file: string; original_name: string; ord: number }>(
      this.d.db.prepare('SELECT id, role, angle, file, original_name, ord FROM job_photos WHERE job_id = ? ORDER BY ord'),
      t['job_id'] as string
    )
    return {
      task: {
        id: t['id'] as string,
        jobId: t['job_id'] as string,
        fabricId: t['fabric_id'] as string,
        angle: t['angle'] as Angle,
        version: t['version'] as number,
        kind: t['kind'] as TaskView['kind'],
        note: t['note'] as string,
        draft: Boolean(t['draft']),
        basePhotoId: (t['base_photo_id'] as string | null) ?? null,
        detailPhotoId: (t['detail_photo_id'] as string | null) ?? null
      },
      job: {
        id: job['id'] as string,
        sku: job['sku'] as string,
        notes: job['notes'] as string,
        texture: job['texture'] as JobView['texture'],
        engine: job['engine'] as JobView['engine'],
        provider: job['provider'] as string,
        model: job['model'] as string,
        size: job['size'] as string,
        quality: job['quality'] as string,
        inputFidelity: job['input_fidelity'] as string,
        outputDir: job['output_dir'] as string,
        output: { format: job['output_format'] as OutputSettings['format'], quality: job['output_quality'] as number, maxEdge: (job['output_max_edge'] as number | null) ?? null }
      },
      fabric,
      photos: photos.map((p) => ({ id: p.id, role: p.role, angle: p.angle, file: p.file, name: p.original_name }))
    }
  }

  queuedTasks(jobIds: string[]): { id: string; jobId: string }[] {
    if (jobIds.length === 0) return []
    const marks = jobIds.map(() => '?').join(',')
    return rows<{ id: string; job_id: string }>(
      this.d.db.prepare(`SELECT id, job_id FROM tasks WHERE status = 'queued' AND job_id IN (${marks}) ORDER BY created_at, rowid`),
      ...jobIds
    ).map((r) => ({ id: r.id, jobId: r.job_id }))
  }

  openJobIds(): string[] {
    return rows<{ job_id: string }>(this.d.db.prepare("SELECT DISTINCT job_id FROM tasks WHERE status IN ('queued','generating')")).map((r) => r.job_id)
  }

  setGenerating(taskId: string): void {
    this.d.db.prepare("UPDATE tasks SET status = 'generating', started_at = ?, error = NULL WHERE id = ?").run(Date.now(), taskId)
  }

  setReady(taskId: string, r: { outputFile: string; costUsd: number | null; usage: unknown; prompt: string; fidelity?: FidelityResult | null }): void {
    this.d.db
      .prepare("UPDATE tasks SET status = 'ready', output_file = ?, cost_usd = ?, usage_json = ?, prompt = ?, fidelity_json = ?, error = NULL, finished_at = ? WHERE id = ?")
      .run(r.outputFile, r.costUsd, r.usage ? JSON.stringify(r.usage) : null, r.prompt, r.fidelity ? JSON.stringify(r.fidelity) : null, Date.now(), taskId)
  }

  setFailed(taskId: string, error: string): void {
    this.d.db.prepare("UPDATE tasks SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(error, Date.now(), taskId)
  }

  // Fails every task of a job that has not started, with a reason (for example a rejected key).
  failQueued(jobId: string, error: string): number {
    const r = this.d.db.prepare("UPDATE tasks SET status = 'failed', error = ?, finished_at = ? WHERE job_id = ? AND status = 'queued'").run(error, Date.now(), jobId)
    return Number(r.changes)
  }

  setCanceled(taskId: string): void {
    this.d.db.prepare("UPDATE tasks SET status = 'canceled', finished_at = ? WHERE id = ?").run(Date.now(), taskId)
  }

  cancelQueued(jobId: string): number {
    const r = this.d.db.prepare("UPDATE tasks SET status = 'canceled', finished_at = ? WHERE job_id = ? AND status = 'queued'").run(Date.now(), jobId)
    return Number(r.changes)
  }

  // After a crash or a closed window, images that were in progress cannot be trusted. They are marked failed so
  // nothing is silently billed again; the person decides whether to retry them.
  recoverInterrupted(): number {
    const r = this.d.db
      .prepare("UPDATE tasks SET status = 'failed', error = ?, finished_at = ? WHERE status = 'generating'")
      .run('The app was closed while this image was being made. Press Retry if you still need it.', Date.now())
    return Number(r.changes)
  }
}

export interface TaskContext {
  task: { id: string; jobId: string; fabricId: string; angle: Angle; version: number; kind: TaskView['kind']; note: string; draft: boolean; basePhotoId: string | null; detailPhotoId: string | null }
  job: { id: string; sku: string; notes: string; texture: JobView['texture']; engine: JobView['engine']; provider: string; model: string; size: string; quality: string; inputFidelity: string; outputDir: string; output: OutputSettings }
  fabric: { id: string; label: string; file: string; avg: [number, number, number] | null }
  photos: { id: string; role: 'main' | 'detail'; angle: Angle | null; file: string; name: string }[]
}
