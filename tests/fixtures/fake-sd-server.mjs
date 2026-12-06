// A stand-in for sd-server used by tests. Understands the same --listen-port and --api-key options.
import { createServer } from 'node:http'
const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
if (args.includes('--fail-start')) {
  console.error('error: failed to load model')
  process.exit(3)
}
const port = Number(opt('--listen-port'))
const key = opt('--api-key')
const delay = Number(opt('--delay-ms') ?? 0)
console.log('fake sd-server starting with', args.filter((a) => a.startsWith('--')).join(' '))
setTimeout(() => {
  createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${key}`) { res.writeHead(401).end(); return }
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'sd-cpp-local', object: 'model' }] })); return }
    res.writeHead(404).end()
  }).listen(port, '127.0.0.1', () => console.log('listening', port))
}, delay)
