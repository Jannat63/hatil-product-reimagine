import { createServer } from 'node:http'
import { readdir } from 'node:fs/promises'
import sharp from 'sharp'
import { parseMultipart, readBody } from '../helpers/multipart.ts'
import type { AddressInfo } from 'node:net'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { answerFileDialog, check, launch } from './helpers.ts'
import { makeImage } from '../helpers/images.ts'

async function main(): Promise<void> {
  let editCalls = 0
  const prompts: string[] = []
  // A stand-in image service: answers with a flat picture in the average color of the swatch it was sent.
  const models = createServer(async (req, res) => {
    if (req.url === '/v1/models') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'edit-model' }] }))
    if (req.url === '/v1/images/edits' && req.method === 'POST') {
      editCalls++
      const all = parseMultipart(await readBody(req), req.headers['content-type'] ?? '')
      const parts = all.filter((p) => p.name === 'image[]')
      prompts.push(all.find((p) => p.name === 'prompt')?.data.toString() ?? '')
      const stats = await sharp(parts[1].data).stats()
      const [r, g, b] = stats.channels.map((c) => Math.round(c.mean))
      const out = await sharp({ create: { width: 512, height: 512, channels: 3, background: { r, g, b } } }).png().toBuffer()
      await new Promise((ok) => setTimeout(ok, 150))
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ b64_json: out.toString('base64') }] }))
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => models.listen(0, '127.0.0.1', r))
  const apiUrl = `http://127.0.0.1:${(models.address() as AddressInfo).port}/v1`

  const rig = await launch()
  const { page, app } = rig
  try {
    const src = join(rig.work, 'src')
    await mkdir(src)
    for (const n of ['01-Front', '02-Side', '03-Back']) await makeImage(join(src, `${n}.jpg`), { color: '#9a8f80', width: 1200, height: 900 })
    await makeImage(join(src, 'IMG_9000.jpg'), { color: '#888', width: 1000, height: 800 })
    for (const [c, col] of [['HF-217', '#c8402a'], ['HF-218', '#2a5fc8'], ['HF-300', '#20a050']] as const) await makeImage(join(src, `${c}.png`), { format: 'png', color: col, width: 500, height: 500 })
    await makeImage(join(src, 'My swatch.jpg'), { color: '#d8c9a8', width: 500, height: 500 })

    // Set up a cloud provider that the app can reach.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByLabel('API source').selectOption('custom')
    await page.getByPlaceholder('https://…/v1').fill(apiUrl)
    await page.getByPlaceholder('https://…/v1').blur()
    await page.getByRole('textbox', { name: 'API key' }).fill('local-key-12345678')
    await page.getByRole('button', { name: 'Save & test' }).click()
    await page.getByText(/Connected\./).waitFor()

    const outDir = join(rig.work, 'out')
    await page.evaluate(async (dir) => (globalThis as unknown as { api: { invoke: (c: string, p: unknown) => Promise<unknown> } }).api.invoke('settings:update', { storage: { outputDir: dir }, cloud: { costPerImageUsd: 0.04 } }), outDir)

    // Fill the library through the app's own import.
    await page.evaluate(async (paths) => (globalThis as unknown as { api: { invoke: (c: string, p: unknown) => Promise<unknown> } }).api.invoke('library:import', { paths }), ['HF-217', 'HF-218', 'HF-300'].map((c) => join(src, `${c}.png`)))

    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    await page.getByText('Your batch will appear here').waitFor()
    await rig.shot('ws-01-empty')

    // Review with nothing filled in: every problem is listed and Generate is blocked.
    await page.getByRole('button', { name: 'Review batch setup' }).click()
    await page.getByRole('dialog', { name: 'Confirm generation' }).waitFor()
    check((await page.getByText('Enter the product name or SKU.').count()) === 1, 'an empty job lists what is missing')
    check(await page.getByRole('button', { name: 'Generate batch' }).isDisabled(), 'Generate is blocked until the problems are fixed')
    await rig.shot('ws-02-errors')
    await page.getByRole('button', { name: 'Back' }).click()

    // Photos: angles are guessed from the file names.
    await page.getByLabel('Product name or SKU').fill('Lungwort-351')
    await answerFileDialog(app, ['01-Front', '02-Side', '03-Back', 'IMG_9000'].map((n) => join(src, `${n}.jpg`)))
    await page.getByRole('button', { name: 'Add photos…' }).click()
    await page.getByLabel('Angle of 01-Front.jpg').waitFor()
    check((await page.getByLabel('Angle of 01-Front.jpg').inputValue()) === 'A2', 'a file called Front is tagged A2')
    check((await page.getByLabel('Angle of 02-Side.jpg').inputValue()) === 'A1', 'a file called Side is tagged A1')
    check((await page.getByLabel('Angle of 03-Back.jpg').inputValue()) === 'A3', 'a file called Back is tagged A3')
    check((await page.getByLabel('Angle of IMG_9000.jpg').inputValue()) === '', 'an unclear name stays a supporting photo')
    check((await page.getByLabel('photo count').textContent())?.trim() === '4 / 5', 'photo counter shows 4 / 5')

    // Fabrics from the library (with search + Enter) and one swatch file.
    await page.getByRole('button', { name: 'Choose from fabric library' }).click()
    await page.getByRole('dialog', { name: 'Choose fabrics' }).waitFor()
    await page.getByLabel('Search fabrics').fill('hf-217')
    await page.getByLabel('Search fabrics').press('Enter')
    await page.getByRole('button', { name: 'HF-300' }).click()
    await rig.shot('ws-03-picker')
    check((await page.getByText('2 of 8 selected').count()) === 1, 'two fabrics selected in the picker')
    await page.getByRole('button', { name: /^Use 2 fabrics/ }).click()
    await answerFileDialog(app, [join(src, 'My swatch.jpg')])
    await page.getByRole('button', { name: 'Add swatch files…' }).click()
    await page.getByRole('button', { name: 'Remove My swatch' }).waitFor()
    check((await page.getByLabel('fabric count').textContent())?.trim() === '3 / 8', 'fabric counter shows 3 / 8')
    await rig.shot('ws-04-filled')

    // Review and generate.
    await page.getByRole('button', { name: 'Review batch setup' }).click()
    await page.getByRole('dialog', { name: 'Confirm generation' }).waitFor()
    check((await page.getByText('9 images across 3 fabrics').count()) === 1, 'the summary says 9 images across 3 fabrics')
    check((await page.getByRole('dialog', { name: 'Confirm generation' }).getByText('Matched').count()) === 3, 'all three angles are matched to photos')
    check(await page.getByRole('button', { name: 'Generate batch' }).isEnabled(), 'Generate is available once the job is valid')
    await rig.shot('ws-05-summary')
    await page.getByRole('button', { name: 'Generate batch' }).click()
    await page.locator('#result-sku').waitFor()
    check((await page.locator('#result-sku').textContent()) === 'Lungwort-351', 'the batch panel shows the product')
    check((await page.locator('.result-tile').count()) === 9, 'nine result tiles are created (3 fabrics × 3 angles)')
    await page.getByText('Done', { exact: true }).first().waitFor({ timeout: 40_000 })
    check((await page.locator('.result-tile[data-status="ready"]').count()) === 9, 'all nine images finished')
    check(editCalls === 9, `nine requests were sent to the image service (${editCalls})`)
    const imgOk = await page.locator('.result-tile img').first().evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth === 512)
    check(imgOk, 'finished pictures are shown in the batch panel')
    await page.getByText(/about \$0\.36 so far/).waitFor()
    check(true, 'the running cost is shown (9 × $0.04)')
    const saved = (await readdir(join(outDir, 'Lungwort-351'))).sort()
    const pics = saved.filter((f) => f.endsWith('.webp'))
    check(pics.length === 9 && pics.includes('Lungwort-351_HF-217_A1.webp') && pics.includes('Lungwort-351_My swatch_A3.webp'), 'images are saved as WebP in the output folder with tidy names')
    check(saved.includes('manifest.csv'), 'a manifest.csv listing every picture is written next to them')
    const px = async (name: string) => (await sharp(join(outDir, 'Lungwort-351', name)).stats()).channels.map((c) => Math.round(c.mean))
    const red = await px('Lungwort-351_HF-217_A1.webp')
    check(red[0] > 170 && red[1] < 90 && red[2] < 80, `HF-217 came out red (${red})`)
    const green = await px('Lungwort-351_HF-300_A2.webp')
    check(green[1] > 120 && green[0] < 80, `HF-300 came out green (${green})`)
    await rig.shot('ws-06-batch')

    // Review: open a picture, compare it, then retry the framing.
    await page.getByRole('button', { name: 'Open A1 · HF-217' }).click()
    await page.getByRole('dialog', { name: 'A1 HF-217' }).waitFor()
    await page.getByRole('button', { name: 'Compare with photo and swatch' }).click()
    check((await page.locator('.compare img').count()) === 3, 'compare shows the original photo, the swatch and the result')
    const cmpOk = await page.locator('.compare img').evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0))
    check(cmpOk, 'all three compare pictures load')
    await rig.shot('ws-06b-compare')
    await page.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: /Adjust size or framing/ }).click()
    await page.getByRole('dialog', { name: 'Adjust size or framing' }).waitFor()
    check(await page.getByRole('button', { name: 'Regenerate' }).isDisabled(), 'Regenerate waits until images are chosen and a note is written')
    check((await page.locator('.checks input:checked').count()) === 0, 'no image is preselected, so nothing is billed by accident')
    await page.getByRole('checkbox', { name: /A1 · HF-217/ }).check()
    await page.getByPlaceholder(/make the sofa smaller/).fill('make the sofa smaller and centered')
    await rig.shot('ws-06c-retry')
    await page.getByRole('button', { name: 'Regenerate' }).click()
    await page.getByRole('button', { name: 'Open A1 · HF-217 · v2' }).waitFor({ timeout: 30_000 })
    check((await page.locator('.result-tile').count()) === 10, 'the retry added a tenth picture (v2) and kept the first')
    check(editCalls === 10, `exactly one more request was sent (${editCalls})`)
    check(/Adjust the size and framing: make the sofa smaller and centered/.test(prompts.at(-1) ?? ''), 'the retry note was sent to the image service')
    await page.getByRole('button', { name: 'Open A1 · HF-217 · v2' }).click()
    check((await page.getByRole('button', { name: 'v1', exact: true }).count()) === 1, 'the viewer offers v1 and v2')
    await page.getByRole('button', { name: 'Close' }).click()

    // The same job through the free local engine (here: a server that is already running).
    await page.evaluate(async (url) => (globalThis as unknown as { api: { invoke: (c: string, p: unknown) => Promise<unknown> } }).api.invoke('settings:update', { local: { source: 'external', externalUrl: url } }), apiUrl)
    await page.getByLabel('Made by').selectOption('local')
    await page.getByRole('button', { name: 'Review batch setup' }).click()
    await page.getByText(/Free: the local engine runs on this computer/).waitFor()
    await page.getByRole('button', { name: 'Generate batch' }).click()
    await page.getByText(/Local server · 0 of 9 ready|Local server · \d of 9 ready/).first().waitFor()
    await page.getByText('Done', { exact: true }).first().waitFor({ timeout: 40_000 })
    await page.waitForFunction(() => document.querySelectorAll('.result-tile[data-status="ready"]').length === 9)
    check(editCalls === 19, `the local-engine batch also made nine images (${editCalls} requests in total)`)
    check(((await page.locator('.batch p.small').first().textContent()) ?? '').includes('Local server'), 'the batch is labelled with the local engine')

    // The form survives a trip to another page.
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    check((await page.getByLabel('Product name or SKU').inputValue()) === 'Lungwort-351', 'a filled form is kept when you visit another page')
    // The built-in test generation.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Test generation' }).first().click()
    await page.getByRole('button', { name: 'Make the test image' }).click()
    await page.getByText(/Made one image in/).waitFor({ timeout: 30_000 })
    check((await page.getByAltText('The image the engine made').count()) === 1, 'Test generation shows the picture the engine made')
    await rig.shot('ws-07-test-generation')
    check(rig.errors.length === 0, `no errors in the page console (${rig.errors.join(' | ')})`)
    console.log('WORKSPACE E2E PASSED')
  } catch (error) {
    await rig.shot('ws-failure').catch(() => undefined)
    console.error(String(error), rig.errors)
    process.exitCode = 1
  } finally {
    await rig.close()
    models.close()
  }
}

void main()
