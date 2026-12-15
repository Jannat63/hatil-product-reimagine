import type { CloudTestResult } from '../../shared/types.ts'
import { ProviderError, explainHttp, guardedFetch, sniffMime, type EditRequest, type EditResult, type ImageProvider } from './types.ts'

export interface CloudflareOptions {
  apiKey: string | null
  accountId: string
  model: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const clamp = (n: number): number => Math.min(1920, Math.max(256, Math.round(n / 8) * 8))

// Cloudflare Workers AI (FLUX.2 klein). Free daily allowance; each user brings their own account and token.
export class CloudflareProvider implements ImageProvider {
  readonly id = 'cloudflare'
  readonly label = 'Cloudflare Workers AI'
  readonly model: string
  readonly maxReferenceImages = 4
  private readonly o: CloudflareOptions
  private readonly fetchImpl: typeof fetch

  constructor(o: CloudflareOptions) {
    this.o = o
    this.model = o.model
    this.fetchImpl = o.fetchImpl ?? fetch
  }

  private base(): string {
    return (this.o.baseUrl ?? 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '')
  }

  async test(): Promise<CloudTestResult> {
    if (!this.o.apiKey || !this.o.accountId) return { ok: false, status: 'invalid', message: 'Enter your Account ID and paste your API token first.', models: [] }
    return { ok: true, status: 'limited', message: 'Saved. Cloudflare checks the token when the first picture is made.', models: [] }
  }

  async edit(req: EditRequest): Promise<EditResult> {
    if (!this.o.apiKey || !this.o.accountId) throw new ProviderError('auth', 'Add your Cloudflare Account ID and API token in Settings, then Image engine.')
    const form = new FormData()
    form.append('prompt', req.prompt)
    const m = /^(\d+)x(\d+)$/.exec(req.size)
    form.append('width', String(m ? clamp(Number(m[1])) : 1024))
    form.append('height', String(m ? clamp(Number(m[2])) : 1024))
    req.images.slice(0, 4).forEach((img, i) => form.append(`input_image_${i}`, new Blob([new Uint8Array(img.data)], { type: img.mime }), img.name))

    const url = `${this.base()}/accounts/${encodeURIComponent(this.o.accountId)}/ai/run/${this.model}`
    const res = await guardedFetch(this.fetchImpl, url, { method: 'POST', headers: { Authorization: `Bearer ${this.o.apiKey}` }, body: form }, this.label, { signal: req.signal, timeoutMs: req.timeoutMs ?? 120_000 })
    const text = await res.text()
    if (/daily free allocation|neurons/i.test(text) && !res.ok)
      throw new ProviderError('billing', 'Your free Cloudflare allowance for today is used up. It renews daily, or add a payment method in Cloudflare.', res.status)
    if (!res.ok) throw explainHttp(res.status, text, this.label)
    let b64: string | undefined
    try {
      const j = JSON.parse(text) as { result?: { image?: string }; image?: string }
      b64 = j.result?.image ?? j.image
    } catch {
      // not JSON
    }
    if (!b64) throw new ProviderError('no-image', 'Cloudflare finished but sent no picture.')
    const image = Buffer.from(b64, 'base64')
    return { image, mime: sniffMime(image), usage: null, costUsd: 0 }
  }
}
