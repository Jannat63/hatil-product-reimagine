import { useMemo, useRef, useState } from 'react'
import type { Fabric, LibraryImportProgress, LibraryImportResult } from '../../../shared/types.ts'
import { Badge, Banner, Btn, Card, Progress } from '../components/ui.tsx'
import { errorText, invoke, useAsync, useEvent } from '../lib/api.ts'

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp']

function FabricTile({ fabric, onView, onChanged }: { fabric: Fabric; onView: () => void; onChanged: () => void }): React.JSX.Element {
  const [renaming, setRenaming] = useState(false)
  const [text, setText] = useState(fabric.code)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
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
  return (
    <div className="tile" data-code={fabric.code}>
      <button type="button" className="tile-img" onClick={onView} aria-label={`View ${fabric.code} larger`}>
        <img src={`hatil://fabric/${fabric.id}/thumb`} alt="" loading="lazy" />
      </button>
      {renaming ? (
        <div className="tile-edit">
          <input value={text} autoFocus aria-label="Fabric code" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
          <div className="row">
            <Btn small kind="primary" onClick={() => void save()}>Save</Btn>
            <Btn small kind="quiet" onClick={() => { setRenaming(false); setText(fabric.code); setError('') }}>Cancel</Btn>
          </div>
          {error && <span className="field-error">{error}</span>}
        </div>
      ) : (
        <div className="tile-foot">
          <strong title={fabric.code}>{fabric.code}</strong>
          <span className="tile-actions">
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
          </span>
        </div>
      )}
    </div>
  )
}

export default function LibraryPage(): React.JSX.Element {
  const [version, setVersion] = useState(0)
  const state = useAsync(() => invoke('library:list', undefined), version)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'recent'>('all')
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<LibraryImportProgress | null>(null)
  const [results, setResults] = useState<LibraryImportResult[] | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [viewing, setViewing] = useState<Fabric | null>(null)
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
  const shown = useMemo(() => {
    if (!lib) return []
    const q = query.trim().toLowerCase()
    const base = filter === 'recent' ? lib.recent.map((id) => lib.fabrics.find((f) => f.id === id)).filter((f): f is Fabric => Boolean(f)) : lib.fabrics
    return q ? base.filter((f) => f.code.toLowerCase().includes(q)) : base
  }, [lib, query, filter])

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
      <h1>Fabric library</h1>
      <Card
        title={lib ? `${lib.fabrics.length} fabric${lib.fabrics.length === 1 ? '' : 's'}` : 'Fabrics'}
        eyebrow="SWATCHES"
        actions={
          <>
            <Btn kind="quiet" onClick={() => lib && void invoke('shell:openPath', { path: lib.dir })}>Open folder</Btn>
            <Btn kind="primary" disabled={busy || lib?.writable === false} onClick={choose}>Add fabrics…</Btn>
          </>
        }
      >
        <p className="muted small">
          The file name becomes the fabric code (for example <span className="mono">HF-217.jpg</span> becomes HF-217). Drop pictures anywhere on this page, or use Add fabrics. JPEG, PNG or WebP, up to 100 MB each. Keep your originals.
        </p>
        {lib?.writable === false && <Banner tone="bad">The library folder is read-only or not reachable, so fabrics cannot be added. Change the folder under Settings, then Storage.</Banner>}
        {lib && <p className="muted small">Folder: <span className="mono">{lib.dir}</span></p>}
        <label className="check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          <span>Replace a fabric when a picture with the same code is added <small>Off by default: duplicates are skipped.</small></span>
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
          </Banner>
        )}

        <div className="row wrap">
          <input type="search" className="search" placeholder="Search by fabric code" aria-label="Search by fabric code" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
            <button type="button" aria-pressed={filter === 'recent'} className={filter === 'recent' ? 'on' : ''} onClick={() => setFilter('recent')}>Recently used</button>
          </div>
          {lib && query && <Badge>{shown.length} match{shown.length === 1 ? '' : 'es'}</Badge>}
        </div>

        {state.loading && !lib && <p className="muted">Loading…</p>}
        {lib && lib.fabrics.length === 0 && (
          <div className="empty">
            <strong>No fabrics yet</strong>
            <p className="muted">Drop fabric pictures here, or press Add fabrics.</p>
          </div>
        )}
        {lib && lib.fabrics.length > 0 && shown.length === 0 && <p className="muted">{filter === 'recent' && !query ? 'Fabrics you generate with will appear here.' : 'No fabric matches that code.'}</p>}
        <div className="tile-grid">
          {shown.map((f) => (
            <FabricTile key={f.id} fabric={f} onView={() => setViewing(f)} onChanged={reload} />
          ))}
        </div>
      </Card>

      {dragging && <div className="drop-overlay">Drop pictures to add them to the library</div>}
      {viewing && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={`Fabric ${viewing.code}`} onClick={() => setViewing(null)}>
          <div className="lightbox-body" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <strong>{viewing.code}</strong>
              <span className="muted small">{viewing.width} × {viewing.height}</span>
              <span style={{ flex: 1 }} />
              <Btn kind="quiet" onClick={() => setViewing(null)}>Close</Btn>
            </div>
            <img src={`hatil://fabric/${viewing.id}/image`} alt={`Fabric ${viewing.code}`} />
          </div>
        </div>
      )}
    </div>
  )
}
