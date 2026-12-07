import type { JobView, TaskView } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { Badge, Btn, type Tone } from '../../components/ui.tsx'
import { invoke } from '../../lib/api.ts'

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

export function TaskTile({ job, task }: { job: JobView; task: TaskView }): React.JSX.Element {
  const [label, tone] = STATUS[task.status]
  const angle = ANGLES.find((a) => a.code === task.angle)
  return (
    <article className="result-tile" data-status={task.status}>
      {task.hasOutput ? (
        <img src={`hatil://job/${job.id}/task/${task.id}?v=${task.finishedAt ?? 0}`} alt={`${job.sku} in ${task.fabricLabel}, ${angle?.name.toLowerCase()}`} />
      ) : (
        <div className="result-ph">
          <span>{label}</span>
          {task.error && <small>{task.error}</small>}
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
        <Badge tone={tone}>{label}</Badge>
      </div>
    </article>
  )
}

export function BatchPanel({ job }: { job: JobView | null }): React.JSX.Element {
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
  const working = job.tasks.some((t) => t.status === 'generating')
  const waiting = job.tasks.some((t) => t.status === 'queued')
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
        {(working || waiting) && (
          <Btn onClick={() => void invoke('jobs:cancel', { id: job.id })}>Stop batch</Btn>
        )}
        {waiting && !working && (
          <Btn kind="primary" onClick={() => void invoke('jobs:start', { id: job.id })}>Start waiting images</Btn>
        )}
      </div>
      {job.fabrics.map((f) => (
        <section key={f.id} className="fabric-row">
          <h3>{f.label}</h3>
          <div className="result-grid">
            {job.tasks.filter((t) => t.fabricId === f.id).map((t) => (
              <TaskTile key={t.id} job={job} task={t} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
