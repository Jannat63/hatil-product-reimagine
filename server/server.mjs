// Reweave team server. Keeps one shared fabric library (pictures, codes and stock status) for a team and tells
// every connected Reweave app the moment something changes. No outside packages: it runs on plain Node 18 or newer.
//
//   TEAM_TOKEN=a-long-secret DATA_DIR=./data PORT=8787 node server.mjs
import { createServer } from 'node:http'
import { mkdir, readFile, rename, rm, writeFile, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ID_RE = /^[a-z0-9-]{6,64}$/
const MAX_TOMBSTONES = 5000

class Store {
  constructor(dir) {
    this.dir = dir
    this.file = join(dir, 'index.json')
    this.index = { rev: 0, floor: 0, fabrics: {}, deleted: {} }
    this.queue = Promise.resolve()
  }

  async load() {
    await mkdir(join(this.dir, 'blobs'), { recursive: true })
    try {
      this.index = JSON.parse(await readFile(this.file, 'utf8'))
    } catch {
      // first start
    }
  }

  // Changes happen one at a time, and the index is replaced atomically, so a crash never leaves half a file.
  run(fn) {
    const next = this.queue.then(async () => {
      const result = await fn(this.index)
      const tmp = `${this.file}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(this.index))
      await rename(tmp, this.file)
      return result
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  blob(id, kind) {
    return join(this.dir, 'blobs', id, kind === 'thumb' ? 'thumb.jpg' : 'image.jpg')
  }
}

function bad(status, error, extra = {}) {
  return Object.assign(new Error(error), { status, body: { error, ...extra } })
}

function b64(value, field, maxBytes) {
  if (typeof value !== 'string' || value.length === 0) throw bad(400, `${field} is required`)
  const buf = Buffer.from(value, 'base64')
  if (buf.length === 0 || buf.length > maxBytes) throw bad(400, `${field} is empty or too large`)
  return buf
}

function cleanCode(raw) {
  const code = String(raw ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!code) throw bad(400, 'code is required')
  return code
}

function codeTaken(index, code, exceptId) {
  const lower = code.toLowerCase()
  return Object.values(index.fabrics).find((f) => f.id !== exceptId && f.code.toLowerCase() === lower)
}

export async function createTeamServer({ dataDir, token, maxBodyMb = 40, maxTombstones = MAX_TOMBSTONES, log = () => {} }) {
  if (!token || token.length < 8) throw new Error('TEAM_TOKEN must be set to a secret of at least 8 characters.')
  const store = new Store(dataDir)
  await store.load()
  const maxBody = maxBodyMb * 1024 * 1024
  const listeners = new Set()
  const tokenBuf = Buffer.from(token)

  const authorized = (req) => {
    const h = req.headers.authorization ?? ''
    const given = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '')
    return given.length === tokenBuf.length && timingSafeEqual(given, tokenBuf)
  }

  const announce = () => {
    const line = `event: rev\ndata: ${JSON.stringify({ rev: store.index.rev })}\n\n`
    for (const res of listeners) res.write(line)
  }

  async function readJson(req) {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > maxBody) throw bad(413, 'The upload is too large.')
      chunks.push(c)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    } catch {
      throw bad(400, 'The request is not valid JSON.')
    }
  }

  const send = (res, status, body) => {
    const text = body === undefined ? '' : JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    res.end(text)
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname.replace(/\/+$/, '')
    if (req.method === 'GET' && path === '/api/v1/health') return send(res, 200, { ok: true, name: 'reweave-team-server', version: 1, rev: store.index.rev })
    if (!authorized(req)) return send(res, 401, { error: 'The team token was not accepted.' })

    if (req.method === 'GET' && path === '/api/v1/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
      res.write(`event: rev\ndata: ${JSON.stringify({ rev: store.index.rev })}\n\n`)
      listeners.add(res)
      const beat = setInterval(() => res.write(': keep-alive\n\n'), 25_000)
      req.on('close', () => {
        clearInterval(beat)
        listeners.delete(res)
      })
      return
    }

    if (req.method === 'GET' && path === '/api/v1/changes') {
      const since = Math.max(0, Number(url.searchParams.get('since') ?? 0) || 0)
      const idx = store.index
      const reset = since !== 0 && since < idx.floor
      const fabrics = Object.values(idx.fabrics).filter((f) => reset || f.rev > since)
      const deleted = reset ? [] : Object.entries(idx.deleted).filter(([, rev]) => rev > since).map(([id]) => id)
      return send(res, 200, { rev: idx.rev, reset, fabrics, deleted })
    }

    const m = /^\/api\/v1\/fabrics\/([^/]+)(?:\/(image|thumb))?$/.exec(path)
    if (!m) return send(res, 404, { error: 'Not found.' })
    const id = decodeURIComponent(m[1])
    if (!ID_RE.test(id)) return send(res, 400, { error: 'Invalid fabric id.' })

    if (req.method === 'GET' && m[2]) {
      const f = store.index.fabrics[id]
      if (!f) return send(res, 404, { error: 'Unknown fabric.' })
      const file = store.blob(id, m[2])
      const st = await stat(file).catch(() => null)
      if (!st) return send(res, 404, { error: 'Missing picture.' })
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': st.size, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' })
      return void createReadStream(file).pipe(res)
    }

    if (req.method === 'PUT' && !m[2]) {
      const body = await readJson(req)
      const code = cleanCode(body.code)
      const image = body.image ? b64(body.image, 'image', maxBody) : null
      const thumb = body.thumb ? b64(body.thumb, 'thumb', maxBody) : null
      const meta = await store.run(async (idx) => {
        const clash = codeTaken(idx, code, id)
        if (clash) throw bad(409, 'code-exists', { existingId: clash.id })
        const old = idx.fabrics[id]
        if (!old && (!image || !thumb)) throw bad(400, 'A new fabric needs an image and a thumbnail.')
        const rev = ++idx.rev
        if (image || thumb) await mkdir(join(store.dir, 'blobs', id), { recursive: true })
        if (image) await writeFile(store.blob(id, 'image'), image)
        if (thumb) await writeFile(store.blob(id, 'thumb'), thumb)
        const next = {
          id,
          code,
          inStock: body.inStock !== false,
          stockUpdatedAt: Number.isFinite(body.stockUpdatedAt) ? body.stockUpdatedAt : (old?.stockUpdatedAt ?? null),
          stockUpdatedBy: typeof body.stockUpdatedBy === 'string' ? body.stockUpdatedBy.slice(0, 40) : (old?.stockUpdatedBy ?? null),
          addedAt: Number.isFinite(body.addedAt) ? body.addedAt : (old?.addedAt ?? Date.now()),
          width: Number.isFinite(body.width) ? body.width : (old?.width ?? 0),
          height: Number.isFinite(body.height) ? body.height : (old?.height ?? 0),
          avg: Array.isArray(body.avg) && body.avg.length === 3 ? body.avg.map(Number) : (old?.avg ?? null),
          rev,
          imageRev: image ? rev : (old?.imageRev ?? rev),
          updatedAt: Date.now(),
          updatedBy: typeof body.updatedBy === 'string' ? body.updatedBy.slice(0, 40) : null
        }
        idx.fabrics[id] = next
        delete idx.deleted[id]
        return next
      })
      announce()
      return send(res, 200, meta)
    }

    if (req.method === 'PATCH' && !m[2]) {
      const body = await readJson(req)
      const meta = await store.run(async (idx) => {
        const old = idx.fabrics[id]
        if (!old) throw bad(404, 'Unknown fabric.')
        const code = body.code === undefined ? old.code : cleanCode(body.code)
        if (code !== old.code && codeTaken(idx, code, id)) throw bad(409, 'code-exists', { existingId: codeTaken(idx, code, id).id })
        const by = typeof body.by === 'string' ? body.by.slice(0, 40) : null
        const rev = ++idx.rev
        const next = { ...old, code, rev, updatedAt: Date.now(), updatedBy: by }
        if (typeof body.inStock === 'boolean' && body.inStock !== old.inStock) {
          next.inStock = body.inStock
          next.stockUpdatedAt = Date.now()
          next.stockUpdatedBy = by
        }
        idx.fabrics[id] = next
        return next
      })
      announce()
      return send(res, 200, meta)
    }

    if (req.method === 'DELETE' && !m[2]) {
      await store.run(async (idx) => {
        if (!idx.fabrics[id]) return
        delete idx.fabrics[id]
        idx.deleted[id] = ++idx.rev
        const ids = Object.keys(idx.deleted)
        if (ids.length > maxTombstones) {
          for (const old of ids.sort((a, b) => idx.deleted[a] - idx.deleted[b]).slice(0, ids.length - maxTombstones)) {
            idx.floor = Math.max(idx.floor, idx.deleted[old])
            delete idx.deleted[old]
          }
        }
        await rm(join(store.dir, 'blobs', id), { recursive: true, force: true })
      })
      announce()
      return send(res, 204)
    }

    return send(res, 405, { error: 'Method not allowed.' })
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) return res.end()
      const status = error?.status ?? 500
      if (status === 500) log('error', error)
      send(res, status, error?.body ?? { error: 'Something went wrong on the server.' })
    })
  })

  return {
    server,
    store,
    listen: (port = 0, host = '0.0.0.0') => new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port))),
    close: () =>
      new Promise((resolve) => {
        for (const res of listeners) res.end()
        listeners.clear()
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.TEAM_TOKEN ?? ''
  if (token.length < 8) {
    console.error('Set TEAM_TOKEN to a secret of at least 8 characters, for example:\n  TEAM_TOKEN=' + randomBytes(18).toString('base64url') + ' node server.mjs')
    process.exit(1)
  }
  const app = await createTeamServer({
    dataDir: process.env.DATA_DIR ?? './data',
    token,
    maxBodyMb: Number(process.env.MAX_UPLOAD_MB ?? 40),
    log: (level, e) => console.error(level, e)
  })
  const port = await app.listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? '0.0.0.0')
  console.log(`Reweave team server listening on port ${port}. Data folder: ${process.env.DATA_DIR ?? './data'}`)
  const stop = async () => { await app.close(); process.exit(0) }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
