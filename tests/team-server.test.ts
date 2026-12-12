import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeamServer } from '../server/server.mjs'

const TOKEN = 'test-team-token-123'
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')

async function rig(opts: { maxBodyMb?: number; maxTombstones?: number; dir?: string } = {}) {
  const dir = opts.dir ?? (await mkdtemp(join(tmpdir(), 'rw-srv-')))
  const app = await createTeamServer({ dataDir: dir, token: TOKEN, maxBodyMb: opts.maxBodyMb, maxTombstones: opts.maxTombstones })
  const port = await app.listen(0, '127.0.0.1')
  const base = `http://127.0.0.1:${port}/api/v1`
  const call = async (method: string, path: string, body?: unknown, token: string | null = TOKEN): Promise<{ status: number; json: any; res: Response }> => {
    const res = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null, res }
  }
  const put = (id: string, code: string, extra: Record<string, unknown> = {}) => call('PUT', `/fabrics/${id}`, { code, image: jpg.toString('base64'), thumb: jpg.toString('base64'), width: 10, height: 10, avg: [1, 2, 3], ...extra })
  return { dir, app, base, call, put, cleanup: async () => { await app.close(); if (!opts.dir) await rm(dir, { recursive: true, force: true }) } }
}

test('team server: health is open, everything else needs the team token', async () => {
  const r = await rig()
  try {
    assert.equal((await r.call('GET', '/health', undefined, null)).status, 200)
    assert.equal((await r.call('GET', '/changes', undefined, null)).status, 401)
    assert.equal((await r.call('GET', '/changes', undefined, 'wrong-token-value')).status, 401)
    assert.equal((await r.call('GET', '/changes?since=0')).status, 200)
    await assert.rejects(createTeamServer({ dataDir: r.dir, token: 'short' }), /at least 8/)
  } finally {
    await r.cleanup()
  }
})

test('team server: uploads a fabric, lists it as a change, and serves its pictures', async () => {
  const r = await rig()
  try {
    const bad = await r.call('PUT', '/fabrics/hf-217-aaaaaa', { code: 'HF-217' })
    assert.equal(bad.status, 400)
    const ok = await r.put('hf-217-aaaaaa', 'HF-217', { inStock: true, updatedBy: 'Alice' })
    assert.equal(ok.status, 200)
    assert.deepEqual([ok.json.id, ok.json.code, ok.json.inStock, ok.json.rev, ok.json.imageRev], ['hf-217-aaaaaa', 'HF-217', true, 1, 1])
    const all = await r.call('GET', '/changes?since=0')
    assert.equal(all.json.rev, 1)
    assert.equal(all.json.fabrics.length, 1)
    const none = await r.call('GET', '/changes?since=1')
    assert.deepEqual([none.json.fabrics.length, none.json.deleted.length], [0, 0])
    const img = await fetch(`${r.base}/fabrics/hf-217-aaaaaa/image`, { headers: { authorization: `Bearer ${TOKEN}` } })
    assert.equal(img.status, 200)
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), jpg)
    assert.equal((await fetch(`${r.base}/fabrics/hf-217-aaaaaa/thumb`)).status, 401)
    assert.equal((await r.call('GET', '/fabrics/nope-nope-nope/thumb')).status, 404)
    assert.equal((await r.call('GET', '/fabrics/BAD%20ID/thumb')).status, 400)
  } finally {
    await r.cleanup()
  }
})

test('team server: stock changes are recorded with who and when, and only the changed fabric is reported', async () => {
  const r = await rig()
  try {
    await r.put('fab-one-aaaaaa', 'ONE')
    await r.put('fab-two-bbbbbb', 'TWO')
    const before = Date.now()
    const p = await r.call('PATCH', '/fabrics/fab-one-aaaaaa', { inStock: false, by: 'Bob' })
    assert.equal(p.status, 200)
    assert.equal(p.json.inStock, false)
    assert.equal(p.json.stockUpdatedBy, 'Bob')
    assert.ok(p.json.stockUpdatedAt >= before)
    const ch = await r.call('GET', '/changes?since=2')
    assert.deepEqual(ch.json.fabrics.map((f: any) => f.id), ['fab-one-aaaaaa'])
    // setting the same value again does not claim a new stock change
    const again = await r.call('PATCH', '/fabrics/fab-one-aaaaaa', { inStock: false, by: 'Carol' })
    assert.equal(again.json.stockUpdatedBy, 'Bob')
    assert.equal((await r.call('PATCH', '/fabrics/missing-missing', { inStock: true })).status, 404)
  } finally {
    await r.cleanup()
  }
})

