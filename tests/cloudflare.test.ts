import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { CloudflareProvider } from '../src/main/providers/cloudflare.ts'
import { ProviderError } from '../src/main/providers/types.ts'

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), Buffer.from('pixels')])
const req = { prompt: 'p', images: [{ name: 'a.jpg', mime: 'image/jpeg', data: Buffer.from('x') }, { name: 'b.jpg', mime: 'image/jpeg', data: Buffer.from('y') }], size: '1024x1024' as const, quality: 'auto' as const, inputFidelity: 'auto' as const }

async function api(status: number, body: unknown) {
  let seen = { url: '', auth: '', ct: '', body: '' }
  const srv = createServer((r, res) => {
    let b = ''
    r.on('data', (c) => (b += c))
    r.on('end', () => {
      seen = { url: r.url ?? '', auth: String(r.headers.authorization), ct: String(r.headers['content-type']), body: b }
      res.statusCode = status
      res.end(JSON.stringify(body))
    })
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  return { srv, seen: () => seen, baseUrl: `http://127.0.0.1:${(srv.address() as { port: number }).port}/client/v4` }
}

test('sends the pictures as multipart fields and reads the picture back', async () => {
  const a = await api(200, { success: true, result: { image: png.toString('base64') } })
  const p = new CloudflareProvider({ apiKey: 'tok', accountId: 'acc1', model: '@cf/black-forest-labs/flux-2-klein-4b', baseUrl: a.baseUrl })
  const r = await p.edit(req)
  assert.equal(r.mime, 'image/png')
  const s = a.seen()
  assert.equal(s.url, '/client/v4/accounts/acc1/ai/run/@cf/black-forest-labs/flux-2-klein-4b')
  assert.equal(s.auth, 'Bearer tok')
  assert.match(s.ct, /^multipart\/form-data/)
  for (const f of ['prompt', 'width', 'height', 'input_image_0', 'input_image_1']) assert.ok(s.body.includes(`name="${f}"`), f)
  a.srv.close()
})

test('an used-up daily allowance is explained and is not retried', async () => {
  const a = await api(429, { success: false, errors: [{ message: 'you have used up your daily free allocation of 10,000 neurons' }] })
  const p = new CloudflareProvider({ apiKey: 'tok', accountId: 'acc1', model: 'm', baseUrl: a.baseUrl })
  await assert.rejects(p.edit(req), (e: unknown) => e instanceof ProviderError && e.kind === 'billing' && !e.retryable)
  a.srv.close()
})
