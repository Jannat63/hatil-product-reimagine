import type { CloudTestResult } from '../../shared/types.ts'
import { ProviderError, type EditRequest, type EditResult, type ImageProvider } from './types.ts'

export interface LocalJobOptions {
  baseUrl: string // the engine's /v1 address
  apiKey: string | null
  maxReferenceImages: number
  fallback: ImageProvider // used for the connection test only
  fetchImpl?: typeof fetch
  pollMs?: number
  maxWaitMs?: number
}

// Talks to the local engine's job interface. Every request is short and the result is polled,
// so a slow PC never runs into the 5-minute network limit, and Cancel really stops the engine.
export class LocalJobProvider implements ImageProvider {
  readonly id = 'local'
  readonly label = 'Local engine'
  readonly model = ''
  private readonly o: LocalJobOptions
  constructor(o: LocalJobOptions) {
    this.o = o
  }
  get maxReferenceImages(): number {
    return this.o.maxReferenceImages
  }
  test(): Promise<CloudTestResult> {
    return this.o.fallback.test()
  }

  private url(path: string): string {
    return new URL(path, this.o.baseUrl).toString()
  }
  private async call(path: string, init: RequestInit = {}): Promise<Record<string, any>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.o.apiKey) headers['Authorization'] = `Bearer ${this.o.apiKey}`
    let res: Response
    try {
      res = await (this.o.fetchImpl ?? fetch)(this.url(path), { ...init, headers })
    } catch {
      throw new ProviderError('network', 'The local engine stopped answering. It may have run out of memory. Close other programs and try again.')
    }
    const text = await res.text()
    if (!res.ok) throw new ProviderError(res.status >= 500 ? 'server' : 'bad-request', `The local engine refused the request (${res.status}). ${text.slice(0, 200)}`, res.status)
    try {
      return JSON.parse(text) as Record<string, any>
    } catch {
      throw new ProviderError('unknown', 'The local engine sent an answer the app could not read.')
    }
  }

  async edit(req: EditRequest): Promise<EditResult> {
    const body: Record<string, unknown> = {
      prompt: req.prompt,
      output_format: 'png',
      ref_images: req.images.map((i) => i.data.toString('base64'))
    }
    const m = /^(\d+)x(\d+)$/.exec(req.size)
    if (m) {
      body.width = Number(m[1])
      body.height = Number(m[2])
    }
    const job = await this.call('/sdcpp/v1/img_gen', { method: 'POST', body: JSON.stringify(body), signal: req.signal })
    const id = String(job.id ?? '')
    if (!id) throw new ProviderError('unknown', 'The local engine did not accept the job.')

    const cancel = (): void => void this.call(`/sdcpp/v1/jobs/${id}/cancel`, { method: 'POST', body: '{}' }).catch(() => undefined)
    req.signal?.addEventListener('abort', cancel, { once: true })
    const started = Date.now()
    const limit = req.timeoutMs ?? this.o.maxWaitMs ?? 30 * 60_000
    try {
      for (;;) {
        if (req.signal?.aborted) throw new ProviderError('canceled', 'Canceled.')
        if (Date.now() - started > limit) {
          cancel()
          throw new ProviderError('timeout', 'This PC is too slow for the local engine. Use a cloud engine instead.')
        }
        await new Promise((r) => setTimeout(r, this.o.pollMs ?? 2000))
        const j = await this.call(`/sdcpp/v1/jobs/${id}`)
        if (j.status === 'completed') {
          const b64 = j.result?.images?.[0]?.b64_json
          if (!b64) throw new ProviderError('no-image', 'The local engine finished but returned no picture.')
          return { image: Buffer.from(b64, 'base64'), mime: 'image/png', usage: null, costUsd: 0 }
        }
        if (j.status === 'failed') throw new ProviderError('server', `The local engine could not make the picture. ${JSON.stringify(j.error ?? '').slice(0, 200)}`)
        if (j.status === 'cancelled') throw new ProviderError('canceled', 'Canceled.')
      }
    } finally {
      req.signal?.removeEventListener('abort', cancel)
    }
  }
}
