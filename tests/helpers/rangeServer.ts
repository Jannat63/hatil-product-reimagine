import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface RangeServerOptions {
  data: Buffer
  // Close the connection after this many bytes on the first request, to simulate a network drop.
  dropFirstAfter?: number
  // Pretend Range is not supported (always answer 200 with the full body).
  ignoreRange?: boolean
  // Pause between 16 KB chunks, so a test can pause or cancel mid-download.
  chunkDelayMs?: number
  // Requests for other paths answer with this status.
  extra?: (req: IncomingMessage, res: ServerResponse) => boolean
}

export interface RangeServer {
  url: string
  requests: { range: string | undefined; auth: string | undefined }[]
  close(): Promise<void>
}

export async function startRangeServer(opts: RangeServerOptions): Promise<RangeServer> {
  const requests: RangeServer['requests'] = []
  let first = true
  const server: Server = createServer((req, res) => {
    if (opts.extra?.(req, res)) return
    if (!req.url?.startsWith('/file.bin')) {
      res.writeHead(404).end()
      return
    }
    requests.push({ range: req.headers.range, auth: req.headers.authorization })
    const total = opts.data.length
    let start = 0
    let status = 200
    const m = /^bytes=(\d+)-/.exec(req.headers.range ?? '')
    if (m && !opts.ignoreRange) {
      start = Number(m[1])
      if (start >= total) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end()
        return
      }
      status = 206
    }
    const body = opts.data.subarray(start)
    const headers: Record<string, string | number> = { 'Content-Length': body.length, 'Accept-Ranges': 'bytes' }
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${total - 1}/${total}`
    res.writeHead(status, headers)
    const dropAt = first && opts.dropFirstAfter !== undefined ? opts.dropFirstAfter : null
    first = false
    let sent = 0
    const step = (): void => {
      if (res.destroyed) return
      if (dropAt !== null && sent >= dropAt) {
        res.destroy()
        return
      }
      const end = Math.min(body.length, sent + 16 * 1024, dropAt !== null ? Math.max(dropAt, sent + 1) : body.length)
      res.write(body.subarray(sent, end))
      sent = end
      if (sent >= body.length) {
        res.end()
        return
      }
      if (opts.chunkDelayMs) setTimeout(step, opts.chunkDelayMs)
      else setImmediate(step)
    }
    step()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/file.bin`,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()) })
  }
}
