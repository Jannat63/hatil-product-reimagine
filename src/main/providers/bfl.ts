import type { CloudTestResult } from '../../shared/types.ts'
import { ProviderError, explainHttp, guardedFetch, sniffMime, type EditRequest, type EditResult, type ImageProvider } from './types.ts'

export interface BflOptions {
  apiKey: string | null
  model: string
  baseUrl?: string
  fetchImpl?: typeof fetch
  pollMs?: number
}

function sizeOf(size: EditRequest['size']): { width: number; height: number } | null {
  const m = /^(\d+)x(\d+)$/.exec(size)
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null
}

export class BflProvider implements ImageProvider {
  readonly id = 'bfl'
  readonly label = 'Black Forest Labs'
  readonly model: string
  readonly maxReferenceImages: number
  private readonly apiKey: string | null
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly pollMs: number

  constructor(opts: BflOptions) {
    this.apiKey = opts.apiKey
    this.model = opts.model
    this.baseUrl = (opts.baseUrl ?? 'https://api.bfl.ai').replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.pollMs = opts.pollMs ?? 1000
    this.maxReferenceImages = /klein/i.test(opts.model) ? 4 : /flux-3/i.test(opts.model) ? 10 : 8
  }

  private headers(): Record<string, string> {
    return { 'x-key': this.apiKey ?? '', 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'HATIL-Product-Reimagine' }
  }

  async test(): Promise<CloudTestResult> {
    if (!this.apiKey) return { ok: false, status: 'invalid', message: 'Paste your API key first.', models: [] }
    try {
      const res = await guardedFetch(this.fetchImpl, `${this.baseUrl}/v1/credits`, { headers: this.headers() }, this.label, { timeoutMs: 20_000 })
      if (res.status === 401 || res.status === 403) return { ok: false, status: 'invalid', message: 'Black Forest Labs rejected the key. Check that the whole key was pasted.', models: [] }
      if (res.status === 404 || res.status === 405)
        return { ok: true, status: 'limited', message: 'The key could not be checked without generating an image. Generation will confirm that it works.', models: [] }
      if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
      const j = (await res.json().catch(() => ({}))) as { credits?: number }
      const credits = typeof j.credits === 'number' ? ` Credits left: ${j.credits}.` : ''
      return { ok: true, status: 'ok', message: `Connected.${credits}`, models: [] }
    } catch (error) {
      if (error instanceof ProviderError) {
        return { ok: false, status: error.kind === 'network' || error.kind === 'timeout' ? 'unreachable' : 'error', message: error.message, models: [] }
      }
      return { ok: false, status: 'error', message: error instanceof Error ? error.message : String(error), models: [] }
    }
  }

  async edit(req: EditRequest): Promise<EditResult> {
    if (!this.model) throw new ProviderError('bad-request', 'Choose a model in Settings first.')
    const images = req.images.slice(0, this.maxReferenceImages).map((i) => i.data.toString('base64'))
    const body: Record<string, unknown> = { prompt: req.prompt, output_format: 'png' }
    if (/flux-3/i.test(this.model)) {
      body['images'] = images
    } else {
      images.forEach((data, i) => {
        body[i === 0 ? 'input_image' : `input_image_${i + 1}`] = data
      })
      const dim = sizeOf(req.size)
      if (dim) {
        body['width'] = dim.width
        body['height'] = dim.height
      }
    }
    const opts = { signal: req.signal, timeoutMs: req.timeoutMs ?? 6 * 60_000 }
    const start = Date.now()
    const submit = await guardedFetch(this.fetchImpl, `${this.baseUrl}/v1/${encodeURIComponent(this.model)}`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) }, this.label, opts)
    if (!submit.ok) throw explainHttp(submit.status, await submit.text().catch(() => ''), this.label)
    const job = (await submit.json()) as { id?: string; polling_url?: string; cost?: number | null }
    const pollUrl = job.polling_url ?? (job.id ? `${this.baseUrl}/v1/get_result?id=${encodeURIComponent(job.id)}` : null)
    if (!pollUrl) throw new ProviderError('unknown', `${this.label} did not accept the request.`)

    for (;;) {
      if (req.signal?.aborted) throw new ProviderError('canceled', 'Stopped.')
      if (Date.now() - start > (req.timeoutMs ?? 6 * 60_000)) throw new ProviderError('timeout', `${this.label} took too long to answer.`)
      await new Promise((r) => setTimeout(r, this.pollMs))
      const res = await guardedFetch(this.fetchImpl, pollUrl, { headers: this.headers() }, this.label, opts)
      if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
      const j = (await res.json()) as { status?: string; result?: { sample?: string } }
      if (j.status === 'Ready' && j.result?.sample) {
        const dl = await guardedFetch(this.fetchImpl, j.result.sample, {}, this.label, { signal: req.signal, timeoutMs: 120_000 })
        if (!dl.ok) throw new ProviderError('network', `Could not download the finished image from ${this.label}.`)
        const image = Buffer.from(await dl.arrayBuffer())
        return { image, mime: sniffMime(image), usage: null, costUsd: typeof job.cost === 'number' ? job.cost / 100 : null }
      }
      if (j.status && /moderat/i.test(j.status)) throw new ProviderError('moderation', `${this.label} blocked this image for safety reasons. Try again or change the instruction text.`)
      if (j.status === 'Error' || j.status === 'Failed' || j.status === 'Task not found') throw new ProviderError('server', `${this.label} could not finish this image (${j.status}).`)
    }
  }
}
