import { rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { DownloadItem, DownloadKind, DownloadState } from '../../shared/types.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import { ChecksumError, DownloadAborted, HttpError, downloadFile } from './downloader.ts'

export interface EnqueueSpec {
  kind: DownloadKind
  groupId: string
  label: string
  fileName: string
  url: string
  destPath: string
  sha256: string | null
  totalBytes: number | null
}

export interface ManagerOptions {
  stateFile: string
  concurrency?: number
  // Adds request headers (for example a Hugging Face token) just before a request. Never persisted.
  headersFor?: (item: DownloadItem) => Promise<Record<string, string>>
  // Runs after the file is complete and verified, before the item counts as completed (for example to unzip it).
  afterDownload?: (item: DownloadItem, patch: (p: Partial<DownloadItem>) => void) => Promise<void>
  fetchImpl?: typeof fetch
  retryDelayMs?: number
}

const ACTIVE: DownloadState[] = ['queued', 'downloading', 'verifying', 'extracting']

export function friendlyError(error: unknown): string {
  if (error instanceof ChecksumError) return error.message
  if (error instanceof HttpError) {
    if (error.status === 401 || error.status === 403)
      return 'The source refused access. For Hugging Face models, add an access token in Settings and accept the model license on its page.'
    if (error.status === 404) return 'The file was not found at the source. It may have been moved or renamed.'
    if (error.status === 429) return 'The source asked us to slow down. Try again in a few minutes.'
    return `The source returned an error (${error.status}).`
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOSPC') return 'Not enough free disk space.'
  if (code === 'EACCES' || code === 'EPERM') return 'The app is not allowed to write to that folder.'
  const cause = (error as { cause?: { code?: string } } | undefined)?.cause?.code
  if (['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code ?? cause ?? ''))
    return 'Network problem. Check your internet connection, then press Resume.'
  const message = error instanceof Error ? error.message : String(error)
  return message || 'The download failed.'
}

export class DownloadManager {
  private items = new Map<string, DownloadItem>()
  private controllers = new Map<string, AbortController>()
  private stopReason = new Map<string, 'pause' | 'cancel'>()
  private readonly opts: ManagerOptions
  private listeners = new Set<(items: DownloadItem[]) => void>()
  private completedListeners = new Set<(item: DownloadItem) => void>()
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  private idleWaiters: (() => void)[] = []
  private concurrency: number

  constructor(opts: ManagerOptions) {
    this.opts = opts
    this.concurrency = opts.concurrency ?? 1
  }

  // Restores unfinished downloads from the last run as paused. Nothing restarts without the user.
  async init(): Promise<void> {
    const saved = await readJson<DownloadItem[]>(this.opts.stateFile, [])
    for (const item of saved) {
      if (item.state === 'completed' || item.state === 'canceled') continue
      this.items.set(item.id, { ...item, state: item.state === 'failed' ? 'failed' : 'paused', speedBps: 0, etaSec: null })
    }
  }

  list(): DownloadItem[] {
    return [...this.items.values()].map((i) => ({ ...i })).sort((a, b) => a.updatedAt - b.updatedAt)
  }

  get(id: string): DownloadItem | undefined {
    const item = this.items.get(id)
    return item ? { ...item } : undefined
  }

  onChange(listener: (items: DownloadItem[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onCompleted(listener: (item: DownloadItem) => void): () => void {
    this.completedListeners.add(listener)
    return () => this.completedListeners.delete(listener)
  }

  setConcurrency(n: number): void {
    this.concurrency = Math.max(1, Math.min(4, n))
    this.pump()
  }

  enqueue(spec: EnqueueSpec): DownloadItem {
    for (const existing of this.items.values()) {
      if (existing.destPath === spec.destPath && ACTIVE.concat(['paused']).includes(existing.state)) {
        if (existing.state === 'paused') this.resume(existing.id)
        return { ...existing }
      }
    }
    const item: DownloadItem = {
      id: randomUUID(),
      ...spec,
      receivedBytes: 0,
      speedBps: 0,
      etaSec: null,
      state: 'queued',
      error: null,
      attempt: 0,
      updatedAt: Date.now()
    }
    this.items.set(item.id, item)
    this.changed(true)
    this.pump()
    return { ...item }
  }

  pause(id: string): void {
    const item = this.items.get(id)
    if (!item) return
    if (item.state === 'downloading' || item.state === 'verifying') {
      this.stopReason.set(id, 'pause')
      this.controllers.get(id)?.abort()
    } else if (item.state === 'queued') {
      this.patch(id, { state: 'paused' })
    }
  }

  resume(id: string): void {
    const item = this.items.get(id)
    if (!item || (item.state !== 'paused' && item.state !== 'failed' && item.state !== 'canceled')) return
    this.patch(id, { state: 'queued', error: null })
    this.pump()
  }

  retry(id: string): void {
    this.resume(id)
  }

  async cancel(id: string): Promise<void> {
    const item = this.items.get(id)
    if (!item) return
    if (this.controllers.has(id)) {
      this.stopReason.set(id, 'cancel')
      this.controllers.get(id)?.abort()
      return
    }
    await this.discard(item)
  }

  async remove(id: string): Promise<void> {
    const item = this.items.get(id)
    if (!item) return
    if (ACTIVE.includes(item.state) || item.state === 'paused') return this.cancel(id)
    this.items.delete(id)
    this.changed(true)
  }

  groupAction(groupId: string, action: 'pause' | 'resume' | 'cancel'): void {
    for (const item of [...this.items.values()].filter((i) => i.groupId === groupId)) {
      if (action === 'pause') this.pause(item.id)
      else if (action === 'resume') this.resume(item.id)
      else void this.cancel(item.id)
    }
  }

  // Resolves when nothing is queued or running. Used by tests and by shutdown.
  idle(): Promise<void> {
    if (!this.busy()) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  async shutdown(): Promise<void> {
    for (const [id, c] of this.controllers) {
      this.stopReason.set(id, 'pause')
      c.abort()
    }
    await this.idle()
    await this.persist()
  }

  private busy(): boolean {
    return [...this.items.values()].some((i) => i.state === 'queued' || i.state === 'downloading' || i.state === 'verifying' || i.state === 'extracting')
  }

  private async discard(item: DownloadItem): Promise<void> {
    await rm(`${item.destPath}.part`, { force: true }).catch(() => undefined)
    this.items.delete(item.id)
    this.changed(true)
  }

  private patch(id: string, p: Partial<DownloadItem>): void {
    const item = this.items.get(id)
    if (!item) return
    Object.assign(item, p, { updatedAt: Date.now() })
    this.changed(p.state !== undefined)
  }

  private changed(immediate: boolean): void {
    if (immediate) {
      if (this.emitTimer) clearTimeout(this.emitTimer)
      this.emitTimer = null
      this.flush()
      void this.persist()
      this.checkIdle()
      return
    }
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.flush()
    }, 200)
  }

  private flush(): void {
    const snapshot = this.list()
    for (const l of this.listeners) l(snapshot)
  }

  private checkIdle(): void {
    if (this.busy()) return
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const w of waiters) w()
  }

  private async persist(): Promise<void> {
    const keep = [...this.items.values()].filter((i) => i.state !== 'completed')
    await writeJson(this.opts.stateFile, keep).catch(() => undefined)
  }

  private pump(): void {
    const running = [...this.items.values()].filter((i) => i.state === 'downloading' || i.state === 'verifying' || i.state === 'extracting').length
    let slots = this.concurrency - running
    for (const item of [...this.items.values()]) {
      if (slots <= 0) break
      if (item.state === 'queued' && !this.controllers.has(item.id)) {
        slots--
        void this.run(item.id)
      }
    }
  }

  private async run(id: string): Promise<void> {
    const item = this.items.get(id)
    if (!item) return
    const controller = new AbortController()
    this.controllers.set(id, controller)
    this.patch(id, { state: 'downloading', error: null, attempt: item.attempt + 1, speedBps: 0, etaSec: null })
    try {
      const headers = this.opts.headersFor ? await this.opts.headersFor(item) : {}
      await downloadFile({
        url: item.url,
        destPath: item.destPath,
        headers,
        expectedSize: item.totalBytes,
        sha256: item.sha256,
        signal: controller.signal,
        fetchImpl: this.opts.fetchImpl,
        retryDelayMs: this.opts.retryDelayMs,
        onPhase: (phase) => this.patch(id, { state: phase }),
        onProgress: (received, total, speed) => {
          const t = total ?? this.items.get(id)?.totalBytes ?? null
          this.patch(id, {
            receivedBytes: received,
            totalBytes: t,
            speedBps: speed,
            etaSec: t !== null && speed > 0 ? Math.max(0, Math.round((t - received) / speed)) : null
          })
        }
      })
      const done = this.items.get(id)
      if (done) {
        this.patch(id, { receivedBytes: done.totalBytes ?? done.receivedBytes, speedBps: 0, etaSec: null })
        if (this.opts.afterDownload) {
          await this.opts.afterDownload({ ...done }, (p) => this.patch(id, p))
        }
        this.patch(id, { state: 'completed' })
        const finished = this.items.get(id)
        if (finished) for (const l of this.completedListeners) l({ ...finished })
      }
    } catch (error) {
      const reason = this.stopReason.get(id)
      const current = this.items.get(id)
      if (current && (reason === 'cancel')) {
        await this.discard(current)
      } else if (current && (reason === 'pause' || error instanceof DownloadAborted)) {
        this.patch(id, { state: 'paused', speedBps: 0, etaSec: null })
      } else if (current) {
        this.patch(id, { state: 'failed', error: friendlyError(error), speedBps: 0, etaSec: null })
      }
    } finally {
      this.stopReason.delete(id)
      this.controllers.delete(id)
      this.pump()
      this.checkIdle()
    }
  }
}
