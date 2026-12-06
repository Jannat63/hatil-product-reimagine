import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { FileInfo } from '../../shared/types.ts'
import { formatOf, open, thumbnail } from './images.ts'

const ACCEPTED = new Set(['jpeg', 'png', 'webp'])
const MAX_BYTES = 100 * 1024 * 1024

// Reads basic facts about a chosen picture and makes a small preview for the screen.
export async function inspectFile(path: string): Promise<FileInfo> {
  const name = basename(path)
  const base: FileInfo = { path, name, bytes: 0, width: 0, height: 0, thumb: null, error: null }
  try {
    const st = await stat(path)
    if (!st.isFile()) return { ...base, error: 'That is a folder. Choose the pictures themselves.' }
    base.bytes = st.size
    if (st.size > MAX_BYTES) return { ...base, error: 'The file is over 100 MB.' }
    const format = await formatOf(path)
    if (!format || !ACCEPTED.has(format)) return { ...base, error: 'Use a JPEG, PNG or WebP picture.' }
    const meta = await open(path).metadata()
    const swapped = (meta.orientation ?? 1) >= 5
    base.width = (swapped ? meta.height : meta.width) ?? 0
    base.height = (swapped ? meta.width : meta.height) ?? 0
    const thumb = await thumbnail(path, 160)
    return { ...base, thumb: `data:image/jpeg;base64,${thumb.toString('base64')}` }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { ...base, error: code === 'ENOENT' ? 'The file could not be found.' : 'This picture could not be read. Try saving it again as JPEG or PNG.' }
  }
}
