import type { DownloadItem } from '../../../../shared/types.ts'
import { Badge, Btn, Progress, type Tone } from '../../components/ui.tsx'
import { invoke } from '../../lib/api.ts'
import { fmtBytes, fmtEta, fmtSpeed } from '../../lib/format.ts'

const STATE_LABEL: Record<DownloadItem['state'], [string, Tone]> = {
  queued: ['Waiting', 'neutral'],
  downloading: ['Downloading', 'info'],
  paused: ['Paused', 'warn'],
  verifying: ['Checking file', 'info'],
  extracting: ['Unpacking', 'info'],
  completed: ['Done', 'ok'],
  failed: ['Failed', 'bad'],
  canceled: ['Canceled', 'neutral']
}

const act = (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry' | 'remove'): void => void invoke('downloads:item', { id, action }).catch(() => undefined)

export function DownloadRow({ item }: { item: DownloadItem }): React.JSX.Element {
  const [label, tone] = STATE_LABEL[item.state]
  const active = item.state === 'downloading' || item.state === 'queued'
  const working = item.state === 'verifying' || item.state === 'extracting'
  return (
    <div className="dl-row" data-state={item.state}>
      <div className="dl-top">
        <div className="dl-name">
          <strong>{item.label}</strong>
          <small>{item.fileName}</small>
        </div>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <Progress received={item.receivedBytes} total={item.totalBytes} indeterminate={working || (item.state === 'downloading' && !item.totalBytes)} />
      <div className="dl-meta">
        <span>
          {fmtBytes(item.receivedBytes)} of {fmtBytes(item.totalBytes)}
        </span>
        <span>{item.state === 'downloading' ? [fmtSpeed(item.speedBps), fmtEta(item.etaSec)].filter(Boolean).join(' · ') : ''}</span>
        <span className="dl-actions">
          {active && (
            <Btn small kind="quiet" onClick={() => act(item.id, 'pause')}>
              Pause
            </Btn>
          )}
          {(item.state === 'paused' || item.state === 'failed') && (
            <Btn small kind="secondary" onClick={() => act(item.id, 'resume')}>
              {item.state === 'failed' ? 'Try again' : 'Resume'}
            </Btn>
          )}
          {item.state === 'completed' ? (
            <Btn small kind="quiet" onClick={() => act(item.id, 'remove')}>
              Clear
            </Btn>
          ) : (
            !working && (
              <Btn small kind="quiet" onClick={() => act(item.id, 'cancel')}>
                Cancel
              </Btn>
            )
          )}
        </span>
      </div>
      {item.error && <p className="dl-error">{item.error}</p>}
    </div>
  )
}

export function DownloadsList({ items, empty }: { items: DownloadItem[]; empty?: string }): React.JSX.Element {
  if (items.length === 0) return <p className="muted">{empty ?? 'No downloads.'}</p>
  return (
    <div className="dl-list">
      {items.map((i) => (
        <DownloadRow key={i.id} item={i} />
      ))}
    </div>
  )
}
