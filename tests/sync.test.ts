import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeamServer } from '../server/server.mjs'
import { Library } from '../src/main/services/library.ts'
import { SyncService, testServer } from '../src/main/services/sync.ts'
import { defaultSettings } from '../src/main/services/settings.ts'
import { getFreePort } from '../src/main/engine/localEngine.ts'
import type { Settings, SyncStatus } from '../src/shared/types.ts'
import { makeImage } from './helpers/images.ts'

const TOKEN = 'team-token-for-tests'

async function waitFor(fn: () => Promise<boolean> | boolean, ms = 8000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error(`timed out waiting for ${what}`)
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'rw-sync-'))
  const dataDir = join(root, 'server-data')
  const port = await getFreePort()
  let server = await createTeamServer({ dataDir, token: TOKEN })
  await server.listen(port, '127.0.0.1')
  const url = `http://127.0.0.1:${port}`
  await mkdir(join(root, 'src'))

  const computers: { sync: SyncService }[] = []
  const computer = (name: string, token = TOKEN) => {
    const settings: Settings = defaultSettings()
    settings.team = { displayName: name, mode: 'server', serverUrl: url }
    const lib = new Library(() => join(root, `${name}-library`), join(root, `${name}-recent.json`))
    const statuses: SyncStatus[] = []
    const sync = new SyncService({ library: lib, getSettings: () => settings, getToken: async () => token, stateFile: join(root, `${name}-sync.json`), onStatus: (s) => statuses.push(s), pollMs: 600_000 })
    const add = async (code: string, color = '#8a3b2f'): Promise<string> => {
      const p = join(root, 'src', `${name}-${code}.jpg`)
      await makeImage(p, { color })
      await lib.import([p].map((x) => x))
      return (await lib.list()).fabrics.find((f) => f.code === `${name}-${code}`)!.id
    }
    const c = { name, lib, sync, settings, statuses, add }
    computers.push(c)
    return c
  }
  return {
    root, url, port, dataDir, computer,
    restartServer: async () => { server = await createTeamServer({ dataDir, token: TOKEN }); await server.listen(port, '127.0.0.1') },
    stopServer: () => server.close(),
    // Every simulated computer is stopped (and any running sync has finished) before the folders are removed.
    cleanup: async () => { await Promise.all(computers.map((c) => c.sync.stop())); await server.close().catch(() => undefined); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
  }
}

test('sync: a fabric uploaded on one computer arrives, with its picture, on another', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    const b = w.computer('bob')
    await a.add('HF-1')
    await a.add('HF-2')
    await a.sync.configure()
    await waitFor(async () => a.sync.getStatus().state === 'idle', 8000, 'alice idle')
    await b.sync.configure()
    await waitFor(async () => (await b.lib.list()).fabrics.length === 2, 8000, 'bob has 2 fabrics')
    const fabrics = (await b.lib.list()).fabrics
    assert.deepEqual(fabrics.map((f) => f.code), ['alice-HF-1', 'alice-HF-2'])
    const img = await readFile(await b.lib.filePath(fabrics[0].id, 'image'))
    assert.ok(img.length > 500, 'the full picture was downloaded')
    assert.ok((await readFile(await b.lib.filePath(fabrics[0].id, 'thumb'))).length > 100)
    assert.ok(fabrics[0].avg !== null)
  } finally {
    await w.cleanup()
  }
})

test('sync: marking a fabric out of stock on one computer shows on the other within moments, with who did it', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    const b = w.computer('bob')
    const id = await a.add('HF-1')
    await a.sync.configure()
    await b.sync.configure()
    await waitFor(async () => (await b.lib.list()).fabrics.length === 1, 8000, 'bob received the fabric')
    assert.equal((await b.lib.list()).fabrics[0].inStock, true)

    await a.lib.setStock([id], false, 'Alice')
    a.sync.schedule(0)
    // nobody presses anything on Bob's side: the live connection brings the change
    await waitFor(async () => (await b.lib.list()).fabrics[0].inStock === false, 8000, 'bob sees out of stock')
    const f = (await b.lib.list()).fabrics[0]
    assert.equal(f.stockUpdatedBy, 'alice', 'the name comes from the server-side record of who changed it')

    // and Bob turns it back on
    await b.lib.setStock([f.id], true, 'Bob')
    b.sync.schedule(0)
    await waitFor(async () => (await a.lib.list()).fabrics[0].inStock === true, 8000, 'alice sees in stock again')
    assert.equal((await a.lib.list()).fabrics[0].stockUpdatedBy, 'bob')
  } finally {
    await w.cleanup()
  }
})

