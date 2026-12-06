import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { LocalEngine, getFreePort } from '../src/main/engine/localEngine.ts'
import { OpenAICompatible } from '../src/main/providers/openai.ts'
import { GeminiProvider } from '../src/main/providers/gemini.ts'
import { BflProvider } from '../src/main/providers/bfl.ts'
import { ProviderError, type EditRequest } from '../src/main/providers/types.ts'
import { parseMultipart, readBody, type Part } from './helpers/multipart.ts'

const FAKE = fileURLToPath(new URL('./fixtures/fake-sd-server.mjs', import.meta.url))
// A valid 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

// ───────────── local engine process ─────────────

test('engine: starts, becomes ready, exposes logs, and stops', async () => {
  const engine = new LocalEngine({ pollMs: 50 })
  const port = await getFreePort()
  const states: string[] = []
  engine.onStatus((s) => states.push(s.state))
  const st = await engine.start({ exePath: process.execPath, args: [FAKE, '--listen-port', String(port), '--api-key', 'secret', '--steps', '4'], cwd: process.cwd(), port, apiKey: 'secret' })
  assert.equal(st.state, 'running')
  assert.equal(st.baseUrl, `http://127.0.0.1:${port}/v1`)
  assert.ok(st.pid)
  const res = await fetch(`${st.baseUrl}/models`, { headers: { Authorization: 'Bearer secret' } })
  assert.equal(res.status, 200)
  assert.ok(engine.logs().some((l) => l.includes('--steps')))
  await assert.rejects(engine.start({ exePath: process.execPath, args: [FAKE], cwd: process.cwd(), port, apiKey: 'x' }), /already running/)
  const stopped = await engine.stop()
  assert.equal(stopped.state, 'stopped')
  assert.deepEqual(states.slice(0, 2), ['starting', 'starting'])
  assert.ok(states.includes('running') && states.includes('stopping') && states.at(-1) === 'stopped')
  await assert.rejects(fetch(`${st.baseUrl}/models`))
})

test('engine: a crash on start is reported with the last log lines', async () => {
  const engine = new LocalEngine({ pollMs: 50 })
  const port = await getFreePort()
  const st = await engine.start({ exePath: process.execPath, args: [FAKE, '--fail-start'], cwd: process.cwd(), port, apiKey: 'k' })
  assert.equal(st.state, 'error')
  assert.match(st.message, /failed to load model/)
  assert.match(st.message, /exit code 3/)
})

test('engine: gives up with a clear message if it never becomes ready', async () => {
  const engine = new LocalEngine({ pollMs: 50, healthTimeoutMs: 400 })
  const port = await getFreePort()
  const st = await engine.start({ exePath: process.execPath, args: [FAKE, '--listen-port', String(port), '--api-key', 'k', '--delay-ms', '5000'], cwd: process.cwd(), port, apiKey: 'k' })
  assert.equal(st.state, 'error')
  assert.match(st.message, /did not become ready/)
  assert.equal(engine.status().pid, null)
})

test('engine: a program that does not exist gives a plain error', async () => {
  const engine = new LocalEngine({ pollMs: 20 })
  const port = await getFreePort()
  const st = await engine.start({ exePath: '/no/such/program', args: [], cwd: process.cwd(), port, apiKey: 'k' })
  assert.equal(st.state, 'error')
  assert.match(st.message, /Could not start/)
})

// ───────────── providers ─────────────

interface Seen {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: Buffer
}

async function mockApi(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen) => void | Promise<void>): Promise<{ url: string; seen: Seen[]; close(): Promise<void> }> {
  const seen: Seen[] = []
  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req)
    const s: Seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body }
    seen.push(s)
    await handler(req, res, s)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()) }) }
}

const json = (res: ServerResponse, status: number, body: unknown): void => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

function request(over: Partial<EditRequest> = {}): EditRequest {
  return {
    prompt: 'Replace the fabric.',
    images: [
      { name: 'photo.png', mime: 'image/png', data: PNG },
      { name: 'swatch.png', mime: 'image/png', data: PNG },
      { name: 'detail.png', mime: 'image/png', data: PNG }
    ],
    size: '1024x1024',
    quality: 'medium',
    inputFidelity: 'auto',
    ...over
  }
}

const fields = (parts: Part[], name: string): Part[] => parts.filter((p) => p.name === name)
const text = (parts: Part[], name: string): string | undefined => fields(parts, name)[0]?.data.toString()

