import { CloudflareProvider } from './cloudflare.ts'
import { LocalJobProvider } from './localJobs.ts'
import type { Settings } from '../../shared/types.ts'
import { providerInfo } from '../../shared/providers.ts'
import { BflProvider } from './bfl.ts'
import { GeminiProvider } from './gemini.ts'
import { OpenAICompatible } from './openai.ts'
import { ProviderError, type ImageProvider } from './types.ts'

export const OPENAI_BASE_URL = 'https://api.openai.com/v1'

// Builds the provider chosen in Settings. The key is passed in so it never has to leave the main process.
export function createCloudProvider(cloud: Settings['cloud'], apiKey: string | null, fetchImpl?: typeof fetch): ImageProvider {
  const info = providerInfo(cloud.provider)
  switch (cloud.provider) {
    case 'openai':
      return new OpenAICompatible({ baseUrl: OPENAI_BASE_URL, apiKey, model: cloud.openai.model, flavor: 'openai', label: info.label, maxReferenceImages: info.maxReferenceImages, fetchImpl })
    case 'gemini':
      return new GeminiProvider({ apiKey, model: cloud.gemini.model, fetchImpl })
    case 'bfl':
      return new BflProvider({ apiKey, model: cloud.bfl.model, fetchImpl })
    case 'cloudflare':
      return new CloudflareProvider({ apiKey, accountId: cloud.cloudflare.accountId, model: cloud.cloudflare.model, fetchImpl })
    case 'custom': {
      if (!cloud.custom.baseUrl) throw new ProviderError('bad-request', 'Enter the server address first.')
      return new OpenAICompatible({ baseUrl: cloud.custom.baseUrl, apiKey, model: cloud.custom.model, flavor: 'compatible', label: info.label, maxReferenceImages: info.maxReferenceImages, fetchImpl })
    }
  }
}

export function createLocalProvider(baseUrl: string, apiKey: string | null, maxReferenceImages: number, fetchImpl?: typeof fetch): ImageProvider {
  const fallback = new OpenAICompatible({ baseUrl, apiKey, model: '', flavor: 'compatible', label: 'Local engine', maxReferenceImages, fetchImpl })
  return new LocalJobProvider({ baseUrl, apiKey, maxReferenceImages, fallback, fetchImpl })
}
