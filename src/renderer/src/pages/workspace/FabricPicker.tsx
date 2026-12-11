import { useMemo, useState } from 'react'
import type { Fabric } from '../../../../shared/types.ts'
import { MAX_FABRICS } from '../../../../shared/jobs.ts'
import { Btn } from '../../components/ui.tsx'
import { invoke, useAsync } from '../../lib/api.ts'

// A pop-up to choose fabrics from the library. Pressing Enter picks the exact code, or the only match.
export function FabricPicker({ selected, max = MAX_FABRICS, onClose, onChange }: { selected: string[]; max?: number; onClose: () => void; onChange: (ids: string[]) => void }): React.JSX.Element {
  const lib = useAsync(() => invoke('library:list', undefined), 'picker')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'recent' | 'selected'>('all')
  const [note, setNote] = useState('')
  const state = lib.data
  const full = selected.length >= max

  const shown = useMemo(() => {
    if (!state) return []
    const byId = new Map(state.fabrics.map((f) => [f.id, f]))
    let base: Fabric[] = state.fabrics
    if (filter === 'recent') base = state.recent.map((id) => byId.get(id)).filter((f): f is Fabric => Boolean(f))
    if (filter === 'selected') base = selected.map((id) => byId.get(id)).filter((f): f is Fabric => Boolean(f))
    const q = query.trim().toLowerCase()
    return q ? base.filter((f) => f.code.toLowerCase().includes(q)) : base
  }, [state, query, filter, selected])

  const toggle = (id: string): void => {
    setNote('')
    if (selected.includes(id)) return onChange(selected.filter((x) => x !== id))
    if (full) return setNote(`One batch takes up to ${max} fabrics. Remove one to add another.`)
    onChange([...selected, id])
  }

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Choose fabrics" onClick={onClose}>
      <div className="lightbox-body picker" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <div>
            <p className="eyebrow">FABRIC LIBRARY</p>
            <h2>Choose fabrics</h2>
          </div>
          <span style={{ flex: 1 }} />
          <Btn kind="primary" onClick={onClose}>
            {selected.length ? `Use ${selected.length} fabric${selected.length === 1 ? '' : 's'}` : 'Done'}
          </Btn>
        </div>
        <div className="row wrap">
          <input
            type="search"
            className="search"
            autoFocus
            placeholder="Search by code, then press Enter to select"
            aria-label="Search fabrics"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const q = query.trim().toLowerCase()
              const exact = shown.find((f) => f.code.toLowerCase() === q) ?? (shown.length === 1 ? shown[0] : undefined)
              if (q && exact) {
                if (!selected.includes(exact.id)) toggle(exact.id)
                setQuery('')
              }
            }}
          />
          <div className="seg" role="group" aria-label="Show">
            {(['all', 'recent', 'selected'] as const).map((f) => (
              <button key={f} type="button" className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? `All${state ? ` (${state.fabrics.length})` : ''}` : f === 'recent' ? 'Recently used' : 'Selected'}
              </button>
            ))}
          </div>
          <span className="muted small">{selected.length} of {max} selected</span>
        </div>
        {note && <p className="field-error">{note}</p>}
        {lib.loading && !state && <p className="muted">Loading…</p>}
        {state && state.fabrics.length === 0 && <p className="muted">The library is empty. Add fabrics on the Fabric library page first, or choose swatch files directly.</p>}
        {state && state.fabrics.length > 0 && shown.length === 0 && <p className="muted">{filter === 'recent' && !query ? 'Fabrics you generate with will appear here.' : filter === 'selected' && !query ? 'Nothing selected yet.' : 'No fabric matches that code.'}</p>}
        <div className="swatch-grid">
          {shown.map((f) => {
            const on = selected.includes(f.id)
            return (
              <button key={f.id} type="button" className={`swatch ${on ? 'on' : ''} ${full && !on ? 'dim' : ''}`} aria-pressed={on} aria-label={`${f.code}${on ? ', selected' : ''}`} onClick={() => toggle(f.id)}>
                <img src={`reweave://fabric/${f.id}/thumb`} alt="" loading="lazy" />
                {on && <span className="tick" aria-hidden="true">✓</span>}
                <span className="swatch-name">{f.code}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
