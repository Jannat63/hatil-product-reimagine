import type { CloudTestResult } from '../../shared/types.ts'

export interface EditImage {
  name: string
  mime: string
  data: Buffer
}

export interface EditRequest {
  prompt: string
  // The first image is the one to edit. The rest are references (fabric swatch, detail photos, other angles).
  images: EditImage[]
  size: 'auto' | `${number}x${number}`
  quality: 'auto' | 'low' | 'medium' | 'high'
  inputFidelity: 'auto' | 'high' | 'low' | 'off'
  signal?: AbortSignal
  timeoutMs?: number
}

export interface EditResult {
  image: Buffer
  mime: string
  // Anything the service told us about usage or cost, kept for the usage log.
  usage: Record<string, unknown> | null
  costUsd: number | null
}

export interface ImageProvider {
  readonly id: string
  readonly label: string
  readonly model: string
  readonly maxReferenceImages: number
  test(): Promise<CloudTestResult>
  edit(req: EditRequest): Promise<EditResult>
}

export type ProviderErrorKind = 'auth' | 'billing' | 'rate' | 'moderation' | 'bad-request' | 'server' | 'network' | 'timeout' | 'no-image' | 'canceled' | 'unknown'

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind
  readonly retryable: boolean
  readonly status: number | null
  constructor(kind: ProviderErrorKind, message: string, status: number | null = null) {
    super(message)
    this.name = 'ProviderError'
    this.kind = kind
    this.status = status
    this.retryable = kind === 'rate' || kind === 'server' || kind === 'network' || kind === 'timeout'
  }
}

function pickMessage(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string; code?: string } | string; message?: string; detail?: unknown }
    if (typeof j.error === 'string') return j.error
    if (j.error?.message) return j.error.message
    if (j.message) return j.message
    if (typeof j.detail === 'string') return j.detail
  } catch {
    // not JSON
  }
  return body.slice(0, 300)
}

// Turns an HTTP failure into a message a non-technical user can act on.
export function explainHttp(status: number, body: string, who: string): ProviderError {
  const detail = pickMessage(body)
  const lower = `${body} ${detail}`.toLowerCase()
  if (status === 401) return new ProviderError('auth', `${who} rejected the key. Check that the whole key was pasted and that it is still active.`, status)
  if (status === 402 || /insufficient[_ ](quota|credits|funds)|billing|payment required|exceeded your current quota/.test(lower))
    return new ProviderError('billing', `${who} says the account has no credit or billing is not set up. Add credit or enable billing, then try again.`, status)
  if (status === 403 && /verif/.test(lower)) return new ProviderError('auth', `${who} says the organization must be verified before this model can be used. Complete verification in the provider dashboard.`, status)
  if (status === 403) return new ProviderError('auth', `${who} refused this request. The key may not be allowed to use this model.`, status)
  if (status === 429) return new ProviderError('rate', `${who} is limiting requests (rate limit or quota). The app will wait and retry; if it keeps happening, lower the number of images at once.`, status)
  if (/moderat|safety|content[_ ]policy|blocked/.test(lower)) return new ProviderError('moderation', `${who} blocked this image for safety reasons. Try again, or change the instruction text.`, status)
  if (status === 400 || status === 422) return new ProviderError('bad-request', `${who} could not use this request: ${detail || 'invalid input'}`, status)
  if (status >= 500) return new ProviderError('server', `${who} had a temporary problem (${status}). The app will retry.`, status)
  return new ProviderError('unknown', `${who} returned an error (${status}). ${detail}`.trim(), status)
}

export function sniffMime(buf: Buffer): string {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  return 'application/octet-stream'
}

// Wraps fetch so network failures, timeouts and cancellation all become ProviderError.
export async function guardedFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  who: string,
  opts: { signal?: AbortSignal; timeoutMs: number }
): Promise<Response> {
  const timeout = AbortSignal.timeout(opts.timeoutMs)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  try {
    return await fetchImpl(url, { ...init, signal })
  } catch (error) {
    if (opts.signal?.aborted) throw new ProviderError('canceled', 'Stopped.')
    if (timeout.aborted) throw new ProviderError('timeout', `${who} took too long to answer.`)
    throw new ProviderError('network', `Could not reach ${who}. Check your internet connection.`)
  }
}
