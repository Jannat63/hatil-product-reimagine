import { app, dialog, type BrowserWindow } from 'electron'
import { log } from './log.ts'

interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: string, listener: (...args: unknown[]) => void): void
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
}

// Looks for a newer version on GitHub Releases and offers to restart into it.
// Only the installed version updates itself; the portable copy and development runs do not.
export async function startUpdates(enabled: boolean, getWindow: () => BrowserWindow | null): Promise<void> {
  if (!enabled || !app.isPackaged || process.env['PORTABLE_EXECUTABLE_DIR']) return
  try {
    const mod = (await import('electron-updater')) as unknown as { autoUpdater?: Updater; default?: { autoUpdater?: Updater } }
    const updater = mod.autoUpdater ?? mod.default?.autoUpdater
    if (!updater) return
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
    updater.on('error', (e) => log('warn', `Update check failed: ${e instanceof Error ? e.message : String(e)}`))
    updater.on('update-available', (info) => log('info', `Update found: ${(info as { version?: string })?.version ?? 'unknown'}`))
    updater.on('update-downloaded', (info) => {
      const win = getWindow()
      const options = { type: 'info' as const, buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, title: 'Update ready', message: `Version ${(info as { version?: string })?.version ?? ''} has been downloaded.`, detail: 'Restart to finish updating. Your work is saved. It also installs when you next close the app.' }
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then((r) => {
        if (r.response === 0) updater.quitAndInstall()
      })
    })
    await updater.checkForUpdates()
  } catch (error) {
    log('warn', `Updates unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
}
