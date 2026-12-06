import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import type { EngineStatus } from '../../shared/types.ts'

export interface EngineLaunchSpec {
  exePath: string
  args: string[]
  cwd: string
  port: number
  apiKey: string
}

export interface LocalEngineOptions {
  healthTimeoutMs?: number
  pollMs?: number
  fetchImpl?: typeof fetch
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

const MAX_LOG_LINES = 600

// Starts and watches the local engine program (stable-diffusion.cpp's server) as a child process.
export class LocalEngine {
  private child: ChildProcess | null = null
  private state: EngineStatus = { state: 'stopped', baseUrl: null, message: 'The engine is not running.', pid: null, startedAt: null }
  private log: string[] = []
  private listeners = new Set<(s: EngineStatus) => void>()
  private apiKey: string | null = null
  private stopping = false
  private readonly opts: LocalEngineOptions

  constructor(opts: LocalEngineOptions = {}) {
    this.opts = opts
  }

  status(): EngineStatus {
    return { ...this.state }
  }

  logs(): string[] {
    return [...this.log]
  }

  // The key the running engine expects, for the generation code in the main process.
  currentApiKey(): string | null {
    return this.apiKey
  }

  onStatus(listener: (s: EngineStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(patch: Partial<EngineStatus>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.status())
  }

  private pushLog(chunk: string): void {
    for (const line of chunk.split(/\r?\n/)) {
      const t = line.trimEnd()
      if (t) this.log.push(t.length > 400 ? `${t.slice(0, 400)}…` : t)
    }
    if (this.log.length > MAX_LOG_LINES) this.log.splice(0, this.log.length - MAX_LOG_LINES)
  }

  private lastLines(n = 4): string {
    return this.log.slice(-n).join('\n')
  }

  async start(spec: EngineLaunchSpec): Promise<EngineStatus> {
    if (this.child) throw new Error('The engine is already running.')
    this.log = []
    this.stopping = false
    this.apiKey = spec.apiKey
    const baseUrl = `http://127.0.0.1:${spec.port}/v1`
    this.set({ state: 'starting', baseUrl, message: 'Starting the engine and loading the model. The first start can take a few minutes.', pid: null, startedAt: Date.now() })

    let exited = false
    let child: ChildProcess
    try {
      child = spawn(spec.exePath, spec.args, { cwd: spec.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      this.set({ state: 'error', message: `Could not start the engine: ${error instanceof Error ? error.message : String(error)}`, pid: null })
      return this.status()
    }
    this.child = child
    this.set({ pid: child.pid ?? null })
    child.stdout?.on('data', (d: Buffer) => this.pushLog(d.toString('utf8')))
    child.stderr?.on('data', (d: Buffer) => this.pushLog(d.toString('utf8')))
    child.on('error', (error) => {
      exited = true
      this.child = null
      this.set({ state: 'error', message: `Could not start the engine: ${error.message}`, pid: null })
    })
    child.on('exit', (code) => {
      exited = true
      this.child = null
      if (this.stopping) {
        this.set({ state: 'stopped', message: 'The engine is not running.', pid: null, baseUrl: null })
      } else {
        const tail = this.lastLines()
        this.set({
          state: 'error',
          message: `The engine stopped${code !== null ? ` (exit code ${code})` : ''}.${tail ? ` Last messages:\n${tail}` : ''}`,
          pid: null
        })
      }
    })

    const fetchImpl = this.opts.fetchImpl ?? fetch
    const deadline = Date.now() + (this.opts.healthTimeoutMs ?? 5 * 60_000)
    const poll = this.opts.pollMs ?? 800
    while (!exited && Date.now() < deadline) {
      try {
        const res = await fetchImpl(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${spec.apiKey}` }, signal: AbortSignal.timeout(3000) })
        if (res.ok) {
          this.set({ state: 'running', message: 'The engine is running.' })
          return this.status()
        }
      } catch {
        // Not up yet.
      }
      await new Promise((r) => setTimeout(r, poll))
    }
    if (!exited) {
      await this.stop()
      this.set({ state: 'error', message: `The engine did not become ready in time.${this.lastLines() ? ` Last messages:\n${this.lastLines()}` : ''}` })
    }
    return this.status()
  }

  // For a server that was started outside the app (no process to manage).
  markExternal(baseUrl: string | null, ok: boolean, message: string): EngineStatus {
    this.set({ state: ok ? 'running' : 'error', baseUrl: ok ? baseUrl : null, message, pid: null, startedAt: ok ? Date.now() : null })
    return this.status()
  }

  async stop(): Promise<EngineStatus> {
    const child = this.child
    if (!child) {
      if (this.state.state !== 'error') this.set({ state: 'stopped', message: 'The engine is not running.', pid: null, baseUrl: null })
      return this.status()
    }
    this.stopping = true
    this.set({ state: 'stopping', message: 'Stopping the engine…' })
    const done = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    if (process.platform === 'win32' && child.pid) {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined)
    } else {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3000).unref()
    }
    await Promise.race([done, new Promise((r) => setTimeout(r, 8000))])
    this.child = null
    this.apiKey = null
    this.set({ state: 'stopped', message: 'The engine is not running.', pid: null, baseUrl: null })
    return this.status()
  }
}
