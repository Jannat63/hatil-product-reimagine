import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recommend, MODEL_PACKS } from '../src/shared/catalog.ts'
import { buildServerArgs, splitArgs } from '../src/shared/engineArgs.ts'
import { detectKey } from '../src/shared/providers.ts'
import { SettingsStore, defaultSettings, mergeSettings } from '../src/main/services/settings.ts'
import { SecretVault } from '../src/main/services/secrets.ts'
import { parseNvidiaSmi, parseVideoControllers } from '../src/main/services/hardware.ts'
import type { HardwareInfo } from '../src/shared/types.ts'

const hw = (over: Partial<HardwareInfo>): HardwareInfo => ({ os: 'Windows', cpu: 'cpu', cpuThreads: 8, ramGb: 32, gpus: [], freeDiskGb: 200, ...over })

test('recommend: strong NVIDIA card gets the balanced model on CUDA', () => {
  const r = recommend(hw({ gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', vramGb: 12, driver: null }] }))
  assert.equal(r.backend, 'cuda')
  assert.equal(r.variantId, 'balanced')
  assert.equal(r.suitability, 'recommended')
})

test('recommend: small NVIDIA card gets the compact model', () => {
  const r = recommend(hw({ gpus: [{ name: 'NVIDIA GeForce GTX 1660', vendor: 'nvidia', vramGb: 6, driver: null }] }))
  assert.equal(r.variantId, 'compact')
  assert.equal(r.suitability, 'works')
})

test('recommend: AMD uses Vulkan, no GPU uses CPU and is flagged slow, low RAM is not recommended', () => {
  assert.equal(recommend(hw({ gpus: [{ name: 'AMD Radeon RX 6700', vendor: 'amd', vramGb: null, driver: null }] })).backend, 'vulkan')
  const cpu = recommend(hw({ gpus: [] }))
  assert.equal(cpu.backend, 'cpu')
  assert.equal(cpu.suitability, 'slow')
  assert.equal(recommend(hw({ ramGb: 8, gpus: [{ name: 'NVIDIA RTX 4090', vendor: 'nvidia', vramGb: 24, driver: null }] })).suitability, 'not-recommended')
})

test('recommend: warns about low disk space', () => {
  assert.ok(recommend(hw({ freeDiskGb: 5 })).reasons.some((r) => /disk space/i.test(r)))
})

test('catalog: every variant has a diffusion model and a vae with at least one source', () => {
  for (const p of MODEL_PACKS) {
    assert.ok(p.license.name)
    for (const v of p.variants) {
      assert.ok(v.components.some((c) => c.slot === 'diffusion_model'))
      assert.ok(v.components.some((c) => c.slot === 'vae'))
      for (const c of v.components) {
        assert.ok(c.sources.length > 0)
        for (const s of c.sources) assert.doesNotThrow(() => new RegExp(s.pattern, 'i'))
      }
    }
  }
})

test('splitArgs honors quotes', () => {
  assert.deepEqual(splitArgs('--backend vulkan1 --foo "a b" \'c d\''), ['--backend', 'vulkan1', '--foo', 'a b', 'c d'])
  assert.deepEqual(splitArgs('   '), [])
})

test('buildServerArgs builds the engine command line', () => {
  const a = buildServerArgs({
    backend: 'cuda', port: 4321, apiKey: 'k', files: { diffusion_model: 'C:\\m\\a.gguf', llm: 'C:\\m\\b.gguf', vae: 'C:\\m\\c.safetensors' },
    offloadToCpu: true, flashAttention: true, steps: 4, cfgScale: 1, sampler: 'euler', scheduler: null, extraArgs: '--backend vulkan1'
  })
  assert.deepEqual(a.slice(0, 6), ['--listen-ip', '127.0.0.1', '--listen-port', '4321', '--api-key', 'k'])
  assert.ok(a.includes('--offload-to-cpu') && a.includes('--diffusion-fa'))
  assert.equal(a[a.indexOf('--steps') + 1], '4')
  assert.equal(a[a.indexOf('--diffusion-model') + 1], 'C:\\m\\a.gguf')
  assert.ok(!a.includes('--scheduler'))
  assert.deepEqual(a.slice(-2), ['--backend', 'vulkan1'])
  const cpu = buildServerArgs({ backend: 'cpu', port: 1, apiKey: 'k', files: {}, offloadToCpu: false, flashAttention: false, steps: null, cfgScale: null, sampler: null, scheduler: null, extraArgs: '' })
  assert.deepEqual(cpu.slice(6), ['--backend', 'cpu'])
})

test('detectKey recognizes common key shapes', () => {
  assert.equal(detectKey('sk-proj-abcdefghijklmnopqrstuvwxyz0123456789').provider, 'openai')
  assert.equal(detectKey('AIzaSyA1234567890abcdefghijklmnopqrstuvwx').provider, 'gemini')
  assert.equal(detectKey('hf_abcdefghijklmnopqrstuvwxyz1234').provider, 'huggingface')
  assert.equal(detectKey('3f2b8c1e-1a2b-4c3d-8e4f-123456789abc').provider, 'bfl')
  assert.equal(detectKey('sk-ant-api03-xxxxxxxxxxxxxxxxxxxx').provider, null)
  assert.match(detectKey('sk-ant-api03-xxxxxxxxxxxxxxxxxxxx').message, /cannot generate images/i)
  assert.equal(detectKey('').confidence, 'none')
  assert.equal(detectKey('hello').provider, null)
})

test('settings: unknown keys are ignored, wrong types are ignored, nullable keys can be cleared', () => {
  const d = defaultSettings()
  const merged = mergeSettings(d, { engine: 'local', bogus: 1, generation: { concurrency: 'two', texture: 'detailed' }, storage: { modelsDir: 'D:\\models' } }, d)
  assert.equal(merged.engine, 'local')
  assert.equal(merged.generation.concurrency, 1)
  assert.equal(merged.generation.texture, 'detailed')
  assert.equal(merged.storage.modelsDir, 'D:\\models')
  assert.equal((merged as unknown as Record<string, unknown>)['bogus'], undefined)
  const cleared = mergeSettings(merged, { storage: { modelsDir: null } }, d)
  assert.equal(cleared.storage.modelsDir, null)
})

test('settings store persists, clamps and notifies', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hatil-set-'))
  try {
    const file = join(dir, 'settings.json')
    const store = await SettingsStore.load(file)
    let notified = 0
    store.onChange(() => notified++)
    const next = await store.update({ generation: { concurrency: 99 }, cloud: { provider: 'gemini' } })
    assert.equal(next.generation.concurrency, 4)
    assert.equal(next.cloud.provider, 'gemini')
    assert.equal(notified, 1)
    const again = await SettingsStore.load(file)
    assert.equal(again.get().cloud.provider, 'gemini')
    await store.update({ cloud: { provider: 'nonsense' as never } })
    assert.equal(store.get().cloud.provider, 'openai')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('secret vault: stores encrypted, shows only the last 4, refuses when protection is unavailable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hatil-sec-'))
  try {
    const file = join(dir, 'secrets.json')
    let available = true
    const vault = new SecretVault(file, { isAvailable: () => available, encrypt: (p) => Buffer.from(`enc:${p}`).toString('base64'), decrypt: (e) => Buffer.from(e, 'base64').toString().slice(4) })
    const st = await vault.save('openai', ' sk-proj-SECRETVALUE1234 ')
    assert.equal(st.openai.saved, true)
    assert.equal(st.openai.last4, '1234')
    assert.equal(await vault.get('openai'), 'sk-proj-SECRETVALUE1234')
    const raw = await readFile(file, 'utf8')
    assert.ok(!raw.includes('SECRETVALUE'), 'the key must not appear in plain text on disk')
    await assert.rejects(vault.save('gemini', 'short'), /valid key/i)
    available = false
    await assert.rejects(vault.save('gemini', 'AIzaSyA1234567890abcdefghijklmnop'), /cannot protect/i)
    const removed = await vault.remove('openai')
    assert.equal(removed.openai.saved, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('hardware parsers read nvidia-smi and Windows video controller output', () => {
  const nv = parseNvidiaSmi('NVIDIA GeForce RTX 4070, 12282, 560.94\n')
  assert.equal(nv[0].vramGb, 12)
  assert.equal(nv[0].vendor, 'nvidia')
  const w = parseVideoControllers(JSON.stringify([{ Name: 'AMD Radeon RX 6600', DriverVersion: '31.0' }, { Name: 'Microsoft Basic Render Driver' }, { Name: 'Intel(R) UHD Graphics 770' }]))
  assert.deepEqual(w.map((g) => g.vendor), ['amd', 'intel'])
  assert.deepEqual(parseVideoControllers('not json'), [])
})
