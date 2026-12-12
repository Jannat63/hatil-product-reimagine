import sharp from 'sharp'
import type { TestGenerateResult } from '../../shared/types.ts'
import { buildPrompt } from '../../shared/prompts.ts'
import type { ImageProvider } from '../providers/types.ts'
import { ProviderError } from '../providers/types.ts'

// A simple drawn sofa and a red twill swatch, so the engine can be tried without any real photos.
const SOFA_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect width="1024" height="1024" fill="#ffffff"/>
<ellipse cx="512" cy="830" rx="360" ry="30" fill="#e9e9e9"/>
<rect x="190" y="300" width="644" height="260" rx="60" fill="#8f979e"/>
<rect x="130" y="450" width="130" height="300" rx="50" fill="#7f878e"/>
<rect x="764" y="450" width="130" height="300" rx="50" fill="#7f878e"/>
<rect x="240" y="520" width="544" height="190" rx="40" fill="#9aa2a9"/>
<line x1="512" y1="525" x2="512" y2="705" stroke="#7a828a" stroke-width="5"/>
<rect x="190" y="740" width="22" height="70" rx="8" fill="#6a4a32"/>
<rect x="812" y="740" width="22" height="70" rx="8" fill="#6a4a32"/>
<rect x="150" y="700" width="20" height="100" rx="8" fill="#6a4a32"/>
<rect x="854" y="700" width="20" height="100" rx="8" fill="#6a4a32"/>
</svg>`

const SWATCH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><pattern id="t" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
<rect width="16" height="16" fill="#b3261e"/><rect width="7" height="16" fill="#c9433a"/></pattern></defs>
<rect width="512" height="512" fill="url(#t)"/></svg>`

export async function sampleImages(): Promise<{ product: Buffer; swatch: Buffer }> {
  return {
    product: await sharp(Buffer.from(SOFA_SVG)).jpeg({ quality: 92 }).toBuffer(),
    swatch: await sharp(Buffer.from(SWATCH_SVG)).jpeg({ quality: 92 }).toBuffer()
  }
}

// Makes one real picture with the chosen engine. Uses the lowest quality setting to keep any cost small.
export async function runSelfTest(provider: ImageProvider, engineLabel: string, size: '1024x1024' | 'auto' = '1024x1024'): Promise<TestGenerateResult> {
  const { product, swatch } = await sampleImages()
  const sampleDataUrl = `data:image/jpeg;base64,${product.toString('base64')}`
  const started = Date.now()
  try {
    const result = await provider.edit({
      prompt: buildPrompt({ sku: 'Test sofa', notes: '', texture: 'soft', target: 'A2', baseAngle: 'A2', draft: false, kind: 'initial', note: '', roles: [{ kind: 'base' }, { kind: 'swatch' }] }),
      images: [
        { name: 'product.jpg', mime: 'image/jpeg', data: product },
        { name: 'fabric-swatch.jpg', mime: 'image/jpeg', data: swatch }
      ],
      size,
      quality: 'low',
      inputFidelity: 'auto',
      timeoutMs: 30 * 60_000
    })
    const out = await sharp(result.image).resize({ width: 768, height: 768, fit: 'inside' }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer()
    const ms = Date.now() - started
    return { ok: true, message: `Made one image in ${(ms / 1000).toFixed(1)} seconds.`, imageDataUrl: `data:image/jpeg;base64,${out.toString('base64')}`, sampleDataUrl, ms, engineLabel }
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : error instanceof Error ? error.message : String(error)
    return { ok: false, message, imageDataUrl: null, sampleDataUrl, ms: Date.now() - started, engineLabel }
  }
}
