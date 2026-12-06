import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { Fabric, LibraryImportProgress, LibraryImportResult, LibraryState } from '../../shared/types.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import { averageColor, formatOf, thumbnail, toJpeg } from './images.ts'

const MAX_SOURCE_BYTES = 100 * 1024 * 1024
const ACCEPTED = new Set(['jpeg', 'png', 'webp'])
const RECENT_MAX = 24

interface Meta extends Fabric {
  originalName: string
}

// The fabric library is a plain folder: one sub-folder per fabric holding the image, a thumbnail and a small
// meta file. That keeps it shareable on a network drive without a database.
export class Library {
  private readonly getDir: () => string
  private readonly recentFile: string
  private cache: { dir: string; stamp: number; fabrics: Fabric[] } | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(getDir: () => string, recentFile: string) {
    this.getDir = getDir
    this.recentFile = recentFile
  }

  dir(): string {
    return this.getDir()
  }

  static cleanCode(raw: string): string {
    return raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60)
  }

  private folder(id: string): string {
    if (!/^[a-z0-9-]{6,64}$/.test(id)) throw new Error('Unknown fabric.')
    return join(this.dir(), id)
  }

  async list(): Promise<LibraryState> {
    const dir = this.dir()
    let writable = true
    try {
      await mkdir(dir, { recursive: true })
      const probe = join(dir, `.probe-${process.pid}`)
      await writeFile(probe, '')
      await rm(probe, { force: true })
    } catch {
      writable = false
    }
    const stamp = await stat(dir).then((s) => s.mtimeMs, () => 0)
    if (!this.cache || this.cache.dir !== dir || this.cache.stamp !== stamp) {
      const fabrics: Fabric[] = []
      let entries: import('node:fs').Dirent[] = []
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        entries = []
      }
      for (const e of entries) {
        if (!e.isDirectory()) continue
        const meta = await readJson<Meta | null>(join(dir, e.name, 'meta.json'), null)
        if (meta?.id === e.name && meta.code) fabrics.push({ id: meta.id, code: meta.code, addedAt: meta.addedAt, width: meta.width, height: meta.height, avg: meta.avg ?? null })
      }
      fabrics.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }))
      this.cache = { dir, stamp, fabrics }
    }
    const known = new Set(this.cache.fabrics.map((f) => f.id))
    const recent = (await readJson<string[]>(this.recentFile, [])).filter((id) => known.has(id))
    return { dir, fabrics: this.cache.fabrics, recent, writable }
  }

  private invalidate(): void {
    this.cache = null
  }

  async find(id: string): Promise<Fabric | undefined> {
    return (await this.list()).fabrics.find((f) => f.id === id)
  }

  // Path of one of a fabric's files, for the app's own use (never taken from the interface as a path).
  async filePath(id: string, kind: 'image' | 'thumb'): Promise<string> {
    const f = await this.find(id)
    if (!f) throw new Error('Unknown fabric.')
    return join(this.folder(id), kind === 'image' ? 'image.jpg' : 'thumb.jpg')
  }

  async import(paths: string[], opts: { replace?: boolean; onProgress?: (p: LibraryImportProgress) => void } = {}): Promise<LibraryImportResult[]> {
    // Imports run one at a time, so two imports can never write the same fabric together.
    const run = this.queue.then(() => this.importNow(paths, opts))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async importNow(paths: string[], opts: { replace?: boolean; onProgress?: (p: LibraryImportProgress) => void }): Promise<LibraryImportResult[]> {
    const dir = this.dir()
    await mkdir(dir, { recursive: true })
    const results: LibraryImportResult[] = []
    const unique = [...new Set(paths)]
    for (const [index, path] of unique.entries()) {
      const code = Library.cleanCode(basename(path, extname(path)))
      opts.onProgress?.({ done: index, total: unique.length, current: code })
      try {
        results.push(await this.importOne(path, code, opts.replace === true))
      } catch (error) {
        results.push({ path, code, status: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    }
    opts.onProgress?.({ done: unique.length, total: unique.length, current: '' })
    this.invalidate()
    return results
  }

  private async importOne(path: string, code: string, replace: boolean): Promise<LibraryImportResult> {
    if (!code) return { path, code, status: 'failed', message: 'The file name is empty.' }
    const info = await stat(path).catch(() => null)
    if (info && !info.isFile()) return { path, code, status: 'failed', message: 'That is a folder. Choose the pictures themselves.' }
    if (!info) return { path, code, status: 'failed', message: 'The file could not be found.' }
    if (info.size > MAX_SOURCE_BYTES) return { path, code, status: 'failed', message: 'The file is over 100 MB.' }
    const format = await formatOf(path).catch(() => undefined)
    if (!format || !ACCEPTED.has(format)) return { path, code, status: 'failed', message: 'Use a JPEG, PNG or WebP picture.' }

    const existing = (await this.list()).fabrics.find((f) => f.code.toLowerCase() === code.toLowerCase())
    if (existing && !replace) return { path, code, status: 'skipped', message: 'A fabric with this code already exists.' }

    const full = await toJpeg(path, 2600, 93)
    const thumb = await thumbnail(full.data, 320)
    const avg = await averageColor(full.data)
    const id = existing?.id ?? `${code.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'fabric'}-${randomBytes(3).toString('hex')}`
    const folder = this.folder(id)
    const staging = `${folder}.new`
    await rm(staging, { recursive: true, force: true })
    await mkdir(staging, { recursive: true })
    const meta: Meta = { id, code: existing?.code ?? code, addedAt: Date.now(), width: full.width, height: full.height, avg, originalName: basename(path) }
    await writeFile(join(staging, 'image.jpg'), full.data)
    await writeFile(join(staging, 'thumb.jpg'), thumb)
    await writeJson(join(staging, 'meta.json'), meta)
    if (existing) await rm(folder, { recursive: true, force: true })
    await rename(staging, folder)
    return { path, code, status: existing ? 'replaced' : 'added', message: existing ? 'Replaced the existing picture.' : 'Added.' }
  }

  async remove(id: string): Promise<void> {
    if (!(await this.find(id))) return
    await rm(this.folder(id), { recursive: true, force: true })
    this.invalidate()
  }

  async rename(id: string, rawCode: string): Promise<void> {
    const code = Library.cleanCode(rawCode)
    if (!code) throw new Error('Enter a fabric code.')
    const state = await this.list()
    const f = state.fabrics.find((x) => x.id === id)
    if (!f) throw new Error('Unknown fabric.')
    if (state.fabrics.some((x) => x.id !== id && x.code.toLowerCase() === code.toLowerCase())) throw new Error(`The code "${code}" is already used by another fabric.`)
    const metaPath = join(this.folder(id), 'meta.json')
    const meta = await readJson<Meta | null>(metaPath, null)
    if (!meta) throw new Error('Unknown fabric.')
    await writeJson(metaPath, { ...meta, code })
    this.invalidate()
  }

  // Remembers which fabrics were used last, on this computer only.
  async touch(ids: string[]): Promise<void> {
    const known = new Set((await this.list()).fabrics.map((f) => f.id))
    const old = await readJson<string[]>(this.recentFile, [])
    const next = [...new Set([...ids.filter((i) => known.has(i)), ...old])].slice(0, RECENT_MAX)
    await writeJson(this.recentFile, next)
  }

  async readImage(id: string): Promise<Buffer> {
    return readFile(await this.filePath(id, 'image'))
  }
}
