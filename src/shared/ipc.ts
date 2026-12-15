// The complete list of calls between the interface and the backend.
// Keep this file free of Electron or Node imports.
import type {
  EngineKind,
  AppInfo,
  CloudTestResult,
  DownloadItem,
  EngineStatus,
  HardwareInfo,
  KeyStatuses,
  ModelPack,
  Recommendation,
  ResolvedVariant,
  RuntimeAsset,
  RuntimeStatus,
  SecretName,
  Settings,
  VariantInstallState,
  LocalBackend,
  LibraryImportProgress,
  LibraryImportResult,
  LibraryState,
  FileInfo,
  JobRequest,
  JobPreview,
  JobView,
  JobListItem,
  TestGenerateResult,
  RetryKind,
  UsageSummary,
  OutputFormat,
  SyncStatus
} from './types.ts'
import type { RuntimeBackendDef } from './catalog.ts'

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface Channels {
  'app:info': { req: void; res: AppInfo }
  'app:diagnostics': { req: void; res: string }
  'settings:get': { req: void; res: Settings }
  'settings:update': { req: DeepPartial<Settings>; res: Settings }
  'keys:status': { req: void; res: KeyStatuses }
  'keys:save': { req: { name: SecretName; value: string }; res: KeyStatuses }
  'keys:remove': { req: { name: SecretName }; res: KeyStatuses }
  'cloud:test': { req: void; res: CloudTestResult }
  'hardware:get': { req: void; res: { hardware: HardwareInfo; recommendation: Recommendation } }
  'catalog:get': { req: void; res: { packs: ModelPack[]; backends: RuntimeBackendDef[]; pinnedTag: string } }
  'models:states': { req: void; res: VariantInstallState[] }
  'models:resolve': { req: { packId: string; variantId: string }; res: ResolvedVariant }
  'models:download': { req: { packId: string; variantId: string }; res: void }
  'models:delete': { req: { packId: string; variantId: string }; res: void }
  'runtime:status': { req: void; res: RuntimeStatus }
  'runtime:resolve': { req: { tag: string; backend: Exclude<LocalBackend, 'auto'> }; res: RuntimeAsset }
  'runtime:install': { req: { tag: string; backend: Exclude<LocalBackend, 'auto'> }; res: void }
  'runtime:remove': { req: void; res: void }
  'downloads:list': { req: void; res: DownloadItem[] }
  'downloads:item': { req: { id: string; action: 'pause' | 'resume' | 'cancel' | 'retry' | 'remove' }; res: void }
  'downloads:group': { req: { groupId: string; action: 'pause' | 'resume' | 'cancel' }; res: void }
  'engine:status': { req: void; res: EngineStatus }
  'engine:start': { req: void; res: EngineStatus }
  'engine:stop': { req: void; res: EngineStatus }
  'engine:testGenerate': { req: { engine: EngineKind }; res: TestGenerateResult }
  'engine:logs': { req: void; res: string[] }
  'dialog:pickFolder': { req: { title?: string; defaultPath?: string }; res: string | null }
  'dialog:pickFile': { req: { title?: string; extensions?: string[] }; res: string | null }
  'dialog:pickFiles': { req: { title?: string; extensions?: string[] }; res: string[] }
  'library:list': { req: void; res: LibraryState }
  'library:import': { req: { paths: string[]; replace?: boolean }; res: LibraryImportResult[] }
  'library:remove': { req: { id: string }; res: void }
  'library:rename': { req: { id: string; code: string }; res: void }
  'library:setStock': { req: { ids: string[]; inStock: boolean }; res: void }
  'library:touch': { req: { ids: string[] }; res: void }
  'files:inspect': { req: { paths: string[] }; res: FileInfo[] }
  'jobs:preview': { req: JobRequest; res: JobPreview }
  'jobs:create': { req: JobRequest; res: JobView }
  'jobs:get': { req: { id: string }; res: JobView }
  'jobs:list': { req: void; res: JobListItem[] }
  'jobs:delete': { req: { id: string }; res: void }
  'jobs:retry': { req: { jobId: string; kind: RetryKind; taskIds: string[]; note: string; detailPath?: string }; res: JobView }
  'jobs:saveImage': { req: { jobId: string; taskId: string; format?: OutputFormat }; res: string | null }
  'jobs:openFolder': { req: { id: string }; res: string }
  'jobs:usage': { req: void; res: UsageSummary }
  'jobs:exportZip': { req: { id: string; allVersions: boolean; format?: OutputFormat }; res: string | null }
  'jobs:exportCsv': { req: { id: string }; res: string | null }
  'sync:status': { req: void; res: SyncStatus }
  'sync:syncNow': { req: void; res: SyncStatus }
  'sync:test': { req: { url: string; token?: string }; res: { ok: boolean; message: string } }
  'jobs:start': { req: { id: string }; res: void }
  'jobs:cancel': { req: { id: string }; res: void }
  'shell:openPath': { req: { path: string }; res: string }
  'storage:info': { req: void; res: { modelsDir: string; modelsBytes: number; freeBytes: number | null } }
}

export interface Events {
  'downloads:update': DownloadItem[]
  'engine:status': EngineStatus
  'settings:changed': Settings
  'library:progress': LibraryImportProgress
  'library:changed': undefined
  'jobs:updated': JobView
  'sync:status': SyncStatus
}

export type Envelope<T> = { ok: true; data: T } | { ok: false; error: string }

// The only functions the interface is allowed to call.
export interface Api {
  invoke<K extends keyof Channels>(channel: K, payload: Channels[K]['req']): Promise<Channels[K]['res']>
  on<E extends keyof Events>(event: E, callback: (payload: Events[E]) => void): () => void
  pathForFile(file: File): string
}
