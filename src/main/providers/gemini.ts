import type { CloudTestResult } from '../../shared/types.ts'
import { ProviderError, explainHttp, guardedFetch, sniffMime, type EditRequest, type EditResult, type ImageProvider } from './types.ts'

export interface GeminiOptions {
  apiKey: string | null
  model: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

function aspectOf(size: EditRequest['size']): string | null {
  if (size === 'auto') return null
  const m = /^(\d+)x(\d+)$/.exec(size)
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  const known: [number, string][] = [[1, '1:1'], [3 / 2, '3:2'], [2 / 3, '2:3'], [4 / 3, '4:3'], [3 / 4, '3:4'], [16 / 9, '16:9'], [9 / 16, '9:16']]
  const ratio = w / h
  return known.reduce((best, k) => (Math.abs(k[0] - ratio) < Math.abs(best[0] - ratio) ? k : best))[1]
}

export class GeminiProvider implements ImageProvider {
  readonly id = 'gemini'
  readonly label = 'Google Gemini'
  readonly model: string
  readonly maxReferenceImages = 10
  private readonly apiKey: string | null
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(opts: GeminiOptions) {
    this.apiKey = opts.apiKey
    this.model = opts.model.replace(/^models\//, '')
    this.baseUrl = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  private headers(): Record<string, string> {
    return { 'x-goog-api-key': this.apiKey ?? '', 'Content-Type': 'application/json', 'User-Agent': 'HATIL-Product-Reimagine' }
  }

  async test(): Promise<CloudTestResult> {
    if (!this.apiKey) return { ok: false, status: 'invalid', message: 'Paste your API key first.', models: [] }
    try {
      const res = await guardedFetch(this.fetchImpl, `${this.baseUrl}/models?pageSize=200`, { headers: this.headers() }, this.label, { timeoutMs: 20_000 })
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { ok: false, status: 'invalid', message: 'Google rejected the key. Check that the whole key was pasted and that the Gemini API is enabled for it.', models: [] }
      }
      if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
      const body = (await res.json()) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] }
      const models = (body.models ?? [])
        .filter((m) => /image/i.test(m.name ?? '') && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
        .map((m) => (m.name ?? '').replace(/^models\//, ''))
        .filter(Boolean)
        .sort()
      return {
        ok: true,
        status: 'ok',
        message: models.length > 0 ? `Connected. ${models.length} image model${models.length === 1 ? '' : 's'} available. Note: image models usually need billing enabled.` : 'Connected, but no image models were listed for this key.',
        models
      }
    } catch (error) {
      if (error instanceof ProviderError) {
        return { ok: false, status: error.kind === 'network' || error.kind === 'timeout' ? 'unreachable' : 'error', message: error.message, models: [] }
      }
      return { ok: false, status: 'error', message: error instanceof Error ? error.message : String(error), models: [] }
    }
  }

  async edit(req: EditRequest): Promise<EditResult> {
    if (!this.model) throw new ProviderError('bad-request', 'Choose a model in Settings first.')
    const parts: unknown[] = req.images.slice(0, this.maxReferenceImages).map((img) => ({
      inlineData: { mimeType: img.mime, data: img.data.toString('base64') }
    }))
    parts.push({ text: req.prompt })
    const aspect = aspectOf(req.size)
    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: { responseModalities: ['IMAGE'], ...(aspect ? { imageConfig: { aspectRatio: aspect } } : {}) }
    }
    const res = await guardedFetch(
      this.fetchImpl,
      `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`,
      { method: 'POST', headers: this.headers(), body: JSON.stringify(body) },
      this.label,
      { signal: req.signal, timeoutMs: req.timeoutMs ?? 6 * 60_000 }
    )
    if (!res.ok) throw explainHttp(res.status, await res.text().catch(() => ''), this.label)
    const j = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] }; finishReason?: string }[]
      promptFeedback?: { blockReason?: string }
      usageMetadata?: Record<string, unknown>
    }
    if (j.promptFeedback?.blockReason) throw new ProviderError('moderation', `Google blocked this request (${j.promptFeedback.blockReason}). Try again or change the instruction text.`)
    const cand = j.candidates?.[0]
    const img = cand?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
    if (!img?.data) {
      const said = cand?.content?.parts?.find((p) => p.text)?.text
      const why = cand?.finishReason && cand.finishReason !== 'STOP' ? ` (${cand.finishReason})` : ''
      throw new ProviderError('no-image', `Google did not return an image${why}.${said ? ` It said: ${said.slice(0, 200)}` : ''}`)
    }
    const buffer = Buffer.from(img.data, 'base64')
    return { image: buffer, mime: img.mimeType ?? sniffMime(buffer), usage: j.usageMetadata ?? null, costUsd: null }
  }
}
