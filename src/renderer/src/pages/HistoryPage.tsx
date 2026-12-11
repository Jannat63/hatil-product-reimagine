import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { JobView } from '../../../shared/types.ts'
import { Badge, Banner, Btn } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { errorText, invoke, useAsync, useEvent } from '../lib/api.ts'
import { BatchPanel } from './workspace/BatchPanel.tsx'

const money = (n: number): string => (n > 0 ? `$${n.toFixed(2)}` : '—')

export default function HistoryPage(): React.JSX.Element {
  const [version, setVersion] = useState(0)
  const list = useAsync(() => invoke('jobs:list', undefined), version)
  const usage = useAsync(() => invoke('jobs:usage', undefined), version)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<JobView | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEvent('jobs:updated', (j) => {
    setVersion((v) => v + 1)
    setOpen((cur) => (cur && cur.id === j.id ? j : cur))
  })

  const openJob = async (id: string): Promise<void> => {
    try {
      setOpen(await invoke('jobs:get', { id }))
    } catch (e) {
      setError(errorText(e))
    }
  }
  const items = (list.data ?? []).filter((j) => j.sku.toLowerCase().includes(query.trim().toLowerCase()))
  const u = usage.data

  if (open) {
    return (
      <div className="page wide">
        <PageHeader
          title={open.sku}
          subtitle={`Made ${new Date(open.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}
          actions={<Btn onClick={() => { setOpen(null); setVersion((v) => v + 1) }}><ArrowLeft size={16} aria-hidden="true" /> All batches</Btn>}
        />
        <section className="board-card" aria-label="Batch">
          <BatchPanel job={open} onJob={setOpen} />
        </section>
      </div>
    )
  }

  return (
    <div className="page">
      <PageHeader title="History" subtitle="Reopen a past batch, export its pictures, and see what you have made." />
      <div className="stack">
        {u && (
          <div className="lib-stats">
            <div className="stat"><strong>{u.monthImages}</strong><span>Pictures this month</span></div>
            <div className="stat"><strong>{money(u.monthCostUsd)}</strong><span>Estimated cost this month</span></div>
            <div className="stat"><strong>{u.totalImages}</strong><span>Pictures in total</span></div>
            <div className="stat"><strong>{u.jobs}</strong><span>Batches</span></div>
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>Costs are estimates based on the cost per image you entered in Settings (or what the service reported). Check your provider's dashboard for the exact bill.</p>
        <div className="row">
          <div className="search-wrap">
            <input type="search" placeholder="Search by product name" aria-label="Search batches" value={query} onChange={(e) => setQuery(e.target.value)} style={{ paddingLeft: 12 }} />
          </div>
        </div>
        {error && <Banner tone="bad">{error}</Banner>}
        {list.data && list.data.length === 0 && (
          <div className="empty">
            <strong>No batches yet</strong>
            <p className="muted">Batches you make in the Workspace appear here.</p>
          </div>
        )}
        <div className="job-list">
          {items.map((j) => (
            <div key={j.id} className="job-row" data-sku={j.sku}>
              <div className="job-main">
                <strong>{j.sku}</strong>
                <span className="muted small">
                  {new Date(j.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {j.fabricCount} fabric{j.fabricCount === 1 ? '' : 's'} · {j.engineLabel}
                </span>
              </div>
              <div className="badges">
                {!j.finished && <Badge tone="info">Working</Badge>}
                <Badge tone="ok">{j.readyCount} ready</Badge>
                {j.failedCount > 0 && <Badge tone="bad">{j.failedCount} failed</Badge>}
                {j.totalCostUsd > 0 && <Badge>{money(j.totalCostUsd)}</Badge>}
              </div>
              <div className="row">
                <Btn onClick={() => void openJob(j.id)}>Open</Btn>
                <Btn
                  kind={confirm === j.id ? 'danger' : 'quiet'}
                  onClick={() => {
                    if (confirm !== j.id) return setConfirm(j.id)
                    setConfirm(null)
                    void invoke('jobs:delete', { id: j.id }).then(() => setVersion((v) => v + 1), (e: unknown) => setError(errorText(e)))
                  }}
                  onBlur={() => setConfirm(null)}
                  title="Removes the batch from this list. The saved pictures stay in your folder."
                >
                  {confirm === j.id ? 'Confirm delete' : 'Delete'}
                </Btn>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
