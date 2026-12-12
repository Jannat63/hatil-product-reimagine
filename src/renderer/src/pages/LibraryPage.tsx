import { useMemo, useRef, useState } from 'react'
import { PackageX, Plus, Search, FolderOpen } from 'lucide-react'
import type { Fabric, LibraryImportProgress, LibraryImportResult } from '../../../shared/types.ts'
import { Badge, Banner, Btn, Progress } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { SyncChip } from '../components/SyncChip.tsx'
import { errorText, invoke, useAsync, useEvent } from '../lib/api.ts'

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp']

function when(ms: number | null): string {
  if (!ms) return ''
  return new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function FabricCard({ fabric, selected, onSelect, onView, onChanged }: { fabric: Fabric; selected: boolean; onSelect: (on: boolean) => void; onView: () => void; onChanged: () => void }): React.JSX.Element {
  const [renaming, setRenaming] = useState(false)
  const [text, setText] = useState(fabric.code)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    try {
      await invoke('library:rename', { id: fabric.id, code: text })
      setRenaming(false)
      setError('')
      onChanged()
    } catch (e) {
      setError(errorText(e))
    }
  }
  const toggleStock = async (): Promise<void> => {
    setBusy(true)
    try {
      await invoke('library:setStock', { ids: [fabric.id], inStock: !fabric.inStock })
      onChanged()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const stockNote = fabric.stockUpdatedAt ? `${fabric.inStock ? 'Marked in stock' : 'Marked out of stock'} by ${fabric.stockUpdatedBy ?? 'someone'} on ${when(fabric.stockUpdatedAt)}` : 'In stock'

  return (
    <div className={`fab-card ${fabric.inStock ? '' : 'oos'}`} data-code={fabric.code} data-stock={fabric.inStock ? 'in' : 'out'}>
      <div className="fab-img-wrap">
        <button type="button" className="fab-img" onClick={onView} aria-label={`View ${fabric.code} larger`}>
          <img src={`reweave://fabric/${fabric.id}/thumb`} alt="" loading="lazy" />
        </button>
        <label className="fab-select" title="Select">
          <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${fabric.code}`} />
        </label>
        {!fabric.inStock && <span className="oos-tag">Out of stock</span>}
      </div>
      <div className="fab-body">
        {renaming ? (
          <div className="fab-edit">
            <input value={text} autoFocus aria-label="Fabric code" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
            <div className="row">
              <Btn small kind="primary" onClick={() => void save()}>Save</Btn>
              <Btn small kind="quiet" onClick={() => { setRenaming(false); setText(fabric.code); setError('') }}>Cancel</Btn>
            </div>
          </div>
        ) : (
          <>
            <strong title={fabric.code}>{fabric.code}</strong>
            <button type="button" role="switch" aria-checked={fabric.inStock} aria-label={`${fabric.code} in stock`} className={`stock ${fabric.inStock ? '' : 'off'}`} disabled={busy} title={stockNote} onClick={() => void toggleStock()}>
              <span className="sw" aria-hidden="true" />
              {fabric.inStock ? 'In stock' : 'Out of stock'}
            </button>
            <div className="fab-actions">
              <Btn small kind="quiet" onClick={() => setRenaming(true)}>Rename</Btn>
              <Btn
                small
                kind={confirm ? 'danger' : 'quiet'}
                onClick={() => {
                  if (!confirm) return setConfirm(true)
                  void invoke('library:remove', { id: fabric.id }).then(onChanged)
                }}
                onBlur={() => setConfirm(false)}
              >
                {confirm ? 'Confirm remove' : 'Remove'}
              </Btn>
            </div>
          </>
        )}
        {error && <span className="field-error">{error}</span>}
      </div>
    </div>
  )
}

export default function LibraryPage(): React.JSX.Element {
  const [version, setVersion] = useState(0)
  const state = useAsync(() => invoke('library:list', undefined), version)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'in' | 'out' | 'recent'>('all')
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<LibraryImportProgress | null>(null)
  const [results, setResults] = useState<LibraryImportResult[] | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [viewing, setViewing] = useState<Fabric | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const dragDepth = useRef(0)

  useEvent('library:progress', setProgress)
  useEvent('library:changed', () => setVersion((v) => v + 1))
  const reload = (): void => setVersion((v) => v + 1)

  const importPaths = async (paths: string[]): Promise<void> => {
    if (paths.length === 0 || busy) return
    setBusy(true)
    setError('')
    setResults(null)
    try {
      setResults(await invoke('library:import', { paths, replace }))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      setProgress(null)
      reload()
    }
  }
  const choose = (): void => void invoke('dialog:pickFiles', { title: 'Choose fabric pictures', extensions: EXTENSIONS }).then(importPaths)

  const lib = state.data
  const out = lib?.fabrics.filter((f) => !f.inStock).length ?? 0
  const shown = useMemo(() => {
    if (!lib) return []
    const q = query.trim().toLowerCase()
    let base: Fabric[] = lib.fabrics
    if (filter === 'in') base = base.filter((f) => f.inStock)
    if (filter === 'out') base = base.filter((f) => !f.inStock)
    if (filter === 'recent') base = lib.recent.map((id) => lib.fabrics.find((f) => f.id === id)).filter((f): f is Fabric => Boolean(f))
    return q ? base.filter((f) => f.code.toLowerCase().includes(q)) : base
  }, [lib, query, filter])
  const selectedShown = picked.filter((id) => shown.some((f) => f.id === id))

  const bulk = async (inStock: boolean): Promise<void> => {
    try {
      await invoke('library:setStock', { ids: selectedShown, inStock })
      setPicked([])
      reload()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const counts = results ? { added: results.filter((r) => r.status === 'added').length, replaced: results.filter((r) => r.status === 'replaced').length, skipped: results.filter((r) => r.status === 'skipped').length, failed: results.filter((r) => r.status === 'failed').length } : null

  return (
    <div
      className={`page ${dragging ? 'dropping' : ''}`}
      onDragEnter={(e) => { e.preventDefault(); dragDepth.current++; setDragging(true) }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragging(false) }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        void importPaths(Array.from(e.dataTransfer.files).map((f) => window.api.pathForFile(f)).filter(Boolean))
      }}
    >
      <PageHeader
        title="Fabric library"
        subtitle="Upload your fabrics once. Mark what is out of stock. Everyone sharing this library sees the same status."
        actions={
          <>
            <SyncChip />
            <Btn kind="quiet" onClick={() => lib && void invoke('shell:openPath', { path: lib.dir })}>
              <FolderOpen size={16} aria-hidden="true" /> Open folder
            </Btn>
            <Btn kind="primary" disabled={busy || lib?.writable === false} onClick={choose}>
              <Plus size={16} aria-hidden="true" /> Add fabrics…
            </Btn>
          </>
        }
      />

      <div className="stack">
        {lib && (
          <div className="lib-stats">
            <div className="stat"><strong>{lib.fabrics.length}</strong><span>Fabrics</span></div>
            <div className="stat"><strong>{lib.fabrics.length - out}</strong><span>In stock</span></div>
            <div className="stat"><strong style={out ? { color: 'var(--bad)' } : undefined}>{out}</strong><span>Out of stock</span></div>
          </div>
        )}
        {lib?.writable === false && <Banner tone="bad">The library folder is read-only or not reachable, so fabrics cannot be added or changed. Change the folder under Settings, then Output &amp; storage.</Banner>}

        <div className="card">
          <p className="muted small" style={{ margin: 0 }}>
            The file name becomes the fabric code (<span className="mono">HF-217.jpg</span> becomes HF-217). Drop pictures anywhere on this page, or use Add fabrics. JPEG, PNG or WebP, up to 100 MB each. Keep your originals.
            {lib && <> Folder: <span className="mono">{lib.dir}</span></>}
          </p>
          <label className="check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
            <span>Replace a fabric when a picture with the same code is added <small>Off by default: duplicates are skipped. A replaced fabric keeps its stock status.</small></span>
          </label>
          {busy && (
            <div>
              <Progress received={progress?.done ?? 0} total={progress?.total ?? null} indeterminate={!progress} />
              <p className="muted small">{progress ? `Adding ${Math.min(progress.done + 1, progress.total)} of ${progress.total}${progress.current ? `: ${progress.current}` : ''}…` : 'Starting…'}</p>
            </div>
          )}
          {error && <Banner tone="bad">{error}</Banner>}
          {results && counts && (
            <Banner tone={counts.failed > 0 ? 'warn' : 'ok'}>
              <div>
                <strong>
                  {[counts.added && `${counts.added} added`, counts.replaced && `${counts.replaced} replaced`, counts.skipped && `${counts.skipped} skipped`, counts.failed && `${counts.failed} failed`].filter(Boolean).join(', ') || 'Nothing to add'}
                </strong>
                {results.some((r) => r.status === 'skipped' || r.status === 'failed') && (
                  <ul className="result-list">
                    {results.filter((r) => r.status === 'skipped' || r.status === 'failed').map((r) => (
                      <li key={r.path}>
                        <span className="mono">{r.code || r.path}</span>: {r.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Banner>
          )}
        </div>

        <div className="row wrap">
          <div className="search-wrap">
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Search by fabric code" aria-label="Search by fabric code" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="seg" role="group" aria-label="Show">
            {([['all', 'All'], ['in', 'In stock'], ['out', 'Out of stock'], ['recent', 'Recently used']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
          {lib && query && <Badge>{shown.length} match{shown.length === 1 ? '' : 'es'}</Badge>}
        </div>

        {selectedShown.length > 0 && (
          <div className="bulkbar" role="toolbar" aria-label="Selected fabrics">
            <strong>{selectedShown.length} selected</strong>
            <Btn small onClick={() => void bulk(true)}>Mark in stock</Btn>
            <Btn small onClick={() => void bulk(false)}><PackageX size={15} aria-hidden="true" /> Mark out of stock</Btn>
            <Btn small kind="quiet" onClick={() => setPicked([])}>Clear selection</Btn>
            <Btn small kind="quiet" onClick={() => setPicked(shown.map((f) => f.id))}>Select all {shown.length}</Btn>
          </div>
        )}

        {state.loading && !lib && <p className="muted">Loading…</p>}
        {lib && lib.fabrics.length === 0 && (
          <div className="empty">
            <strong>No fabrics yet</strong>
            <p className="muted">Drop fabric pictures here, or press Add fabrics.</p>
          </div>
        )}
        {lib && lib.fabrics.length > 0 && shown.length === 0 && <p className="muted">{filter === 'recent' && !query ? 'Fabrics you generate with will appear here.' : filter === 'out' && !query ? 'Nothing is marked out of stock.' : 'No fabric matches that.'}</p>}
        <div className="fab-grid">
          {shown.map((f) => (
            <FabricCard
              key={f.id}
              fabric={f}
              selected={picked.includes(f.id)}
              onSelect={(on) => setPicked((cur) => (on ? [...cur, f.id] : cur.filter((x) => x !== f.id)))}
              onView={() => setViewing(f)}
              onChanged={reload}
            />
          ))}
        </div>
      </div>

      {dragging && <div className="drop-overlay">Drop pictures to add them to the library</div>}
      {viewing && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={`Fabric ${viewing.code}`} onClick={() => setViewing(null)}>
          <div className="lightbox-body lib-view" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <strong>{viewing.code}</strong>
              <span className="muted small">{viewing.width} × {viewing.height}</span>
              {!viewing.inStock && <Badge tone="bad">Out of stock</Badge>}
              <span style={{ flex: 1 }} />
              <Btn kind="quiet" onClick={() => setViewing(null)}>Close</Btn>
            </div>
            <img src={`reweave://fabric/${viewing.id}/image`} alt={`Fabric ${viewing.code}`} />
          </div>
        </div>
      )}
    </div>
  )
}