test('team server: two fabrics can never share a code (any letter case)', async () => {
  const r = await rig()
  try {
    await r.put('fab-one-aaaaaa', 'HF-1')
    await r.put('fab-two-bbbbbb', 'HF-2')
    const dup = await r.put('fab-three-cccccc', 'hf-1')
    assert.equal(dup.status, 409)
    assert.equal(dup.json.error, 'code-exists')
    assert.equal(dup.json.existingId, 'fab-one-aaaaaa')
    assert.equal((await r.call('PATCH', '/fabrics/fab-two-bbbbbb', { code: 'HF-1' })).status, 409)
    assert.equal((await r.call('PATCH', '/fabrics/fab-two-bbbbbb', { code: 'HF-22' })).json.code, 'HF-22')
    assert.equal((await r.put('fab-one-aaaaaa', 'HF-1')).status, 200, 'replacing a fabric with its own code is fine')
  } finally {
    await r.cleanup()
  }
})

test('team server: deletions are announced as tombstones and remove the pictures', async () => {
  const r = await rig()
  try {
    await r.put('fab-one-aaaaaa', 'ONE')
    assert.equal((await r.call('DELETE', '/fabrics/fab-one-aaaaaa')).status, 204)
    assert.equal((await r.call('DELETE', '/fabrics/fab-one-aaaaaa')).status, 204, 'deleting twice is harmless')
    const ch = await r.call('GET', '/changes?since=1')
    assert.deepEqual(ch.json.deleted, ['fab-one-aaaaaa'])
    assert.equal((await r.call('GET', '/fabrics/fab-one-aaaaaa/image')).status, 404)
    await assert.rejects(stat(join(r.dir, 'blobs', 'fab-one-aaaaaa')))
    // the same id can come back
    await r.put('fab-one-aaaaaa', 'ONE')
    assert.deepEqual((await r.call('GET', '/changes?since=0')).json.fabrics.map((f: any) => f.id), ['fab-one-aaaaaa'])
  } finally {
    await r.cleanup()
  }
})

test('team server: a computer that was away too long is told to start over', async () => {
  const r = await rig({ maxTombstones: 2 })
  try {
    for (let i = 1; i <= 5; i++) await r.put(`fab-${i}-aaaaaaa`, `F${i}`)
    for (let i = 1; i <= 4; i++) await r.call('DELETE', `/fabrics/fab-${i}-aaaaaaa`)
    const stale = await r.call('GET', '/changes?since=2')
    assert.equal(stale.json.reset, true)
    assert.deepEqual(stale.json.fabrics.map((f: any) => f.id), ['fab-5-aaaaaaa'])
    assert.equal((await r.call('GET', '/changes?since=0')).json.reset, false)
  } finally {
    await r.cleanup()
  }
})

test('team server: connected apps are told about changes at once (live events)', async () => {
  const r = await rig()
  try {
    const ac = new AbortController()
    const res = await fetch(`${r.base}/events`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: ac.signal })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
    const reader = res.body!.getReader()
    const seen: string[] = []
    const decoder = new TextDecoder()
    const pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          seen.push(decoder.decode(value))
        }
      } catch { /* aborted */ }
    })()
    await new Promise((x) => setTimeout(x, 100))
    await r.put('fab-one-aaaaaa', 'ONE')
    await r.call('PATCH', '/fabrics/fab-one-aaaaaa', { inStock: false, by: 'A' })
    await new Promise((x) => setTimeout(x, 150))
    ac.abort()
    await pump
    const text = seen.join('')
    assert.match(text, /event: rev\ndata: {"rev":0}/, 'the current revision is sent on connect')
    assert.match(text, /data: {"rev":1}/)
    assert.match(text, /data: {"rev":2}/)
    assert.equal((await fetch(`${r.base}/events`)).status, 401)
  } finally {
    await r.cleanup()
  }
})

test('team server: data survives a restart and revisions keep counting up', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rw-srv-keep-'))
  try {
    const a = await rig({ dir })
    await a.put('fab-one-aaaaaa', 'ONE')
    await a.call('PATCH', '/fabrics/fab-one-aaaaaa', { inStock: false, by: 'A' })
    await a.cleanup()
    const b = await rig({ dir })
    const ch = await b.call('GET', '/changes?since=0')
    assert.equal(ch.json.rev, 2)
    assert.equal(ch.json.fabrics[0].inStock, false)
    const next = await b.put('fab-two-bbbbbb', 'TWO')
    assert.equal(next.json.rev, 3)
    await b.cleanup()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('team server: oversized uploads are refused', async () => {
  const r = await rig({ maxBodyMb: 0.001 })
  try {
    const res = await r.put('fab-one-aaaaaa', 'ONE', { image: Buffer.alloc(5000, 1).toString('base64') })
    assert.equal(res.status, 413)
  } finally {
    await r.cleanup()
  }
})
