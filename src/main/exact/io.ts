import sharp from 'sharp'
import type { Raster } from '../../shared/exact.ts'

export async function decode(buf: Buffer, channels: 3 | 4, maxEdge?: number): Promise<Raster> {
  let img = sharp(buf).rotate()
  if (maxEdge) img = img.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
  img = channels === 3 ? img.flatten({ background: '#ffffff' }).removeAlpha() : img.ensureAlpha()
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, channels, data: new Uint8ClampedArray(data) }
}

export function encodePng(r: Raster): Promise<Buffer> {
  return sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: r.channels } }).png().toBuffer()
}

