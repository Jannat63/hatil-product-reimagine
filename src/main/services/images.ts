import sharp from 'sharp'

// Reads very large originals safely (no pixel limit) and never keeps them open.
export function open(input: string | Buffer): ReturnType<typeof sharp> {
  return sharp(input, { limitInputPixels: false, failOn: 'none' })
}

export interface Prepared {
  data: Buffer
  width: number
  height: number
}

// Turns any supported image into an upright sRGB JPEG that fits in a box. Used for swatches and photos.
export async function toJpeg(input: string | Buffer, longEdge: number, quality: number): Promise<Prepared> {
  const { data, info } = await open(input)
    .rotate()
    .resize({ width: longEdge, height: longEdge, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .toColorspace('srgb')
    .jpeg({ quality, mozjpeg: false })
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

export async function thumbnail(input: string | Buffer, size: number): Promise<Buffer> {
  return open(input)
    .rotate()
    .resize({ width: size, height: size, fit: 'cover', position: 'centre' })
    .flatten({ background: '#ffffff' })
    .toColorspace('srgb')
    .jpeg({ quality: 82 })
    .toBuffer()
}

// Mean color of the middle of the picture (ignores borders and background).
export async function averageColor(input: string | Buffer): Promise<[number, number, number]> {
  const meta = await open(input).rotate().metadata()
  const w = meta.width ?? 0
  const h = meta.height ?? 0
  const swapped = (meta.orientation ?? 1) >= 5
  const W = swapped ? h : w
  const H = swapped ? w : h
  const cw = Math.max(1, Math.round(W * 0.6))
  const ch = Math.max(1, Math.round(H * 0.6))
  const { data } = await open(input)
    .rotate()
    .extract({ left: Math.floor((W - cw) / 2), top: Math.floor((H - ch) / 2), width: cw, height: ch })
    .resize(64, 64, { fit: 'fill' })
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  let r = 0
  let g = 0
  let b = 0
  const n = data.length / 3
  for (let i = 0; i < data.length; i += 3) {
    r += data[i]
    g += data[i + 1]
    b += data[i + 2]
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
}

export async function formatOf(input: string | Buffer): Promise<string | undefined> {
  return (await open(input).metadata()).format
}
