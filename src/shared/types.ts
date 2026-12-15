// Types shared by the main process, the preload script and the interface.
// Keep this file free of Electron, Node and React imports.

// ───────────────────────── Settings ─────────────────────────

export type EngineKind = 'cloud' | 'local'
export type Texture = 'soft' | 'natural' | 'detailed'
export type LocalBackend = 'auto' | 'cuda' | 'vulkan' | 'rocm' | 'cpu'

export type CloudProvider = 'openai' | 'gemini' | 'bfl' | 'cloudflare' | 'custom'

export interface TeamSettings {
  // The name teammates see next to stock changes. Empty = the computer's user name.
  displayName: string
  // 'off' keeps the library on this computer (or a shared folder you chose). 'server' syncs with a team server.
  mode: 'off' | 'server'
  serverUrl: string
}

export type OutputFormat = 'webp' | 'jpeg' | 'png' | 'avif'

export interface OutputSettings {
  format: OutputFormat
  // 1 to 100. Ignored for PNG, which is always lossless.
  quality: number
  // Longest edge in pixels; null keeps the size the engine produced.
  maxEdge: number | null
}

export interface CloudSettings {
  provider: CloudProvider
  openai: { model: string }
  gemini: { model: string }
  bfl: { model: string }
  // Free daily allowance; the token is kept with the other keys, the account ID is not secret.
  cloudflare: { model: string; accountId: string }
  // Any server that speaks the OpenAI image API (a gateway, or an engine you run yourself).
  custom: { baseUrl: string; model: string }
  quality: 'auto' | 'low' | 'medium' | 'high'
  size: 'auto' | '1024x1024' | '1536x1024' | '1024x1536'
  // OpenAI "input_fidelity": keep source-photo detail. "auto" decides from the model name.
  inputFidelity: 'auto' | 'high' | 'low' | 'off'
  // Optional override for the cost estimate, in USD per image.
  costPerImageUsd: number | null
}

export interface LocalSettings {
  backend: LocalBackend
  // 'pack' runs a downloaded model pack, 'custom' runs your own files, 'external' connects to a server you started.
  source: 'pack' | 'custom' | 'external'
  packId: string | null
  variantId: string | null
  runtimeTag: string // a release tag, or "latest"
  offloadToCpu: boolean
  flashAttention: boolean
  steps: number | null // null = model default
  extraArgs: string
  externalUrl: string
  custom: {
    diffusionModel: string
    llm: string
    llmVision: string
    vae: string
  }
}

export interface Settings {
  version: 1
  engine: EngineKind
  cloud: CloudSettings
  local: LocalSettings
  storage: {
    modelsDir: string | null // null = default inside the app data folder
    outputDir: string | null
    libraryDir: string | null
  }
  generation: {
    concurrency: number
    texture: Texture
  }
  output: OutputSettings
  ui: { theme: 'system' | 'light' | 'dark'; welcomed: boolean; checkUpdates: boolean }
  team: TeamSettings
}

export type SecretName = 'openai' | 'gemini' | 'bfl' | 'cloudflare' | 'custom' | 'huggingface' | 'team'

export interface KeyStatus {
  saved: boolean
  last4: string | null
  // False when the operating system cannot protect keys (they are then refused, never saved in plain text).
  canProtect: boolean
}

export type KeyStatuses = Record<SecretName, KeyStatus>

export interface KeyDetection {
  // The provider this key most likely belongs to, or null when it cannot be told.
  provider: CloudProvider | 'huggingface' | null
  confidence: 'high' | 'low' | 'none'
  message: string
}

export interface CloudTestResult {
  ok: boolean
  // 'invalid' = the key was rejected; 'limited' = the key works but cannot list models.
  status: 'ok' | 'invalid' | 'limited' | 'unreachable' | 'error'
  message: string
  models: string[]
}

// ───────────────────────── Hardware ─────────────────────────

export interface GpuInfo {
  name: string
  vendor: 'nvidia' | 'amd' | 'intel' | 'other'
  vramGb: number | null // null when it cannot be read reliably
  driver: string | null
}

export interface HardwareInfo {
  os: string
  cpu: string
  cpuThreads: number
  ramGb: number
  gpus: GpuInfo[]
  freeDiskGb: number | null
}

export type Suitability = 'recommended' | 'works' | 'slow' | 'not-recommended'

