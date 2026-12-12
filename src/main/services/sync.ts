import { userInfo } from 'node:os'
import type { Settings, SyncStatus } from '../../shared/types.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import type { Library, ServerFabric } from './library.ts'

interface SyncState {
  dir: string
  lastRev: number
  pendingDeletes: string[]
}

export interface SyncDeps {
  library: Library
  getSettings(): Settings
  getToken(): Promise<string | null>
  stateFile: string
  onStatus(s: SyncStatus): void
  fetchImpl?: typeof fetch
  pollMs?: number
}

class HttpFail extends Error {
  readonly status: number
  readonly body: { error?: string; existingId?: string } | null
  constructor(status: number, body: { error?: string; existingId?: string } | null) {
    super(`HTTP ${status}`)
    this.status = status
    this.body = body
  }
}

export async function testServer(url: string, token: string | undefined, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; message: string }> {
  const base = url.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) return { ok: false, message: 'The address must start with http:// or https://' }
  try {
    const health = await fetchImpl(`${base}/api/v1/health`, { signal: AbortSignal.timeout(10_000) })
    if (!health.ok) return { ok: false, message: 'That address answered, but it is not a Reweave team server.' }
    const j = (await health.json().catch(() => null)) as { name?: string } | null
    if (j?.name !== 'reweave-team-server') return { ok: false, message: 'That address answered, but it is not a Reweave team server.' }
    if (!token) return { ok: true, message: 'The server is reachable. Enter the team token to finish.' }
    const auth = await fetchImpl(`${base}/api/v1/changes?since=999999999`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
    if (auth.status === 401) return { ok: false, message: 'The server is reachable, but it did not accept the team token.' }
    if (!auth.ok) return { ok: false, message: `The server returned an error (${auth.status}).` }
    return { ok: true, message: 'Connected. The team token was accepted.' }
  } catch {
    return { ok: false, message: 'Could not reach the server. Check the address and your internet connection.' }
  }
}

// Keeps this computer's fabric library in step with a team server: sends local changes, then fetches everyone else's.
// The server decides the order of changes, so two people editing at once always end with the same result.
export class SyncService {
  private readonly d: SyncDeps
  private status: SyncStatus = { state: 'off', message: 'Not shared with a team.', lastSyncAt: null, pendingChanges: 0 }
  private running = false
  private current: Promise<unknown> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private poll: ReturnType<typeof setInterval> | null = null
  private stream: AbortController | null = null
  private active = false
  private state: SyncState | null = null

  constructor(deps: SyncDeps) {
    this.d = deps
    this.d.library.onLocalRemove = (id) => void this.noteDelete(id)
  }

  getStatus(): SyncStatus {
    return { ...this.status }
  }