test('sync: removing a fabric on one computer removes it on the other; a rename travels too', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    const b = w.computer('bob')
    const id1 = await a.add('KEEP')
    const id2 = await a.add('GONE')
    await a.sync.configure()
    await b.sync.configure()
    await waitFor(async () => (await b.lib.list()).fabrics.length === 2, 8000, 'bob has both')
    await a.lib.remove(id2)
    await a.lib.rename(id1, 'RENAMED-1')
    a.sync.schedule(0)
    await waitFor(async () => {
      const l = (await b.lib.list()).fabrics
      return l.length === 1 && l[0].code === 'RENAMED-1'
    }, 8000, 'bob sees the removal and the rename')
  } finally {
    await w.cleanup()
  }
})

test('sync: when two people add the same fabric code, the team keeps one and nobody loses the library', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    const b = w.computer('bob')
    const pa = join(w.root, 'src', 'HF-SAME.jpg')
    await makeImage(pa, { color: '#ff0000' })
    await a.lib.import([pa])
    await makeImage(pa, { color: '#0000ff' })
    await b.lib.import([pa])
    await a.sync.configure()
    await waitFor(() => a.sync.getStatus().state === 'idle', 8000, 'alice idle')
    await b.sync.configure()
    await waitFor(async () => b.sync.getStatus().state === 'idle' && (await b.lib.list()).fabrics.length === 1, 8000, 'bob settled')
    const mineA = (await a.lib.list()).fabrics
    const mineB = (await b.lib.list()).fabrics
    assert.equal(mineA.length, 1)
    assert.equal(mineB.length, 1)
    assert.equal(mineA[0].id, mineB[0].id, 'both end up with the same fabric')
    assert.ok(mineB[0].avg![0] > 200, 'the first upload (red) is the one kept')
  } finally {
    await w.cleanup()
  }
})

test('sync: working offline keeps changes safe and sends them when the server returns', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    const b = w.computer('bob')
    const id = await a.add('HF-1')
    await a.sync.configure()
    await b.sync.configure()
    await waitFor(async () => (await b.lib.list()).fabrics.length === 1, 8000, 'bob has it')

    await w.stopServer()
    await a.lib.setStock([id], false, 'Alice')
    await a.sync.syncNow()
    assert.equal(a.sync.getStatus().state, 'offline')
    assert.match(a.sync.getStatus().message, /kept here/)
    assert.equal((await a.lib.list()).fabrics[0].inStock, false, 'the change is not lost')

    await w.restartServer()
    await a.sync.syncNow()
    assert.equal(a.sync.getStatus().state, 'idle')
    await b.sync.syncNow()
    assert.equal((await b.lib.list()).fabrics[0].inStock, false)
  } finally {
    await w.cleanup()
  }
})

test('sync: a wrong team token is reported clearly and changes nothing', async () => {
  const w = await world()
  try {
    const bad = w.computer('mallory', 'wrong-token-value')
    await bad.add('X')
    await bad.sync.configure()
    await waitFor(() => bad.sync.getStatus().state === 'error', 8000, 'error state')
    assert.match(bad.sync.getStatus().message, /token was rejected/)
    await bad.sync.stop()
    const good = w.computer('carol')
    await good.sync.configure()
    await waitFor(() => good.sync.getStatus().state === 'idle', 8000, 'carol idle')
    assert.equal((await good.lib.list()).fabrics.length, 0)
  } finally {
    await w.cleanup()
  }
})

test('sync: not configured means off; test connection explains each failure', async () => {
  const w = await world()
  try {
    const a = w.computer('alice')
    a.settings.team.mode = 'off'
    await a.sync.configure()
    assert.equal(a.sync.getStatus().state, 'off')
    assert.deepEqual((await testServer(w.url, TOKEN)).ok, true)
    assert.match((await testServer(w.url, 'nope-nope-nope')).message, /did not accept the team token/)
    assert.match((await testServer(w.url, undefined)).message, /Enter the team token/)
    assert.match((await testServer('ftp://x', TOKEN)).message, /http:\/\//)
    assert.match((await testServer('http://127.0.0.1:1', TOKEN)).message, /Could not reach/)
    const { createServer } = await import('node:http')
    const imposter = createServer((_q, r) => r.end('hi'))
    await new Promise<void>((x) => imposter.listen(0, '127.0.0.1', x))
    const other = await testServer(`http://127.0.0.1:${(imposter.address() as { port: number }).port}`, TOKEN)
    imposter.close()
    assert.match(other.message, /not a Reweave team server/)
  } finally {
    await w.cleanup()
  }
})
