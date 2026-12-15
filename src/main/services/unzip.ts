import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'

// Unpacks a zip file into a folder. Entries that would land outside the folder, and links, are refused.
export function unzip(zipPath: string, dir: string): Promise<void> {
  const root = resolve(dir)
  return new Promise<void>((done, fail) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) return fail(openError ?? new Error('Could not open the zip file.'))
      const stop = (error: Error): void => {
        zip.close()
        fail(error)
      }
      zip.on('error', stop)
      zip.on('end', done)
      zip.on('entry', (entry: yauzl.Entry) => {
        const out = resolve(root, entry.fileName)
        if (out !== root && !out.startsWith(root + sep)) return stop(new Error(`The zip file contains an unsafe path: ${entry.fileName}`))
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000
        if (mode === 0o120000) return stop(new Error(`The zip file contains a link, which is not allowed: ${entry.fileName}`))
        if (entry.fileName.endsWith('/')) {
          mkdir(out, { recursive: true }).then(() => zip.readEntry(), stop)
          return
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return stop(streamError ?? new Error('Could not read the zip file.'))
          mkdir(dirname(out), { recursive: true })
            .then(() => pipeline(stream, createWriteStream(out)))
            .then(() => zip.readEntry(), stop)
        })
      })
      zip.readEntry()
    })
  })
}
