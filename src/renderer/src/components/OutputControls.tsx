import type { OutputFormat, OutputSettings } from '../../../shared/types.ts'
import { Field } from './ui.tsx'

export const FORMATS: { id: OutputFormat; label: string; note: string }[] = [
  { id: 'webp', label: 'WebP', note: 'Small files that look great. Best for websites.' },
  { id: 'jpeg', label: 'JPEG', note: 'Works everywhere, including old software and email.' },
  { id: 'png', label: 'PNG', note: 'Lossless and larger. Best for editing later.' },
  { id: 'avif', label: 'AVIF', note: 'Smallest files. Newer browsers only; slower to make.' }
]

export const SIZES: { value: number | null; label: string }[] = [
  { value: null, label: 'Original size' },
  { value: 2560, label: '2560 px (large)' },
  { value: 2048, label: '2048 px' },
  { value: 1600, label: '1600 px' },
  { value: 1200, label: '1200 px' },
  { value: 1000, label: '1000 px' },
  { value: 800, label: '800 px (small)' }
]

// Choose the picture format, quality and size. Used in Settings and for each batch.
export function OutputControls({ value, onChange }: { value: OutputSettings; onChange: (v: OutputSettings) => void }): React.JSX.Element {
  const fmt = FORMATS.find((f) => f.id === value.format) ?? FORMATS[0]
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="grid-2">
        <Field label="Save pictures as" hint={fmt.note}>
          <select value={value.format} onChange={(e) => onChange({ ...value, format: e.target.value as OutputFormat })}>
            {FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Picture size" hint="The longest side. Smaller pictures load faster.">
          <select value={value.maxEdge ?? ''} onChange={(e) => onChange({ ...value, maxEdge: e.target.value === '' ? null : Number(e.target.value) })}>
            {SIZES.map((s) => (
              <option key={s.label} value={s.value ?? ''}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {value.format !== 'png' && (
        <Field label={`Quality: ${value.quality}`} hint="Higher is sharper and makes bigger files. 80 to 90 is a good balance.">
          <input type="range" min={40} max={100} step={1} value={value.quality} aria-label="Quality" onChange={(e) => onChange({ ...value, quality: Number(e.target.value) })} />
        </Field>
      )}
    </div>
  )
}
