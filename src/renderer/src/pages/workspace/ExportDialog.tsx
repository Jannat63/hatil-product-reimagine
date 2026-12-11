import { useState } from 'react'
import type { JobView, OutputFormat } from '../../../../shared/types.ts'
import { Banner, Btn, Field } from '../../components/ui.tsx'
import { FORMATS } from '../../components/OutputControls.tsx'
import { errorText, invoke } from '../../lib/api.ts'

export function ExportDialog({ job, onClose }: { job: JobView; onClose: () => void }): React.JSX.Element {
  const [format, setFormat] = useState<'same' | OutputFormat>('same')
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const ready = job.tasks.filter((t) => t.status === 'ready').length

  const run = async (kind: 'zip' | 'csv'): Promise<void> => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const path = kind === 'zip' ? await invoke('jobs:exportZip', { id: job.id, allVersions: all, format: format === 'same' ? undefined : format }) : await invoke('jobs:exportCsv', { id: job.id })
      setMessage(path ? `Saved to ${path}` : '')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Export images" onClick={onClose}>
      <div className="lightbox-body summary" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="eyebrow">EXPORT</p>
          <h2>Export {job.sku}</h2>
          <p className="muted small">{ready} finished picture{ready === 1 ? '' : 's'}. Files are always converted from the lossless original, so changing format never loses quality twice.</p>
        </div>
        <Field label="Format" hint="Choose “Same as batch” to keep each file exactly as it was saved.">
          <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
            <option value="same">Same as batch</option>
            {FORMATS.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
        </Field>
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          <span>Include earlier versions <small>Off: only the newest version of each picture.</small></span>
        </label>
        {message && <Banner tone="ok">{message}</Banner>}
        {error && <Banner tone="bad">{error}</Banner>}
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <Btn onClick={onClose}>Close</Btn>
          <Btn disabled={busy || ready === 0} onClick={() => void run('csv')}>Save the list (CSV)…</Btn>
          <Btn kind="primary" disabled={busy || ready === 0} onClick={() => void run('zip')}>{busy ? 'Working…' : 'Export ZIP…'}</Btn>
        </div>
      </div>
    </div>
  )
}