  private set(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch }
    this.d.onStatus(this.getStatus())
  }

  private f(): typeof fetch {
    return this.d.fetchImpl ?? fetch
  }

  private async loadState(): Promise<SyncState> {
    const dir = this.d.library.dir()
    if (!this.state) this.state = await readJson<SyncState>(this.d.stateFile, { dir, lastRev: 0, pendingDeletes: [] })
    // A different library folder starts from scratch.
    if (this.state.dir !== dir) this.state = { dir, lastRev: 0, pendingDeletes: [] }
    return this.state
  }

  private async saveState(): Promise<void> {
    if (this.state) await writeJson(this.d.stateFile, this.state)
  }

  async noteDelete(id: string): Promise<void> {
    if (this.d.getSettings().team.mode !== 'server') return
    const st = await this.loadState()
    if (!st.pendingDeletes.includes(id)) st.pendingDeletes.push(id)
    await this.saveState()
    this.schedule(300)
  }

  // Starts or stops syncing to match the current settings.
  async configure(): Promise<void> {
    const t = this.d.getSettings().team
    const token = await this.d.getToken()
    const want = t.mode === 'server' && t.serverUrl.length > 0 && Boolean(token)
    if (!want) {
      this.stop()
      this.set({ state: 'off', message: t.mode === 'server' ? 'Enter the server address and team token to start sharing.' : 'Not shared with a team.' })
      return
    }
    if (this.active) this.stop()
    this.active = true
    this.set({ state: 'syncing', message: 'Connecting…' })
    this.poll = setInterval(() => this.schedule(0), this.d.pollMs ?? 60_000)
    this.poll.unref?.()
    void this.listen()
    this.schedule(0)
  }

  // Stops syncing. The returned promise resolves once any cycle that was running has ended.
  stop(): Promise<void> {
    this.active = false
    this.stream?.abort()
    this.stream = null
    if (this.timer) clearTimeout(this.timer)
    if (this.poll) clearInterval(this.poll)
    this.timer = null
    this.poll = null
    return (this.current ?? Promise.resolve()).then(() => undefined, () => undefined)
  }

  schedule(ms: number): void {
    if (!this.active) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.syncNow()
    }, ms)
    this.timer.unref?.()
  }

  // Waits for live "something changed" messages from the server and syncs as soon as one arrives.
  private async listen(): Promise<void> {
    let delay = 1000
    while (this.active) {
      const ac = new AbortController()
      this.stream = ac
      try {
        const t = this.d.getSettings().team
        const token = await this.d.getToken()
        const res = await this.f()(`${t.serverUrl}/api/v1/events`, { headers: { Authorization: `Bearer ${token ?? ''}` }, signal: ac.signal })
        if (res.ok && res.body) {
          delay = 1000
          const reader = res.body.getReader()
          const dec = new TextDecoder()
          let first = true
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            if (dec.decode(value).includes('event: rev')) {
              if (first) first = false
              this.schedule(200)
            }
          }
        }
      } catch {
        // offline or stopped: try again below
      }
      if (!this.active) return
      await new Promise((r) => setTimeout(r, delay))
      delay = Math.min(delay * 2, 30_000)
    }
  }

  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any; res: Response }> {
    const t = this.d.getSettings().team
    const token = await this.d.getToken()
    const res = await this.f()(`${t.serverUrl}/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${token ?? ''}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000)
    })
    const text = res.headers.get('content-type')?.includes('json') ? await res.text() : ''
    return { status: res.status, json: text ? JSON.parse(text) : null, res }
  }

  async syncNow(): Promise<SyncStatus> {
    if (!this.active) return this.getStatus()
    if (this.running) {
      this.again = true
      return this.getStatus()
    }
    this.running = true
    this.set({ state: 'syncing', message: 'Syncing…' })
    let finish!: () => void
    this.current = new Promise<void>((resolve) => (finish = resolve))
    try {
      do {
        this.again = false
        await this.cycle()
      } while (this.again && this.active)
      if (this.active) this.set({ state: 'idle', message: 'Everything is up to date.', lastSyncAt: Date.now(), pendingChanges: 0 })
    } catch (error) {
      if (error instanceof HttpFail && error.status === 401) this.set({ state: 'error', message: 'The team token was rejected. Check it under Settings, then Team sharing.' })
      else if (error instanceof HttpFail) this.set({ state: 'error', message: `The team server returned an error (${error.status}). Changes are kept here and will be sent later.` })
      else this.set({ state: 'offline', message: 'Cannot reach the team server. Your changes are kept here and will be sent when it is back.' })
    } finally {
      this.running = false
      this.current = null
      finish()
    }
    return this.getStatus()
  }

  private async cycle(): Promise<void> {
    const st = await this.loadState()
    const lib = this.d.library
    const me = this.d.getSettings().team.displayName || userInfo().username

    // 1. send local changes
    for (const e of await lib.syncEntries()) {
      if (!this.active) return
      if (!e.sync.dirty && !e.sync.imageDirty) continue
      const upload = async (): Promise<{ status: number; json: any; res: Response }> => {
        const files = await lib.filesForUpload(e.id)
        return this.call('PUT', `/fabrics/${e.id}`, {
          code: e.code, inStock: e.inStock, stockUpdatedAt: e.stockUpdatedAt, stockUpdatedBy: e.stockUpdatedBy, addedAt: e.addedAt, width: e.width, height: e.height, avg: e.avg,
          image: files.image.toString('base64'), thumb: files.thumb.toString('base64'), updatedBy: me
        })
      }
      let r = e.sync.imageDirty || e.sync.rev === null ? await upload() : await this.call('PATCH', `/fabrics/${e.id}`, { code: e.code, inStock: e.inStock, by: me })
      // The server lost it (someone removed it there): send it again as a new fabric.
      if (r.status === 404) r = await upload()
      if (r.status === 409) {
        // Someone already has a fabric with this code: the server's version is kept and ours is dropped.
        await lib.removeQuietly(e.id)
        continue
      }
      if (r.status >= 400) throw new HttpFail(r.status, r.json)
      await lib.markSynced(r.json as ServerFabric)
    }
    for (const id of [...st.pendingDeletes]) {
      if (!this.active) return
      const r = await this.call('DELETE', `/fabrics/${id}`)
      if (r.status >= 400 && r.status !== 404) throw new HttpFail(r.status, r.json)
      st.pendingDeletes = st.pendingDeletes.filter((x) => x !== id)
      await this.saveState()
    }

    // 2. fetch what others changed
    const ch = await this.call('GET', `/changes?since=${st.lastRev}`)
    if (ch.status >= 400) throw new HttpFail(ch.status, ch.json)
    const local = new Map((await lib.syncEntries()).map((e) => [e.id, e]))
    const remote = ch.json.fabrics as ServerFabric[]
    if (ch.json.reset) {
      const keep = new Set(remote.map((f) => f.id))
      for (const [id, e] of local) if (!keep.has(id) && !e.sync.dirty && !e.sync.imageDirty) await lib.removeQuietly(id)
    }
    for (const m of remote) {
      if (!this.active) return
      const mine = local.get(m.id)
      if (mine && (mine.sync.dirty || mine.sync.imageDirty)) continue
      if (!mine || mine.sync.imageRev !== m.imageRev) {
        const [img, thumb] = await Promise.all([this.blob(m.id, 'image'), this.blob(m.id, 'thumb')])
        await lib.applyRemote(m, { image: img, thumb })
      } else {
        await lib.applyRemote(m)
      }
    }
    for (const id of ch.json.deleted as string[]) await lib.removeQuietly(id)
    st.lastRev = ch.json.rev
    await this.saveState()
  }

  private async blob(id: string, kind: 'image' | 'thumb'): Promise<Buffer> {
    const t = this.d.getSettings().team
    const token = await this.d.getToken()
    const res = await this.f()(`${t.serverUrl}/api/v1/fabrics/${id}/${kind}`, { headers: { Authorization: `Bearer ${token ?? ''}` }, signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new HttpFail(res.status, null)
    return Buffer.from(await res.arrayBuffer())
  }
}
