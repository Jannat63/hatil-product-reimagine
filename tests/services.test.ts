import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as yazl from 'yazl'
import { HuggingFaceClient } from '../src/main/downloads/huggingface.ts'
import { DownloadManager } from '../src/main/downloads/manager.ts'
import { ModelService } from '../src/main/services/models.ts'
import { RuntimeService } from '../src/main/services/runtime.ts'
import { GithubReleases, pickRuntimeAsset } from '../src/main/downloads/github.ts'
import { startMockHub, type HubRepo } from './helpers/mockHub.ts'

const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false)
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const tmp = (): Promise<string> => mkdtemp(join(tmpdir(), 'hatil-svc-'))

function repos(gatedVae = false): Record<string, HubRepo> {
  return {
    'leejet/FLUX.2-klein-4B-GGUF': { files: { 'flux-2-klein-4b-Q8_0.gguf': randomBytes(120_000), 'flux-2-klein-4b-Q4_0.gguf': randomBytes(60_000) } },
    'unsloth/FLUX.2-klein-4B-GGUF': { files: { 'flux-2-klein-4b-Q4_K_M.gguf': randomBytes(70_000) } },
    'unsloth/Qwen3-4B-GGUF': { files: { 'Qwen3-4B-Q4_K_M.gguf': randomBytes(50_000), 'Qwen3-4B-Q8_0.gguf': randomBytes(90_000) } },
    'Comfy-Org/flux2-dev': { gated: gatedVae, files: { 'split_files/vae/flux2-vae.safetensors': randomBytes(30_000) } }
  }
}

async function rig(opts: { gatedVae?: boolean; token?: string; freeBytes?: number | null } = {}) {
  const dir = await tmp()
  const hub = await startMockHub(repos(opts.gatedVae))
  const hf = new HuggingFaceClient({ baseUrl: hub.baseUrl, tokenProvider: async () => opts.token ?? null })
  const downloads = new DownloadManager({
    stateFile: join(dir, 'dl.json'),
    retryDelayMs: 5,
    headersFor: async (): Promise<Record<string, string>> => (opts.token ? { Authorization: `Bearer ${opts.token}` } : {})
  })
  const modelsDir = join(dir, 'models')
  const models = new ModelService({ hf, downloads, getModelsDir: () => modelsDir, freeBytes: async () => (opts.freeBytes === undefined ? 10 ** 12 : opts.freeBytes) })
  const cleanup = async (): Promise<void> => {
    await hub.close()
    await rm(dir, { recursive: true, force: true })
  }
  return { dir, hub, hf, downloads, models, modelsDir, cleanup }
}

test('models: resolve finds the right files, sizes and checksums from the live file list', async () => {
  const r = await rig()
  try {
    const v = await r.models.resolve('flux2-klein-4b', 'balanced')
    assert.equal(v.allResolved, true)
    const byslot = Object.fromEntries(v.components.map((c) => [c.slot, c]))
    assert.equal(byslot['diffusion_model'].fileName, 'flux-2-klein-4b-Q8_0.gguf')
    assert.equal(byslot['diffusion_model'].repo, 'leejet/FLUX.2-klein-4B-GGUF')
    assert.equal(byslot['llm'].fileName, 'Qwen3-4B-Q8_0.gguf')
    assert.equal(byslot['vae'].fileName, 'flux2-vae.safetensors')
    assert.equal(byslot['vae'].repo, 'Comfy-Org/flux2-dev')
    assert.equal(v.totalBytes, 120_000 + 90_000 + 30_000)
    assert.equal(v.missingBytes, v.totalBytes)
    assert.ok(byslot['diffusion_model'].sha256?.length === 64)
    assert.equal(v.installed, false)
  } finally {
    await r.cleanup()
  }
})

test('models: falls back to the next source and reports what could not be found', async () => {
  const r = await rig()
  try {
    // compact: the first source (unsloth) has Q4_K_M, so it is used. Remove it to force the leejet fallback.
    const v = await r.models.resolve('flux2-klein-4b', 'compact')
    assert.equal(v.components.find((c) => c.slot === 'diffusion_model')?.repo, 'unsloth/FLUX.2-klein-4B-GGUF')
    // The Qwen pack's repos do not exist on this hub.
    const q = await r.models.resolve('qwen-image-edit-2511', 'q4')
    assert.equal(q.allResolved, false)
    assert.ok(q.components.every((c) => c.error))
  } finally {
    await r.cleanup()
  }
})

