import type { LocalBackend } from './types.ts'

export interface ServerArgsInput {
  backend: LocalBackend | 'cpu'
  port: number
  apiKey: string
  files: { diffusion_model?: string; llm?: string; llm_vision?: string; vae?: string }
  offloadToCpu: boolean
  flashAttention: boolean
  steps: number | null
  cfgScale: number | null
  sampler: string | null
  scheduler: string | null
  extraArgs: string
}

// Splits a command line the way a shell would, honoring single and double quotes.
export function splitArgs(text: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let has = false
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
    }
  }
  if (has || cur) out.push(cur)
  return out
}

// Builds the sd-server command line. Paths are passed as separate arguments, never through a shell.
export function buildServerArgs(input: ServerArgsInput): string[] {
  const a: string[] = ['--listen-ip', '127.0.0.1', '--listen-port', String(input.port), '--api-key', input.apiKey]
  const f = input.files
  if (f.diffusion_model) a.push('--diffusion-model', f.diffusion_model)
  if (f.llm) a.push('--llm', f.llm)
  if (f.llm_vision) a.push('--llm_vision', f.llm_vision)
  if (f.vae) a.push('--vae', f.vae)
  // GPU builds pick their device on their own. Only the CPU choice is forced.
  if (input.backend === 'cpu') a.push('--backend', 'cpu')
  if (input.offloadToCpu) a.push('--offload-to-cpu')
  if (input.flashAttention) a.push('--diffusion-fa')
  if (input.steps !== null) a.push('--steps', String(input.steps))
  if (input.cfgScale !== null) a.push('--cfg-scale', String(input.cfgScale))
  if (input.sampler) a.push('--sampling-method', input.sampler)
  if (input.scheduler) a.push('--scheduler', input.scheduler)
  a.push(...splitArgs(input.extraArgs))
  return a
}
