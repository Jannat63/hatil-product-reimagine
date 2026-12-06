import { basename, join } from 'node:path'
import type { ComponentSpec, ResolvedComponent } from '../../shared/types.ts'

export interface RepoFile {
  path: string
  size: number
  sha256: string | null
}

export interface RepoInfo {
  id: string
  gated: boolean
  license: string | null
  lastModified: string | null
}

export class HfError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HfError'
    this.status = status
  }
}

export interface HfOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  tokenProvider?: () => Promise<string | null>
}

const CACHE_MS = 5 * 60 * 1000

// Reads file lists and details from Hugging Face. Sizes and checksums come from the live API,
// so nothing about a model file is hard-coded in the app.
export class HuggingFaceClient {
  readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly tokenProvider: () => Promise<string | null>
  private cache = new Map<string, { at: number; files: RepoFile[] }>()
  private infoCache = new Map<string, { at: number; info: RepoInfo }>()

  constructor(opts: HfOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? 'https://huggingface.co').replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.tokenProvider = opts.tokenProvider ?? (async () => null)
  }

  resolveUrl(repo: string, revision: string, path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    return `${this.baseUrl}/${repo}/resolve/${encodeURIComponent(revision)}/${encoded}`
  }

  private async get(url: string): Promise<Response> {
    const token = await this.tokenProvider()
    const headers: Record<string, string> = { 'User-Agent': 'HATIL-Product-Reimagine', Accept: 'application/json' }
    if (token) headers['Authorization'] = `Bearer ${token}`
    let res: Response
    try {
      res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new HfError(0, 'Could not reach Hugging Face. Check your internet connection.')
    }
    if (res.status === 401 || res.status === 403)
      throw new HfError(res.status, 'Hugging Face refused access. This model may need an access token and an accepted license.')
    if (res.status === 404) throw new HfError(404, 'This model was not found on Hugging Face.')
    if (res.status === 429) throw new HfError(429, 'Hugging Face asked us to slow down. Try again in a few minutes.')
    if (!res.ok) throw new HfError(res.status, `Hugging Face returned an error (${res.status}).`)
    return res
  }

  async info(repo: string): Promise<RepoInfo> {
    const hit = this.infoCache.get(repo)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.info
    const res = await this.get(`${this.baseUrl}/api/models/${repo}`)
    const j = (await res.json()) as { id?: string; gated?: boolean | string; cardData?: { license?: string | string[] }; tags?: string[]; lastModified?: string }
    const lic = j.cardData?.license
    const fromTag = j.tags?.find((t) => t.startsWith('license:'))?.slice(8) ?? null
    const info: RepoInfo = {
      id: j.id ?? repo,
      gated: Boolean(j.gated),
      license: Array.isArray(lic) ? lic.join(', ') : (lic ?? fromTag),
      lastModified: j.lastModified ?? null
    }
    this.infoCache.set(repo, { at: Date.now(), info })
    return info
  }

  async listFiles(repo: string, revision = 'main'): Promise<RepoFile[]> {
    const key = `${repo}@${revision}`
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.files
    const files: RepoFile[] = []
    let url: string | null = `${this.baseUrl}/api/models/${repo}/tree/${encodeURIComponent(revision)}?recursive=true&expand=true`
    for (let page = 0; url && page < 30; page++) {
      const res = await this.get(url)
      const entries = (await res.json()) as { type: string; path: string; size?: number; lfs?: { oid?: string; size?: number } }[]
      for (const e of entries) {
        if (e.type !== 'file') continue
        files.push({ path: e.path, size: e.lfs?.size ?? e.size ?? 0, sha256: e.lfs?.oid ?? null })
      }
      const link = res.headers.get('link')
      const next = link ? /<([^>]+)>;\s*rel="next"/.exec(link) : null
      url = next ? new URL(next[1], this.baseUrl).toString() : null
    }
    this.cache.set(key, { at: Date.now(), files })
    return files
  }
}

export function localFilePath(modelsDir: string, repo: string, path: string): string {
  return join(modelsDir, 'files', repo.replace('/', '__'), basename(path))
}

// Finds the actual file for one model component, trying each source in order.
export async function resolveComponent(
  client: HuggingFaceClient,
  spec: ComponentSpec,
  modelsDir: string,
  exists: (path: string, size: number) => Promise<boolean>
): Promise<ResolvedComponent> {
  const base: ResolvedComponent = {
    slot: spec.slot,
    label: spec.label,
    note: spec.note,
    ok: false,
    error: null,
    repo: null,
    revision: null,
    path: null,
    fileName: null,
    sizeBytes: null,
    sha256: null,
    url: null,
    localPath: null,
    installed: false,
    gated: false
  }
  let lastError: string | null = null
  for (const source of spec.sources) {
    const revision = source.revision ?? 'main'
    try {
      const files = await client.listFiles(source.repo, revision)
      const re = new RegExp(source.pattern, 'i')
      const matches = files.filter((f) => re.test(f.path)).sort((a, b) => a.path.length - b.path.length)
      const file = matches[0]
      if (!file) {
        lastError = `No matching file in ${source.repo}.`
        continue
      }
      const info = await client.info(source.repo).catch(() => null)
      const localPath = localFilePath(modelsDir, source.repo, file.path)
      return {
        ...base,
        ok: true,
        repo: source.repo,
        revision,
        path: file.path,
        fileName: basename(file.path),
        sizeBytes: file.size,
        sha256: file.sha256,
        url: client.resolveUrl(source.repo, revision, file.path),
        localPath,
        installed: await exists(localPath, file.size),
        gated: info?.gated ?? false
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  return { ...base, error: lastError ?? 'File could not be found.' }
}
