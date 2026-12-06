import type { RuntimeAsset, LocalBackend } from '../../shared/types.ts'
import { RUNTIME_BACKENDS } from '../../shared/catalog.ts'

export interface ReleaseAsset {
  name: string
  size: number
  digest: string | null
  url: string
}

export interface Release {
  tag: string
  publishedAt: string | null
  assets: ReleaseAsset[]
}

export class GithubReleases {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(opts: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.baseUrl = (opts.baseUrl ?? 'https://api.github.com').replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  async getRelease(repo: string, tag: string): Promise<Release> {
    const path = tag === 'latest' ? 'releases/latest' : `releases/tags/${encodeURIComponent(tag)}`
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}/repos/${repo}/${path}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'HATIL-Product-Reimagine' },
        signal: AbortSignal.timeout(20_000)
      })
    } catch {
      throw new Error('Could not reach GitHub. Check your internet connection.')
    }
    if (res.status === 404) throw new Error(`Engine release "${tag}" was not found.`)
    if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Try again in a few minutes.')
    if (!res.ok) throw new Error(`GitHub returned an error (${res.status}).`)
    const j = (await res.json()) as {
      tag_name: string
      published_at?: string
      assets: { name: string; size: number; digest?: string | null; browser_download_url: string }[]
    }
    return {
      tag: j.tag_name,
      publishedAt: j.published_at ?? null,
      assets: j.assets.map((a) => ({ name: a.name, size: a.size, digest: a.digest ?? null, url: a.browser_download_url }))
    }
  }
}

function sha(digest: string | null): string | null {
  const m = digest ? /^sha256:([0-9a-f]{64})$/i.exec(digest) : null
  return m ? m[1].toLowerCase() : null
}

export function pickRuntimeAsset(release: Release, backend: Exclude<LocalBackend, 'auto'>): RuntimeAsset {
  const def = RUNTIME_BACKENDS.find((b) => b.id === backend)
  if (!def) throw new Error('Unknown engine type.')
  const main = release.assets.find((a) => new RegExp(def.assetPattern, 'i').test(a.name))
  if (!main) throw new Error(`This engine release has no ${def.label} build for Windows.`)
  const extras = def.extraPatterns.map((p) => {
    const asset = release.assets.find((a) => new RegExp(p, 'i').test(a.name))
    if (!asset) throw new Error(`This engine release is missing a required file for ${def.label}.`)
    return { assetName: asset.name, sizeBytes: asset.size, sha256: sha(asset.digest), url: asset.url }
  })
  return {
    tag: release.tag,
    publishedAt: release.publishedAt,
    backend,
    assetName: main.name,
    sizeBytes: main.size,
    sha256: sha(main.digest),
    url: main.url,
    extras
  }
}
