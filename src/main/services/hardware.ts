import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import type { GpuInfo, HardwareInfo } from '../../shared/types.ts'

function vendorOf(name: string): GpuInfo['vendor'] {
  if (/nvidia|geforce|quadro|rtx|gtx|tesla/i.test(name)) return 'nvidia'
  if (/\bamd\b|radeon|\bati\b/i.test(name)) return 'amd'
  if (/intel|iris|uhd graphics|arc\b/i.test(name)) return 'intel'
  return 'other'
}

// "NVIDIA GeForce RTX 4070, 12282, 560.94" (one GPU per line, memory in MiB)
export function parseNvidiaSmi(text: string): GpuInfo[] {
  const gpus: GpuInfo[] = []
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split(',').map((s) => s.trim())
    if (parts.length < 2 || !parts[0]) continue
    const mib = Number(parts[1])
    gpus.push({
      name: parts[0],
      vendor: 'nvidia',
      vramGb: Number.isFinite(mib) && mib > 0 ? Math.round((mib / 1024) * 10) / 10 : null,
      driver: parts[2] || null
    })
  }
  return gpus
}

// Windows reports video memory in a 32-bit field, which is wrong for modern cards, so it is not trusted.
export function parseVideoControllers(json: string): GpuInfo[] {
  try {
    const parsed = JSON.parse(json) as unknown
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list
      .filter((g): g is { Name: string; DriverVersion?: string } => typeof g === 'object' && g !== null && typeof (g as { Name?: unknown }).Name === 'string')
      .filter((g) => !/basic render|remote display|virtual|parsec|microsoft/i.test(g.Name))
      .map((g) => ({ name: g.Name, vendor: vendorOf(g.Name), vramGb: null, driver: g.DriverVersion ?? null }))
  } catch {
    return []
  }
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8000, windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout))
  })
}

export async function freeDiskGb(path: string): Promise<number | null> {
  try {
    const s = await statfs(path)
    return Math.round(((s.bavail * s.bsize) / 1024 ** 3) * 10) / 10
  } catch {
    return null
  }
}

export async function detectHardware(diskPath: string): Promise<HardwareInfo> {
  const nvidia = parseNvidiaSmi(await run('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']))
  let gpus = [...nvidia]
  if (process.platform === 'win32') {
    const wmi = parseVideoControllers(
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress'])
    )
    for (const g of wmi) {
      if (g.vendor === 'nvidia' && nvidia.length > 0) continue // nvidia-smi already gave better data
      gpus.push(g)
    }
  }
  const seen = new Set<string>()
  gpus = gpus.filter((g) => (seen.has(g.name) ? false : (seen.add(g.name), true)))
  const cpus = os.cpus()
  return {
    os: `${os.type()} ${os.release()}`,
    cpu: cpus[0]?.model.trim() ?? 'Unknown CPU',
    cpuThreads: cpus.length,
    ramGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    gpus,
    freeDiskGb: await freeDiskGb(diskPath)
  }
}
