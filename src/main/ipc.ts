import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import type { Channels, Envelope, Events } from '../shared/ipc.ts'
import type { AppInfo, CloudProvider, SecretName } from '../shared/types.ts'
import { MODEL_PACKS, PINNED_RUNTIME_TAG, RUNTIME_BACKENDS, findVariant, recommend } from '../shared/catalog.ts'
import { buildServerArgs } from '../shared/engineArgs.ts'
import { providerInfo } from '../shared/providers.ts'
import type { AppPaths } from './services/paths.ts'
import type { SettingsStore } from './services/settings.ts'
import type { SecretVault } from './services/secrets.ts'
import type { DownloadManager } from './downloads/manager.ts'
import type { ModelService } from './services/models.ts'
import type { RuntimeService } from './services/runtime.ts'
import { LocalEngine, getFreePort } from './engine/localEngine.ts'
import { detectHardware, freeDiskGb } from './services/hardware.ts'
import { createCloudProvider } from './providers/index.ts'
import type { Library } from './services/library.ts'
import type { JobService } from './services/jobs.ts'
import type { JobRunner } from './services/runner.ts'
import { inspectFile } from './services/inspect.ts'
import { OpenAICompatible } from './providers/openai.ts'

export interface Services {
  paths: AppPaths
  settings: SettingsStore
  vault: SecretVault
  downloads: DownloadManager
  models: ModelService
  runtime: RuntimeService
  engine: LocalEngine
  library: Library
  jobs: JobService
  runner: JobRunner
  // Set by registerIpc: tells the window that a job changed.
  onJobUpdated?: (jobId: string) => void
  modelsDir(): string
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function appInfo(): AppInfo {
  return {
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    dataDir: app.getPath('userData')
  }
}

// Starts whichever local engine the settings ask for. Throws a plain-language error when something is missing.
export async function startLocalEngine(s: Services) {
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

export function registerIpc(s: Services, getWindow: () => BrowserWindow | null): void {
  const send = <E extends keyof Events>(event: E, payload: Events[E]): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(event, payload)
  }
  s.downloads.onChange((items) => send('downloads:update', items))
  s.engine.onStatus((st) => send('engine:status', st))
  s.settings.onChange((st) => send('settings:changed', st))

  const handle = <K extends keyof Channels>(channel: K, fn: (req: Channels[K]['req']) => Promise<Channels[K]['res']> | Channels[K]['res']): void => {
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, req: Channels[K]['req']): Promise<Envelope<Channels[K]['res']>> => {
      const win = getWindow()
      if (!win || event.sender.id !== win.webContents.id) return { ok: false, error: 'Request not allowed.' }
      try {
        return { ok: true, data: await fn(req) }
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
    })
  }

  const secretFor = (p: CloudProvider): SecretName => p
  const allowedRoots = (): string[] => {
    const st = s.settings.get().storage
    return [s.paths.base, s.modelsDir(), st.outputDir, st.libraryDir, s.library.dir()].filter((p): p is string => Boolean(p)).map((p) => resolve(p))
  }

  handle('app:info', () => appInfo())
  handle('settings:get', () => s.settings.get())
  handle('settings:update', (patch) => s.settings.update(patch))

  handle('keys:status', () => s.vault.statuses())
  handle('keys:save', ({ name, value }) => s.vault.save(name, value))
  handle('keys:remove', ({ name }) => s.vault.remove(name))
  handle('cloud:test', async () => {
    const cloud = s.settings.get().cloud
    const key = await s.vault.get(secretFor(cloud.provider))
    try {
      return await createCloudProvider(cloud, key).test()
    } catch (error) {
      return { ok: false, status: 'error' as const, message: messageOf(error), models: [] }
    }
  })

  handle('hardware:get', async () => {
    const hardware = await detectHardware(s.modelsDir())
    return { hardware, recommendation: recommend(hardware) }
  })
  handle('catalog:get', () => ({ packs: MODEL_PACKS, backends: RUNTIME_BACKENDS, pinnedTag: PINNED_RUNTIME_TAG }))

  handle('models:states', () => s.models.states())
  handle('models:resolve', ({ packId, variantId }) => s.models.resolve(packId, variantId))
  handle('models:download', ({ packId, variantId }) => s.models.download(packId, variantId))
  handle('models:delete', ({ packId, variantId }) => s.models.remove(packId, variantId))

