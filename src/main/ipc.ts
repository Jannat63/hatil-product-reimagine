import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { basename, dirname, resolve, sep } from 'node:path'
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
import type { LocalEngine } from './engine/localEngine.ts'
import { startLocalEngine } from './engine/launch.ts'
import { detectHardware, freeDiskGb } from './services/hardware.ts'
import { createCloudProvider } from './providers/index.ts'
import type { Library } from './services/library.ts'
import type { JobService } from './services/jobs.ts'
import type { JobRunner } from './services/runner.ts'
import type { createResolver } from './services/providerResolver.ts'
import { runSelfTest } from './services/selftest.ts'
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
  resolver: ReturnType<typeof createResolver>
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
  handle('engine:testGenerate', async ({ engine }) => {
    const settings = s.settings.get()
    try {
      const { provider, engine: info } = await s.resolver.forSettings(engine, settings)
      return await runSelfTest(provider, info.label, settings.cloud.size === 'auto' ? 'auto' : '1024x1024')
    } catch (error) {
      return { ok: false, message: messageOf(error), imageDataUrl: null, sampleDataUrl: null, ms: null, engineLabel: engine === 'cloud' ? 'Cloud API' : 'Local engine' }
    }
  })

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
  handle('jobs:retry', async ({ jobId, kind, taskIds, note, detailPath }) => {
    if (!['initial', 'framing', 'fabric', 'detail'].includes(kind)) throw new Error('Unknown retry type.')
    const job = await s.jobs.retry(jobId, kind, taskIds, note, detailPath)
    s.runner.start(jobId)
    return s.jobs.get(job.id)
  })
  handle('jobs:saveImage', async ({ jobId, taskId }) => {
    const file = s.jobs.taskOutputFile(jobId, taskId)
    if (!file) throw new Error('This image has not been made yet.')
    const win = getWindow()
    const r = await dialog.showSaveDialog(win ?? undefined!, { title: 'Save image', defaultPath: basename(file), filters: [{ name: 'JPEG picture', extensions: ['jpg'] }] })
    if (r.canceled || !r.filePath) return null
    await copyFile(file, r.filePath)
    return r.filePath
  })
  handle('jobs:openFolder', async ({ id }) => {
    const dir = s.jobs.outputDirOf(id)
    if (!dir) return 'This batch has no output folder.'
    await mkdir(dir, { recursive: true })
    return shell.openPath(dir)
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
