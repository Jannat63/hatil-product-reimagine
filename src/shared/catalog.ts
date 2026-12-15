import type { HardwareInfo, LocalBackend, ModelPack, Recommendation } from './types.ts'

// The engine runtime release that this app version was checked against.
export const PINNED_RUNTIME_TAG = 'master-1195-f036d77'
export const RUNTIME_REPO = 'leejet/stable-diffusion.cpp'

export interface RuntimeBackendDef {
  id: Exclude<LocalBackend, 'auto'>
  label: string
  who: string
  assetPattern: string // regular expression source for the release asset name
  extraPatterns: string[]
}

export const RUNTIME_BACKENDS: RuntimeBackendDef[] = [
  {
    id: 'cuda',
    label: 'NVIDIA GPU (CUDA 12)',
    who: 'Fastest on NVIDIA graphics cards. Large download because it includes the CUDA runtime.',
    assetPattern: '-bin-win-cuda12-x64\\.zip$',
    extraPatterns: ['^cudart-sd-bin-win-cu12-x64\\.zip$']
  },
  {
    id: 'vulkan',
    label: 'Any GPU (Vulkan)',
    who: 'Works on NVIDIA, AMD and Intel graphics. Small download, a good first choice.',
    assetPattern: '-bin-win-vulkan-x64\\.zip$',
    extraPatterns: []
  },
  {
    id: 'rocm',
    label: 'AMD GPU (ROCm)',
    who: 'For supported AMD graphics cards.',
    assetPattern: '-bin-win-rocm-[0-9.]+-x64\\.zip$',
    extraPatterns: []
  },
  {
    id: 'cpu',
    label: 'CPU only',
    who: 'Works on any PC but is very slow. Use only for testing.',
    assetPattern: '-bin-win-cpu-x64\\.zip$',
    extraPatterns: []
  }
]

const FLUX2_VAE_SOURCES = [
  { repo: 'Comfy-Org/flux2-dev', pattern: '(^|/)vae/[^/]*flux2[^/]*\\.safetensors$' },
  { repo: 'Comfy-Org/flux2-klein-4B', pattern: '(^|/)vae/[^/]*\\.safetensors$' },
  { repo: 'black-forest-labs/FLUX.2-klein-4B', pattern: '^vae/diffusion_pytorch_model\\.safetensors$' }
]

