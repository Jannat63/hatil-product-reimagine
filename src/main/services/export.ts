import { createWriteStream } from 'node:fs'
import { basename } from 'node:path'
import * as yazl from 'yazl'
import type { ManifestRow } from '../../shared/types.ts'

const HEADER = ['file', 'format', 'sku', 'fabric', 'angle', 'version', 'draft', 'status', 'engine', 'model', 'cost_usd', 'created', 'note']

function cell(v: string | number | boolean | null): string {
  const t = v === null ? '' : String(v)
  // Quote when needed, and stop spreadsheet programs from running text that starts like a formula.
  const safe = /^[=+\-@]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t) ? `'${t}` : t
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

// A CSV that opens correctly in Excel (UTF-8 with a byte order mark, Windows line ends).
export function manifestCsv(rows: ManifestRow[]): string {
  const lines = [HEADER.join(',')]
  for (const r of rows) {
    lines.push(
      [r.file, (r.file.split('.').pop() ?? '').toLowerCase(), r.sku, r.fabric, r.angle, r.version, r.draft ? 'DRAFT' : 'matched', r.status, r.engine, r.model, r.costUsd, new Date(r.createdAt).toISOString(), r.note].map(cell).join(',')
    )
  }
  return `\ufeff${lines.join('\r\n')}\r\n`
}

export interface ZipEntry {
  name: string // name inside the zip
  path?: string // a file on disk, or
  data?: Buffer // the bytes themselves
}

export function writeZip(dest: string, entries: ZipEntry[], extra: { name: string; data: Buffer }[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile()
    const used = new Set<string>()
    for (const e of entries) {
      let name = e.name
      for (let n = 2; used.has(name.toLowerCase()); n++) name = e.name.replace(/(\.[^.]*)?$/, `-${n}$1`)
      used.add(name.toLowerCase())
      // JPEGs are already compressed, so they are stored as they are.
      if (e.data) zip.addBuffer(e.data, name, { compress: false })
      else if (e.path) zip.addFile(e.path, name, { compress: false })
    }
    for (const e of extra) zip.addBuffer(e.data, e.name)
    const out = createWriteStream(dest)
    out.on('error', reject)
    out.on('close', () => resolve())
    zip.outputStream.on('error', reject)
    zip.outputStream.pipe(out)
    zip.end()
  })
}

export const zipName = (sku: string): string => `${basename(sku).replace(/[\\/:*?"<>|]/g, '-') || 'images'}.zip`