test('openai: sends the images, prompt and options in the format the API expects', async () => {
  const api = await mockApi((req, res, seen) => {
    if (req.url === '/v1/images/edits') return json(res, 200, { data: [{ b64_json: PNG.toString('base64') }], usage: { total_tokens: 5 } })
    void seen
    json(res, 404, {})
  })
  try {
    const p = new OpenAICompatible({ baseUrl: `${api.url}/v1`, apiKey: 'sk-test', model: 'gpt-image-1', flavor: 'openai' })
    const out = await p.edit(request())
    assert.equal(out.mime, 'image/png')
    assert.deepEqual(out.image, PNG)
    assert.deepEqual(out.usage, { total_tokens: 5 })
    const seen = api.seen[0]
    assert.equal(seen.headers.authorization, 'Bearer sk-test')
    const parts = parseMultipart(seen.body, seen.headers['content-type'] ?? '')
    assert.equal(fields(parts, 'image[]').length, 3)
    assert.equal(fields(parts, 'image[]')[0].filename, 'photo.png')
    assert.equal(text(parts, 'model'), 'gpt-image-1')
    assert.equal(text(parts, 'prompt'), 'Replace the fabric.')
    assert.equal(text(parts, 'quality'), 'medium')
    assert.equal(text(parts, 'size'), '1024x1024')
    assert.equal(text(parts, 'input_fidelity'), 'high')
  } finally {
    await api.close()
  }
})

test('openai: leaves out input_fidelity for models that do not take it, and honors "off"', async () => {
  const api = await mockApi((_req, res) => json(res, 200, { data: [{ b64_json: PNG.toString('base64') }] }))
  try {
    for (const [model, fidelity, expected] of [['gpt-image-1-mini', 'auto', undefined], ['gpt-image-2', 'auto', undefined], ['gpt-image-1.5', 'off', undefined], ['gpt-image-1.5', 'low', 'low']] as const) {
      api.seen.length = 0
      await new OpenAICompatible({ baseUrl: `${api.url}/v1`, apiKey: 'k', model, flavor: 'openai' }).edit(request({ inputFidelity: fidelity }))
      const parts = parseMultipart(api.seen[0].body, api.seen[0].headers['content-type'] ?? '')
      assert.equal(text(parts, 'input_fidelity'), expected, `${model} ${fidelity}`)
    }
  } finally {
    await api.close()
  }
})

test('openai-compatible (local engine): sends only the plain options', async () => {
  const api = await mockApi((_req, res) => json(res, 200, { data: [{ b64_json: PNG.toString('base64') }] }))
  try {
    await new OpenAICompatible({ baseUrl: `${api.url}/v1`, apiKey: 'local', model: '', flavor: 'compatible', maxReferenceImages: 2 }).edit(request({ size: 'auto' }))
    const parts = parseMultipart(api.seen[0].body, api.seen[0].headers['content-type'] ?? '')
    assert.equal(fields(parts, 'image[]').length, 2, 'extra images beyond the model limit are dropped')
    assert.equal(text(parts, 'model'), undefined)
    assert.equal(text(parts, 'quality'), undefined)
    assert.equal(text(parts, 'size'), undefined)
    assert.equal(text(parts, 'output_format'), 'png')
  } finally {
    await api.close()
  }
})

test('openai: failures become clear, classified errors', async () => {
  const cases: [number, unknown, string, boolean][] = [
    [401, { error: { message: 'Incorrect API key' } }, 'auth', false],
    [429, { error: { message: 'Rate limit reached' } }, 'rate', true],
    [429, { error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } }, 'billing', false],
    [400, { error: { code: 'moderation_blocked', message: 'Your request was rejected by the safety system.' } }, 'moderation', false],
    [403, { error: { message: 'Your organization must be verified to use the model gpt-image-1.' } }, 'auth', false],
    [503, { error: { message: 'overloaded' } }, 'server', true]
  ]
  for (const [status, body, kind, retryable] of cases) {
    const api = await mockApi((_req, res) => json(res, status, body))
    try {
      const p = new OpenAICompatible({ baseUrl: `${api.url}/v1`, apiKey: 'k', model: 'gpt-image-1', flavor: 'openai' })
      const err = await p.edit(request()).then(() => null, (e: unknown) => e)
      assert.ok(err instanceof ProviderError, `status ${status}`)
      assert.equal(err.kind, kind, `status ${status} kind`)
      assert.equal(err.retryable, retryable)
      assert.ok(err.message.length > 20)
    } finally {
      await api.close()
    }
  }
})

