import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api, Envelope } from '../shared/ipc.ts'

const api: Api = {
  async invoke(channel, payload) {
    const reply = (await ipcRenderer.invoke(channel, payload)) as Envelope<never>
    if (!reply.ok) throw new Error(reply.error)
    return reply.data
  },
  on(event, callback) {
    const handler = (_e: unknown, payload: unknown): void => callback(payload as never)
    ipcRenderer.on(event, handler)
    return () => ipcRenderer.removeListener(event, handler)
  },
  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('api', api)