  handle('runtime:status', () => s.runtime.status())
  handle('runtime:resolve', ({ tag, backend }) => s.runtime.resolve(tag, backend))
  handle('runtime:install', ({ tag, backend }) => s.runtime.install(tag, backend))
  handle('runtime:remove', async () => {
    await s.engine.stop()
    await s.runtime.remove()
  })

  handle('downloads:list', () => s.downloads.list())
  handle('downloads:item', async ({ id, action }) => {
    if (action === 'pause') s.downloads.pause(id)
    else if (action === 'resume' || action === 'retry') s.downloads.resume(id)
    else if (action === 'cancel') await s.downloads.cancel(id)
    else await s.downloads.remove(id)
  })
  handle('downloads:group', ({ groupId, action }) => s.downloads.groupAction(groupId, action))

  handle('engine:status', () => s.engine.status())
  handle('engine:start', () => startLocalEngine(s))
  handle('engine:stop', () => s.engine.stop())
  handle('engine:logs', () => s.engine.logs())

  handle('dialog:pickFolder', async ({ title, defaultPath }) => {
    const win = getWindow()
    const r = await dialog.showOpenDialog(win ?? undefined!, { title, defaultPath, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  handle('dialog:pickFile', async ({ title, extensions }) => {
    const win = getWindow()
    const r = await dialog.showOpenDialog(win ?? undefined!, {
      title,
      properties: ['openFile'],
      filters: extensions ? [{ name: 'Files', extensions }] : undefined
    })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  handle('dialog:pickFiles', async ({ title, extensions }) => {
    const win = getWindow()
    const r = await dialog.showOpenDialog(win ?? undefined!, {
      title,
      properties: ['openFile', 'multiSelections'],
      filters: extensions ? [{ name: 'Pictures', extensions }] : undefined
    })
    return r.canceled ? [] : r.filePaths
  })

  handle('library:list', () => s.library.list())
  handle('library:import', async ({ paths, replace }) => {
    if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) throw new Error('Invalid file list.')
    const results = await s.library.import(paths, { replace, onProgress: (p) => send('library:progress', p) })
    send('library:changed', undefined)
    return results
  })
  handle('library:remove', async ({ id }) => {
    await s.library.remove(id)
    send('library:changed', undefined)
  })
  handle('library:rename', async ({ id, code }) => {
    await s.library.rename(id, code)
    send('library:changed', undefined)
  })
  handle('library:touch', ({ ids }) => s.library.touch(ids))

  handle('files:inspect', async ({ paths }) => {
    if (!Array.isArray(paths) || paths.length > 50 || paths.some((p) => typeof p !== 'string')) throw new Error('Invalid file list.')
    return Promise.all(paths.map((p) => inspectFile(p)))
  })

  handle('jobs:preview', (req) => s.jobs.preview(req))
  // The window is told about job changes at most a few times a second, however fast images finish.
  const pending = new Map<string, ReturnType<typeof setTimeout>>()
  s.onJobUpdated = (jobId) => {
    if (pending.has(jobId)) return
    pending.set(jobId, setTimeout(() => {
      pending.delete(jobId)
      try {
        send('jobs:updated', s.jobs.get(jobId))
      } catch {
        // the job was deleted in the meantime
      }
    }, 120))
  }

  handle('jobs:create', async (req) => {
    const job = await s.jobs.create(req)
    send('library:changed', undefined)
    s.runner.start(job.id)
    return s.jobs.get(job.id)
  })
  handle('jobs:start', ({ id }) => s.runner.start(id))
  handle('jobs:cancel', ({ id }) => s.runner.cancel(id))
  handle('jobs:get', ({ id }) => s.jobs.get(id))
  handle('jobs:list', () => s.jobs.list())
  handle('jobs:delete', async ({ id }) => {
    await s.runner.cancel(id)
    await s.jobs.remove(id)
  })

  handle('shell:openPath', async ({ path }) => {
    const target = resolve(path)
    const ok = allowedRoots().some((root) => target === root || target.startsWith(root + sep))
    if (!ok) return 'That folder is outside the places this app manages.'
    return shell.openPath(target)
  })
  handle('storage:info', async () => {
    const dir = s.modelsDir()
    const free = await freeDiskGb(dir)
    return { modelsDir: dir, modelsBytes: await s.models.usedBytes(), freeBytes: free === null ? null : free * 1024 ** 3 }
  })
}
