import type { EngineKind, Settings } from '../../shared/types.ts'
import { findPack } from '../../shared/catalog.ts'
import { providerInfo } from '../../shared/providers.ts'

export interface EngineProbe {
  settings: Settings
  hasKey(name: 'openai' | 'gemini' | 'bfl' | 'cloudflare' | 'custom'): Promise<boolean>
  runtimeInstalled(): Promise<boolean>
  variantInstalled(packId: string, variantId: string): Promise<boolean>
  anyVariantInstalled(packId: string): Promise<string | null>
}

export interface EngineInfo {
  kind: EngineKind
  label: string
  model: string
  maxReferenceImages: number
  // Longest picture edge to send, to keep requests small and fast.
  maxEdge: number
  problems: string[]
  free: boolean
}

// Says which engine would run a job and whether it is ready, in plain language.
export async function describeEngine(kind: EngineKind, probe: EngineProbe): Promise<EngineInfo> {
  const s = probe.settings
  if (kind === 'cloud') {
    const info = providerInfo(s.cloud.provider)
    const model = s.cloud.provider === 'custom' ? s.cloud.custom.model : s.cloud[s.cloud.provider].model
    const problems: string[] = []
    const needsKey = !(s.cloud.provider === 'custom')
    if (needsKey && !(await probe.hasKey(s.cloud.provider))) problems.push(`Add your ${info.label} API key in Settings, then Image engine.`)
    if (s.cloud.provider === 'custom' && !s.cloud.custom.baseUrl) problems.push('Enter the server address in Settings, then Image engine.')
    if (!model && s.cloud.provider !== 'custom') problems.push('Choose a model in Settings, then Image engine.')
    let maxRef = info.maxReferenceImages
    if (s.cloud.provider === 'cloudflare' && !s.cloud.cloudflare.accountId) problems.push('Enter your Cloudflare Account ID in Settings, then Image engine.')
    if (s.cloud.provider === 'bfl') maxRef = /klein/i.test(model) ? 4 : /flux-3/i.test(model) ? 10 : 8
    return { kind, label: `${info.label}${model ? ` · ${model}` : ''}`, model, maxReferenceImages: maxRef, maxEdge: s.cloud.provider === 'cloudflare' ? 504 : 2048, problems, free: s.cloud.provider === 'cloudflare' }
  }

  const l = s.local
  const problems: string[] = []
  let label = 'Local engine'
  let maxRef = 3
  if (l.source === 'external') {
    if (!l.externalUrl) problems.push('Enter the address of your local server in Settings, then Local models.')
    label = 'Local server'
  } else {
    if (!(await probe.runtimeInstalled())) problems.push('Install the engine program in Settings, then Local models.')
    if (l.source === 'pack') {
      const pack = findPack(l.packId)
      if (!pack) {
        problems.push('Choose a local model in Settings, then Local models.')
      } else {
        const variant = l.variantId ?? (await probe.anyVariantInstalled(pack.id))
        if (!variant || !(await probe.variantInstalled(pack.id, variant))) problems.push('Download a local model in Settings, then Local models.')
        label = `Local · ${pack.name}${variant ? ` (${pack.variants.find((v) => v.id === variant)?.name ?? variant})` : ''}`
        maxRef = pack.referenceImages
      }
    } else {
      if (!l.custom.diffusionModel) problems.push('Choose the image model file in Settings, then Local models.')
      label = 'Local · your own model files'
    }
  }
  // Local models are slow with big pictures; 1024 keeps them practical.
  return { kind, label, model: '', maxReferenceImages: maxRef, maxEdge: 768, problems, free: true }
}
