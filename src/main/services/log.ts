import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 1_000_000
let file: string | null = null

// Removes anything that looks like a key or token, and the Windows user name, before text is saved or shared.
export function redact(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-…')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, 'AIza…')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1…')
    .replace(/(x-key|api[_-]?key|token)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1$2…')
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/gi, '$1<user>')
}

export function initLog(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'reweave.log')
    if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, join(dir, 'reweave.old.log'))
  } catch {
    file = null
  }
}

export function log(level: 'info' | 'warn' | 'error', message: string): void {
  if (!file) return
  try {
    appendFileSync(file, `${new Date().toISOString()} ${level.toUpperCase()} ${redact(message)}\n`)
  } catch {
    // Logging must never break the app.
  }
}

export function readLogTail(lines = 150): string {
  if (!file || !existsSync(file)) return '(no log yet)'
  return readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n')
}

export function installCrashLogging(): void {
  process.on('uncaughtException', (e) => log('error', `Uncaught: ${e.stack ?? e.message}`))
  process.on('unhandledRejection', (e) => log('error', `Unhandled rejection: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`))
}

export function diagnosticsText(info: Record<string, unknown>): string {
  const head = Object.entries(info).map(([k, v]) => `${k}: ${String(v)}`).join('\n')
  return redact(`Reweave diagnostics\n${head}\n\n--- recent log ---\n${readLogTail()}`)
}
