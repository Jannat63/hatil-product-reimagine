import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { answerFileDialog, check, launch } from './helpers.ts'
import { makeImage } from '../helpers/images.ts'

async function main(): Promise<void> {
  const rig = await launch()
  const { page, app } = rig
  try {
    const src = join(rig.work, 'swatches')
    await mkdir(src)
    const colors: Record<string, string> = { 'HF-217': '#c8402a', 'HF-218': '#2a5fc8', 'HF-300': '#20a050', 'Velvet Grey': '#7a7a80', 'Linen 5': '#d8c9a8' }
    for (const [code, color] of Object.entries(colors)) await makeImage(join(src, `${code}.jpg`), { color, width: 600, height: 600 })
    await page.getByRole('button', { name: 'Fabric library', exact: true }).click()
    await page.getByText('No fabrics yet').waitFor()
    await rig.shot('lib-01-empty')

    await answerFileDialog(app, Object.keys(colors).map((c) => join(src, `${c}.jpg`)))
    await page.getByRole('button', { name: 'Add fabrics…' }).click()
    await page.getByText('5 added').waitFor()
    check((await page.locator('.fab-card').count()) === 5, 'five fabrics imported and shown as tiles')
    const imgOk = await page.locator('.fab-card img').first().evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth === 320)
    check(imgOk, 'thumbnails load through the app\'s picture protocol')
    check((await page.locator('.fab-card strong').allTextContents()).join(',') === 'HF-217,HF-218,HF-300,Linen 5,Velvet Grey', 'tiles are sorted by code')
    await rig.shot('lib-02-imported')

    // importing the same files again skips them
    await answerFileDialog(app, [join(src, 'HF-217.jpg')])
    await page.getByRole('button', { name: 'Add fabrics…' }).click()
    await page.getByText('1 skipped').waitFor()
    check(true, 'a duplicate code is skipped with an explanation')

    await page.getByLabel('Search by fabric code').fill('hf-3')
    check((await page.locator('.fab-card').count()) === 1, 'search narrows the tiles')
    await page.getByLabel('Search by fabric code').fill('')

    // rename
    const tile = page.locator('.fab-card[data-code="Linen 5"]')
    await tile.getByRole('button', { name: 'Rename' }).click()
    await tile.getByLabel('Fabric code').fill('HF-218')
    await tile.getByRole('button', { name: 'Save' }).click()
    await tile.getByText(/already used/).waitFor()
    check(true, 'renaming to an existing code is refused')
    await tile.getByLabel('Fabric code').fill('Linen Natural')
    await tile.getByRole('button', { name: 'Save' }).click()
    await page.locator('.fab-card', { hasText: 'Linen Natural' }).waitFor()
    check(true, 'a fabric can be renamed')

    // view larger
    await page.locator('.fab-card', { hasText: 'HF-300' }).getByRole('button', { name: /View HF-300 larger/ }).click()
    await page.getByRole('dialog', { name: 'Fabric HF-300' }).waitFor()
    const big = await page.locator('.lightbox img').evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth === 600)
    check(big, 'the large picture opens')
    await rig.shot('lib-03-lightbox')
    await page.getByRole('button', { name: 'Close' }).click()

    // stock status: switch one fabric off, see it in the counts and the filter, then use the bulk bar
    const hf = page.locator('.fab-card[data-code="HF-217"]')
    await hf.getByRole('switch', { name: 'HF-217 in stock' }).click()
    await page.locator('.fab-card[data-code="HF-217"][data-stock="out"]').waitFor()
    check((await hf.getByText('Out of stock').count()) >= 1, 'a fabric can be marked out of stock')
    await page.getByText('Out of stock', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'Out of stock', exact: true }).click()
    check((await page.locator('.fab-card').count()) === 1, 'the Out of stock filter shows only that fabric')
    await rig.shot('lib-03b-out-of-stock')
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await page.getByLabel('Select HF-218').check({ force: true })
    await page.getByLabel('Select HF-300').check({ force: true })
    await page.getByRole('button', { name: 'Mark out of stock' }).click()
    await page.locator('.fab-card[data-stock="out"]').nth(2).waitFor()
    check((await page.locator('.fab-card[data-stock="out"]').count()) === 3, 'several fabrics can be marked out of stock at once')
    await page.getByLabel('Select HF-218').check({ force: true })
    await page.getByRole('button', { name: 'Mark in stock' }).click()
    await page.locator('.fab-card[data-code="HF-218"][data-stock="in"]').waitFor()
    check(true, 'and back in stock')

    // remove needs two clicks
    const victim = page.locator('.fab-card', { hasText: 'Velvet Grey' })
    await victim.getByRole('button', { name: 'Remove' }).click()
    check((await page.locator('.fab-card').count()) === 5, 'the first click on Remove only asks for confirmation')
    await victim.getByRole('button', { name: 'Confirm remove' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.fab-card').length === 4)
    check(true, 'a fabric is removed after confirming')
    await rig.shot('lib-04-after')
    check(rig.errors.length === 0, `no errors in the page console (${rig.errors.join(' | ')})`)
    console.log('LIBRARY E2E PASSED')
  } catch (error) {
    await rig.shot('lib-failure').catch(() => undefined)
    console.error(String(error), rig.errors)
    process.exitCode = 1
  } finally {
    await rig.close()
  }
}

void main()
