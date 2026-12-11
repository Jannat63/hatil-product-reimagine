// Drives the built app (run `npm run build` first) against stand-in servers. Needs a display (xvfb on Linux).
import { _electron as electron } from 'playwright-core'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yazl from 'yazl'
import { startMockHub } from '../helpers/mockHub.ts'

const SHOTS = process.env['SHOTS'] ?? '/tmp/e2e'
const FAKE_SERVER = resolve('tests/fixtures/fake-sd-server.mjs')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

function zip(entries: Record<string, { data: string; mode?: number }>): Promise<Buffer> {
  return new Promise((res, rej) => {
    const z = new yazl.ZipFile()
    for (const [name, e] of Object.entries(entries)) z.addBuffer(Buffer.from(e.data), name, { mode: e.mode ?? 0o100644 })
    z.end()
    const chunks: Buffer[] = []
    z.outputStream.on('data', (c: Buffer) => chunks.push(c))
    z.outputStream.on('end', () => res(Buffer.concat(chunks)))
    z.outputStream.on('error', rej)
  })
}

function check(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`E2E check failed: ${msg}`)
  console.log(`  ok  ${msg}`)
}

async function main(): Promise<void> {
  await mkdir(SHOTS, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), 'rw-e2e-'))

  // Stand-in "OpenAI compatible" server for the Custom provider.
  const custom = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'my-edit-model' }, { id: 'other-model' }] }))
    } else res.writeHead(404).end()
  })
  await new Promise<void>((r) => custom.listen(0, '127.0.0.1', r))
  const customUrl = `http://127.0.0.1:${(custom.address() as AddressInfo).port}/v1`

  // Engine program: a script that starts the fake server, packed like the real release zip.
  const runtimeZip = await zip({ 'sd-bin/sd-server': { data: `#!/bin/sh\nexec "${process.execPath}" "${FAKE_SERVER}" "$@"\n`, mode: 0o100755 }, 'sd-bin/readme.txt': { data: 'x' } })
  const assets: Record<string, Buffer> = { 'sd-master-test-bin-win-vulkan-x64.zip': runtimeZip, 'sd-master-test-bin-win-cpu-x64.zip': runtimeZip }

  const modelFiles = {
    'leejet/FLUX.2-klein-4B-GGUF': { files: { 'flux-2-klein-4b-Q8_0.gguf': randomBytes(700_000) } },
    'unsloth/FLUX.2-klein-4B-GGUF': { files: { 'flux-2-klein-4b-Q4_K_M.gguf': randomBytes(400_000) } },
    'unsloth/Qwen3-4B-GGUF': { files: { 'Qwen3-4B-Q4_K_M.gguf': randomBytes(300_000), 'Qwen3-4B-Q8_0.gguf': randomBytes(500_000) } },
    'Comfy-Org/flux2-dev': { files: { 'split_files/vae/flux2-vae.safetensors': randomBytes(100_000) } }
  }
  let hubBase = ''
  const hub = await startMockHub(modelFiles, (url, res) => {
    const rel = /^\/repos\/leejet\/stable-diffusion\.cpp\/releases\/(tags\/(.+)|latest)$/.exec(url.pathname)
    if (rel) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          tag_name: rel[2] ?? 'master-test',
          published_at: '2026-12-04T19:59:00Z',
          assets: Object.entries(assets).map(([name, data]) => ({ name, size: data.length, digest: `sha256:${sha(data)}`, browser_download_url: `${hubBase}/dl/${name}` }))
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
  hubBase = hub.baseUrl

  const app = await electron.launch({
    executablePath: resolve('node_modules/electron/dist/electron'),
    args: ['.', '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, REWEAVE_E2E: '1', REWEAVE_USER_DATA: join(work, 'data'), REWEAVE_HF_BASE_URL: hub.baseUrl, REWEAVE_GITHUB_API_URL: hub.baseUrl }
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1280, height: 900 })
  const shot = (name: string): Promise<Buffer> => page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByText('Which engine makes the images?').waitFor()
    await shot('01-engine')

    // Provider picker + key detection
    const source = page.getByLabel('API source')
    await source.selectOption('custom')
    await page.getByPlaceholder('https://…/v1').fill(customUrl)
    await page.getByPlaceholder('https://…/v1').blur()
    await page.getByRole('textbox', { name: 'API key' }).fill('local-key-12345678')
    await page.getByRole('button', { name: 'Save & test' }).click()
    await page.getByText(/Connected\. 2 models available/).waitFor()
    check(true, 'custom provider: key saved and connection tested')
    await page.getByText('Key saved ••••5678').waitFor()
    check(await page.getByRole('textbox', { name: 'API key' }).inputValue() === '', 'key box is cleared after saving (key is not kept in the page)')
    await shot('02-custom-connected')

    await source.selectOption('openai')
    await page.getByRole('textbox', { name: 'API key' }).fill('AIzaSyA1234567890abcdefghijklmnopqrstuvwx')
    await page.getByText('Detected a Google Gemini key.').waitFor()
    check((await source.inputValue()) === 'gemini', 'pasting a Google key switches the API source to Google Gemini automatically')
    await page.getByRole('textbox', { name: 'API key' }).fill('sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxx')
    await page.getByText(/cannot generate images/).waitFor()
    check(true, 'an Anthropic key is recognized as unusable for images')
    await page.getByRole('textbox', { name: 'API key' }).fill('')
    await shot('03-detect')

    // Local models
    await page.getByRole('button', { name: 'Local models' }).click()
    await page.getByRole('heading', { name: 'This computer' }).waitFor()
    await page.getByText('Checksum').first().waitFor()
    await shot('04-local-top')

    // Install the engine program (vulkan).
    await page.getByLabel('Type').selectOption('vulkan')
    await page.getByRole('button', { name: /Install engine/ }).click()
    await page.getByText(/Installed · vulkan/).waitFor({ timeout: 20_000 })
    check(true, 'engine program downloaded, verified, unpacked and recognized')
    await shot('05-runtime-installed')

    // Model details and download
    const card = page.locator('.model[data-pack="flux2-klein-4b"]')
    await card.getByText('Balanced (8-bit)').click()
    await card.getByRole('button', { name: 'Show details' }).click()
    await card.getByText('flux-2-klein-4b-Q8_0.gguf').waitFor()
    check((await card.locator('table.files tbody tr').count()) === 3, 'model details list all 3 files with sizes and sources')
    await card.scrollIntoViewIfNeeded()
    await shot('06-model-details')
    await card.getByRole('button', { name: /^Download/ }).click()
    await card.getByText('Downloaded').first().waitFor({ timeout: 20_000 })
    await card.getByRole('button', { name: 'Use this model' }).waitFor({ timeout: 20_000 })
    check(true, 'model downloaded and verified')
    await card.getByRole('button', { name: 'Use this model' }).click()
    await card.getByText('In use').waitFor()
    await shot('07-model-downloaded')

    // Start the engine
    await page.getByRole('button', { name: 'Start engine' }).click()
    await page.locator('.card', { hasText: 'Run the local engine' }).getByText('Running', { exact: true }).waitFor({ timeout: 20_000 })
    check(true, 'local engine started and answered its health check')
    await page.getByRole('button', { name: 'Show engine messages' }).click()
    await page.locator('pre.logs').getByText(/--diffusion-model/).waitFor()
    await page.locator('.card', { hasText: 'Run the local engine' }).scrollIntoViewIfNeeded()
    await shot('08-engine-running')
    await page.getByRole('button', { name: 'Stop engine' }).click()
    await page.getByText('Stopped', { exact: true }).first().waitFor()
    check(true, 'local engine stopped')

    check(errors.length === 0, `no errors in the page console (${errors.join(' | ')})`)
    console.log('E2E PASSED')
  } catch (error) {
    await shot('failure').catch(() => undefined)
    console.error(String(error))
    console.error('console errors:', errors)
    process.exitCode = 1
  } finally {
    await app.close()
    await hub.close()
    custom.close()
    await rm(work, { recursive: true, force: true })
  }
}

void main()
