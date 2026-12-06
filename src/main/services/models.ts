import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ComponentSlot, ResolvedComponent, ResolvedVariant, VariantInstallState } from '../../shared/types.ts'
import { MODEL_PACKS, findVariant } from '../../shared/catalog.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'
import type { DownloadManager } from '../downloads/manager.ts'
import { HuggingFaceClient, resolveComponent } from '../downloads/huggingface.ts'

export interface ModelServiceDeps {
  hf: HuggingFaceClient
  downloads: DownloadManager
  getModelsDir: () => string
  freeBytes: (dir: string) => Promise<number | null>
}

async function fileHasSize(path: string, size: number): Promise<boolean> {
  try {
    const s = await stat(path)
    return s.isFile() && (size <= 0 || s.size === size)
  } catch {
    return false
  }
}

export const groupIdOf = (packId: string, variantId: string): string => `model:${packId}:${variantId}`

export class ModelService {
  private readonly d: ModelServiceDeps

  constructor(deps: ModelServiceDeps) {
    this.d = deps
  }

  private cacheFile(packId: string, variantId: string): string {
    return join(this.d.getModelsDir(), 'resolved', `${packId}__${variantId}.json`)
  }

  private async fromCache(packId: string, variantId: string): Promise<ResolvedVariant | null> {
    const cached = await readJson<ResolvedVariant | null>(this.cacheFile(packId, variantId), null)
    if (!cached) return null
    return this.refreshInstalled(cached)
  }

  private async refreshInstalled(v: ResolvedVariant): Promise<ResolvedVariant> {
    const components: ResolvedComponent[] = []
    for (const c of v.components) {
      const installed = c.ok && c.localPath !== null && c.sizeBytes !== null && (await fileHasSize(c.localPath, c.sizeBytes))
      components.push({ ...c, installed })
    }
    return this.summarize(v.packId, v.variantId, components, v.checkedAt)
  }

  private summarize(packId: string, variantId: string, components: ResolvedComponent[], checkedAt: number): ResolvedVariant {
    const totalBytes = components.reduce((n, c) => n + (c.sizeBytes ?? 0), 0)
    const missingBytes = components.reduce((n, c) => n + (c.ok && !c.installed ? (c.sizeBytes ?? 0) : 0), 0)
    return {
      packId,
      variantId,
      components,
      totalBytes,
      missingBytes,
      allResolved: components.every((c) => c.ok),
      installed: components.length > 0 && components.every((c) => c.ok && c.installed),
      needsToken: components.some((c) => c.gated),
      checkedAt
    }
  }

  // Asks Hugging Face for the exact files, sizes and checksums. Falls back to the last known answer when offline.
  async resolve(packId: string, variantId: string): Promise<ResolvedVariant> {
    const found = findVariant(packId, variantId)
    if (!found) throw new Error('Unknown model.')
    const modelsDir = this.d.getModelsDir()
    const exists = (p: string, size: number): Promise<boolean> => fileHasSize(p, size)
    const components = await Promise.all(found.variant.components.map((spec) => resolveComponent(this.d.hf, spec, modelsDir, exists)))
    const offline = components.every((c) => !c.ok)
    if (offline) {
      const cached = await this.fromCache(packId, variantId)
      if (cached) return cached
    }
    const resolved = this.summarize(packId, variantId, components, Date.now())
    if (resolved.allResolved) await writeJson(this.cacheFile(packId, variantId), resolved).catch(() => undefined)
    return resolved
  }

  async states(): Promise<VariantInstallState[]> {
    const out: VariantInstallState[] = []
    for (const pack of MODEL_PACKS) {
      for (const variant of pack.variants) {
        const cached = await this.fromCache(pack.id, variant.id)
        let state: VariantInstallState['state'] = 'not-installed'
        if (cached) {
          const have = cached.components.filter((c) => c.installed).length
          state = cached.installed ? 'installed' : have > 0 ? 'partial' : 'not-installed'
        }
        out.push({ packId: pack.id, variantId: variant.id, state })
      }
    }
    return out
  }

  async download(packId: string, variantId: string): Promise<void> {
    const resolved = await this.resolve(packId, variantId)
    const broken = resolved.components.find((c) => !c.ok)
    if (broken) throw new Error(`${broken.label}: ${broken.error ?? 'could not be found'}`)
    if (resolved.missingBytes === 0) return
    const modelsDir = this.d.getModelsDir()
    await mkdir(modelsDir, { recursive: true })
    const free = await this.d.freeBytes(modelsDir)
    if (free !== null && free < resolved.missingBytes * 1.05) {
      const gb = (n: number): string => (n / 1024 ** 3).toFixed(1)
      throw new Error(`Not enough free disk space. This download needs ${gb(resolved.missingBytes)} GB and ${gb(free)} GB is free.`)
    }
    for (const c of resolved.components) {
      if (c.installed || !c.url || !c.localPath || !c.fileName) continue
      this.d.downloads.enqueue({
        kind: 'model-file',
        groupId: groupIdOf(packId, variantId),
        label: c.label,
        fileName: c.fileName,
        url: c.url,
        destPath: c.localPath,
        sha256: c.sha256,
        totalBytes: c.sizeBytes
      })
    }
  }

  // Removes the files of one model size. Files that another installed size still uses are kept.
  async remove(packId: string, variantId: string): Promise<void> {
    this.d.downloads.groupAction(groupIdOf(packId, variantId), 'cancel')
    const mine = await this.fromCache(packId, variantId)
    if (!mine) return
    const keep = new Set<string>()
    for (const pack of MODEL_PACKS) {
      for (const variant of pack.variants) {
        if (pack.id === packId && variant.id === variantId) continue
        const other = await this.fromCache(pack.id, variant.id)
        for (const c of other?.components ?? []) if (c.localPath) keep.add(c.localPath)
      }
    }
    for (const c of mine.components) {
      if (c.localPath && !keep.has(c.localPath)) {
        await rm(c.localPath, { force: true })
        await rm(`${c.localPath}.part`, { force: true })
      }
    }
    await rm(this.cacheFile(packId, variantId), { force: true })
  }

  // The file paths to start the local engine with. Fails if anything is missing.
  async launchFiles(packId: string, variantId: string): Promise<Partial<Record<ComponentSlot, string>>> {
    const cached = await this.fromCache(packId, variantId)
    if (!cached || !cached.installed) throw new Error('This model is not fully downloaded yet. Open Settings, then Local models, to download it.')
    const files: Partial<Record<ComponentSlot, string>> = {}
    for (const c of cached.components) if (c.localPath) files[c.slot] = c.localPath
    return files
  }

  async usedBytes(): Promise<number> {
    const root = this.d.getModelsDir()
    const walk = async (dir: string): Promise<number> => {
      let total = 0
      let entries: import('node:fs').Dirent[] = []
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return 0
      }
      for (const e of entries) {
        const p = join(dir, e.name)
        if (e.isDirectory()) total += await walk(p)
        else if (e.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0
      }
      return total
    }
    return walk(join(root, 'files'))
  }
}
