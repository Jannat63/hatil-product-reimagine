import { useState } from 'react'
import type { JobView, OutputFormat, TaskView } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { Badge, Banner, Btn } from '../../components/ui.tsx'
import { FORMATS } from '../../components/OutputControls.tsx'
import { errorText, invoke } from '../../lib/api.ts'

const LEVEL = { good: ['Matches well', 'ok'], check: ['Check this one', 'warn'], poor: ['Looks different', 'bad'], unknown: ['Not checked', 'neutral'] } as const

export function ImageDialog({ job, task, onSelect, onClose }: { job: JobView; task: TaskView; onSelect: (t: TaskView) => void; onClose: () => void }): React.JSX.Element {
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [compare, setCompare] = useState(false)
  const [format, setFormat] = useState<'same' | OutputFormat>('same')
  const angle = ANGLES.find((a) => a.code === task.angle)
  const versions = job.tasks.filter((t) => t.fabricId === task.fabricId && t.angle === task.angle && t.hasOutput)
  const basePhoto = job.photos.find((p) => p.id === task.basePhotoId)
  const url = (t: TaskView): string => `reweave://job/${job.id}/task/${t.id}?v=${t.finishedAt ?? 0}`
  const fid = task.fidelity
  const level = fid ? LEVEL[fid.level] : null

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`${task.angle} ${task.fabricLabel}`} onClick={onClose}>
      <div className="lightbox-body image-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <div>
            <strong>
              {task.angle} · {angle?.name} · {task.fabricLabel}
              {task.version > 1 ? ` · v${task.version}` : ''}
            </strong>
            <p className="muted small">{job.sku}</p>
          </div>
          {task.draft && <Badge tone="warn">DRAFT</Badge>}
          {level && <Badge tone={level[1]}>{level[0]}</Badge>}
          <span style={{ flex: 1 }} />
          <Btn kind="quiet" onClick={onClose}>Close</Btn>
        </div>
        {task.draft && <Banner tone="warn">This view was reconstructed because no photo was tagged with this angle. Check it against the real product before using it on the website.</Banner>}
        {fid && fid.notes.length > 0 && <Banner tone={fid.level === 'good' ? 'ok' : fid.level === 'poor' ? 'bad' : 'warn'}>{fid.notes.join(' ')}</Banner>}

        {compare ? (
          <div className="compare">
            <figure>{basePhoto && <img src={`reweave://job/${job.id}/photo/${basePhoto.id}`} alt="The original product photo" />}<figcaption>Original photo</figcaption></figure>
            <figure><img src={`reweave://job/${job.id}/fabric/${task.fabricId}`} alt={`Swatch ${task.fabricLabel}`} /><figcaption>Swatch {task.fabricLabel}</figcaption></figure>
            <figure><img src={url(task)} alt="The result" /><figcaption>Result</figcaption></figure>
          </div>
        ) : (
          <img className="big" src={url(task)} alt={`${job.sku} in ${task.fabricLabel}, ${angle?.name.toLowerCase()}`} />
        )}

        {versions.length > 1 && (
          <div className="row wrap" role="group" aria-label="Versions">
            <span className="muted small">Versions:</span>
            {versions.map((v) => (
              <button key={v.id} type="button" className={`pill ${v.id === task.id ? 'on' : ''}`} aria-pressed={v.id === task.id} onClick={() => onSelect(v)}>
                v{v.version}
              </button>
            ))}
          </div>
        )}
        {task.note && <p className="muted small">Change requested: {task.note}</p>}

        <div className="row wrap">
          <select className="inline-select" aria-label="Save as" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
            <option value="same">Same format</option>
            {FORMATS.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
          <Btn kind="primary" onClick={() => void invoke('jobs:saveImage', { jobId: job.id, taskId: task.id, format: format === 'same' ? undefined : format }).then((p) => setSaved(p ? `Saved to ${p}` : ''), (e: unknown) => setError(errorText(e)))}>Save a copy…</Btn>
          <Btn onClick={() => setCompare((v) => !v)} aria-pressed={compare}>{compare ? 'Show result only' : 'Compare with photo and swatch'}</Btn>
          <Btn kind="quiet" onClick={() => void invoke('jobs:openFolder', { id: job.id })}>Open folder</Btn>
        </div>
        {saved && <p className="muted small">{saved}</p>}
        {error && <Banner tone="bad">{error}</Banner>}
      </div>
    </div>
  )
}
