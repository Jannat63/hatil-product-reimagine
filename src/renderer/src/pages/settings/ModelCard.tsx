import { useState } from 'react'
import type { ModelPack, ResolvedVariant, VariantInstallState } from '../../../../shared/types.ts'
import { Badge, Banner, Btn, Progress } from '../../components/ui.tsx'
import { errorText, invoke, useAsync } from '../../lib/api.ts'
import { fmtBytes, fmtEta, fmtSpeed } from '../../lib/format.ts'
import { useApp } from '../../lib/state.tsx'
import { DownloadRow } from './Downloads.tsx'

const QUALITY_LABEL = { good: 'Good', better: 'Better', best: 'Best' } as const

export function ModelCard({ pack, states, recommendedVariant, onChanged }: { pack: ModelPack; states: VariantInstallState[]; recommendedVariant: string | null; onChanged: () => void }): React.JSX.Element {
  const { settings, downloads, keys, updateSettings } = useApp()
  const [variantId, setVariantId] = useState(settings.local.packId === pack.id && settings.local.variantId ? settings.local.variantId : (recommendedVariant && pack.variants.some((v) => v.id === recommendedVariant) ? recommendedVariant : pack.variants[0].id))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const variant = pack.variants.find((v) => v.id === variantId) ?? pack.variants[0]
  const stateOf = (id: string): VariantInstallState['state'] => states.find((s) => s.packId === pack.id && s.variantId === id)?.state ?? 'not-installed'
  const groupId = `model:${pack.id}:${variant.id}`
  const group = downloads.filter((d) => d.groupId === groupId)
  const activeGroup = group.some((d) => d.state !== 'completed')
  const installed = stateOf(variant.id) === 'installed'
  const inUse = settings.local.source === 'pack' && settings.local.packId === pack.id && settings.local.variantId === variant.id

  // Details are fetched live when opened: exact files, sizes and checksums come from Hugging Face.
  const details = useAsync<ResolvedVariant | null>(() => (open ? invoke('models:resolve', { packId: pack.id, variantId: variant.id }) : Promise.resolve(null)), `${open}:${pack.id}:${variant.id}:${group.length}:${installed}`)
  const resolved = details.data

  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await fn()
      onChanged()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const received = group.reduce((n, d) => n + d.receivedBytes, 0)
  const total = group.reduce((n, d) => n + (d.totalBytes ?? 0), 0)
  const speed = group.reduce((n, d) => n + (d.state === 'downloading' ? d.speedBps : 0), 0)
  const eta = speed > 0 && total > 0 ? Math.round((total - received) / speed) : null

  return (
    <div className="model" data-pack={pack.id}>
      <div className="model-head">
        <div>
          <h3>{pack.name}</h3>
          <p className="muted">{pack.vendor}</p>
        </div>
        <div className="badges">
          <Badge tone={pack.license.commercialUse === 'yes' ? 'ok' : 'warn'}>{pack.license.name}</Badge>
          {pack.experimental && <Badge tone="warn">Untested</Badge>}
          {recommendedVariant && pack.variants.some((v) => v.id === recommendedVariant) && <Badge tone="info">Suits this PC</Badge>}
        </div>
      </div>
      <p>{pack.summary}</p>
      <p className="muted small">{pack.description}</p>

      <div className="variants" role="radiogroup" aria-label={`${pack.name} size`}>
        {pack.variants.map((v) => {
          const st = stateOf(v.id)
          return (
            <label key={v.id} className={`variant ${v.id === variant.id ? 'selected' : ''}`}>
              <input type="radio" name={`v-${pack.id}`} checked={v.id === variant.id} onChange={() => setVariantId(v.id)} />
              <span>
                <strong>{v.name}</strong>
                <small>{v.summary}</small>
                <small className="muted">
                  Fidelity: {QUALITY_LABEL[v.quality]} · Guide: {v.guidanceVramGb} GB video memory, {v.guidanceRamGb} GB RAM
                </small>
              </span>
              {st === 'installed' && <Badge tone="ok">Downloaded</Badge>}
              {st === 'partial' && <Badge tone="warn">Incomplete</Badge>}
            </label>
          )
        })}
      </div>

      <div className="row wrap">
        {!installed && !activeGroup && (
          <Btn kind="primary" disabled={busy || recommendedVariant === ''} onClick={() => void run(() => invoke('models:download', { packId: pack.id, variantId: variant.id }))}>
            {recommendedVariant === '' ? 'Needs more memory' : busy ? 'Preparing…' : resolved && resolved.missingBytes > 0 ? `Download (${fmtBytes(resolved.missingBytes)})` : 'Download'}
          </Btn>
        )}
        {activeGroup && (
          <>
            <Btn onClick={() => void invoke('downloads:group', { groupId, action: 'pause' })}>Pause all</Btn>
            <Btn onClick={() => void invoke('downloads:group', { groupId, action: 'resume' })}>Resume all</Btn>
            <Btn kind="quiet" onClick={() => void invoke('downloads:group', { groupId, action: 'cancel' })}>
              Cancel
            </Btn>
          </>
        )}
        {installed && !inUse && (
          <Btn kind="primary" onClick={() => void updateSettings({ engine: 'local', local: { source: 'pack', packId: pack.id, variantId: variant.id } })}>
            Use this model
          </Btn>
        )}
        {inUse && <Badge tone="ok">In use</Badge>}
        <Btn kind="quiet" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'Hide details' : 'Show details'}
        </Btn>
        {(installed || stateOf(variant.id) === 'partial') && !activeGroup && (
          <Btn
            kind={confirmDelete ? 'danger' : 'quiet'}
            disabled={busy}
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true)
              setConfirmDelete(false)
              void run(() => invoke('models:delete', { packId: pack.id, variantId: variant.id }))
            }}
            onBlur={() => setConfirmDelete(false)}
          >
            {confirmDelete ? 'Confirm delete' : 'Delete files'}
          </Btn>
        )}
      </div>

      {activeGroup && group.length > 0 && (
        <div className="group-progress">
          <Progress received={received} total={total || null} />
          <div className="dl-meta">
            <span>
              Overall: {fmtBytes(received)} of {fmtBytes(total)}
            </span>
            <span>{[fmtSpeed(speed), fmtEta(eta)].filter(Boolean).join(' · ')}</span>
          </div>
          {group.map((d) => (
            <DownloadRow key={d.id} item={d} />
          ))}
        </div>
      )}

      {error && <Banner tone="bad">{error}</Banner>}

      {open && (
        <div className="details">
          {details.loading && <p className="muted">Checking Hugging Face for the exact files…</p>}
          {details.error && <Banner tone="bad">{details.error}</Banner>}
          {resolved && (
            <>
              <table className="files">
                <thead>
                  <tr>
                    <th>Part</th>
                    <th>File</th>
                    <th>Size</th>
                    <th>Source</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {resolved.components.map((c) => (
                    <tr key={c.slot}>
                      <td>
                        <strong>{c.label}</strong>
                        <small>{c.note}</small>
                      </td>
                      <td className="mono">{c.fileName ?? '—'}</td>
                      <td>{fmtBytes(c.sizeBytes)}</td>
                      <td>
                        {c.repo ? (
                          <a className="link" href={`https://huggingface.co/${c.repo}`} target="_blank" rel="noreferrer">
                            {c.repo}
                          </a>
                        ) : (
                          '—'
                        )}
                        {c.sha256 && <small className="mono" title="SHA-256 checksum, checked after download">sha256 {c.sha256.slice(0, 12)}…</small>}
                      </td>
                      <td>{c.ok ? c.installed ? <Badge tone="ok">Downloaded</Badge> : <Badge>Not downloaded</Badge> : <Badge tone="bad">{c.error ?? 'Not found'}</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted small">
                Total {fmtBytes(resolved.totalBytes)} · still to download {fmtBytes(resolved.missingBytes)}. Every file is checked against its published checksum after it downloads.
              </p>
              {resolved.needsToken && !keys.huggingface.saved && (
                <Banner tone="warn">
                  One or more files need a Hugging Face access token and an accepted license. Add a token under “Download access” above, then accept the license on the model page.
                </Banner>
              )}
            </>
          )}
          <p className="muted small">
            <strong>License:</strong> {pack.license.note}
          </p>
          <p className="small">
            {pack.links.map((l) => (
              <a key={l.url} className="link" href={l.url} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            ))}
          </p>
        </div>
      )}
    </div>
  )
}
