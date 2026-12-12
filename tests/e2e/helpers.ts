import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const SHOTS = process.env['SHOTS'] ?? '/tmp/e2e'

export interface Rig {
  app: ElectronApplication
  page: Page
  work: string
  errors: string[]
  shot(name: string): Promise<void>
  close(): Promise<void>
}

export function check(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`E2E check failed: ${msg}`)
  console.log(`  ok  ${msg}`)
}

// Starts the built app with its own empty data folder.
export async function launch(extraEnv: Record<string, string> = {}): Promise<Rig> {
  await mkdir(SHOTS, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), 'rw-e2e-'))
  const app = await electron.launch({
    executablePath: resolve('node_modules/electron/dist/electron'),
    args: ['.', '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, REWEAVE_E2E: '1', REWEAVE_USER_DATA: join(work, 'data'), ...extraEnv }
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return {
    app,
    page,
    work,
    errors,
    shot: async (name) => {
      await page.screenshot({ path: join(SHOTS, `${name}.png`) })
    },
    close: async () => {
      await app.close()
      await rm(work, { recursive: true, force: true })
    }
  }
}

// Makes the next "choose files" dialog return these paths, so tests can drive native dialogs.
export async function answerFileDialog(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: files })) as typeof dialog.showOpenDialog
  }, paths)
}
