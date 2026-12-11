import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { DeepPartial } from '../../../shared/ipc.ts'
import type { DownloadItem, EngineStatus, KeyStatuses, Settings, SyncStatus } from '../../../shared/types.ts'
import { invoke, useEvent } from './api.ts'

interface AppState {
  settings: Settings
  keys: KeyStatuses
  downloads: DownloadItem[]
  engine: EngineStatus
  sync: SyncStatus
  updateSettings: (patch: DeepPartial<Settings>) => Promise<void>
  setKeys: (k: KeyStatuses) => void
}

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp must be used inside AppProvider')
  return v
}

export function AppProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [keys, setKeys] = useState<KeyStatuses | null>(null)
  const [downloads, setDownloads] = useState<DownloadItem[]>([])
  const [engine, setEngine] = useState<EngineStatus | null>(null)
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [fatal, setFatal] = useState('')

  useEffect(() => {
    Promise.all([invoke('settings:get', undefined), invoke('keys:status', undefined), invoke('downloads:list', undefined), invoke('engine:status', undefined), invoke('sync:status', undefined)]).then(
      ([s, k, d, e, y]) => {
        setSettings(s)
        setKeys(k)
        setDownloads(d)
        setEngine(e)
        setSync(y)
      },
      (e: unknown) => setFatal(e instanceof Error ? e.message : String(e))
    )
  }, [])

  useEvent('downloads:update', setDownloads)
  useEvent('engine:status', setEngine)
  useEvent('sync:status', setSync)
  useEvent('settings:changed', setSettings)

  const updateSettings = useCallback(async (patch: DeepPartial<Settings>) => {
    setSettings(await invoke('settings:update', patch))
  }, [])

  if (fatal) return <div className="boot error">The app could not start: {fatal}</div>
  if (!settings || !keys || !engine || !sync) return <div className="boot">Starting…</div>
  return <Ctx.Provider value={{ settings, keys, downloads, engine, sync, updateSettings, setKeys }}>{children}</Ctx.Provider>
}
