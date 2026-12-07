import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { MODEL_PACKS, findVariant } from '../../shared/catalog.ts'
import { buildServerArgs } from '../../shared/engineArgs.ts'
import type { EngineStatus } from '../../shared/types.ts'
import type { SettingsStore } from '../services/settings.ts'
import type { ModelService } from '../services/models.ts'
import type { RuntimeService } from '../services/runtime.ts'
import { OpenAICompatible } from '../providers/openai.ts'
import { LocalEngine, getFreePort } from './localEngine.ts'

export interface LaunchDeps {
  settings: SettingsStore
  models: ModelService
  runtime: RuntimeService
  engine: LocalEngine
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Starts whichever local engine the settings ask for. Throws a plain-language error when something is missing.
export async function startLocalEngine(s: LaunchDeps): Promise<EngineStatus> {
  const settings = s.settings.get()
  const local = settings.local
  if (local.source === 'external') {
    if (!local.externalUrl) return s.engine.markExternal(null, false, 'Enter the address of your local server first.')
    try {
      await new OpenAICompatible({ baseUrl: local.externalUrl, apiKey: null, model: '', flavor: 'compatible' }).listModels(6000)
      return s.engine.markExternal(local.externalUrl, true, 'Connected to your server.')
    } catch (error) {
      return s.engine.markExternal(null, false, `Could not connect: ${messageOf(error)}`)
    }
  }

  const runtime = await s.runtime.status()
  if (!runtime.installed || !runtime.exePath || !runtime.backend) throw new Error('The engine program is not installed yet. Open Settings, then Local models, and install it.')

  let files: Record<string, string | undefined> = {}
  let steps: number | null = local.steps
  let cfg: number | null = null
  let sampler: string | null = null
  let scheduler: string | null = null

  if (local.source === 'pack') {
    const pack = MODEL_PACKS.find((p) => p.id === local.packId)
    if (!pack) throw new Error('Choose a model to run in Settings first.')
    const states = await s.models.states()
    const variantId = local.variantId ?? pack.variants.find((v) => states.find((st) => st.packId === pack.id && st.variantId === v.id)?.state === 'installed')?.id
    if (!variantId || !findVariant(pack.id, variantId)) throw new Error('This model is not downloaded yet. Open Settings, then Local models, and download it.')
    files = await s.models.launchFiles(pack.id, variantId)
    steps = steps ?? pack.defaults.steps
    cfg = pack.defaults.cfgScale
    sampler = pack.defaults.sampler
    scheduler = pack.defaults.scheduler
  } else {
    const c = local.custom
    if (!c.diffusionModel) throw new Error('Choose the image model file in Settings first.')
    for (const path of [c.diffusionModel, c.llm, c.llmVision, c.vae].filter(Boolean)) {
      if (!(await stat(path).then((st) => st.isFile(), () => false))) throw new Error(`File not found: ${path}`)
    }
    files = { diffusion_model: c.diffusionModel, llm: c.llm || undefined, llm_vision: c.llmVision || undefined, vae: c.vae || undefined }
  }

  const port = await getFreePort()
  const apiKey = randomBytes(16).toString('hex')
  const args = buildServerArgs({
    backend: runtime.backend,
    port,
    apiKey,
    files,
    offloadToCpu: local.offloadToCpu,
    flashAttention: local.flashAttention,
    steps,
    cfgScale: cfg,
    sampler,
    scheduler,
    extraArgs: local.extraArgs
  })
  return s.engine.start({ exePath: runtime.exePath, args, cwd: dirname(runtime.exePath), port, apiKey })
}

