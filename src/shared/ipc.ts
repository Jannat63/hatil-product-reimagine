// Shared between the main process, the preload script and the interface.
// Keep this file free of Electron or Node imports.

export const IPC = {
  appInfo: 'app:info'
} as const

export interface AppInfo {
  name: string
  version: string
  platform: string
  arch: string
  electron: string
  chrome: string
  node: string
  dataDir: string
}

// The only functions the interface is allowed to call.
export interface Api {
  getAppInfo(): Promise<AppInfo>
}
