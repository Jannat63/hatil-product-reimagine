import type { Raster } from '../../../../shared/exact.ts'

export function fromSource(src: CanvasImageSource, sw: number, sh: number, channels: 3 | 4, maxEdge: number): Raster {
  const k = Math.min(1, maxEdge / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * k))
  const h = Math.max(1, Math.round(sh * k))
  const ctx = new OffscreenCanvas(w, h).getContext('2d') as OffscreenCanvasRenderingContext2D
  if (channels === 3) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(src, 0, 0, w, h)
  const rgba = ctx.getImageData(0, 0, w, h).data
  if (channels === 4) return { width: w, height: h, channels: 4, data: new Uint8ClampedArray(rgba) }
  const data = new Uint8ClampedArray(w * h * 3)
  for (let i = 0; i < w * h; i++) data.set([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]], i * 3)
  return { width: w, height: h, channels: 3, data }
}

export async function readRaster(file: File, channels: 3 | 4, maxEdge: number): Promise<Raster> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  return fromSource(bmp, bmp.width, bmp.height, channels, maxEdge)
}

export async function urlToRaster(url: string, channels: 3 | 4, maxEdge: number): Promise<Raster> {
  const img = new Image()
  img.src = url
  await img.decode()
  return fromSource(img, img.naturalWidth, img.naturalHeight, channels, maxEdge)
}

export function rasterToCanvas(r: Raster): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = r.width
  c.height = r.height
  const img = new ImageData(r.width, r.height)
  for (let i = 0; i < r.width * r.height; i++) img.data.set(r.channels === 4 ? r.data.subarray(i * 4, i * 4 + 4) : [r.data[i * 3], r.data[i * 3 + 1], r.data[i * 3 + 2], 255], i * 4)
  ;(c.getContext('2d') as CanvasRenderingContext2D).putImageData(img, 0, 0)
  return c
}

export const rasterToDataUrl = (r: Raster, type: 'image/png' | 'image/jpeg', quality = 0.9): string => rasterToCanvas(r).toDataURL(type, quality)

export function download(blob: Blob, name: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

// Before and after side by side with a caption, ready to send to a customer.
export async function shareCanvas(before: Raster, after: Raster, lines: string[], logo = ''): Promise<HTMLCanvasElement> {
  const pad = 24
  const head = 40
  const foot = 36 + lines.length * 30
  const c = document.createElement('canvas')
  c.width = before.width * 2 + pad * 3
  c.height = before.height + head + foot + pad
  const ctx = c.getContext('2d') as CanvasRenderingContext2D
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(rasterToCanvas(before), pad, head)
  ctx.drawImage(rasterToCanvas(after), before.width + pad * 2, head)
  ctx.fillStyle = '#444'
  ctx.font = '600 24px system-ui, sans-serif'
  ctx.fillText('Before', pad, 28)
  ctx.fillText('After', before.width + pad * 2, 28)
  ctx.font = '22px system-ui, sans-serif'
  lines.forEach((l, i) => ctx.fillText(l, pad, head + before.height + 38 + i * 30))
  if (logo) {
    const img = new Image()
    img.src = logo
    await img.decode().catch(() => undefined)
    if (img.naturalWidth) {
      const k = Math.min(1, 140 / img.naturalHeight, 320 / img.naturalWidth)
      ctx.drawImage(img, c.width - pad - img.naturalWidth * k, c.height - pad - img.naturalHeight * k, img.naturalWidth * k, img.naturalHeight * k)
    }
  }
  return c
}
