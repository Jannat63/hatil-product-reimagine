import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'

export interface HubRepo {
  gated?: boolean
  license?: string
  files: Record<string, Buffer> // path -> content
  lfs?: boolean // report sha256 for files (default true)
}

export interface Hub {
  baseUrl: string
  hits: string[]
  authSeen: (string | undefined)[]
  close(): Promise<void>
}

// A stand-in for Hugging Face: file lists, model info and ranged file downloads.
export async function startMockHub(repos: Record<string, HubRepo>, extraRoutes?: (url: URL, res: import('node:http').ServerResponse, req: import('node:http').IncomingMessage) => boolean): Promise<Hub> {
  const hits: string[] = []
  const authSeen: (string | undefined)[] = []
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    hits.push(url.pathname)
    authSeen.push(req.headers.authorization)
    if (extraRoutes?.(url, res, req)) return
    const m = /^\/api\/models\/(.+?)(\/tree\/[^/]+)?$/.exec(url.pathname)
    if (m) {
      const repo = repos[m[1]]
      if (!repo) return void res.writeHead(404).end()
      if (m[2]) {
        const entries = Object.entries(repo.files).map(([path, data]) => ({
          type: 'file',
          path,
          size: data.length,
          ...(repo.lfs === false ? {} : { lfs: { oid: createHash('sha256').update(data).digest('hex'), size: data.length } })
        }))
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(entries))
      } else {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: m[1], gated: repo.gated ?? false, cardData: { license: repo.license ?? 'apache-2.0' } }))
      }
      return
    }
    const f = /^\/(.+?\/.+?)\/resolve\/([^/]+)\/(.+)$/.exec(url.pathname)
    if (f) {
      const repo = repos[f[1]]
      const data = repo?.files[decodeURIComponent(f[3])]
      if (!repo || !data) return void res.writeHead(404).end()
      if (repo.gated && !req.headers.authorization) return void res.writeHead(401).end()
      const range = /^bytes=(\d+)-/.exec(req.headers.range ?? '')
      const start = range ? Number(range[1]) : 0
      const body = data.subarray(start)
      res.writeHead(range ? 206 : 200, {
        'content-length': body.length,
        ...(range ? { 'content-range': `bytes ${start}-${data.length - 1}/${data.length}` } : {})
      })
      res.end(body)
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    hits,
    authSeen,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()) })
  }
}
