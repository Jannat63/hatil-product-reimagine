import type { JobView, RetryKind, TaskView } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { useEffect, useState } from 'react'
import { Badge, Btn, type Tone } from '../../components/ui.tsx'
import { invoke } from '../../lib/api.ts'
import { ImageDialog } from './ImageDialog.tsx'
import { RETRY_TITLES, RetryDialog } from './RetryDialog.tsx'
import { ExportDialog } from './ExportDialog.tsx'

const STATUS: Record<TaskView['status'], [string, Tone]> = {
  queued: ['Queued', 'neutral'],
  generating: ['Generating…', 'info'],
  ready: ['Ready', 'ok'],
  failed: ['Failed', 'bad'],
  canceled: ['Canceled', 'neutral']
}

export function taskName(t: TaskView): string {
  return `${t.angle} · ${t.fabricLabel}${t.version > 1 ? ` · v${t.version}` : ''}`
}

// Shows how long a picture has been in progress, so a slow PC never looks frozen.
function Elapsed({ since }: { since: number | null }): React.JSX.Element | null {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  if (!since) return null
  const sec = Math.max(0, Math.floor((now - since) / 1000))
  const text = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  return <small className="muted">{text}{sec > 300 ? ' · slow on this PC. Cancel and try a cloud engine.' : ''}</small>
}

export function TaskTile({ job, task, onOpen }: { job: JobView; task: TaskView; onOpen: (t: TaskView) => void }): React.JSX.Element {
  const [label, tone] = STATUS[task.status]
  const angle = ANGLES.find((a) => a.code === task.angle)
  return (
    <article className="result-tile" data-status={task.status}>
      {task.hasOutput ? (
        <button type="button" className="result-img" onClick={() => onOpen(task)} aria-label={`Open ${taskName(task)}`}>
          <img src={`reweave://job/${job.id}/task/${task.id}?v=${task.finishedAt ?? 0}`} alt={`${job.sku} in ${task.fabricLabel}, ${angle?.name.toLowerCase()}`} />
          {task.draft && <span className="draft-tag">DRAFT</span>}
        </button>
      ) : (
        <div className="result-ph">
          <span>{label}</span>
          {task.status === 'generating' && <Elapsed since={task.startedAt} />}
          {task.error && <small>{task.error}</small>}
          {task.status === 'failed' && (
            <Btn small onClick={() => void invoke('jobs:retry', { jobId: job.id, kind: 'initial', taskIds: [task.id], note: '' })}>
              Try again
            </Btn>
          )}
        </div>
      )}
      <div className="result-cap">
        <div>
          <strong>{taskName(task)}</strong>
          <small>
            {angle?.name}
            {task.draft ? ' · DRAFT' : ''}
          </small>
        </div>
        {task.hasOutput && task.fidelity && task.fidelity.level !== 'good' && task.fidelity.level !== 'unknown' ? <Badge tone={task.fidelity.level === 'poor' ? 'bad' : 'warn'}>Check</Badge> : <Badge tone={tone}>{label}</Badge>}
      </div>
    </article>
  )
}

export function BatchPanel({ job, onJob }: { job: JobView | null; onJob: (j: JobView) => void }): React.JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  const [retry, setRetry] = useState<Exclude<RetryKind, 'initial'> | null>(null)
  const [exporting, setExporting] = useState(false)
  if (!job) {
    return (
      <div className="empty">
        <div className="angle-tiles" aria-hidden="true">
          {ANGLES.map((a) => (
            <div key={a.code} className="angle-tile">
              <span className="code">{a.code}</span>
              <span>{a.name}</span>
            </div>
          ))}
        </div>
        <strong>Your batch will appear here</strong>
        <p className="muted">Add a product photo and fabrics, then review the batch setup.</p>
      </div>
    )
  }
  const ready = job.tasks.filter((t) => t.status === 'ready').length
  const failed = job.tasks.filter((t) => t.status === 'failed').length
  const working = job.tasks.some((t) => t.status === 'generating')
  const waiting = job.tasks.some((t) => t.status === 'queued')
  const openTask = job.tasks.find((t) => t.id === open) ?? null
  const hasDraft = job.tasks.some((t) => t.draft && t.status === 'ready')
  return (
    <div className="batch">
      <div className="row">
        <div>
          <h2 id="result-sku">{job.sku}</h2>
          <p className="muted small">
            {job.fabrics.length} fabric{job.fabrics.length === 1 ? '' : 's'} · {job.engineLabel} · {ready} of {job.tasks.length} ready
            {job.totalCostUsd > 0 ? ` · about $${job.totalCostUsd.toFixed(2)} so far` : ''}
          </p>
        </div>
        <span style={{ flex: 1 }} />
        {(working || waiting) && <Btn onClick={() => void invoke('jobs:cancel', { id: job.id })}>Stop batch</Btn>}
        {waiting && !working && (
          <Btn kind="primary" onClick={() => void invoke('jobs:start', { id: job.id })}>Start waiting images</Btn>
        )}
        {ready > 0 && <Btn kind="quiet" onClick={() => void invoke('jobs:openFolder', { id: job.id })}>Open folder</Btn>}
        {ready > 0 && <Btn onClick={() => setExporting(true)}>Export…</Btn>}
      </div>
      {failed > 0 && job.finished && (
        <div className="banner warn" role="status">{failed} image{failed === 1 ? '' : 's'} failed. Open the failed tiles for the reason, then press Try again.</div>
      )}
      {hasDraft && job.finished && (
        <div className="banner warn" id="draft-notice">
          <strong>Reconstructed views are drafts.</strong> Verify their details against matching photos or renders before website use.
        </div>
      )}
      {job.fabrics.map((f) => (
        <section key={f.id} className="fabric-row">
          <h3>{f.label}</h3>
          <div className="result-grid">
            {job.tasks.filter((t) => t.fabricId === f.id).map((t) => (
              <TaskTile key={t.id} job={job} task={t} onOpen={(x) => setOpen(x.id)} />
            ))}
          </div>
        </section>
      ))}
      {job.finished && ready + failed > 0 && (
        <div className="review-actions">
          <h3>Need a change?</h3>
          <p className="muted small">Retry any image that needs work. Each retried image is a new request{job.engine === 'cloud' ? ' that the provider bills' : ' (free on this computer)'}. Earlier versions are kept.</p>
          <div className="row wrap">
            {(Object.keys(RETRY_TITLES) as (keyof typeof RETRY_TITLES)[]).map((k, i) => (
              <Btn key={k} onClick={() => setRetry(k)}>
                <span className="review-number">{i + 1}</span> {RETRY_TITLES[k]}
              </Btn>
            ))}
          </div>
        </div>
      )}
      {openTask && <ImageDialog job={job} task={openTask} onSelect={(t) => setOpen(t.id)} onClose={() => setOpen(null)} />}
      {exporting && <ExportDialog job={job} onClose={() => setExporting(false)} />}
      {retry && <RetryDialog job={job} kind={retry} onDone={onJob} onClose={() => setRetry(null)} />}
    </div>
  )
}
