import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { LocalJobProvider } from '../src/main/providers/localJobs.ts'
import { ProviderError } from '../src/main/providers/types.ts'

const png = Buffer.from('fake-picture')
const fallback = { id: 'x', label: 'x', model: '', maxReferenceImages: 4, test: async () => ({ ok: true }) as never, edit: async () => { throw new Error('unused') } }

async function engine(polls: number) {
  const seen: string[] = []
  let n = 0
  const srv = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push(`${req.method} ${req.url}`)
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/sdcpp/v1/img_gen') return res.end(JSON.stringify({ id: 'job1', status: 'queued' }))
      if (req.url === '/sdcpp/v1/jobs/job1/cancel') return res.end('{}')
      n++
      res.end(JSON.stringify(n < polls ? { status: 'generating' } : { status: 'completed', result: { images: [{ b64_json: png.toString('base64') }] } }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`
  return { srv, seen, baseUrl }
}
const req = { prompt: 'p', images: [{ name: 'a.jpg', mime: 'image/jpeg', data: Buffer.from('x') }], size: '768x768' as const, quality: 'auto' as const, inputFidelity: 'auto' as const }

test('a slow render is polled until it finishes', async () => {
  const e = await engine(3)
  const p = new LocalJobProvider({ baseUrl: e.baseUrl, apiKey: null, maxReferenceImages: 4, fallback, pollMs: 5 })
  const r = await p.edit(req)
  assert.equal(r.image.toString(), 'fake-picture')
  assert.equal(e.seen.filter((s) => s.startsWith('GET')).length, 3)
  e.srv.close()
})

test('cancel reaches the engine and stops the wait', async () => {
  const e = await engine(1e9)
  const p = new LocalJobProvider({ baseUrl: e.baseUrl, apiKey: null, maxReferenceImages: 4, fallback, pollMs: 5 })
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 40)
  await assert.rejects(p.edit({ ...req, signal: ac.signal }), (err: unknown) => err instanceof ProviderError && err.kind === 'canceled')
  await new Promise((r) => setTimeout(r, 30))
  assert.ok(e.seen.includes('POST /sdcpp/v1/jobs/job1/cancel'))
  e.srv.close()
})
