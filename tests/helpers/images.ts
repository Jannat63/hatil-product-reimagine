import sharp from 'sharp'

export interface MakeOpts {
  width?: number
  height?: number
  color?: string
  format?: 'jpeg' | 'png' | 'webp'
  orientation?: number
}

// Makes a plain colored test picture.
export async function makeImage(path: string, opts: MakeOpts = {}): Promise<void> {
  let img = sharp({ create: { width: opts.width ?? 400, height: opts.height ?? 300, channels: 3, background: opts.color ?? '#8a3b2f' } })
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation })
  const format = opts.format ?? 'jpeg'
  await img[format]().toFile(path)
}

export async function dims(path: string): Promise<{ width: number; height: number; format: string | undefined }> {
  const m = await sharp(path).metadata()
  return { width: m.width ?? 0, height: m.height ?? 0, format: m.format }
}
