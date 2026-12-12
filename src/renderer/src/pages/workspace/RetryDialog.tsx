import { useState } from 'react'
import type { JobView, RetryKind } from '../../../../shared/types.ts'
import { Banner, Btn } from '../../components/ui.tsx'
import { errorText, invoke } from '../../lib/api.ts'
import { taskName } from './BatchPanel.tsx'

export const RETRY_TITLES: Record<Exclude<RetryKind, 'initial'>, string> = {
  framing: 'Adjust size or framing',
  fabric: 'Retry the fabric',
  detail: 'Fix a product detail'
}

export function RetryDialog({ job, kind, onDone, onClose }: { job: JobView; kind: Exclude<RetryKind, 'initial'>; onDone: (j: JobView) => void; onClose: () => void }): React.JSX.Element {
  const [picked, setPicked] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [detail, setDetail] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const noteRequired = kind !== 'fabric'
  // Only the latest finished version of each image can be retried.
  const latest = job.fabrics.flatMap((f) => (['A1', 'A2', 'A3'] as const).map((a) => job.tasks.filter((t) => t.fabricId === f.id && t.angle === a).at(-1))).filter((t): t is NonNullable<typeof t> => Boolean(t))
  const retryable = latest.filter((t) => t.status === 'ready' || t.status === 'failed' || t.status === 'canceled')
  const ready = picked.length > 0 && (!noteRequired || note.trim().length > 0)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      onDone(await invoke('jobs:retry', { jobId: job.id, kind, taskIds: picked, note, detailPath: detail ?? undefined }))
      onClose()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={RETRY_TITLES[kind]} onClick={onClose}>
      <div className="lightbox-body summary" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="eyebrow">RETRY</p>
          <h2>{RETRY_TITLES[kind]}</h2>
        </div>
        <fieldset className="checks">
          <legend>Images to retry</legend>
          {retryable.length === 0 && <p className="muted">No finished images yet.</p>}
          {retryable.map((t) => (
            <label key={t.id} className="check">
              <input type="checkbox" checked={picked.includes(t.id)} onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, t.id] : cur.filter((x) => x !== t.id)))} />
              <span>
                {taskName(t)}
                {t.status === 'failed' ? ' (failed)' : ''}
              </span>
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span className="field-label">What should change?{noteRequired ? '' : ' (optional)'}</span>
          <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'framing' ? 'For example: make the sofa smaller and center it' : kind === 'detail' ? 'For example: the buttons on the back are missing' : 'For example: the color is too light'} />
        </label>
        {kind === 'detail' && (
          <div className="field">
            <span className="field-label">Close-up photo of the detail (optional)</span>
            <div className="row">
              <input readOnly value={detail ?? ''} placeholder="No photo chosen" />
              <Btn onClick={() => void invoke('dialog:pickFile', { title: 'Choose a close-up photo', extensions: ['jpg', 'jpeg', 'png', 'webp'] }).then((p) => p && setDetail(p))}>Choose…</Btn>
              {detail && <Btn kind="quiet" onClick={() => setDetail(null)}>Clear</Btn>}
            </div>
          </div>
        )}
        <p className="muted small">
          {picked.length === 0 ? 'Select the images to retry.' : `${picked.length} image${picked.length === 1 ? '' : 's'} will be made again${job.engine === 'local' ? ' on this computer, at no cost.' : ' as new requests, which the provider bills.'} The earlier pictures are kept.`}
        </p>
        {error && <Banner tone="bad">{error}</Banner>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
          <Btn kind="primary" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Starting…' : 'Regenerate'}</Btn>
        </div>
      </div>
    </div>
  )
}