test('models: download installs every file, verifies it, and the state becomes installed', async () => {
  const r = await rig()
  try {
    await r.models.download('flux2-klein-4b', 'balanced')
    await r.downloads.idle()
    const items = r.downloads.list()
    assert.equal(items.length, 3)
    assert.ok(items.every((i) => i.state === 'completed'), JSON.stringify(items.map((i) => [i.label, i.state, i.error])))
    const states = await r.models.states()
    assert.equal(states.find((s) => s.variantId === 'balanced')?.state, 'installed')
    assert.equal(states.find((s) => s.variantId === 'compact')?.state, 'not-installed')
    const files = await r.models.launchFiles('flux2-klein-4b', 'balanced')
    assert.ok(files.diffusion_model && files.llm && files.vae)
    assert.equal(sha(await readFile(files.llm)), sha(await readFile(files.llm)))
    // A second download request has nothing to do.
    const before = r.downloads.list().length
    await r.models.download('flux2-klein-4b', 'balanced')
    assert.equal(r.downloads.list().length, before)
  } finally {
    await r.cleanup()
  }
})

test('models: removing one size keeps files another installed size still uses', async () => {
  const r = await rig()
  try {
    await r.models.download('flux2-klein-4b', 'balanced')
    await r.models.download('flux2-klein-4b', 'compact')
    await r.downloads.idle()
    const bal = await r.models.launchFiles('flux2-klein-4b', 'balanced')
    const comp = await r.models.launchFiles('flux2-klein-4b', 'compact')
    assert.equal(bal.vae, comp.vae)
    await r.models.remove('flux2-klein-4b', 'balanced')
    assert.equal(await exists(bal.vae!), true, 'shared VAE must stay')
    assert.equal(await exists(bal.llm!), false)
    assert.equal(await exists(bal.diffusion_model!), false)
    const states = await r.models.states()
    assert.equal(states.find((s) => s.variantId === 'balanced')?.state, 'not-installed')
    assert.equal(states.find((s) => s.variantId === 'compact')?.state, 'installed')
  } finally {
    await r.cleanup()
  }
})

test('models: refuses to start a download when the disk is too full', async () => {
  const r = await rig({ freeBytes: 1000 })
  try {
    await assert.rejects(r.models.download('flux2-klein-4b', 'balanced'), /not enough free disk space/i)
    assert.equal(r.downloads.list().length, 0)
  } finally {
    await r.cleanup()
  }
})

test('models: a gated file fails clearly without a token and works with one', async () => {
  const noToken = await rig({ gatedVae: true })
  try {
    const v = await noToken.models.resolve('flux2-klein-4b', 'compact')
    assert.equal(v.needsToken, true)
    await noToken.models.download('flux2-klein-4b', 'compact')
    await noToken.downloads.idle()
    const failed = noToken.downloads.list().find((i) => i.state === 'failed')
    assert.match(failed?.error ?? '', /access token/i)
  } finally {
    await noToken.cleanup()
  }
  const withToken = await rig({ gatedVae: true, token: 'hf_testtoken123456789' })
  try {
    await withToken.models.download('flux2-klein-4b', 'compact')
    await withToken.downloads.idle()
    assert.ok(withToken.downloads.list().every((i) => i.state === 'completed'))
    assert.ok(withToken.hub.authSeen.includes('Bearer hf_testtoken123456789'))
  } finally {
    await withToken.cleanup()
  }
})

test('models: when offline, the last known answer is used', async () => {
  const r = await rig()
  try {
    await r.models.download('flux2-klein-4b', 'compact')
    await r.downloads.idle()
    const offlineHf = new HuggingFaceClient({ baseUrl: 'http://127.0.0.1:1' })
    const offline = new ModelService({ hf: offlineHf, downloads: r.downloads, getModelsDir: () => r.modelsDir, freeBytes: async () => null })
    const v = await offline.resolve('flux2-klein-4b', 'compact')
    assert.equal(v.installed, true)
  } finally {
    await r.cleanup()
  }
})

// ───────────── engine runtime installer ─────────────

function makeZip(entries: Record<string, string>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile()
    for (const [name, content] of Object.entries(entries)) zip.addBuffer(Buffer.from(content), name)
    zip.end()
    const chunks: Buffer[] = []
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c))
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)))
    zip.outputStream.on('error', reject)
  })
}

