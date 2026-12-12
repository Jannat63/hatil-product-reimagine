import { useEffect, useState } from 'react'
import type { LocalBackend, RuntimeAsset } from '../../../../shared/types.ts'
import { Badge, Banner, Btn, Card, Field } from '../../components/ui.tsx'
import { errorText, invoke, useAsync } from '../../lib/api.ts'
import { fmtBytes } from '../../lib/format.ts'
import { useApp } from '../../lib/state.tsx'
import { DownloadRow, DownloadsList } from './Downloads.tsx'
import { EngineRun } from './EngineRun.tsx'
import { ModelCard } from './ModelCard.tsx'

type Backend = Exclude<LocalBackend, 'auto'>

function HardwareCard({ onRecommend }: { onRecommend: (backend: Backend, variantId: string) => void }): React.JSX.Element {
  const hw = useAsync(() => invoke('hardware:get', undefined), 'hw')
  useEffect(() => {
    if (hw.data) onRecommend(hw.data.recommendation.backend, hw.data.recommendation.variantId)
  }, [hw.data])
  const d = hw.data
  const tone = d?.recommendation.suitability === 'recommended' ? 'ok' : d?.recommendation.suitability === 'works' ? 'info' : d?.recommendation.suitability === 'not-recommended' ? 'bad' : 'warn'
  const label = { recommended: 'Good fit', works: 'Should work', slow: 'Will be slow', 'not-recommended': 'Not recommended' } as const
  return (
    <Card title="This computer" eyebrow="CHECK" actions={<Btn kind="quiet" onClick={hw.reload}>Check again</Btn>}>
      {hw.loading && <p className="muted">Checking your computer…</p>}
      {hw.error && <Banner tone="bad">{hw.error}</Banner>}
      {d && (
        <>
          <dl className="facts">
            <div><dt>Graphics</dt><dd>{d.hardware.gpus.length ? d.hardware.gpus.map((g) => `${g.name}${g.vramGb ? ` (${g.vramGb} GB)` : ''}`).join(', ') : 'No graphics card found'}</dd></div>
            <div><dt>Memory (RAM)</dt><dd>{d.hardware.ramGb} GB</dd></div>
            <div><dt>Processor</dt><dd>{d.hardware.cpu} · {d.hardware.cpuThreads} threads</dd></div>
            <div><dt>Free disk space</dt><dd>{d.hardware.freeDiskGb === null ? '—' : `${d.hardware.freeDiskGb} GB`}</dd></div>
          </dl>
          <Banner tone={tone}>
            <strong>{label[d.recommendation.suitability]} for a free local model.</strong> {d.recommendation.reasons.join(' ')}
          </Banner>
        </>
      )}
    </Card>
  )
}

