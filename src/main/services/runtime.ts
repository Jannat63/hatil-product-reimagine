import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import extract from 'extract-zip'
import type { DownloadItem, LocalBackend, RuntimeAsset, RuntimeStatus } from '../../shared/types.ts'
import { RUNTIME_REPO } from '../../shared/catalog.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import type { DownloadManager } from '../downloads/manager.ts'
import { GithubReleases, pickRuntimeAsset } from '../downloads/github.ts'

interface RuntimeFile {
  tag: string
  backend: Exclude<LocalBackend, 'auto'>
  dir: string
  exePath: string
}

const EXE_NAMES = process.platform === 'win32' ? ['sd-server.exe'] : ['sd-server', 'sd-server.exe']

async function findExe(dir: string, depth = 4): Promise<string | null> {
  let entries: import('node:fs').Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) if (e.isFile() && EXE_NAMES.includes(e.name)) return join(dir, e.name)
  if (depth <= 0) return null
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const hit = await findExe(join(dir, e.name), depth - 1)
    if (hit) return hit
  }
  return null
}

export class RuntimeService {
  private readonly github: GithubReleases
  private readonly downloads: DownloadManager
  private readonly runtimeDir: string
  private readonly metaFile: string

  constructor(deps: { github: GithubReleases; downloads: DownloadManager; runtimeDir: string }) {
    this.github = deps.github
    this.downloads = deps.downloads
    this.runtimeDir = deps.runtimeDir
    this.metaFile = join(deps.runtimeDir, 'runtime.json')
    this.downloads.onCompleted((item) => {
      if (item.kind === 'runtime') void this.finalize(item.groupId)
    })
  }

  async status(): Promise<RuntimeStatus> {
    const meta = await readJson<RuntimeFile | null>(this.metaFile, null)
    if (meta && (await stat(meta.exePath).then(() => true, () => false))) {
      return { installed: true, tag: meta.tag, backend: meta.backend, exePath: meta.exePath, dir: meta.dir }
    }
    return { installed: false, tag: null, backend: null, exePath: null, dir: null }
  }

  async resolve(tag: string, backend: Exclude<LocalBackend, 'auto'>): Promise<RuntimeAsset> {
    return pickRuntimeAsset(await this.github.getRelease(RUNTIME_REPO, tag), backend)
  }

  async install(tag: string, backend: Exclude<LocalBackend, 'auto'>): Promise<void> {
    const asset = await this.resolve(tag, backend)
    const folder = `${asset.tag}-${backend}`
    const zips = [
      { assetName: asset.assetName, sizeBytes: asset.sizeBytes, sha256: asset.sha256, url: asset.url },
      ...asset.extras
    ]
    await mkdir(join(this.runtimeDir, 'downloads', folder), { recursive: true })
    for (const z of zips) {
      this.downloads.enqueue({
        kind: 'runtime',
        groupId: `runtime:${backend}`,
        label: z.assetName,
        fileName: z.assetName,
        url: z.url,
        destPath: join(this.runtimeDir, 'downloads', folder, z.assetName),
        sha256: z.sha256,
        totalBytes: z.sizeBytes
      })
    }
  }

  // Called by the download manager after each zip finishes downloading and verifying.
  async extractItem(item: DownloadItem, patch: (p: Partial<DownloadItem>) => void): Promise<void> {
    if (item.kind !== 'runtime') return
    patch({ state: 'extracting' })
    const target = join(this.runtimeDir, basename(dirname(item.destPath)))
    await mkdir(target, { recursive: true })
    await extract(item.destPath, { dir: target })
    await rm(item.destPath, { force: true })
  }

  private async finalize(groupId: string): Promise<void> {
    const group = this.downloads.list().filter((i) => i.groupId === groupId)
    if (group.length === 0 || group.some((i) => i.state !== 'completed')) return
    const folder = basename(dirname(group[0].destPath))
    const dir = join(this.runtimeDir, folder)
    const exe = await findExe(dir)
    if (!exe) return
    const m = /^(.+)-(cuda|vulkan|rocm|cpu)$/.exec(folder)
    if (!m) return
    const previous = await readJson<RuntimeFile | null>(this.metaFile, null)
    await writeJson(this.metaFile, { tag: m[1], backend: m[2] as RuntimeFile['backend'], dir, exePath: exe } satisfies RuntimeFile)
    if (previous && previous.dir !== dir) await rm(previous.dir, { recursive: true, force: true }).catch(() => undefined)
    for (const i of group) await this.downloads.remove(i.id)
  }

  async remove(): Promise<void> {
    const meta = await readJson<RuntimeFile | null>(this.metaFile, null)
    for (const b of ['cuda', 'vulkan', 'rocm', 'cpu']) this.downloads.groupAction(`runtime:${b}`, 'cancel')
    if (meta) await rm(meta.dir, { recursive: true, force: true })
    await rm(this.metaFile, { force: true })
  }
}