test('openai: network failure and cancellation are reported separately', async () => {
  const dead = new OpenAICompatible({ baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: 'm', flavor: 'openai' })
  const err = await dead.edit(request()).then(() => null, (e: unknown) => e)
  assert.equal((err as ProviderError).kind, 'network')
  const api = await mockApi(() => undefined) // never answers
  try {
    const ac = new AbortController()
    const p = new OpenAICompatible({ baseUrl: `${api.url}/v1`, apiKey: 'k', model: 'm', flavor: 'openai' })
    const pending = p.edit(request({ signal: ac.signal }))
    setTimeout(() => ac.abort(), 50)
    assert.equal(((await pending.then(() => null, (e: unknown) => e)) as ProviderError).kind, 'canceled')
    const slow = await p.edit(request({ timeoutMs: 80 })).then(() => null, (e: unknown) => e)
    assert.equal((slow as ProviderError).kind, 'timeout')
  } finally {
    await api.close()
  }
})

test('openai: test() tells valid, rejected, limited and unreachable apart', async () => {
  const mk = async (status: number, body: unknown) => mockApi((_req, res) => json(res, status, body))
  const ok = await mk(200, { data: [{ id: 'gpt-4o' }, { id: 'gpt-image-1' }, { id: 'gpt-image-1-mini' }] })
  const r1 = await new OpenAICompatible({ baseUrl: `${ok.url}/v1`, apiKey: 'k', model: '', flavor: 'openai' }).test()
  assert.equal(r1.status, 'ok')
  assert.deepEqual(r1.models, ['gpt-image-1', 'gpt-image-1-mini'])
  await ok.close()
  const bad = await mk(401, { error: { message: 'bad' } })
  assert.equal((await new OpenAICompatible({ baseUrl: `${bad.url}/v1`, apiKey: 'k', model: '', flavor: 'openai' }).test()).status, 'invalid')
  await bad.close()
  const lim = await mk(403, { error: { message: 'missing scope' } })
  const r3 = await new OpenAICompatible({ baseUrl: `${lim.url}/v1`, apiKey: 'k', model: '', flavor: 'openai' }).test()
  assert.equal(r3.status, 'limited')
  assert.equal(r3.ok, true)
  await lim.close()
  assert.equal((await new OpenAICompatible({ baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: '', flavor: 'openai' }).test()).status, 'unreachable')
  assert.equal((await new OpenAICompatible({ baseUrl: 'https://api.openai.com/v1', apiKey: null, model: '', flavor: 'openai' }).test()).status, 'invalid')
})

