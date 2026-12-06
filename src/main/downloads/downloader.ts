import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export class DownloadAborted extends Error {
  constructor() {
    super('Download stopped')
    this.name = 'DownloadAborted'
  }
}

export class ChecksumError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChecksumError'
  }
}

export class HttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`HTTP ${status}`)
    this.name = 'HttpError'
    this.status = status
  }
}

export interface DownloadOptions {
  url: string
  destPath: string
  headers?: Record<string, string>
  expectedSize?: number | null
  sha256?: string | null
  signal: AbortSignal
  onProgress?: (received: number, total: number | null, speedBps: number) => void
  onPhase?: (phase: 'downloading' | 'verifying') => void
  fetchImpl?: typeof fetch
  maxAttempts?: number
  retryDelayMs?: number
}

const USER_AGENT = 'HATIL-Product-Reimagine'

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size
  } catch {
    return null
  }
}

export async function sha256OfFile(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), async function* (source) {
    for await (const chunk of source) {
      hash.update(chunk as Buffer)
      yield chunk
    }
  }, async function (sink) {
    for await (const _ of sink) void _
  }, ...(signal ? [{ signal }] : []))
  return hash.digest('hex')
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DownloadAborted())
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DownloadAborted())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryable(error: unknown): boolean {
  if (error instanceof DownloadAborted || error instanceof ChecksumError) return false
  if (error instanceof HttpError) return error.status === 408 || error.status === 429 || error.status >= 500
  return true // network errors and early stream ends
}

class RestartError extends Error {}

// Downloads a file with resume support. A partial file (name.part) is kept so a later call continues where it stopped.
export async function downloadFile(opts: DownloadOptions): Promise<{ bytes: number }> {
  const { url, destPath, signal } = opts
  const fetchImpl = opts.fetchImpl ?? fetch
  const maxAttempts = opts.maxAttempts ?? 5
  const baseDelay = opts.retryDelayMs ?? 1000
  const part = `${destPath}.part`
  await mkdir(dirname(destPath), { recursive: true })

  const existing = await sizeOf(destPath)
  if (existing !== null && (opts.expectedSize == null || existing === opts.expectedSize)) {
    if (!opts.sha256) return { bytes: existing }
    opts.onPhase?.('verifying')
    if ((await sha256OfFile(destPath, signal)) === opts.sha256.toLowerCase()) return { bytes: existing }
    await rm(destPath, { force: true })
  }

  const samples: { t: number; bytes: number }[] = []
  let lastEmit = 0
  const emit = (received: number, total: number | null, force = false): void => {
    const now = Date.now()
    samples.push({ t: now, bytes: received })
    while (samples.length > 2 && now - samples[0].t > 3000) samples.shift()
    if (!force && now - lastEmit < 250) return
    lastEmit = now
    const first = samples[0]
    const dt = (now - first.t) / 1000
    const speed = dt > 0.2 ? Math.max(0, (received - first.bytes) / dt) : 0
    opts.onProgress?.(received, total, speed)
  }

  const attemptOnce = async (): Promise<number> => {
    const have = (await sizeOf(part)) ?? 0
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, ...opts.headers }
    if (have > 0) headers['Range'] = `bytes=${have}-`
    opts.onPhase?.('downloading')
    const res = await fetchImpl(url, { headers, signal, redirect: 'follow' })
    if (res.status === 416) {
      if (opts.expectedSize != null && have === opts.expectedSize) return have
      await rm(part, { force: true })
      throw new RestartError()
    }
    if (!res.ok || !res.body) throw new HttpError(res.status)

    let start = 0
    if (res.status === 206) start = have
    else if (have > 0) await rm(part, { force: true })

    let total: number | null = opts.expectedSize ?? null
    const range = res.headers.get('content-range')
    const length = Number(res.headers.get('content-length'))
    if (range) {
      const m = /\/(\d+)$/.exec(range)
      if (m) total = Number(m[1])
    } else if (Number.isFinite(length) && length > 0) {
      total = start + length
    }

    let received = start
    const body = Readable.fromWeb(res.body as never)
    body.on('data', (chunk: Buffer) => {
      received += chunk.length
      emit(received, total)
    })
    const out = createWriteStream(part, { flags: start > 0 ? 'a' : 'w' })
    try {
      await pipeline(body, out, { signal })
    } catch (error) {
      if (signal.aborted) throw new DownloadAborted()
      throw error
    }
    const finalSize = (await sizeOf(part)) ?? 0
    emit(finalSize, total, true)
    if (total !== null && finalSize < total) throw new Error('Connection closed early')
    return finalSize
  }

  let size = 0
  for (let attempt = 1; ; attempt++) {
    try {
      size = await attemptOnce()
      break
    } catch (error) {
      if (signal.aborted) throw new DownloadAborted()
      const restart = error instanceof RestartError
      if (!restart && (!isRetryable(error) || attempt >= maxAttempts)) throw error
      if (restart && attempt >= maxAttempts) throw new Error('The server did not accept the resume request')
      await sleep(restart ? 0 : baseDelay * 2 ** (attempt - 1), signal)
    }
  }

  if (opts.expectedSize != null && size !== opts.expectedSize) {
    await rm(part, { force: true })
    throw new ChecksumError(`The downloaded size (${size}) does not match the expected size (${opts.expectedSize}).`)
  }
  if (opts.sha256) {
    opts.onPhase?.('verifying')
    const actual = await sha256OfFile(part, signal).catch((error: unknown) => {
      if (signal.aborted) throw new DownloadAborted()
      throw error
    })
    if (actual !== opts.sha256.toLowerCase()) {
      await rm(part, { force: true })
      throw new ChecksumError('The file failed its integrity check and was removed. Please download it again.')
    }
  }
  await rename(part, destPath)
  return { bytes: size }
}
