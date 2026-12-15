import { useState } from 'react'
import type { Raster } from '../../../../shared/exact.ts'
import { Btn } from '../../components/ui.tsx'
import { rasterToDataUrl, urlToRaster } from './raster.ts'

export interface Saved { id: string; kind: 'fabric' | 'design'; name: string; url: string }
const KEY = 'reweave.parts.library'

function load(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Saved[]
  } catch {
    return []
  }
}
function store(items: Saved[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(items.slice(0, 40)))
    return true
  } catch {
    return false
  }
}

// Remembers fabrics and designs on this PC so they can be used again without finding the file.
export function LibraryPicker({ kind, current, currentName, onPick }: { kind: Saved['kind']; current: Raster | null; currentName: string; onPick: (r: Raster, name: string) => void }): React.JSX.Element {
  const [items, setItems] = useState<Saved[]>(load)
  const [note, setNote] = useState('')
  const mine = items.filter((i) => i.kind === kind)
  const save = (): void => {
    if (!current) return
    const url = kind === 'design' ? rasterToDataUrl(current, 'image/png') : rasterToDataUrl(current, 'image/jpeg', 0.85)
    const next = [{ id: `${kind}-${currentName}`, kind, name: currentName || 'Untitled', url }, ...items.filter((i) => i.id !== `${kind}-${currentName}`)]
    if (store(next)) {
      setItems(next)
      setNote('Saved')
    } else setNote('Could not save: the library is full')
  }
  const remove = (id: string): void => {
    const next = items.filter((i) => i.id !== id)
    store(next)
    setItems(next)
  }
  return (
    <div style={{ marginTop: 6 }}>
      {mine.length > 0 && (
        <label className="field">
          <span className="field-label">Saved {kind === 'fabric' ? 'fabrics' : 'designs'}</span>
          <select value="" onChange={(e) => { const it = mine.find((m) => m.id === e.target.value); if (it) void urlToRaster(it.url, kind === 'design' ? 4 : 3, kind === 'design' ? 600 : 512).then((r) => onPick(r, it.name)) }}>
            <option value="">Choose…</option>
            {mine.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}
      <div style={{ display: 'flex', gap: 6 }}>
        <Btn disabled={!current} onClick={save}>Save to library</Btn>
        {mine.some((m) => m.name === currentName) && <Btn kind="quiet" onClick={() => remove(`${kind}-${currentName}`)}>Remove from library</Btn>}
        {note && <small className="muted">{note}</small>}
      </div>
    </div>
  )
}
