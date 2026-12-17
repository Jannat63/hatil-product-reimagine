import { loadWindowState, trackWindowState } from './services/windowState.ts'
import { startUpdates } from './services/updater.ts'
import { initLog, installCrashLogging, log } from './services/log.ts'
import { app, BrowserWindow, Menu, net, protocol, safeStorage, session, shell } from 'electron'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { manifestCsv } from './services/export.ts'
import { makePaths } from './services/paths.ts'
import { SettingsStore } from './services/settings.ts'
import { SecretVault, type SecretBackend } from './services/secrets.ts'
import { DownloadManager } from './downloads/manager.ts'
import { HuggingFaceClient } from './downloads/huggingface.ts'
import { GithubReleases } from './downloads/github.ts'
import { ModelService } from './services/models.ts'
import { RuntimeService } from './services/runtime.ts'
import { LocalEngine } from './engine/localEngine.ts'
import { Library } from './services/library.ts'
import { JobService } from './services/jobs.ts'
import { JobRunner } from './services/runner.ts'
import { SyncService } from './services/sync.ts'
import { createResolver } from './services/providerResolver.ts'
import { openDb } from './db/db.ts'
import { freeDiskGb } from './services/hardware.ts'
import { registerIpc, type Services } from './ipc.ts'
import { startLocalEngine } from './engine/launch.ts'

const APP_ID = 'studio.reweave.app'
const isDev = !app.isPackaged
const isE2E = process.env['REWEAVE_E2E'] === '1'

if (process.env['REWEAVE_USER_DATA']) app.setPath('userData', process.env['REWEAVE_USER_DATA'])

