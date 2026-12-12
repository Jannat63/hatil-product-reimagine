import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { Fabric, LibraryImportProgress, LibraryImportResult, LibraryState } from '../../shared/types.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import { averageColor, formatOf, thumbnail, toJpeg } from './images.ts'

const MAX_SOURCE_BYTES = 100 * 1024 * 1024
const ACCEPTED = new Set(['jpeg', 'png', 'webp'])
const RECENT_MAX = 24

export interface SyncInfo {
  dirty: boolean // name or stock changed here and not yet sent to the team server
  imageDirty: boolean // the picture is new or changed here
  rev: number | null // server revision this fabric last matched
  imageRev: number | null
}

interface Meta extends Fabric {
  originalName: string
  sync?: SyncInfo
}

export interface ServerFabric {
  id: string
  code: string
  inStock: boolean
  stockUpdatedAt: number | null
  stockUpdatedBy: string | null
  addedAt: number
  width: number
  height: number
  avg: [number, number, number] | null
  rev: number
  imageRev: number
}

export interface SyncEntry extends Fabric {
  sync: SyncInfo
}

const REV_FILE = '.rev'

// The fabric library is a plain folder: one sub-folder per fabric holding the image, a thumbnail and a small
// meta file. That keeps it shareable on a network drive without a database.
export class Library {
  private readonly getDir: () => string
  private readonly recentFile: string
  private cache: { dir: string; stamp: string; fabrics: Fabric[] } | null = null
  private queue: Promise<unknown> = Promise.resolve()
  // Called when the person removes a fabric here, so the team server can be told later.
  onLocalRemove: ((id: string) => void) | null = null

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
    // Every change touches one small marker file, so a refresh check is a single cheap look, even on a network drive.
    const rev = await stat(join(dir, REV_FILE)).then((s) => `${s.mtimeMs}:${s.size}`, () => '0')
    const dirStamp = await stat(dir).then((s) => s.mtimeMs, () => 0)
    const stamp = `${rev}|${dirStamp}`
    // Work on a local copy: another change may clear the shared cache while this one is still reading files.
    let cache = this.cache
    if (!cache || cache.dir !== dir || cache.stamp !== stamp) {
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
        if (meta?.id === e.name && meta.code) fabrics.push({ id: meta.id, code: meta.code, addedAt: meta.addedAt, inStock: meta.inStock !== false, stockUpdatedAt: meta.stockUpdatedAt ?? null, stockUpdatedBy: meta.stockUpdatedBy ?? null, width: meta.width, height: meta.height, avg: meta.avg ?? null })
      }
      fabrics.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }))
      cache = { dir, stamp, fabrics }
      this.cache = cache
    }
    const known = new Set(cache.fabrics.map((f) => f.id))
    const recent = (await readJson<string[]>(this.recentFile, [])).filter((id) => known.has(id))
    return { version: cache.stamp, dir, fabrics: cache.fabrics, recent, writable }
  }

  private invalidate(): void {
    this.cache = null
  }

  // Tells every other computer using this folder that something changed.
  private async bump(): Promise<void> {
    this.invalidate()
    try {
      await writeJson(join(this.dir(), REV_FILE), { at: Date.now(), n: randomBytes(6).toString('hex') })
    } catch {
      // a read-only folder cannot be changed anyway
    }
    this.invalidate()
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
    await this.bump()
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
    const prev = existing ? await readJson<Meta | null>(join(folder, 'meta.json'), null) : null
    const meta: Meta = { sync: { dirty: true, imageDirty: true, rev: prev?.sync?.rev ?? null, imageRev: prev?.sync?.imageRev ?? null }, id, code: existing?.code ?? code, addedAt: existing?.addedAt ?? Date.now(), inStock: existing?.inStock ?? true, stockUpdatedAt: existing?.stockUpdatedAt ?? null, stockUpdatedBy: existing?.stockUpdatedBy ?? null, width: full.width, height: full.height, avg, originalName: basename(path) }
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
    await this.bump()
    this.onLocalRemove?.(id)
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
    await writeJson(metaPath, { ...meta, code, sync: { ...(meta.sync ?? { imageDirty: true, rev: null, imageRev: null }), dirty: true } })
    await this.bump()
  }

  // Marks fabrics in or out of stock. Each fabric has its own file, so two people changing different fabrics never clash.
  async setStock(ids: string[], inStock: boolean, by: string): Promise<void> {
    const known = new Set((await this.list()).fabrics.map((f) => f.id))
    const now = Date.now()
    for (const id of ids) {
      if (!known.has(id)) continue
      const metaPath = join(this.folder(id), 'meta.json')
      const meta = await readJson<Meta | null>(metaPath, null)
      if (!meta) continue
      await writeJson(metaPath, { ...meta, inStock, stockUpdatedAt: now, stockUpdatedBy: by, sync: { ...(meta.sync ?? { imageDirty: true, rev: null, imageRev: null }), dirty: true } })
    }
    await this.bump()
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

  // ───────── team sync support ─────────

  async syncEntries(): Promise<SyncEntry[]> {
    const out: SyncEntry[] = []
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await readdir(this.dir(), { withFileTypes: true })
    } catch {
      return out
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const m = await readJson<Meta | null>(join(this.dir(), e.name, 'meta.json'), null)
      if (!m || m.id !== e.name || !m.code) continue
      out.push({
        id: m.id, code: m.code, addedAt: m.addedAt, inStock: m.inStock !== false, stockUpdatedAt: m.stockUpdatedAt ?? null, stockUpdatedBy: m.stockUpdatedBy ?? null,
        width: m.width, height: m.height, avg: m.avg ?? null,
        // a fabric that was never sent to a server is new, so it must be uploaded
        sync: m.sync ?? { dirty: true, imageDirty: true, rev: null, imageRev: null }
      })
    }
    return out
  }

  async filesForUpload(id: string): Promise<{ image: Buffer; thumb: Buffer }> {
    return { image: await readFile(join(this.folder(id), 'image.jpg')), thumb: await readFile(join(this.folder(id), 'thumb.jpg')) }
  }

  // Stores what the team server says about a fabric, without counting it as a local edit.
  async applyRemote(m: ServerFabric, files?: { image: Buffer; thumb: Buffer }): Promise<void> {
    const folder = this.folder(m.id)
    const existing = await readJson<Meta | null>(join(folder, 'meta.json'), null)
    if (files) {
      const staging = `${folder}.new`
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      await writeFile(join(staging, 'image.jpg'), files.image)
      await writeFile(join(staging, 'thumb.jpg'), files.thumb)
      await writeJson(join(staging, 'meta.json'), { ...this.fromServer(m, existing), sync: { dirty: false, imageDirty: false, rev: m.rev, imageRev: m.imageRev } })
      if (existing) await rm(folder, { recursive: true, force: true })
      await rename(staging, folder)
    } else if (existing) {
      await writeJson(join(folder, 'meta.json'), { ...this.fromServer(m, existing), sync: { dirty: false, imageDirty: existing.sync?.imageDirty ?? false, rev: m.rev, imageRev: existing.sync?.imageRev ?? m.imageRev } })
    }
    await this.bump()
  }

  private fromServer(m: ServerFabric, old: Meta | null): Meta {
    return { id: m.id, code: m.code, addedAt: m.addedAt, inStock: m.inStock, stockUpdatedAt: m.stockUpdatedAt, stockUpdatedBy: m.stockUpdatedBy, width: m.width, height: m.height, avg: m.avg, originalName: old?.originalName ?? 'team library' }
  }

  async markSynced(m: ServerFabric): Promise<void> {
    const p = join(this.folder(m.id), 'meta.json')
    const meta = await readJson<Meta | null>(p, null)
    if (!meta) return
    await writeJson(p, { ...meta, code: m.code, sync: { dirty: false, imageDirty: false, rev: m.rev, imageRev: m.imageRev } })
    await this.bump()
  }

  // Removes a fabric because the team server (or a duplicate check) said so; not reported back as a local removal.
  async removeQuietly(id: string): Promise<void> {
    await rm(this.folder(id), { recursive: true, force: true })
    await this.bump()
  }
}
