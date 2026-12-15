import type { KeyStatus, KeyStatuses, SecretName } from '../../shared/types.ts'
import { readJson, writeJson } from '../util/atomicJson.ts'

// The operating system's protection (Windows DPAPI via Electron's safeStorage), injected for tests.
export interface SecretBackend {
  isAvailable(): boolean
  encrypt(plain: string): string // returns base64
  decrypt(encoded: string): string
}

interface StoredSecret {
  value: string // encrypted, base64
  last4: string
}

type SecretFile = Partial<Record<SecretName, StoredSecret>>

const NAMES: SecretName[] = ['openai', 'gemini', 'bfl', 'cloudflare', 'custom', 'huggingface', 'team']

// Keys are only ever stored encrypted. If the system cannot encrypt, saving is refused.
export class SecretVault {
  private data: SecretFile = {}
  private loaded = false
  private readonly file: string
  private readonly backend: SecretBackend

  constructor(file: string, backend: SecretBackend) {
    this.file = file
    this.backend = backend
  }

  private async ensure(): Promise<void> {
    if (this.loaded) return
    this.data = await readJson<SecretFile>(this.file, {})
    this.loaded = true
  }

  private statusOf(name: SecretName): KeyStatus {
    const s = this.data[name]
    return { saved: Boolean(s), last4: s?.last4 ?? null, canProtect: this.backend.isAvailable() }
  }

  async statuses(): Promise<KeyStatuses> {
    await this.ensure()
    return {
      openai: this.statusOf('openai'),
      gemini: this.statusOf('gemini'),
      bfl: this.statusOf('bfl'),
      cloudflare: this.statusOf('cloudflare'),
      custom: this.statusOf('custom'),
      huggingface: this.statusOf('huggingface'),
      team: this.statusOf('team')
    }
  }

  async save(name: SecretName, value: string): Promise<KeyStatuses> {
    await this.ensure()
    if (!NAMES.includes(name)) throw new Error('Unknown key name.')
    const trimmed = value.trim()
    if (trimmed.length < 8 || /\s/.test(trimmed)) throw new Error('That does not look like a valid key. Paste the key only, without spaces.')
    if (!this.backend.isAvailable()) {
      throw new Error('This computer cannot protect saved keys, so the key was not saved.')
    }
    this.data[name] = { value: this.backend.encrypt(trimmed), last4: trimmed.slice(-4) }
    await writeJson(this.file, this.data)
    return this.statuses()
  }

  async remove(name: SecretName): Promise<KeyStatuses> {
    await this.ensure()
    delete this.data[name]
    await writeJson(this.file, this.data)
    return this.statuses()
  }

  // For use inside the main process only. Never sent to the interface.
  async get(name: SecretName): Promise<string | null> {
    await this.ensure()
    const s = this.data[name]
    if (!s) return null
    try {
      return this.backend.decrypt(s.value)
    } catch {
      return null
    }
  }
}
