import type { Settings } from '../../shared/types.ts'
import type { DeepPartial } from '../../shared/ipc.ts'
import { PINNED_RUNTIME_TAG } from '../../shared/catalog.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'

export function defaultSettings(): Settings {
  return {
    version: 1,
    engine: 'cloud',
    cloud: {
      provider: 'openai',
      openai: { model: '' },
      gemini: { model: '' },
      bfl: { model: 'flux-2-pro' },
      cloudflare: { model: '@cf/black-forest-labs/flux-2-klein-4b', accountId: '' },
      custom: { baseUrl: '', model: '' },
      quality: 'medium',
      size: '1024x1024',
      inputFidelity: 'auto',
      costPerImageUsd: null
    },
    local: {
      backend: 'auto',
      source: 'pack',
      packId: 'flux2-klein-4b',
      variantId: null,
      runtimeTag: PINNED_RUNTIME_TAG,
      offloadToCpu: true,
      flashAttention: true,
      steps: null,
      extraArgs: '',
      externalUrl: 'http://127.0.0.1:1234/v1',
      custom: { diffusionModel: '', llm: '', llmVision: '', vae: '' }
    },
    storage: { modelsDir: null, outputDir: null, libraryDir: null },
    generation: { concurrency: 1, texture: 'soft' },
    output: { format: 'webp', quality: 85, maxEdge: null },
    ui: { theme: 'system', welcomed: process.env['REWEAVE_E2E'] === '1', checkUpdates: true },
    team: { displayName: '', mode: 'off', serverUrl: '' }
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// Copies only the keys that exist in the defaults, so unknown or damaged values never get in.
// "shape" holds the default settings and says which keys may be cleared back to null.
export function mergeSettings<T>(base: T, patch: unknown, shape: unknown = base): T {
  if (!isObject(base) || !isObject(patch) || !isObject(shape)) return base
  const out: Record<string, unknown> = { ...base }
  for (const key of Object.keys(shape)) {
    if (!(key in patch)) continue
    const b = (base as Record<string, unknown>)[key]
    const s = shape[key]
    const p = patch[key]
    if (isObject(s)) {
      out[key] = mergeSettings(b, p, s)
    } else if (p === undefined) {
      continue
    } else if (s === null) {
      // A key that defaults to null may hold text, a number, or be cleared again.
      if (p === null || typeof p === 'string' || typeof p === 'number') out[key] = p
    } else if (typeof s === typeof p) {
      out[key] = p
    }
  }
  return out as T
}

export function validate(s: Settings): Settings {
  const c = s.generation.concurrency
  s.generation.concurrency = Number.isFinite(c) ? Math.min(4, Math.max(1, Math.round(c))) : 1
  if (!['cloud', 'local'].includes(s.engine)) s.engine = 'cloud'
  if (!['pack', 'custom', 'external'].includes(s.local.source)) s.local.source = 'pack'
  if (!['soft', 'natural', 'detailed'].includes(s.generation.texture)) s.generation.texture = 'soft'
  if (!['webp', 'jpeg', 'png', 'avif'].includes(s.output.format)) s.output.format = 'webp'
  s.output.quality = Number.isFinite(s.output.quality) ? Math.min(100, Math.max(1, Math.round(s.output.quality))) : 85
  if (s.output.maxEdge !== null && !(s.output.maxEdge >= 256 && s.output.maxEdge <= 8192)) s.output.maxEdge = null
  if (!['system', 'light', 'dark'].includes(s.ui.theme)) s.ui.theme = 'system'
  s.team.displayName = s.team.displayName.trim().slice(0, 40)
  s.team.serverUrl = s.team.serverUrl.trim().replace(/\/+$/, '')
  if (!['off', 'server'].includes(s.team.mode)) s.team.mode = 'off'
  if (!['openai', 'gemini', 'bfl', 'cloudflare', 'custom'].includes(s.cloud.provider)) s.cloud.provider = 'openai'
  s.cloud.cloudflare.accountId = s.cloud.cloudflare.accountId.trim().slice(0, 64)
  s.cloud.custom.baseUrl = s.cloud.custom.baseUrl.trim().replace(/\/+$/, '')
  s.local.externalUrl = s.local.externalUrl.trim().replace(/\/+$/, '')
  if (s.local.steps !== null && !(s.local.steps >= 1 && s.local.steps <= 200)) s.local.steps = null
  return s
}

export class SettingsStore {
  private current: Settings
  private readonly file: string
  private listeners = new Set<(s: Settings) => void>()

  constructor(file: string, initial: Settings) {
    this.file = file
    this.current = initial
  }

  static async load(file: string): Promise<SettingsStore> {
    const saved = await readJson<unknown>(file, {})
    return new SettingsStore(file, validate(mergeSettings(defaultSettings(), saved)))
  }

  get(): Settings {
    return structuredClone(this.current)
  }

  async update(patch: DeepPartial<Settings>): Promise<Settings> {
    this.current = validate(mergeSettings(this.current, patch, defaultSettings()))
    await writeJson(this.file, this.current)
    for (const l of this.listeners) l(this.get())
    return this.get()
  }

  onChange(listener: (s: Settings) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
