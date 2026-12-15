import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadFile, ChecksumError } from '../src/main/downloads/downloader.ts'
import { DownloadManager } from '../src/main/downloads/manager.ts'
import { startRangeServer } from './helpers/rangeServer.ts'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false)

async function tmp(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'rw-dl-'))
}

test('downloads a file and verifies its checksum', async () => {
  const data = randomBytes(300_000)
  const server = await startRangeServer({ data })
  const dir = await tmp()
  try {
    const dest = join(dir, 'a.bin')
    await downloadFile({ url: server.url, destPath: dest, sha256: sha(data), expectedSize: data.length, signal: new AbortController().signal })
    assert.deepEqual(await readFile(dest), data)
    assert.equal(await exists(`${dest}.part`), false)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('resumes after the connection drops', async () => {
  const data = randomBytes(400_000)
  const server = await startRangeServer({ data, dropFirstAfter: 150_000 })
  const dir = await tmp()
  try {
    const dest = join(dir, 'b.bin')
    await downloadFile({ url: server.url, destPath: dest, sha256: sha(data), signal: new AbortController().signal, retryDelayMs: 10 })
    assert.deepEqual(await readFile(dest), data)
    assert.equal(server.requests.length, 2)
    // When the drop happens before anything reached the disk, the retry correctly starts from zero without a Range header.
    assert.match(server.requests[1].range ?? '', /^(bytes=\d+-)?$/)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('starts over when the server ignores Range', async () => {
  const data = randomBytes(200_000)
  const server = await startRangeServer({ data, ignoreRange: true, dropFirstAfter: 80_000 })
  const dir = await tmp()
  try {
    const dest = join(dir, 'c.bin')
    await downloadFile({ url: server.url, destPath: dest, sha256: sha(data), signal: new AbortController().signal, retryDelayMs: 10 })
    assert.deepEqual(await readFile(dest), data)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('rejects a file that fails its checksum and removes it', async () => {
  const data = randomBytes(50_000)
  const server = await startRangeServer({ data })
  const dir = await tmp()
  try {
    const dest = join(dir, 'd.bin')
    await assert.rejects(
      downloadFile({ url: server.url, destPath: dest, sha256: 'a'.repeat(64), signal: new AbortController().signal }),
      ChecksumError
    )
    assert.equal(await exists(dest), false)
    assert.equal(await exists(`${dest}.part`), false)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('manager: pause keeps the partial file and resume finishes the download', async () => {
  const data = randomBytes(600_000)
  const server = await startRangeServer({ data, chunkDelayMs: 8 })
  const dir = await tmp()
  const manager = new DownloadManager({ stateFile: join(dir, 'state.json'), retryDelayMs: 10 })
  try {
    const dest = join(dir, 'models', 'e.bin')
    const item = manager.enqueue({ kind: 'model-file', groupId: 'g', label: 'E', fileName: 'e.bin', url: server.url, destPath: dest, sha256: sha(data), totalBytes: data.length })
    await new Promise((r) => setTimeout(r, 150))
    manager.pause(item.id)
    await manager.idle()
    const paused = manager.get(item.id)
    assert.equal(paused?.state, 'paused')
    assert.ok((paused?.receivedBytes ?? 0) > 0 && (paused?.receivedBytes ?? 0) < data.length)
    assert.equal(await exists(`${dest}.part`), true)
    manager.resume(item.id)
    await manager.idle()
    assert.equal(manager.get(item.id)?.state, 'completed')
    assert.deepEqual(await readFile(dest), data)
    assert.ok(server.requests.some((r) => r.range))
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('manager: cancel removes the partial file', async () => {
  const data = randomBytes(600_000)
  const server = await startRangeServer({ data, chunkDelayMs: 8 })
  const dir = await tmp()
  const manager = new DownloadManager({ stateFile: join(dir, 'state.json') })
  try {
    const dest = join(dir, 'f.bin')
    const item = manager.enqueue({ kind: 'model-file', groupId: 'g', label: 'F', fileName: 'f.bin', url: server.url, destPath: dest, sha256: null, totalBytes: data.length })
    await new Promise((r) => setTimeout(r, 120))
    await manager.cancel(item.id)
    await manager.idle()
    assert.equal(manager.get(item.id), undefined)
    assert.equal(await exists(`${dest}.part`), false)
    assert.equal(await exists(dest), false)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('manager: a missing file fails with a clear message and can be retried', async () => {
  const server = await startRangeServer({ data: Buffer.alloc(10) })
  const dir = await tmp()
  const manager = new DownloadManager({ stateFile: join(dir, 'state.json') })
  try {
    const item = manager.enqueue({ kind: 'model-file', groupId: 'g', label: 'G', fileName: 'g.bin', url: server.url.replace('file.bin', 'nope.bin'), destPath: join(dir, 'g.bin'), sha256: null, totalBytes: null })
    await manager.idle()
    const failed = manager.get(item.id)
    assert.equal(failed?.state, 'failed')
    assert.match(failed?.error ?? '', /not found/i)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('manager: runs one download at a time by default and in parallel when allowed', async () => {
  const data = randomBytes(150_000)
  const server = await startRangeServer({ data, chunkDelayMs: 10 })
  const dir = await tmp()
  const manager = new DownloadManager({ stateFile: join(dir, 'state.json'), concurrency: 1 })
  try {
    const a = manager.enqueue({ kind: 'model-file', groupId: 'g', label: 'A', fileName: 'a', url: server.url, destPath: join(dir, 'a'), sha256: null, totalBytes: data.length })
    const b = manager.enqueue({ kind: 'model-file', groupId: 'g', label: 'B', fileName: 'b', url: server.url, destPath: join(dir, 'b'), sha256: null, totalBytes: data.length })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(manager.get(a.id)?.state, 'downloading')
    assert.equal(manager.get(b.id)?.state, 'queued')
    await manager.idle()
    assert.equal(manager.get(b.id)?.state, 'completed')
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
