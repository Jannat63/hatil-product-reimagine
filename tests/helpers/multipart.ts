export interface Part {
  name: string
  filename: string | null
  contentType: string | null
  data: Buffer
}

// A small multipart/form-data reader for tests.
export function parseMultipart(body: Buffer, contentType: string): Part[] {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType)
  if (!m) throw new Error('no boundary')
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`)
  const parts: Part[] = []
  let pos = body.indexOf(boundary)
  while (pos !== -1) {
    const next = body.indexOf(boundary, pos + boundary.length)
    if (next === -1) break
    const chunk = body.subarray(pos + boundary.length + 2, next - 2) // skip CRLF after boundary and before next
    const split = chunk.indexOf('\r\n\r\n')
    const head = chunk.subarray(0, split).toString()
    const name = /name="([^"]*)"/.exec(head)?.[1] ?? ''
    const filename = /filename="([^"]*)"/.exec(head)?.[1] ?? null
    const ct = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? null
    parts.push({ name, filename, contentType: ct, data: chunk.subarray(split + 4) })
    pos = next
  }
  return parts
}

export async function readBody(req: import('node:http').IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
}
