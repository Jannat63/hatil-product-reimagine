import type { CloudTestResult } from '../../shared/types.ts'
import { ProviderError, explainHttp, guardedFetch, sniffMime, type EditRequest, type EditResult, type ImageProvider } from './types.ts'

export interface OpenAIOptions {
  baseUrl: string
  apiKey: string | null
  model: string
  // 'openai' sends OpenAI-only options; 'compatible' sends the plain, widely supported subset.
  flavor: 'openai' | 'compatible'
  label?: string
  maxReferenceImages?: number
  fetchImpl?: typeof fetch
}

// True for models that take input_fidelity (the original GPT Image models, not the mini or newest ones).
export function acceptsInputFidelity(model: string): boolean {
  return /^gpt-image-1(\.5)?$/i.test(model)
}

// Talks to any server that speaks the OpenAI image API: OpenAI itself, a gateway, or the local engine.
export class OpenAICompatible implements ImageProvider {
  readonly id: string
  readonly label: string
  readonly model: string
  readonly maxReferenceImages: number
  readonly baseUrl: string
  private readonly apiKey: string | null
  private readonly flavor: OpenAIOptions['flavor']
  private readonly fetchImpl: typeof fetch

  constructor(opts: OpenAIOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '')
    this.apiKey = opts.apiKey
    this.model = opts.model
    this.flavor = opts.flavor
    this.id = opts.flavor === 'openai' ? 'openai' : 'custom'
    this.label = opts.label ?? (opts.flavor === 'openai' ? 'OpenAI' : 'OpenAI-compatible server')
    this.maxReferenceImages = opts.maxReferenceImages ?? 16
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'User-Agent': 'HATIL-Product-Reimagine' }
    if (this.apiKey) h['Authorization'] = `Bearer ${this.apiKey}`
    return h
  }

  async listModels(timeoutMs = 20_000): Promise<string[]> {
    const res = await guardedFetch(this.fetchImpl, `${this.baseUrl}/models`, { headers: this.headers() }, this.label, { timeoutMs })
    if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
    const body = (await res.json()) as { data?: { id?: string }[] }
    return (body.data ?? []).map((m) => m.id ?? '').filter(Boolean).sort()
  }

  // Checks the key without generating (and paying for) an image.
  async test(): Promise<CloudTestResult> {
    if (!this.apiKey && this.flavor === 'openai') return { ok: false, status: 'invalid', message: 'Paste your API key first.', models: [] }
    try {
      const all = await this.listModels()
      const images = all.filter((m) => /^(gpt-image|chatgpt-image|dall-e)/i.test(m))
      const models = this.flavor === 'openai' && images.length > 0 ? images : all
      return {
        ok: true,
        status: 'ok',
        message: models.length > 0 ? `Connected. ${models.length} model${models.length === 1 ? '' : 's'} available.` : 'Connected, but the server listed no models.',
        models
      }
    } catch (error) {
      if (error instanceof ProviderError) {
        if (error.kind === 'auth' && error.status === 403)
          return { ok: true, status: 'limited', message: 'The key is accepted, but it is not allowed to list models. Type the model name yourself; generation will confirm that it works.', models: [] }
        if (error.kind === 'auth') return { ok: false, status: 'invalid', message: error.message, models: [] }
        if (error.kind === 'network' || error.kind === 'timeout') return { ok: false, status: 'unreachable', message: error.message, models: [] }
        return { ok: false, status: 'error', message: error.message, models: [] }
      }
      return { ok: false, status: 'error', message: error instanceof Error ? error.message : String(error), models: [] }
    }
  }

  async edit(req: EditRequest): Promise<EditResult> {
    if (!this.model && this.flavor === 'openai') throw new ProviderError('bad-request', 'Choose a model in Settings first.')
    const form = new FormData()
    if (this.model) form.set('model', this.model)
    form.set('prompt', req.prompt)
    for (const img of req.images.slice(0, this.maxReferenceImages)) {
      form.append('image[]', new Blob([new Uint8Array(img.data)], { type: img.mime }), img.name)
    }
    form.set('n', '1')
    form.set('output_format', 'png')
    if (req.size !== 'auto') form.set('size', req.size)
    else if (this.flavor === 'openai') form.set('size', 'auto')
    if (this.flavor === 'openai') {
      if (req.quality !== 'auto') form.set('quality', req.quality)
      const wants = req.inputFidelity === 'auto' ? 'high' : req.inputFidelity
      if (req.inputFidelity !== 'off' && acceptsInputFidelity(this.model)) form.set('input_fidelity', wants)
    }
    const res = await guardedFetch(
      this.fetchImpl,
      `${this.baseUrl}/images/edits`,
      { method: 'POST', headers: this.headers(), body: form },
      this.label,
      { signal: req.signal, timeoutMs: req.timeoutMs ?? 6 * 60_000 }
    )
    if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
    const body = (await res.json()) as { data?: { b64_json?: string; url?: string }[]; usage?: Record<string, unknown> }
    const item = body.data?.[0]
    let image: Buffer | null = null
    if (item?.b64_json) image = Buffer.from(item.b64_json, 'base64')
    else if (item?.url) {
      const dl = await guardedFetch(this.fetchImpl, item.url, {}, this.label, { signal: req.signal, timeoutMs: 120_000 })
      if (dl.ok) image = Buffer.from(await dl.arrayBuffer())
    }
    if (!image || sniffMime(image) === 'application/octet-stream') throw new ProviderError('no-image', `${this.label} did not return an image.`)
    return { image, mime: sniffMime(image), usage: body.usage ?? null, costUsd: null }
  }
}
