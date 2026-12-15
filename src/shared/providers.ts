import type { CloudProvider, KeyDetection } from './types.ts'

export interface ProviderInfo {
  id: CloudProvider
  label: string
  summary: string
  keyUrl: string | null
  keyHint: string
  // Honest note about cost, to help choose a provider for a first test.
  costNote: string
  needsBaseUrl: boolean
  needsAccountId?: boolean
  maxReferenceImages: number
  suggestedModels: string[]
  // Which of the generic image options this provider understands.
  supports: { quality: boolean; size: boolean; inputFidelity: boolean }
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    summary: 'GPT Image models. Paid, pay per image.',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'Starts with sk-',
    costNote: 'No free tier for images. Use the lowest quality setting and a mini model for cheap tests.',
    needsBaseUrl: false,
    maxReferenceImages: 16,
    suggestedModels: ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare'],
    supports: { quality: true, size: true, inputFidelity: true }
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    summary: 'Gemini image models ("Nano Banana"). Needs billing enabled for images.',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'Starts with AIza',
    costNote: 'Image models are usually not included in Google\'s free API tier, so billing is normally required. Check Google\'s pricing page.',
    needsBaseUrl: false,
    maxReferenceImages: 10,
    suggestedModels: [],
    supports: { quality: false, size: true, inputFidelity: false }
  },
  {
    id: 'bfl',
    label: 'Black Forest Labs (FLUX)',
    summary: 'FLUX.2 editing with up to 8 reference images. Prepaid credits.',
    keyUrl: 'https://dashboard.bfl.ai',
    keyHint: 'A long key from the BFL dashboard',
    costNote: 'Prepaid credits, billed per megapixel. FLUX.2 klein is the cheapest option.',
    needsBaseUrl: false,
    maxReferenceImages: 8,
    suggestedModels: ['flux-2-pro', 'flux-2-klein-4b', 'flux-2-max', 'flux-2-flex', 'flux-3-image'],
    supports: { quality: false, size: true, inputFidelity: false }
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI (free daily allowance)',
    summary: 'FLUX.2 klein with up to 4 small reference pictures. A free allowance renews every day.',
    keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    keyHint: 'An API token with Workers AI permission. Also enter your Account ID.',
    costNote: 'Free for roughly 80 pictures a day, then it stops unless you add a payment method. Reference pictures are shrunk to under 512 px, so fine weave detail is softer.',
    needsBaseUrl: false,
    needsAccountId: true,
    maxReferenceImages: 4,
    suggestedModels: ['@cf/black-forest-labs/flux-2-klein-4b'],
    supports: { quality: false, size: true, inputFidelity: false }
  },
  {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    summary: 'Any server that offers the OpenAI image edit API at an address you give.',
    keyUrl: null,
    keyHint: 'The key your provider gave you (may be blank for local servers)',
    costNote: 'Depends on the provider.',
    needsBaseUrl: true,
    maxReferenceImages: 16,
    suggestedModels: [],
    supports: { quality: true, size: true, inputFidelity: false }
  }
]

export function providerInfo(id: CloudProvider): ProviderInfo {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0]
}

// Guesses which service a pasted key belongs to from its shape. A guess only: the test button confirms it.
export function detectKey(raw: string): KeyDetection {
  const key = raw.trim()
  if (!key) return { provider: null, confidence: 'none', message: '' }
  if (/^sk-ant-/i.test(key)) return { provider: null, confidence: 'none', message: 'This is an Anthropic (Claude) key. Claude cannot generate images, so it cannot be used here.' }
  if (/^sk-or-/i.test(key)) return { provider: null, confidence: 'none', message: 'This looks like an OpenRouter key. OpenRouter is not supported for image editing yet.' }
  if (/^r8_/i.test(key)) return { provider: null, confidence: 'none', message: 'This looks like a Replicate key. Replicate is not supported yet.' }
  if (/^hf_[A-Za-z0-9]{20,}$/.test(key)) return { provider: 'huggingface', confidence: 'high', message: 'This is a Hugging Face token. It is used to download models, not to generate images in the cloud.' }
  if (/^AIza[0-9A-Za-z_-]{30,}$/.test(key)) return { provider: 'gemini', confidence: 'high', message: 'Detected a Google Gemini key.' }
  if (/^sk-(proj|svcacct|admin)-/i.test(key)) return { provider: 'openai', confidence: 'high', message: 'Detected an OpenAI key.' }
  if (/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) return { provider: 'openai', confidence: 'low', message: 'This looks like an OpenAI key.' }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) return { provider: 'bfl', confidence: 'low', message: 'This looks like a Black Forest Labs key.' }
  return { provider: null, confidence: 'none', message: 'Could not tell which service this key is for. Choose the provider yourself.' }
}