export const MODEL_PACKS: ModelPack[] = [
  {
    id: 'flux2-klein-4b',
    name: 'FLUX.2 [klein] 4B',
    vendor: 'Black Forest Labs',
    family: 'flux2-klein',
    summary: 'Fast image editor. Takes your product photo and a fabric swatch as references.',
    description:
      'A small, fast model (about 4 sampling steps per image) that edits a reference photo from a text instruction. ' +
      'It is the recommended starting point for a free local engine. The downloaded files are community GGUF ' +
      'conversions of the original weights, plus a text encoder (Qwen3 4B) and the FLUX.2 VAE.',
    license: {
      name: 'Apache-2.0',
      commercialUse: 'yes',
      note: 'The 4B model and its GGUF conversions are listed as Apache-2.0. Always confirm the license on the model page before relying on it.'
    },
    experimental: false,
    referenceImages: 8,
    defaults: { steps: 4, cfgScale: 1, sampler: 'euler', scheduler: null },
    links: [
      { label: 'Original model', url: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B' },
      { label: 'GGUF files (leejet)', url: 'https://huggingface.co/leejet/FLUX.2-klein-4B-GGUF' },
      { label: 'Engine guide', url: 'https://github.com/leejet/stable-diffusion.cpp/blob/master/docs/models/flux2.md' }
    ],
    variants: [
      {
        id: 'compact',
        name: 'Compact (4-bit)',
        summary: 'Smallest download and least memory. Slightly less faithful to fine detail.',
        quality: 'good',
        guidanceVramGb: 6,
        guidanceRamGb: 16,
        components: [
          {
            slot: 'diffusion_model',
            label: 'FLUX.2 klein 4B (image model)',
            note: 'The image editing model, 4-bit.',
            sources: [
              { repo: 'unsloth/FLUX.2-klein-4B-GGUF', pattern: 'klein-4b[^/]*Q4_K_M\\.gguf$' },
              { repo: 'leejet/FLUX.2-klein-4B-GGUF', pattern: 'Q4_K(_M)?\\.gguf$' }
            ]
          },
          {
            slot: 'llm',
            label: 'Qwen3 4B (text encoder)',
            note: 'Reads your instruction. 4-bit.',
            sources: [{ repo: 'unsloth/Qwen3-4B-GGUF', pattern: '(^|/)Qwen3-4B-Q4_K_M\\.gguf$' }]
          },
          {
            slot: 'vae',
            label: 'FLUX.2 VAE',
            note: 'Converts between pictures and the internal representation.',
            sources: FLUX2_VAE_SOURCES
          }
        ]
      },
      {
        id: 'balanced',
        name: 'Balanced (8-bit)',
        summary: 'Closer to the original model. Recommended when you have the memory.',
        quality: 'better',
        guidanceVramGb: 10,
        guidanceRamGb: 16,
        components: [
          {
            slot: 'diffusion_model',
            label: 'FLUX.2 klein 4B (image model)',
            note: 'The image editing model, 8-bit.',
            sources: [
              { repo: 'leejet/FLUX.2-klein-4B-GGUF', pattern: 'Q8_0\\.gguf$' },
              { repo: 'unsloth/FLUX.2-klein-4B-GGUF', pattern: 'klein-4b[^/]*Q8_0\\.gguf$' }
            ]
          },
          {
            slot: 'llm',
            label: 'Qwen3 4B (text encoder)',
            note: 'Reads your instruction. 8-bit.',
            sources: [{ repo: 'unsloth/Qwen3-4B-GGUF', pattern: '(^|/)Qwen3-4B-Q8_0\\.gguf$' }]
          },
          {
            slot: 'vae',
            label: 'FLUX.2 VAE',
            note: 'Converts between pictures and the internal representation.',
            sources: FLUX2_VAE_SOURCES
          }
        ]
      }
    ]
  },
  {
    id: 'qwen-image-edit-2511',
    name: 'Qwen-Image-Edit 2511',
    vendor: 'Qwen (Alibaba Cloud)',
    family: 'qwen-image-edit',
    summary: 'Large, high-fidelity editor. Needs a strong PC. Advanced users only.',
    description:
      'A much larger editing model that follows detailed instructions closely and uses up to three reference images. ' +
      'It needs far more memory and time than FLUX.2 klein. This pack has not been tested yet.',
    license: {
      name: 'Apache-2.0',
      commercialUse: 'yes',
      note: 'Listed as Apache-2.0 for the model and its GGUF conversions. Confirm on the model page.'
    },
    experimental: true,
    referenceImages: 3,
    defaults: { steps: 20, cfgScale: 2.5, sampler: 'euler', scheduler: null },
    links: [
      { label: 'Original model', url: 'https://huggingface.co/Qwen/Qwen-Image-Edit-2511' },
      { label: 'GGUF files (unsloth)', url: 'https://huggingface.co/unsloth/Qwen-Image-Edit-2511-GGUF' },
      { label: 'Engine guide', url: 'https://github.com/leejet/stable-diffusion.cpp/blob/master/docs/models/qwen_image_edit.md' }
    ],
    variants: [
      {
        id: 'q4',
        name: 'Heavy (4-bit)',
        summary: 'The smallest practical version of this model. Still very large.',
        quality: 'best',
        guidanceVramGb: 16,
        guidanceRamGb: 32,
        components: [
          {
            slot: 'diffusion_model',
            label: 'Qwen-Image-Edit 2511 (image model)',
            note: 'The image editing model, 4-bit.',
            sources: [{ repo: 'unsloth/Qwen-Image-Edit-2511-GGUF', pattern: 'Q4_K_M\\.gguf$' }]
          },
          {
            slot: 'llm',
            label: 'Qwen2.5-VL 7B (text and vision encoder)',
            note: 'Reads your instruction and looks at the reference images.',
            sources: [{ repo: 'mradermacher/Qwen2.5-VL-7B-Instruct-GGUF', pattern: '\\.Q4_K_M\\.gguf$' }]
          },
          {
            slot: 'llm_vision',
            label: 'Qwen2.5-VL 7B (vision projector)',
            note: 'Lets the text encoder understand images.',
            sources: [
              { repo: 'mradermacher/Qwen2.5-VL-7B-Instruct-GGUF', pattern: 'mmproj-Q8_0\\.gguf$' },
              { repo: 'mradermacher/Qwen2.5-VL-7B-Instruct-GGUF', pattern: 'mmproj-f16\\.gguf$' }
            ]
          },
          {
            slot: 'vae',
            label: 'Qwen-Image VAE',
            note: 'Converts between pictures and the internal representation.',
            sources: [{ repo: 'Comfy-Org/Qwen-Image_ComfyUI', pattern: 'vae/qwen_image_vae\\.safetensors$' }]
          }
        ]
      }
    ]
  }
]

export function findPack(packId: string | null | undefined): ModelPack | undefined {
  return MODEL_PACKS.find((p) => p.id === packId)
}

export function findVariant(packId: string | null | undefined, variantId: string | null | undefined) {
  const pack = findPack(packId)
  const variant = pack?.variants.find((v) => v.id === variantId)
  return pack && variant ? { pack, variant } : undefined
}

// Suggests an engine backend and model size for this PC. Guidance only.
export function recommend(hw: HardwareInfo): Recommendation {
  const reasons: string[] = []
  const nvidia = hw.gpus.find((g) => g.vendor === 'nvidia')
  const amd = hw.gpus.find((g) => g.vendor === 'amd')
  const anyGpu = hw.gpus[0]

  let backend: Recommendation['backend'] = 'cpu'
  let variantId = 'compact'
  let suitability: Recommendation['suitability'] = 'slow'

  if (nvidia) {
    backend = 'cuda'
    const vram = nvidia.vramGb
    if (vram !== null && vram >= 12) {
      variantId = 'balanced'
      suitability = 'recommended'
      reasons.push(`${nvidia.name} with ${vram} GB of video memory is a good fit.`)
    } else if (vram !== null && vram >= 6) {
      suitability = 'works'
      reasons.push(`${nvidia.name} has ${vram} GB of video memory. The compact model fits; generation may be slower.`)
    } else if (vram === null) {
      suitability = 'works'
      reasons.push(`${nvidia.name} found, but its video memory could not be read. Start with the compact model.`)
    } else {
      suitability = 'slow'
      reasons.push(`${nvidia.name} has only ${vram} GB of video memory. Expect slow generation.`)
    }
  } else if (amd) {
    backend = 'vulkan'
    suitability = 'works'
    reasons.push(`${amd.name} found. The Vulkan engine works on AMD cards; start with the compact model.`)
  } else if (anyGpu) {
    backend = 'vulkan'
    suitability = 'slow'
    reasons.push(`${anyGpu.name} is not a strong graphics card for AI. Expect slow generation.`)
  } else {
    reasons.push('No graphics card was detected. Generation runs on the CPU and takes a long time per image.')
  }

  if (hw.ramGb < 12) {
    suitability = 'not-recommended'
    variantId = '' // no model suits this PC, so none is badged "Suits this PC"
    reasons.push(`This PC has ${hw.ramGb} GB of memory. At least 16 GB is recommended.`)
  } else if (hw.ramGb < 16 && suitability === 'recommended') {
    suitability = 'works'
    reasons.push(`This PC has ${hw.ramGb} GB of memory. 16 GB or more is recommended.`)
  }
  if (hw.freeDiskGb !== null && hw.freeDiskGb < 15) {
    reasons.push(`Only ${hw.freeDiskGb} GB of disk space is free. Models need roughly 8 to 15 GB.`)
  }
  return { backend, variantId, suitability, reasons }
}