test('gemini: lists image models, sends images then text, and reads the returned image', async () => {
  const api = await mockApi((req, res) => {
    if (req.url?.startsWith('/v1beta/models?')) {
      return json(res, 200, { models: [{ name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] }, { name: 'models/imagen-4', supportedGenerationMethods: ['predict'] }] })
    }
    if (req.url === '/v1beta/models/gemini-3.1-flash-image:generateContent') {
      return json(res, 200, { candidates: [{ content: { parts: [{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }], usageMetadata: { totalTokenCount: 9 } })
    }
    json(res, 404, {})
  })
  try {
    const p = new GeminiProvider({ apiKey: 'AIzaKEY', model: 'models/gemini-3.1-flash-image', baseUrl: `${api.url}/v1beta` })
    const t = await p.test()
    assert.equal(t.status, 'ok')
    assert.deepEqual(t.models, ['gemini-3.1-flash-image'])
    const out = await p.edit(request({ size: '1536x1024' }))
    assert.deepEqual(out.image, PNG)
    const call = api.seen.find((s) => s.method === 'POST')!
    assert.equal(call.headers['x-goog-api-key'], 'AIzaKEY')
    const body = JSON.parse(call.body.toString()) as { contents: { parts: Record<string, unknown>[] }[]; generationConfig: { responseModalities: string[]; imageConfig: { aspectRatio: string } } }
    const parts = body.contents[0].parts
    assert.equal(parts.length, 4)
    assert.ok('inlineData' in parts[0] && 'text' in parts[3])
    assert.deepEqual(body.generationConfig.responseModalities, ['IMAGE'])
    assert.equal(body.generationConfig.imageConfig.aspectRatio, '3:2')
  } finally {
    await api.close()
  }
})

test('gemini: blocked prompts, missing images, rejected keys and missing billing are explained', async () => {
  const run = async (status: number, body: unknown) => {
    const api = await mockApi((_req, res) => json(res, status, body))
    try {
      return await new GeminiProvider({ apiKey: 'k', model: 'm', baseUrl: `${api.url}/v1beta` }).edit(request()).then(() => null, (e: unknown) => e as ProviderError)
    } finally {
      await api.close()
    }
  }
  assert.equal((await run(200, { promptFeedback: { blockReason: 'SAFETY' } }))?.kind, 'moderation')
  const none = await run(200, { candidates: [{ content: { parts: [{ text: 'I cannot do that' }] }, finishReason: 'STOP' }] })
  assert.equal(none?.kind, 'no-image')
  assert.match(none?.message ?? '', /cannot do that/)
  assert.equal((await run(429, { error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0' } }))?.kind, 'rate')
  assert.equal((await run(401, { error: { message: 'API key not valid' } }))?.kind, 'auth')
  const api = await mockApi((_req, res) => json(res, 400, { error: { message: 'API key not valid. Please pass a valid API key.' } }))
  try {
    assert.equal((await new GeminiProvider({ apiKey: 'bad', model: 'm', baseUrl: `${api.url}/v1beta` }).test()).status, 'invalid')
  } finally {
    await api.close()
  }
})

test('bfl: submits reference images, polls until ready, then downloads the result', async () => {
  let polls = 0
  const api = await mockApi((req, res) => {
    if (req.url === '/v1/credits') return json(res, 200, { credits: 12.5 })
    if (req.url === '/v1/flux-2-pro' && req.method === 'POST') return json(res, 200, { id: 'job1', polling_url: `${base}/poll/job1`, cost: 3 })
    if (req.url === '/poll/job1') {
      polls++
      return json(res, 200, polls < 2 ? { status: 'Pending' } : { status: 'Ready', result: { sample: `${base}/img/out.png` } })
    }
    if (req.url === '/img/out.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG)
    json(res, 404, {})
  })
  const base = api.url
  try {
    const p = new BflProvider({ apiKey: 'bfl-key', model: 'flux-2-pro', baseUrl: base, pollMs: 10 })
    assert.match((await p.test()).message, /12\.5/)
    const out = await p.edit(request())
    assert.deepEqual(out.image, PNG)
    assert.equal(out.costUsd, 0.03)
    const post = api.seen.find((s) => s.method === 'POST')!
    assert.equal(post.headers['x-key'], 'bfl-key')
    const body = JSON.parse(post.body.toString()) as Record<string, unknown>
    assert.ok(body['input_image'] && body['input_image_2'] && body['input_image_3'])
    assert.equal(body['width'], 1024)
    assert.equal(body['prompt'], 'Replace the fabric.')
    assert.ok(polls >= 2)
  } finally {
    await api.close()
  }
})

test('bfl: FLUX.3 uses the images list, klein limits references, moderation is explained, bad key is rejected', async () => {
  const api = await mockApi((req, res, seen) => {
    if (req.url === '/v1/flux-3-image') return json(res, 200, { id: 'j', polling_url: `${base}/p` })
    if (req.url === '/v1/flux-2-klein-4b') return json(res, 200, { id: 'j', polling_url: `${base}/m` })
    if (req.url === '/p') return json(res, 200, { status: 'Ready', result: { sample: `${base}/i.png` } })
    if (req.url === '/m') return json(res, 200, { status: 'Content Moderated' })
    if (req.url === '/i.png') return void res.writeHead(200).end(PNG)
    void seen
    json(res, 401, { detail: 'Not authenticated' })
  })
  const base = api.url
  try {
    await new BflProvider({ apiKey: 'k', model: 'flux-3-image', baseUrl: base, pollMs: 5 }).edit(request())
    const flux3 = JSON.parse(api.seen.find((s) => s.url === '/v1/flux-3-image')!.body.toString()) as { images: string[] }
    assert.equal(flux3.images.length, 3)
    const klein = new BflProvider({ apiKey: 'k', model: 'flux-2-klein-4b', baseUrl: base, pollMs: 5 })
    assert.equal(klein.maxReferenceImages, 4)
    const err = await klein.edit(request()).then(() => null, (e: unknown) => e as ProviderError)
    assert.equal(err?.kind, 'moderation')
    assert.equal((await new BflProvider({ apiKey: 'bad', model: 'flux-2-pro', baseUrl: base }).test()).status, 'invalid')
  } finally {
    await api.close()
  }
})
