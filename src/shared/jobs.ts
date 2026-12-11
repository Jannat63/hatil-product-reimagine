import type { Angle, OutputFormat } from './types.ts'

export const MAX_PHOTOS = 5
export const MAX_FABRICS = 8
export const MAX_DETAIL_PHOTOS = 6

// Looks at a photo's file name for clues about the angle, like "01-Front" or "side-view".
export function guessAngle(fileName: string): Angle | null {
  const n = fileName.toLowerCase()
  if (/(back|rear|behind)/.test(n)) return 'A3'
  if (/(straight|front)/.test(n) && !/(three|quarter|3-?4|34)/.test(n)) return 'A2'
  if (/(side|three|quarter|3-?4|34|angle|45)/.test(n)) return 'A1'
  return null
}

const NEAREST: Record<Angle, Angle[]> = { A1: ['A2', 'A3'], A2: ['A1', 'A3'], A3: ['A1', 'A2'] }

export interface PlanPhoto {
  angle: Angle | null
}

export interface BasePick {
  index: number // index into the photos list
  draft: boolean // true when the requested angle has no photo of its own
}

// Picks which photo to edit for an angle. A photo tagged with that angle is used as is; otherwise the nearest
// angle (or any photo) is the base and the result is marked as a draft reconstruction.
export function pickBase(angle: Angle, photos: PlanPhoto[]): BasePick | null {
  if (photos.length === 0) return null
  const exact = photos.findIndex((p) => p.angle === angle)
  if (exact >= 0) return { index: exact, draft: false }
  for (const a of NEAREST[angle]) {
    const i = photos.findIndex((p) => p.angle === a)
    if (i >= 0) return { index: i, draft: true }
  }
  return { index: 0, draft: true }
}

// A name that is safe as a file or folder name on Windows.
export function fileSafe(text: string, fallback = 'item'): string {
  const cleaned = text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim().slice(0, 80)
  return cleaned || fallback
}

export const extFor = (format: OutputFormat): string => (format === 'jpeg' ? 'jpg' : format)

export function outputName(sku: string, fabric: string, angle: Angle, version: number, ext = 'jpg'): string {
  return `${fileSafe(sku, 'product')}_${fileSafe(fabric, 'fabric')}_${angle}${version > 1 ? `_v${version}` : ''}.${ext}`
}

// Gives repeated labels a suffix so every fabric in a job has a unique name.
export function uniqueLabels(labels: string[]): string[] {
  const seen = new Map<string, number>()
  return labels.map((l) => {
    const key = l.toLowerCase()
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return n === 1 ? l : `${l} (${n})`
  })
}
