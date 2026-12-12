import type { CloudProvider, Settings } from '../../shared/types.ts'
import type { LocalEngine } from '../engine/localEngine.ts'
import { startLocalEngine, type LaunchDeps } from '../engine/launch.ts'
import { createCloudProvider, createLocalProvider } from '../providers/index.ts'
import { ProviderError } from '../providers/types.ts'
import { describeEngine, type EngineInfo, type EngineProbe } from './engines.ts'
import type { RunnerProvider } from './runner.ts'
import type { SecretVault } from './secrets.ts'

export interface ResolverDeps extends LaunchDeps {
  vault: SecretVault
  probe(): EngineProbe
  engine: LocalEngine
}

// Finds the engine to use and gets it ready (for the local engine this may start the program).
export function createResolver(d: ResolverDeps) {
  const cloud = async (s: Settings, provider: CloudProvider, model: string): Promise<RunnerProvider> => {
    const cfg = structuredClone(s.cloud)
    cfg.provider = provider
    if (provider === 'custom') cfg.custom.model = model
    else cfg[provider].model = model
    const info: EngineInfo = await describeEngine('cloud', { ...d.probe(), settings: { ...s, cloud: cfg } })
    const key = await d.vault.get(provider)
    if (!key && provider !== 'custom') throw new ProviderError('auth', `No ${info.label.split(' · ')[0]} API key is saved. Add it in Settings, then Image engine.`)
    return { provider: createCloudProvider(cfg, key), engine: info }
  }

  const local = async (): Promise<RunnerProvider> => {
    const info = await describeEngine('local', d.probe())
    if (info.problems.length > 0) throw new ProviderError('bad-request', info.problems[0])
    if (d.engine.status().state !== 'running') {
      const st = await startLocalEngine(d)
      if (st.state !== 'running' || !st.baseUrl) throw new ProviderError('unknown', st.message)
    }
    return { provider: createLocalProvider(d.engine.status().baseUrl as string, d.engine.currentApiKey(), info.maxReferenceImages), engine: info }
  }

  return {
    // The engine a job was created with.
    forJob: (job: { engine: 'cloud' | 'local'; provider: string; model: string }, s: Settings): Promise<RunnerProvider> =>
      job.engine === 'cloud' ? cloud(s, job.provider as CloudProvider, job.model) : local(),
    // The engine currently chosen in Settings.
    forSettings: (kind: 'cloud' | 'local', s: Settings): Promise<RunnerProvider> => {
      if (kind === 'local') return local()
      const model = s.cloud.provider === 'custom' ? s.cloud.custom.model : s.cloud[s.cloud.provider].model
      return cloud(s, s.cloud.provider, model)
    }
  }
}
