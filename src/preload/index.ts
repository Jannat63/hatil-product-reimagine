import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type Api, type AppInfo } from '../shared/ipc'

const api: Api = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appInfo)
}

contextBridge.exposeInMainWorld('api', api)