export interface Recommendation {
  backend: Exclude<LocalBackend, 'auto'>
  variantId: string
  suitability: Suitability
  reasons: string[]
}

// ───────────────────────── Catalog ─────────────────────────

export type ComponentSlot = 'diffusion_model' | 'llm' | 'llm_vision' | 'vae'

export interface FileSource {
  repo: string // Hugging Face repo id, e.g. "unsloth/Qwen3-4B-GGUF"
  revision?: string // default "main"
  // Regular expression (source text, case-insensitive) matched against file paths in the repo.
  pattern: string
}

export interface ComponentSpec {
  slot: ComponentSlot
  label: string
  note: string
  // Tried in order; the first source with a matching file is used.
  sources: FileSource[]
}

export interface ModelVariant {
  id: string
  name: string
  summary: string
  quality: 'good' | 'better' | 'best'
  // Planning guidance only. These are not measurements; verify on your PCs.
  guidanceVramGb: number
  guidanceRamGb: number
  components: ComponentSpec[]
}

export interface ModelPack {
  id: string
  name: string
  vendor: string
  family: string
  summary: string
  description: string
  license: { name: string; commercialUse: 'yes' | 'check'; note: string }
  experimental: boolean
  referenceImages: number // how many reference images the model can use
  defaults: { steps: number; cfgScale: number; sampler: string; scheduler: string | null }
  links: { label: string; url: string }[]
  variants: ModelVariant[]
}

// ───────────────────────── Downloads ─────────────────────────

export type DownloadState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'extracting'
  | 'completed'
  | 'failed'
  | 'canceled'

export type DownloadKind = 'model-file' | 'runtime'

export interface DownloadItem {
  id: string
  kind: DownloadKind
  groupId: string // e.g. "model:flux2-klein-4b:balanced" or "runtime:cuda"
  label: string
  fileName: string
  url: string
  destPath: string
  sha256: string | null
  totalBytes: number | null
  receivedBytes: number
  speedBps: number
  etaSec: number | null
  state: DownloadState
  error: string | null
  attempt: number
  updatedAt: number
}

export interface ResolvedComponent {
  slot: ComponentSlot
  label: string
  note: string
  ok: boolean
  error: string | null
  repo: string | null
  revision: string | null
  path: string | null
  fileName: string | null
  sizeBytes: number | null
  sha256: string | null
  url: string | null
  localPath: string | null
  installed: boolean
  gated: boolean
}

export interface ResolvedVariant {
  packId: string
  variantId: string
  components: ResolvedComponent[]
  totalBytes: number
  missingBytes: number
  allResolved: boolean
  installed: boolean
  needsToken: boolean
  checkedAt: number
}

export interface VariantInstallState {
  packId: string
  variantId: string
  state: 'not-installed' | 'partial' | 'installed'
}

// ───────────────────────── Engine runtime ─────────────────────────

export interface RuntimeAsset {
  tag: string
  publishedAt: string | null
  backend: Exclude<LocalBackend, 'auto'>
  assetName: string
  sizeBytes: number
  sha256: string | null
  url: string
  // Extra files some backends need (for example the CUDA runtime DLLs).
  extras: { assetName: string; sizeBytes: number; sha256: string | null; url: string }[]
}

export interface RuntimeStatus {
  installed: boolean
  tag: string | null
  backend: Exclude<LocalBackend, 'auto'> | null
  exePath: string | null
  dir: string | null
}

// ───────────────────────── Local engine process ─────────────────────────

export type EngineState = 'stopped' | 'starting' | 'running' | 'stopping' | 'error'

export interface EngineStatus {
  state: EngineState
  baseUrl: string | null
  message: string
  pid: number | null
  startedAt: number | null
}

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

// ───────────────────────── Fabric library ─────────────────────────

export interface Fabric {
  id: string
  code: string
  addedAt: number
  // Whether the factory can make products in this fabric right now. Shared with everyone using the same library.
  inStock: boolean
  stockUpdatedAt: number | null
  stockUpdatedBy: string | null
  width: number
  height: number
  // Average color of the swatch (sRGB), used later to check that results match the fabric.
  avg: [number, number, number] | null
}

export interface LibraryImportResult {
  path: string
  code: string
  status: 'added' | 'replaced' | 'skipped' | 'failed'
  message: string
}

export interface LibraryImportProgress {
  done: number
  total: number
  current: string
}