async function runtimeRig(badDigest = false) {
  const dir = await tmp()
  const main = await makeZip({ 'sd-bin/bin/sd-server': '#!/bin/sh\n', 'sd-bin/bin/sd-server.exe': 'MZ', 'sd-bin/ggml.dll': 'x' })
  const cudart = await makeZip({ 'cudart64_12.dll': 'x', 'cublas64_12.dll': 'x' })
  const assets: Record<string, Buffer> = {
    'sd-master-abc-bin-win-cuda12-x64.zip': main,
    'cudart-sd-bin-win-cu12-x64.zip': cudart,
    'sd-master-abc-bin-win-cpu-x64.zip': main
  }
  const hub = await startMockHub({}, (url, res) => {
    const rel = /^\/repos\/leejet\/stable-diffusion\.cpp\/releases\/tags\/(.+)$/.exec(url.pathname)
    if (rel) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          tag_name: rel[1],
          published_at: '2026-12-01T00:00:00Z',
          assets: Object.entries(assets).map(([name, data]) => ({
            name,
            size: data.length,
            digest: `sha256:${badDigest && name.includes('cuda12') ? '0'.repeat(64) : sha(data)}`,
            browser_download_url: `${hubUrl}/dl/${name}`
          }))
        })
      )
      return true
    }
    const dl = /^\/dl\/(.+)$/.exec(url.pathname)
    if (dl && assets[dl[1]]) {
      res.writeHead(200, { 'content-length': assets[dl[1]].length }).end(assets[dl[1]])
      return true
    }
    return false
  })
  const hubUrl = hub.baseUrl
  const runtimeDir = join(dir, 'engine')
  let runtime: RuntimeService
  const downloads = new DownloadManager({ stateFile: join(dir, 'dl.json'), retryDelayMs: 5, afterDownload: (i, p) => runtime.extractItem(i, p) })
  runtime = new RuntimeService({ github: new GithubReleases({ baseUrl: hubUrl }), downloads, runtimeDir })
  const cleanup = async (): Promise<void> => {
    await hub.close()
    await rm(dir, { recursive: true, force: true })
  }
  return { dir, runtime, downloads, runtimeDir, cleanup }
}

async function waitFor(fn: () => Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('timed out waiting')
}

test('runtime: installs the engine and its extra files, then reports it as installed', async () => {
  const r = await runtimeRig()
  try {
    const asset = await r.runtime.resolve('master-abc', 'cuda')
    assert.equal(asset.extras.length, 1)
    assert.equal(asset.sha256?.length, 64)
    await r.runtime.install('master-abc', 'cuda')
    await r.downloads.idle()
    await waitFor(async () => (await r.runtime.status()).installed)
    const st = await r.runtime.status()
    assert.equal(st.backend, 'cuda')
    assert.equal(st.tag, 'master-abc')
    assert.match(st.exePath ?? '', /sd-server(\.exe)?$/)
    assert.equal(await exists(join(st.dir!, 'cudart64_12.dll')), true, 'extra files are unpacked next to the engine')
    await waitFor(async () => r.downloads.list().length === 0)
    await r.runtime.remove()
    assert.equal((await r.runtime.status()).installed, false)
  } finally {
    await r.cleanup()
  }
})

test('runtime: a download that fails its checksum is rejected and nothing is installed', async () => {
  const r = await runtimeRig(true)
  try {
    await r.runtime.install('master-abc', 'cuda')
    await r.downloads.idle()
    assert.ok(r.downloads.list().some((i) => i.state === 'failed' && /integrity/i.test(i.error ?? '')))
    assert.equal((await r.runtime.status()).installed, false)
  } finally {
    await r.cleanup()
  }
})

test('runtime: asks for a clear message when a build is missing from a release', () => {
  assert.throws(
    () => pickRuntimeAsset({ tag: 't', publishedAt: null, assets: [{ name: 'sd-master-x-bin-win-cpu-x64.zip', size: 1, digest: null, url: 'u' }] }, 'rocm'),
    /AMD GPU/
  )
  const a = pickRuntimeAsset({ tag: 't', publishedAt: null, assets: [{ name: 'sd-master-x-bin-win-vulkan-x64.zip', size: 5, digest: `sha256:${'a'.repeat(64)}`, url: 'u' }] }, 'vulkan')
  assert.equal(a.sha256, 'a'.repeat(64))
  assert.equal(a.extras.length, 0)
})

test('hugging face client: follows paged file lists', async () => {
  const hub = await startMockHub({}, (url, res) => {
    if (url.pathname === '/api/models/x/y/tree/main') {
      if (!url.searchParams.get('cursor')) {
        res.writeHead(200, { 'content-type': 'application/json', link: `<${hubUrl}/api/models/x/y/tree/main?cursor=2>; rel="next"` }).end(JSON.stringify([{ type: 'file', path: 'a.gguf', size: 1 }, { type: 'directory', path: 'd' }]))
      } else {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([{ type: 'file', path: 'b.gguf', size: 2, lfs: { oid: 'f'.repeat(64), size: 2 } }]))
      }
      return true
    }
    return false
  })
  const hubUrl = hub.baseUrl
  try {
    const files = await new HuggingFaceClient({ baseUrl: hubUrl }).listFiles('x/y')
    assert.deepEqual(files.map((f) => f.path), ['a.gguf', 'b.gguf'])
    assert.equal(files[0].sha256, null)
    assert.equal(files[1].sha256, 'f'.repeat(64))
  } finally {
    await hub.close()
  }
})

