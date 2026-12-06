import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { answerFileDialog, check, launch } from './helpers.ts'
import { makeImage } from '../helpers/images.ts'

async function main(): Promise<void> {
  const models = createServer((req, res) => {
    if (req.url === '/v1/models') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'edit-model' }] }))
    else res.writeHead(404).end()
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

    // Fill the library through the app's own import.
    await page.evaluate(async (paths) => window.api.invoke('library:import', { paths }), ['HF-217', 'HF-218', 'HF-300'].map((c) => join(src, `${c}.png`)))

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
    check((await page.getByText('Matched').count()) === 3, 'all three angles are matched to photos')
    check(await page.getByRole('button', { name: 'Generate batch' }).isEnabled(), 'Generate is available once the job is valid')
    await rig.shot('ws-05-summary')
    await page.getByRole('button', { name: 'Generate batch' }).click()
    await page.locator('#result-sku').waitFor()
    check((await page.locator('#result-sku').textContent()) === 'Lungwort-351', 'the batch panel shows the product')
    check((await page.locator('.result-tile').count()) === 9, 'nine result tiles are created (3 fabrics × 3 angles)')
    await rig.shot('ws-06-batch')

    // The form survives a trip to another page.
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    check((await page.getByLabel('Product name or SKU').inputValue()) === 'Lungwort-351', 'a filled form is kept when you visit another page')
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
