import { useMemo, useState } from 'react'
import type { Angle, EngineKind, FileInfo, JobPreview, JobRequest, JobView, Texture } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { MAX_DETAIL_PHOTOS, MAX_FABRICS, MAX_PHOTOS, guessAngle } from '../../../../shared/jobs.ts'
import { providerInfo } from '../../../../shared/providers.ts'
import { Badge, Banner, Btn, Card } from '../../components/ui.tsx'
import { errorText, invoke, useAsync, useEvent } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { BatchPanel } from './BatchPanel.tsx'
import { FabricPicker } from './FabricPicker.tsx'
import { SummaryDialog } from './SummaryDialog.tsx'

const PICTURES = ['jpg', 'jpeg', 'png', 'webp']

interface PhotoItem {
  info: FileInfo
  angle: Angle | null
  guessed: boolean
}

function fmtSize(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

export default function WorkspacePage(): React.JSX.Element {
  const { settings } = useApp()
  const [sku, setSku] = useState('')
  const [photos, setPhotos] = useState<PhotoItem[]>([])
  const [libraryIds, setLibraryIds] = useState<string[]>([])
  const [swatches, setSwatches] = useState<FileInfo[]>([])
  const [details, setDetails] = useState<FileInfo[]>([])
  const [notes, setNotes] = useState('')
  const [texture, setTexture] = useState<Texture>(settings.generation.texture)
  const [engine, setEngine] = useState<'default' | EngineKind>('default')
  const [picker, setPicker] = useState(false)
  const [preview, setPreview] = useState<JobPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fileErrors, setFileErrors] = useState<string[]>([])
  const [job, setJob] = useState<JobView | null>(null)
  const [libVersion, setLibVersion] = useState(0)

  const lib = useAsync(() => invoke('library:list', undefined), libVersion)
  useEvent('library:changed', () => setLibVersion((v) => v + 1))
  useEvent('jobs:updated', (j) => setJob((cur) => (cur && cur.id === j.id ? j : cur)))

  const effectiveEngine: EngineKind = engine === 'default' ? settings.engine : engine
  const fabricCount = libraryIds.length + swatches.length
  const libFabrics = useMemo(() => new Map((lib.data?.fabrics ?? []).map((f) => [f.id, f])), [lib.data])

  const request = (): JobRequest => ({
    sku,
    photos: photos.map((p) => ({ path: p.info.path, angle: p.angle })),
    fabrics: [...libraryIds.map((id) => ({ kind: 'library' as const, id })), ...swatches.map((f) => ({ kind: 'file' as const, path: f.path }))],
    detailPhotos: details.map((d) => d.path),
    notes,
    texture,
    engine: effectiveEngine
  })

  const inspect = async (paths: string[]): Promise<FileInfo[]> => {
    const infos = await invoke('files:inspect', { paths })
    const bad = infos.filter((i) => i.error)
    setFileErrors(bad.map((i) => `${i.name}: ${i.error}`))
    return infos.filter((i) => !i.error)
  }

  const addPhotos = async (paths: string[]): Promise<void> => {
    const room = MAX_PHOTOS - photos.length
    if (room <= 0) return setFileErrors([`You already have ${MAX_PHOTOS} product photos. Remove one to add another.`])
    const known = new Set(photos.map((p) => p.info.path))
    const infos = (await inspect(paths.filter((p) => !known.has(p)))).slice(0, room)
    if (paths.length > room) setFileErrors((e) => [...e, `Only ${room} more photo${room === 1 ? '' : 's'} fit in this job.`])
    const used = new Set(photos.map((p) => p.angle).filter(Boolean))
    setPhotos((cur) => [
      ...cur,
      ...infos.map((info) => {
        const g = guessAngle(info.name)
        const take = g !== null && !used.has(g)
        if (take) used.add(g)
        return { info, angle: take ? g : null, guessed: take }
      })
    ])
  }

  const addSwatches = async (paths: string[]): Promise<void> => {
    const room = MAX_FABRICS - fabricCount
    if (room <= 0) return setFileErrors([`One batch takes up to ${MAX_FABRICS} fabrics.`])
    const known = new Set(swatches.map((s) => s.path))
    setSwatches((cur) => [...cur, ...[]])
    const infos = (await inspect(paths.filter((p) => !known.has(p)))).slice(0, room)
    setSwatches((cur) => [...cur, ...infos])
  }

  const addDetails = async (paths: string[]): Promise<void> => {
    const room = MAX_DETAIL_PHOTOS - details.length
    const infos = (await inspect(paths)).slice(0, Math.max(0, room))
    setDetails((cur) => [...cur, ...infos])
  }

  const pick = (title: string, then: (paths: string[]) => Promise<void>): void => void invoke('dialog:pickFiles', { title, extensions: PICTURES }).then((p) => (p.length ? then(p) : undefined))
  const dropPaths = (e: React.DragEvent): string[] => Array.from(e.dataTransfer.files).map((f) => window.api.pathForFile(f)).filter(Boolean)

  const review = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setPreview(await invoke('jobs:preview', request()))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const generate = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const created = await invoke('jobs:create', request())
      setJob(created)
      setPreview(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const clear = (): void => {
    setSku('')
    setPhotos([])
    setLibraryIds([])
    setSwatches([])
    setDetails([])
    setNotes('')
    setTexture(settings.generation.texture)
    setEngine('default')
    setPreview(null)
    setError('')
    setFileErrors([])
    setJob(null)
  }

  const engineName = settings.engine === 'cloud' ? `Cloud API · ${providerInfo(settings.cloud.provider).label}` : 'Local model'

  return (
    <div className="page wide">
      <h1>Workspace</h1>
      <div className="workspace-grid">
        <Card title="Job setup" eyebrow="STEP 1" actions={<Btn kind="quiet" onClick={clear} disabled={busy}>Clear job</Btn>}>
          <label className="field">
            <span className="field-label">Product name or SKU</span>
            <input value={sku} maxLength={80} placeholder="e.g. BeeOrchid-352" onChange={(e) => setSku(e.target.value)} />
          </label>

          <section
            className="field"
            aria-label="Main product photos"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void addPhotos(dropPaths(e)) }}
          >
            <div className="row">
              <span className="field-label">Main product photos</span>
              <span style={{ flex: 1 }} />
              <span className="counter" aria-label="photo count">{photos.length} / {MAX_PHOTOS}</span>
            </div>
            {photos.length === 0 && <p className="muted small">Photos of the real product, ideally one per angle. JPEG, PNG or WebP. Drop them here or use the button.</p>}
            <div className="photo-list">
              {photos.map((p, i) => (
                <div key={p.info.path} className="photo-row">
                  <img src={p.info.thumb ?? ''} alt="" />
                  <div className="photo-meta">
                    <strong title={p.info.path}>{p.info.name}</strong>
                    <small>{p.info.width} × {p.info.height} · {fmtSize(p.info.bytes)}</small>
                  </div>
                  <select
                    aria-label={`Angle of ${p.info.name}`}
                    value={p.angle ?? ''}
                    onChange={(e) => setPhotos((cur) => cur.map((x, j) => (j === i ? { ...x, angle: (e.target.value || null) as Angle | null, guessed: false } : x)))}
                  >
                    <option value="">Supporting photo</option>
                    {ANGLES.map((a) => (
                      <option key={a.code} value={a.code}>{a.code} · {a.name}</option>
                    ))}
                  </select>
                  {p.guessed && <Badge tone="info">guessed from name</Badge>}
                  <Btn kind="quiet" small aria-label={`Remove ${p.info.name}`} onClick={() => setPhotos((cur) => cur.filter((_, j) => j !== i))}>Remove</Btn>
                </div>
              ))}
            </div>
            <div className="row">
              <Btn onClick={() => pick('Choose product photos', addPhotos)} disabled={photos.length >= MAX_PHOTOS}>Add photos…</Btn>
            </div>
            {photos.length > 0 && <p className="muted small">Tag each photo with its angle. An angle without a photo is reconstructed and marked DRAFT.</p>}
          </section>

          <section className="field" aria-label="Fabrics" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void addSwatches(dropPaths(e)) }}>
            <div className="row">
              <span className="field-label">Fabrics</span>
              <span style={{ flex: 1 }} />
              <span className="counter" aria-label="fabric count">{fabricCount} / {MAX_FABRICS}</span>
            </div>
            <div className="chips">
              {libraryIds.map((id) => (
                <button key={id} type="button" className="chip" aria-label={`Remove ${libFabrics.get(id)?.code ?? 'fabric'}`} onClick={() => setLibraryIds((cur) => cur.filter((x) => x !== id))}>
                  <img src={`hatil://fabric/${id}/thumb`} alt="" />
                  {libFabrics.get(id)?.code ?? 'Fabric'} ×
                </button>
              ))}
              {swatches.map((s) => (
                <button key={s.path} type="button" className="chip" aria-label={`Remove ${s.name}`} onClick={() => setSwatches((cur) => cur.filter((x) => x.path !== s.path))}>
                  <img src={s.thumb ?? ''} alt="" />
                  {s.name.replace(/\.[^.]+$/, '')} ×
                </button>
              ))}
            </div>
            <div className="row wrap">
              <Btn onClick={() => setPicker(true)} disabled={fabricCount >= MAX_FABRICS && false}>Choose from fabric library</Btn>
              <Btn kind="quiet" onClick={() => pick('Choose fabric swatch files', addSwatches)} disabled={fabricCount >= MAX_FABRICS}>Add swatch files…</Btn>
            </div>
          </section>

          <div className="grid-2">
            <label className="field">
              <span className="field-label">Fabric texture</span>
              <select value={texture} onChange={(e) => setTexture(e.target.value as Texture)}>
                <option value="soft">Soft (hides the weave)</option>
                <option value="natural">Natural</option>
                <option value="detailed">Detailed (shows the weave)</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Made by</span>
              <select value={engine} onChange={(e) => setEngine(e.target.value as typeof engine)}>
                <option value="default">Default ({engineName})</option>
                <option value="cloud">Cloud API</option>
                <option value="local">Local model (free)</option>
              </select>
            </label>
          </div>

          <details className="more">
            <summary>Detail photos and dimensions {details.length > 0 || notes ? '·' : ''} {details.length > 0 ? `${details.length} detail photo${details.length === 1 ? '' : 's'}` : ''}</summary>
            <div className="field">
              <span className="field-label">Detail photos (optional)</span>
              <p className="muted small">Close-ups of stitching, buttons or legs that must stay exactly as they are.</p>
              {details.map((d, i) => (
                <div key={d.path} className="photo-row">
                  <img src={d.thumb ?? ''} alt="" />
                  <div className="photo-meta"><strong>{d.name}</strong><small>{d.width} × {d.height}</small></div>
                  <Btn kind="quiet" small onClick={() => setDetails((cur) => cur.filter((_, j) => j !== i))}>Remove</Btn>
                </div>
              ))}
              <div><Btn onClick={() => pick('Choose detail photos', addDetails)} disabled={details.length >= MAX_DETAIL_PHOTOS}>Add detail photos…</Btn></div>
            </div>
            <label className="field">
              <span className="field-label">Dimensions or notes</span>
              <textarea rows={3} maxLength={1000} placeholder="Add measurements with units, or details to preserve" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </details>

          {fileErrors.length > 0 && (
            <Banner tone="warn">
              <ul className="result-list tight">{fileErrors.map((e) => <li key={e}>{e}</li>)}</ul>
            </Banner>
          )}
          {error && <Banner tone="bad">{error}</Banner>}
          <div className="row">
            <Btn kind="primary" disabled={busy} onClick={() => void review()}>{busy ? 'Checking…' : 'Review batch setup'}</Btn>
            <span className="muted small">{fabricCount > 0 ? `${fabricCount * 3} images: A1, A2 and A3 for every fabric` : 'A1, A2 and A3 for every fabric'}</span>
          </div>
        </Card>

        <Card title="Batch review" eyebrow="STEP 2" actions={job ? <Badge tone={job.finished ? 'ok' : 'info'}>{job.finished ? 'Done' : 'Working'}</Badge> : <Badge>No batch</Badge>}>
          <BatchPanel job={job} onJob={setJob} />
        </Card>
      </div>

      {picker && (
        <FabricPicker
          selected={libraryIds}
          max={MAX_FABRICS - swatches.length}
          onChange={setLibraryIds}
          onClose={() => setPicker(false)}
        />
      )}
      {preview && <SummaryDialog preview={preview} busy={busy} error={error} onBack={() => setPreview(null)} onGenerate={() => void generate()} />}
    </div>
  )
}