// "reweave://" lets the interface show the app's own pictures without any access to the file system.
protocol.registerSchemesAsPrivileged([{ scheme: 'reweave', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let mainWindow: BrowserWindow | null = null
let services: Services | null = null

// Real keys use the operating system's protection. Tests use memory only and never write a key to disk.
function secretBackend(): SecretBackend {
  if (isE2E) {
    return { isAvailable: () => true, encrypt: (p) => Buffer.from(p).toString('base64'), decrypt: (e) => Buffer.from(e, 'base64').toString() }
  }
  return {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (p) => safeStorage.encryptString(p).toString('base64'),
    decrypt: (e) => safeStorage.decryptString(Buffer.from(e, 'base64'))
  }
}

async function buildServices(): Promise<Services> {
  const paths = makePaths(app.getPath('userData'))
  initLog(join(paths.base, 'logs'))
  installCrashLogging()
  log('info', `Started ${app.getName()} ${app.getVersion()} on ${process.platform} ${process.arch}`)
  const settings = await SettingsStore.load(paths.settingsFile)
  const vault = new SecretVault(paths.secretsFile, secretBackend())
  const modelsDir = (): string => settings.get().storage.modelsDir ?? paths.defaultModelsDir
  // Test builds may point the downloaders at local stand-in servers. Normal builds never do.
  const hf = new HuggingFaceClient({ baseUrl: isE2E ? process.env['REWEAVE_HF_BASE_URL'] : undefined, tokenProvider: () => vault.get('huggingface') })
  let runtime: RuntimeService | null = null
  const downloads = new DownloadManager({
    stateFile: paths.downloadsFile,
    concurrency: 1,
    // The Hugging Face token is only ever sent to Hugging Face.
    headersFor: async (item): Promise<Record<string, string>> => {
      const host = new URL(item.url).hostname
      if (host !== 'huggingface.co' && !host.endsWith('.huggingface.co')) return {}
      const token = await vault.get('huggingface')
      return token ? { Authorization: `Bearer ${token}` } : {}
    },
    afterDownload: (item, patch) => (runtime ? runtime.extractItem(item, patch) : Promise.resolve())
  })
  await downloads.init()
  const models = new ModelService({ hf, downloads, getModelsDir: modelsDir, freeBytes: async (dir) => {
    const gb = await freeDiskGb(dir)
    return gb === null ? null : gb * 1024 ** 3
  } })
  runtime = new RuntimeService({ github: new GithubReleases({ baseUrl: isE2E ? process.env['REWEAVE_GITHUB_API_URL'] : undefined }), downloads, runtimeDir: paths.runtimeDir })
  const library = new Library(() => settings.get().storage.libraryDir ?? paths.defaultLibraryDir, paths.recentFabricsFile)
  const db = openDb(paths.dbFile)
  const outputDir = (): string => settings.get().storage.outputDir ?? join(app.getPath('documents'), 'Reweave')
  const jobs = new JobService({
    db,
    jobsDir: paths.jobsDir,
    getOutputDir: outputDir,
    getSettings: () => settings.get(),
    library,
    probe: () => ({
      settings: settings.get(),
      hasKey: async (name) => (await vault.statuses())[name].saved,
      runtimeInstalled: async () => (await runtime.status()).installed,
      variantInstalled: async (packId, variantId) => (await models.states()).some((st) => st.packId === packId && st.variantId === variantId && st.state === 'installed'),
      anyVariantInstalled: async (packId) => (await models.states()).find((st) => st.packId === packId && st.state === 'installed')?.variantId ?? null
    })
  })
  jobs.recoverInterrupted()
  const engine = new LocalEngine()
  const svc = { paths, settings, vault, downloads, models, runtime, engine, library, jobs, modelsDir } as Services
  const resolver = createResolver({ settings, models, runtime, engine, vault, probe: () => jobs.probe() })
  svc.resolver = resolver
  const runner = new JobRunner({
    jobs,
    settings: () => settings.get(),
    onUpdate: (jobId) => svc.onJobUpdated?.(jobId),
    // Keeps a list of every picture in the product folder up to date for the website team.
    onJobFinished: (jobId) => {
      const dir = jobs.outputDirOf(jobId)
      if (dir) void writeFile(join(dir, 'manifest.csv'), manifestCsv(jobs.manifestRows(dir)), 'utf8').catch(() => undefined)
    },
    getProvider: (ctx) => resolver.forJob(ctx.job, settings.get())
  })
  svc.runner = runner
  const sync = new SyncService({
    library,
    getSettings: () => settings.get(),
    getToken: () => vault.get('team'),
    stateFile: join(paths.base, 'sync-state.json'),
    onStatus: (st) => svc.onSyncStatus?.(st)
  })
  svc.sync = sync
  // Start or stop team sharing whenever its settings change.
  let teamKey = ''
  const reconfigure = (): void => {
    const s = settings.get()
    const key = `${s.team.mode}|${s.team.serverUrl}|${s.storage.libraryDir ?? ''}`
    if (key === teamKey) return
    teamKey = key
    void sync.configure()
  }
  settings.onChange(reconfigure)
  reconfigure()
  return svc
}

function createWindow(): void {
  const stateFile = join(app.getPath('userData'), 'window.json')
  const state = loadWindowState(stateFile, { width: 1280, height: 820 })
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#f6f4f0',
    title: 'Reweave',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (state.maximized) mainWindow.maximize()
  trackWindowState(mainWindow, stateFile)
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Links open in the normal browser. The app window never navigates away.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const dev = process.env['ELECTRON_RENDERER_URL']
    if (!(dev && url.startsWith(dev))) event.preventDefault()
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// `--smoke-test --smoke-out=<file>` checks that the packaged app can start its services, then exits.
async function runSmokeTest(): Promise<void> {
  const out = process.argv.find((a) => a.startsWith('--smoke-out='))?.slice('--smoke-out='.length)
  const result: Record<string, unknown> = { version: app.getVersion(), platform: process.platform, checks: {} as Record<string, string> }
  const checks = result['checks'] as Record<string, string>
  let failed = false
  const step = async (name: string, fn: () => Promise<string> | string): Promise<void> => {
    try {
      checks[name] = await fn()
    } catch (error) {
      failed = true
      checks[name] = `FAILED: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  await step('services', async () => {
    services = await buildServices()
    return 'ok'
  })
  await step('settings', () => (services ? `engine=${services.settings.get().engine}` : 'no services'))
  await step('catalog', async () => {
    const { MODEL_PACKS } = await import('../shared/catalog.ts')
    return `${MODEL_PACKS.length} model packs`
  })
  await step('database', () => {
    const rowsAfter = (services?.jobs.list() ?? []).length
    return `ok (${rowsAfter} jobs)`
  })
  await step('images', async () => {
    const sharp = (await import('sharp')).default
    const base = sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } })
    const sizes: string[] = []
    for (const f of ['jpeg', 'webp', 'png', 'avif'] as const) {
      const out = await base.clone()[f]().toBuffer()
      sizes.push(`${f} ${out.length}`)
    }
    return `ok (${sizes.join(', ')})`
  })
  await step('keyProtection', () => `available=${safeStorage.isEncryptionAvailable()}`)
  result['ok'] = !failed
  if (out) writeFileSync(out, JSON.stringify(result, null, 2))
  app.exit(failed ? 1 : 0)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  void app.whenReady().then(async () => {
    app.setAppUserModelId(APP_ID)
    if (process.argv.includes('--smoke-test')) {
      await runSmokeTest()
      return
    }
    if (!isDev) Menu.setApplicationMenu(null)

    // The app never needs camera, microphone, location or similar permissions.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

    services = await buildServices()
    const svc = services
    protocol.handle('reweave', async (request) => {
      try {
        const url = new URL(request.url)
        const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
        let file: string | null = null
        if (url.hostname === 'fabric' && parts.length === 2 && (parts[1] === 'thumb' || parts[1] === 'image')) {
          file = await svc.library.filePath(parts[0], parts[1])
        }
        if (url.hostname === 'job' && parts.length === 3) {
          const [jobId, kind, itemId] = parts
          file = kind === 'photo' ? svc.jobs.photoFile(jobId, itemId) : kind === 'fabric' ? svc.jobs.fabricFile(jobId, itemId) : kind === 'task' ? svc.jobs.taskOutputFile(jobId, itemId) : null
        }
        if (!file) return new Response('Not found', { status: 404 })
        return await net.fetch(pathToFileURL(file).toString())
      } catch {
        return new Response('Not found', { status: 404 })
      }
    })
    registerIpc(services, () => mainWindow)
    createWindow()
    void startUpdates(services.settings.get().ui.checkUpdates && !isE2E, () => mainWindow)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting || !services) return
    event.preventDefault()
    quitting = true
    const s = services
    s.sync.stop()
    void Promise.allSettled([s.runner.shutdown(), s.downloads.shutdown()]).then(() => s.engine.stop()).finally(() => app.exit(0))
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
