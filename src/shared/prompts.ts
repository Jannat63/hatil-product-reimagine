import type { Angle, RetryKind, Texture } from './types.ts'
import { ANGLES } from './types.ts'

export type RefRole =
  | { kind: 'base' }
  | { kind: 'swatch' }
  | { kind: 'detail'; fixTarget: boolean } // a close-up; fixTarget = the one a retry asks to fix
  | { kind: 'angle'; angle: Angle } // another photo of the same product from a tagged angle
  | { kind: 'supporting' }

export interface PromptInput {
  sku: string
  notes: string
  texture: Texture
  target: Angle
  baseAngle: Angle | null // angle the base photo is tagged with
  draft: boolean // the target angle has no photo of its own
  kind: RetryKind
  note: string
  roles: RefRole[] // in the order the images are sent; roles[0] is the base, roles[1] the swatch
}

const nameOf = (a: Angle): string => ANGLES.find((x) => x.code === a)?.name.toLowerCase() ?? a
const clip = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n)

const TEXTURE: Record<Texture, string> = {
  soft: 'Render the fabric smooth and soft: show the color and pattern clearly with only a very subtle weave.',
  natural: 'Render the fabric with a natural, moderately visible weave.',
  detailed: 'Render the fabric with clearly visible weave and fibre texture, like a close-up catalog photo.'
}

function describeRole(r: RefRole, index: number): string {
  const n = index + 1
  switch (r.kind) {
    case 'base':
      return `Image ${n}: the studio photo of the product to edit.`
    case 'swatch':
      return `Image ${n}: a flat close-up of the real fabric swatch.`
    case 'detail':
      return r.fixTarget
        ? `Image ${n}: a close-up showing exactly how one product detail must look.`
        : `Image ${n}: a close-up of a product detail that must stay exactly as it is.`
    case 'angle':
      return `Image ${n}: another photo of the same product from the ${nameOf(r.angle)} view.`
    case 'supporting':
      return `Image ${n}: another photo of the same product.`
  }
}

// Builds the instruction sent with the pictures. Plain language works best for image editing models.
export function buildPrompt(p: PromptInput): string {
  const lines: string[] = []
  lines.push(...p.roles.map(describeRole))
  lines.push('')

  if (p.draft) {
    const from = p.baseAngle ? `the ${nameOf(p.baseAngle)} view` : 'another view'
    lines.push(
      `Show the SAME furniture product from the ${nameOf(p.target)} view as a clean studio product photo. Image 1 shows it from ${from}; use all the product photos to work out its exact design, proportions, stitching, legs and details, and keep them consistent.`
    )
  } else {
    lines.push('Edit image 1: keep the product exactly as photographed.')
  }
  lines.push(
    'Replace the upholstery fabric of the product with the fabric shown in image 2. Match the swatch exactly in color, tone, pattern and weave. The swatch is a close-up, so scale the pattern to a realistic size on furniture, and keep natural folds, seams, shading and highlights.'
  )
  lines.push(TEXTURE[p.texture])
  lines.push(
    'Keep unchanged: the product shape and proportions, stitching and piping, buttons, legs, frame, wooden and metal parts, cushion layout, camera angle, framing, perspective and lighting direction. Do not add, remove or move any part of the product.'
  )
  lines.push('Use a pure white seamless studio background with a soft, natural contact shadow under the product. No text, logos, labels or watermarks.')

  const note = clip(p.note, 500)
  if (p.kind === 'framing') {
    lines.push(`Adjust the size and framing: ${note || 'center the product and leave a small, even margin around it'}. Keep the whole product inside the picture.`)
  } else if (p.kind === 'fabric') {
    lines.push(`The previous result did not match the swatch well. Match the swatch's color and pattern much more exactly.${note ? ` ${note}` : ''}`)
  } else if (p.kind === 'detail') {
    lines.push(`Fix this product detail: ${note || 'make it match the real product'}. Where a close-up is provided, reproduce it exactly.`)
  }

  const notes = clip(p.notes, 600)
  if (notes) lines.push(`Product notes from the maker (use for proportions and details; never draw this text): ${notes}`)
  return lines.join('\n')
}
