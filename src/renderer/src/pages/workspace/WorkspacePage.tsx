import { useMemo, useState } from 'react'
import { ImagePlus, Palette, Sparkles, Trash2 } from 'lucide-react'
import type { Angle, EngineKind, FileInfo, JobPreview, JobRequest, JobView, OutputSettings, Texture } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { MAX_DETAIL_PHOTOS, MAX_FABRICS, MAX_PHOTOS, guessAngle } from '../../../../shared/jobs.ts'
import { providerInfo } from '../../../../shared/providers.ts'
import { Badge, Banner, Btn } from '../../components/ui.tsx'
import { OutputControls } from '../../components/OutputControls.tsx'
import { PageHeader } from '../../components/PageHeader.tsx'
import { errorText, invoke, useAsync, useEvent } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { BatchPanel } from './BatchPanel.tsx'
import { PlanBoard } from './PlanBoard.tsx'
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
  const [views, setViews] = useState<Angle[]>(ANGLES.map((a) => a.code))
  const [engine, setEngine] = useState<'default' | EngineKind>('default')
  const [output, setOutput] = useState<OutputSettings | null>(null)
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
    angles: views,
    engine: effectiveEngine,
    output: output ?? settings.output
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
    setViews(ANGLES.map((a) => a.code))
    setEngine('default')
    setOutput(null)
    setPreview(null)
    setError('')
    setFileErrors([])
    setJob(null)
  }

  const engineName = settings.engine === 'cloud' ? `Cloud API · ${providerInfo(settings.cloud.provider).label}` : 'Local model'
  const outValue = output ?? settings.output
  const planFabrics = [
    ...libraryIds.map((id) => ({ key: `l-${id}`, label: libFabrics.get(id)?.code ?? 'Fabric', thumb: `reweave://fabric/${id}/thumb` })),
    ...swatches.map((sw) => ({ key: `f-${sw.path}`, label: sw.name.replace(/\.[^.]+$/, ''), thumb: sw.thumb ?? '' }))
  ]
  const hasInput = photos.length > 0 || fabricCount > 0

  return (
    <div className="page wide">
      <PageHeader
        title="Workspace"
        subtitle="Choose a product and fabrics. Get every angle in every fabric."
        actions={
          <Btn kind="quiet" onClick={clear} disabled={busy}>
            <Trash2 size={16} aria-hidden="true" /> Clear job
          </Btn>
        }
      />
      <div className="studio">
        <div className="setup">
          <section className="step" aria-label="Product">
            <div className="step-head">
              <span className="step-num">1</span>
              <h2>Product</h2>
            </div>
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
              {photos.length === 0 && (
                <div className="dropzone">
                  <ImagePlus size={26} strokeWidth={1.5} aria-hidden="true" />
                  <strong style={{ color: 'var(--ink-2)' }}>Drop photos of the real product</strong>
                  <span className="small">One per angle works best. JPEG, PNG or WebP.</span>
                </div>
              )}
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
          </section>

          <section className="step" aria-label="Fabrics" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void addSwatches(dropPaths(e)) }}>
            <div className="step-head">
              <span className="step-num">2</span>
              <h2>Fabrics</h2>
              <span className="counter" aria-label="fabric count">{fabricCount} / {MAX_FABRICS}</span>
            </div>
            {fabricCount === 0 && (
              <div className="dropzone">
                <Palette size={26} strokeWidth={1.5} aria-hidden="true" />
                <strong style={{ color: 'var(--ink-2)' }}>Pick the fabrics to show</strong>
                <span className="small">From your fabric library, or drop swatch files here.</span>
              </div>
            )}
            <div className="chips">
              {libraryIds.map((id) => (
                <button key={id} type="button" className="chip" aria-label={`Remove ${libFabrics.get(id)?.code ?? 'fabric'}`} onClick={() => setLibraryIds((cur) => cur.filter((x) => x !== id))}>
                  <img src={`reweave://fabric/${id}/thumb`} alt="" />
                  {libFabrics.get(id)?.code ?? 'Fabric'} ×
                </button>
              ))}
              {swatches.map((sw) => (
                <button key={sw.path} type="button" className="chip" aria-label={`Remove ${sw.name}`} onClick={() => setSwatches((cur) => cur.filter((x) => x.path !== sw.path))}>
                  <img src={sw.thumb ?? ''} alt="" />
                  {sw.name.replace(/\.[^.]+$/, '')} ×
                </button>
              ))}
            </div>
            <div className="row wrap">
              <Btn onClick={() => setPicker(true)}>Choose from fabric library</Btn>
              <Btn kind="quiet" onClick={() => pick('Choose fabric swatch files', addSwatches)} disabled={fabricCount >= MAX_FABRICS}>Add swatch files…</Btn>
            </div>
          </section>

          <section className="step" aria-label="Options">
            <div className="step-head">
              <span className="step-num">3</span>
              <h2>Options</h2>
            </div>
            <div className="grid-2">
              <label className="field">
                <span className="field-label">Fabric texture</span>
                <select value={texture} onChange={(e) => setTexture(e.target.value as Texture)}>
                  <option value="soft">Soft (hides the weave)</option>
                  <option value="natural">Natural</option>
                  <option value="detailed">Detailed (shows the weave)</option>
                </select>
              </label>
              <fieldset className="field">
                <legend className="field-label">Views to make for each fabric</legend>
                {ANGLES.map((a) => (
                  <label key={a.code} className="check">
                    <input type="checkbox" checked={views.includes(a.code)} onChange={(e) => setViews(e.target.checked ? [...views, a.code] : views.filter((v) => v !== a.code))} /> {a.name}
                  </label>
                ))}
              </fieldset>
              <label className="field">
                <span className="field-label">Made by</span>
                <select value={engine} onChange={(e) => setEngine(e.target.value as typeof engine)}>
                  <option value="default">Default ({engineName})</option>
                  <option value="cloud">Cloud API</option>
                  <option value="local">Local model (free)</option>
                </select>
              </label>
            </div>
            <OutputControls value={outValue} onChange={setOutput} />

            <details className="more">
              <summary>Detail photos and dimensions {details.length > 0 ? `· ${details.length} detail photo${details.length === 1 ? '' : 's'}` : ''}</summary>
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
              <label className="field" style={{ marginTop: 12 }}>
                <span className="field-label">Dimensions or notes</span>
                <textarea rows={3} maxLength={1000} placeholder="Add measurements with units, or details to preserve" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </details>
          </section>

          {fileErrors.length > 0 && (
            <Banner tone="warn">
              <ul className="result-list tight">{fileErrors.map((e) => <li key={e}>{e}</li>)}</ul>
            </Banner>
          )}
          {error && <Banner tone="bad">{error}</Banner>}
          <div className="actionbar">
            <div className="sum">
              <strong>{fabricCount > 0 ? `${fabricCount * 3} images` : 'No images yet'}</strong>
              <span>{fabricCount > 0 ? 'A1, A2 and A3 for every fabric' : 'A1, A2 and A3 for every fabric'}</span>
            </div>
            <Btn kind="primary" disabled={busy} onClick={() => void review()}>
              <Sparkles size={16} aria-hidden="true" /> {busy ? 'Checking…' : 'Review batch setup'}
            </Btn>
          </div>
        </div>

        <div className="board">
          <section className="board-card" aria-label="Batch review">
            <div className="board-head">
              <div>
                <p className="eyebrow">{job ? 'Your batch' : hasInput ? 'Preview' : 'Batch'}</p>
                <h2>{job ? 'Batch review' : hasInput ? 'What will be made' : 'Your results'}</h2>
              </div>
              {job ? <Badge tone={job.finished ? 'ok' : 'info'}>{job.finished ? 'Done' : 'Working'}</Badge> : <Badge>{hasInput ? 'Not started' : 'No batch'}</Badge>}
            </div>
            {job ? <BatchPanel job={job} onJob={setJob} /> : hasInput ? <PlanBoard photos={photos} fabrics={planFabrics} /> : <BatchPanel job={null} onJob={setJob} />}
          </section>
        </div>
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