function RuntimeCard({ recommended }: { recommended: Backend | null }): React.JSX.Element {
  const { settings, downloads, updateSettings } = useApp()
  const catalog = useAsync(() => invoke('catalog:get', undefined), 'cat')
  const status = useAsync(() => invoke('runtime:status', undefined), 'rt')
  const [backend, setBackend] = useState<Backend | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const chosen: Backend = backend ?? recommended ?? 'vulkan'
  const tag = settings.local.runtimeTag
  const group = downloads.filter((d) => d.kind === 'runtime')
  const working = group.some((d) => d.state !== 'completed')
  const asset = useAsync<RuntimeAsset | null>(() => invoke('runtime:resolve', { tag, backend: chosen }), `${tag}:${chosen}`)

  const wasWorking = useState({ v: false })[0]
  useEffect(() => {
    if (wasWorking.v && !working) status.reload()
    wasWorking.v = working
  }, [working])

  const def = catalog.data?.backends.find((b) => b.id === chosen)
  const pinned = catalog.data?.pinnedTag ?? ''
  const a = asset.data
  const total = a ? a.sizeBytes + a.extras.reduce((n, e) => n + e.sizeBytes, 0) : 0
  const st = status.data

  return (
    <Card title="Engine program" eyebrow="STEP 1" actions={st?.installed ? <Badge tone="ok">Installed · {st.backend} · {st.tag}</Badge> : <Badge>Not installed</Badge>}>
      <p className="muted">
        The engine is a small open-source program (stable-diffusion.cpp, MIT license) that runs the model on your PC. It is downloaded from its official GitHub releases and checked against the published checksum.
      </p>
      <div className="grid-2">
        <Field label="Type" hint={def?.who}>
          <select value={chosen} onChange={(e) => setBackend(e.target.value as Backend)} disabled={working}>
            {(catalog.data?.backends ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
                {b.id === recommended ? ' (suits this PC)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Version" hint="The tested version is the safest choice.">
          <select value={tag === 'latest' ? 'latest' : 'pinned'} onChange={(e) => void updateSettings({ local: { runtimeTag: e.target.value === 'latest' ? 'latest' : pinned } })} disabled={working}>
            <option value="pinned">Tested with this app ({pinned})</option>
            <option value="latest">Newest available</option>
          </select>
        </Field>
      </div>
      {asset.loading && <p className="muted">Checking GitHub…</p>}
      {asset.error && <Banner tone="warn">{asset.error}</Banner>}
      {a && (
        <dl className="facts">
          <div><dt>Release</dt><dd>{a.tag}{a.publishedAt ? ` · ${new Date(a.publishedAt).toLocaleDateString()}` : ''}</dd></div>
          <div><dt>Download</dt><dd>{a.assetName} · {fmtBytes(a.sizeBytes)}</dd></div>
          {a.extras.map((e) => (
            <div key={e.assetName}><dt>Also needed</dt><dd>{e.assetName} · {fmtBytes(e.sizeBytes)}</dd></div>
          ))}
          <div><dt>Checksum</dt><dd className="mono">{a.sha256 ? `sha256 ${a.sha256.slice(0, 16)}…` : 'not published'}</dd></div>
        </dl>
      )}
      <div className="row wrap">
        {!working && (
          <Btn
            kind="primary"
            disabled={busy || !a}
            onClick={() => {
              setBusy(true)
              setError('')
              invoke('runtime:install', { tag, backend: chosen })
                .catch((e: unknown) => setError(errorText(e)))
                .finally(() => setBusy(false))
            }}
          >
            {st?.installed ? 'Replace with this type' : `Install engine${total ? ` (${fmtBytes(total)})` : ''}`}
          </Btn>
        )}
        {st?.installed && !working && (
          <Btn
            kind={confirm ? 'danger' : 'quiet'}
            onClick={() => {
              if (!confirm) return setConfirm(true)
              setConfirm(false)
              void invoke('runtime:remove', undefined).then(status.reload)
            }}
            onBlur={() => setConfirm(false)}
          >
            {confirm ? 'Confirm remove' : 'Remove engine'}
          </Btn>
        )}
      </div>
      {error && <Banner tone="bad">{error}</Banner>}
      {group.map((d) => (
        <DownloadRow key={d.id} item={d} />
      ))}
    </Card>
  )
}

function HfTokenCard(): React.JSX.Element {
  const { keys, setKeys } = useApp()
  const saved = keys.huggingface
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  return (
    <Card title="Download access (optional)" eyebrow="HUGGING FACE">
      <p className="muted">
        Most models here download without an account. Some models require a free Hugging Face account, an access token, and accepting the model's license on its page. Paste a token only if a download tells you it is needed.
      </p>
      <div className="row">
        <input type="password" autoComplete="off" spellCheck={false} aria-label="Hugging Face token" value={value} placeholder={saved.saved ? `Token saved (ends in ${saved.last4})` : 'hf_…'} onChange={(e) => setValue(e.target.value)} />
        <Btn
          kind="primary"
          disabled={!value.trim()}
          onClick={() => {
            setError('')
            invoke('keys:save', { name: 'huggingface', value }).then((k) => { setKeys(k); setValue('') }, (e: unknown) => setError(errorText(e)))
          }}
        >
          Save token
        </Btn>
        {saved.saved && (
          <Btn kind="quiet" onClick={() => void invoke('keys:remove', { name: 'huggingface' }).then(setKeys)}>
            Remove
          </Btn>
        )}
        <a className="link" href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">
          Create a token
        </a>
      </div>
      {error && <Banner tone="bad">{error}</Banner>}
    </Card>
  )
}

export function LocalModelsTab(): React.JSX.Element {
  const { downloads } = useApp()
  const [rec, setRec] = useState<{ backend: Backend; variantId: string } | null>(null)
  const catalog = useAsync(() => invoke('catalog:get', undefined), 'cat')
  const states = useAsync(() => invoke('models:states', undefined), 'states')
  const finished = downloads.filter((d) => d.state === 'completed').length
  useEffect(() => {
    states.reload()
  }, [finished])
  const other = downloads.filter((d) => d.kind === 'model-file')

  return (
    <div className="stack">
      <Banner tone="info">
        A free local model runs entirely on this computer, with no per-image cost and no internet needed after the downloads. It needs a capable graphics card. Image quality for fabric changes should be tested on your own product photos before relying on it.
      </Banner>
      <HardwareCard onRecommend={(backend, variantId) => setRec({ backend, variantId })} />
      <RuntimeCard recommended={rec?.backend ?? null} />
      <Card title="Models" eyebrow="STEP 2">
        {catalog.loading && <p className="muted">Loading…</p>}
        {(catalog.data?.packs ?? []).map((p) => (
          <ModelCard key={p.id} pack={p} states={states.data ?? []} recommendedVariant={rec?.variantId ?? null} onChanged={states.reload} />
        ))}
      </Card>
      <HfTokenCard />
      <EngineRun />
      <Card title="All downloads" eyebrow="ACTIVITY" actions={other.some((d) => d.state === 'completed') ? <Btn kind="quiet" onClick={() => other.filter((d) => d.state === 'completed').forEach((d) => void invoke('downloads:item', { id: d.id, action: 'remove' }))}>Clear finished</Btn> : undefined}>
        <DownloadsList items={downloads} empty="Nothing is downloading." />
      </Card>
    </div>
  )
}