export interface LibraryState {
  // Changes whenever anyone adds, edits or marks a fabric, so screens know when to refresh.
  version: string
  dir: string
  fabrics: Fabric[]
  recent: string[]
  writable: boolean
}

// ───────────────────────── Jobs ─────────────────────────

export type Angle = 'A1' | 'A2' | 'A3'

export const ANGLES: { code: Angle; name: string; description: string }[] = [
  { code: 'A1', name: 'Front three-quarter', description: 'Seen from the front and slightly from one side' },
  { code: 'A2', name: 'Straight front', description: 'Seen straight from the front' },
  { code: 'A3', name: 'Rear three-quarter', description: 'Seen from behind and slightly from one side' }
]

export interface JobPhotoInput {
  path: string
  angle: Angle | null // null = supporting photo
}

export type JobFabricInput = { kind: 'library'; id: string } | { kind: 'file'; path: string }

export interface JobRequest {
  sku: string
  photos: JobPhotoInput[]
  fabrics: JobFabricInput[]
  detailPhotos: string[]
  notes: string
  texture: Texture
  // Which views to make for every fabric. When missing, all three are made.
  angles?: Angle[]
  engine: EngineKind
  // Format for the saved pictures; when missing, the defaults from Settings are used.
  output?: OutputSettings
}

export interface FileInfo {
  path: string
  name: string
  bytes: number
  width: number
  height: number
  thumb: string | null // small data: URL
  error: string | null
}

export interface PreviewTask {
  angle: Angle
  fabricLabel: string
  draft: boolean
  basePhotoName: string
}

export interface JobPreview {
  ok: boolean
  errors: string[]
  warnings: string[]
  sku: string
  engineLabel: string
  imageCount: number
  fabricLabels: string[]
  angles: { angle: Angle; photoName: string | null; draft: boolean }[]
  tasks: PreviewTask[]
  estimatedCostUsd: number | null
  costNote: string
}

export type TaskStatus = 'queued' | 'generating' | 'ready' | 'failed' | 'canceled'
export type RetryKind = 'initial' | 'framing' | 'fabric' | 'detail'

export interface FidelityResult {
  // How close the fabric color in the result is to the swatch (0 = identical). Indicative only.
  colorDelta: number | null
  // How much the product outline moved compared with the source photo (0 = identical).
  shapeDrift: number | null
  level: 'good' | 'check' | 'poor' | 'unknown'
  notes: string[]
}

export interface TaskView {
  id: string
  fabricId: string
  fabricLabel: string
  angle: Angle
  version: number
  kind: RetryKind
  note: string
  status: TaskStatus
  draft: boolean
  basePhotoId: string | null
  hasOutput: boolean
  error: string | null
  costUsd: number | null
  fidelity: FidelityResult | null
  createdAt: number
  finishedAt: number | null
  startedAt: number | null
}

export interface JobFabricView {
  id: string
  label: string
  libraryId: string | null
  avg: [number, number, number] | null
}

export interface JobPhotoView {
  id: string
  name: string
  angle: Angle | null
  role: 'main' | 'detail'
}

export interface JobView {
  id: string
  sku: string
  notes: string
  texture: Texture
  engine: EngineKind
  engineLabel: string
  model: string
  createdAt: number
  finished: boolean
  photos: JobPhotoView[]
  fabrics: JobFabricView[]
  tasks: TaskView[]
  estimatedCostUsd: number | null
  totalCostUsd: number
  outputDir: string | null
}

export interface JobListItem {
  id: string
  sku: string
  createdAt: number
  fabricCount: number
  imageCount: number
  readyCount: number
  failedCount: number
  finished: boolean
  engineLabel: string
  totalCostUsd: number
}

export interface TestGenerateResult {
  ok: boolean
  message: string
  imageDataUrl: string | null
  sampleDataUrl: string | null
  ms: number | null
  engineLabel: string
}

// ───────────────────────── History and export ─────────────────────────

export interface UsageSummary {
  monthImages: number
  monthCostUsd: number
  totalImages: number
  totalCostUsd: number
  jobs: number
}

export interface ManifestRow {
  file: string
  sku: string
  fabric: string
  angle: Angle
  version: number
  draft: boolean
  status: TaskStatus
  engine: string
  model: string
  costUsd: number | null
  createdAt: number
  note: string
}

// ───────────────────────── Team sync ─────────────────────────

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'offline' | 'error'
  message: string
  lastSyncAt: number | null
  pendingChanges: number
}
