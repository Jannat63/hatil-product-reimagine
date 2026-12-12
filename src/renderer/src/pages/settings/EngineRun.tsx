import { useEffect, useState } from 'react'
import { Badge, Banner, Btn, Card, Field } from '../../components/ui.tsx'
import { errorText, invoke, useEvent } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { TestGenerate } from './TestGenerate.tsx'

type Source = 'pack' | 'custom' | 'external'

function FilePick({ label, value, extensions, onPick }: { label: string; value: string; extensions: string[]; onPick: (v: string) => void }): React.JSX.Element {
  return (
    <Field label={label}>
      <div className="row">
        <input value={value} readOnly placeholder="No file chosen" />
        <Btn
          onClick={() =>
            void invoke('dialog:pickFile', { title: label, extensions }).then((p) => {
              if (p) onPick(p)
            })
          }
        >
          Choose…
        </Btn>
        {value && (
          <Btn kind="quiet" onClick={() => onPick('')}>
            Clear
          </Btn>
        )}
      </div>
    </Field>
  )
}

export function EngineRun(): React.JSX.Element {
  const { settings, engine, updateSettings } = useApp()
  const local = settings.local
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<string[]>([])
  const [logsOpen, setLogsOpen] = useState(false)
  const [urlText, setUrlText] = useState<string | null>(null)
  const [argsText, setArgsText] = useState<string | null>(null)

  const loadLogs = (): void => void invoke('engine:logs', undefined).then(setLogs).catch(() => undefined)
  useEvent('engine:status', () => {
    if (logsOpen) loadLogs()
  })
  useEffect(() => {
    if (logsOpen) loadLogs()
  }, [logsOpen])

  const start = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await invoke('engine:start', undefined)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const stop = async (): Promise<void> => {
    setBusy(true)
    try {
      await invoke('engine:stop', undefined)
    } finally {
      setBusy(false)
    }
  }

  const running = engine.state === 'running' || engine.state === 'starting' || engine.state === 'stopping'
  const tone = engine.state === 'running' ? 'ok' : engine.state === 'error' ? 'bad' : engine.state === 'starting' || engine.state === 'stopping' ? 'info' : 'neutral'
  const sources: [Source, string, string][] = [
    ['pack', 'A model downloaded above', 'The easiest choice.'],
    ['custom', 'My own model files', 'For advanced users who already have the files.'],
    ['external', 'A server I already run', 'Connect to an engine you started yourself.']
  ]

  return (
    <Card title="Run the local engine" eyebrow="STEP 3" actions={<Badge tone={tone}>{engine.state === 'running' ? 'Running' : engine.state === 'starting' ? 'Starting…' : engine.state === 'error' ? 'Problem' : engine.state === 'stopping' ? 'Stopping…' : 'Stopped'}</Badge>}>
      <div className="variants" role="radiogroup" aria-label="What to run">
        {sources.map(([id, name, note]) => (
          <label key={id} className={`variant ${local.source === id ? 'selected' : ''}`}>
            <input type="radio" name="engine-source" checked={local.source === id} disabled={running} onChange={() => void updateSettings({ local: { source: id } })} />
            <span>
              <strong>{name}</strong>
              <small>{note}</small>
            </span>
          </label>
        ))}
      </div>

      {local.source === 'pack' && (
        <p className="muted small">
          {local.packId && local.variantId ? <>Selected: <strong>{local.packId}</strong> / {local.variantId}. Use the “Use this model” button on a downloaded model to change it.</> : 'No model selected yet. Download a model above, then press “Use this model”.'}
        </p>
      )}

      {local.source === 'custom' && (
        <>
          <FilePick label="Image model file (.gguf or .safetensors)" value={local.custom.diffusionModel} extensions={['gguf', 'safetensors']} onPick={(v) => void updateSettings({ local: { custom: { diffusionModel: v } } })} />
          <FilePick label="Text encoder file (optional)" value={local.custom.llm} extensions={['gguf', 'safetensors']} onPick={(v) => void updateSettings({ local: { custom: { llm: v } } })} />
          <FilePick label="Vision projector file (optional)" value={local.custom.llmVision} extensions={['gguf', 'safetensors']} onPick={(v) => void updateSettings({ local: { custom: { llmVision: v } } })} />
          <FilePick label="VAE file (optional)" value={local.custom.vae} extensions={['safetensors', 'gguf']} onPick={(v) => void updateSettings({ local: { custom: { vae: v } } })} />
        </>
      )}

      {local.source === 'external' && (
        <Field label="Server address" hint="The address of an OpenAI-compatible image server, for example http://127.0.0.1:1234/v1">
          <input
            value={urlText ?? local.externalUrl}
            onChange={(e) => setUrlText(e.target.value)}
            onBlur={() => {
              if (urlText !== null) void updateSettings({ local: { externalUrl: urlText } })
              setUrlText(null)
            }}
          />
        </Field>
      )}

      {local.source !== 'external' && (
        <details className="more">
          <summary>Speed and memory options</summary>
          <div className="grid-2">
            <label className="check">
              <input type="checkbox" checked={local.offloadToCpu} onChange={(e) => void updateSettings({ local: { offloadToCpu: e.target.checked } })} />
              <span>
                Save video memory <small>Moves parts of the model to normal memory when not needed. Slower, but fits smaller graphics cards.</small>
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={local.flashAttention} onChange={(e) => void updateSettings({ local: { flashAttention: e.target.checked } })} />
              <span>
                Flash attention <small>Uses less memory on most graphics cards. Turn off if the engine crashes.</small>
              </span>
            </label>
            <Field label="Steps (empty = model default)" hint="More steps are slower. Fast models need only a few.">
              <input type="number" min="1" max="200" value={local.steps ?? ''} onChange={(e) => void updateSettings({ local: { steps: e.target.value === '' ? null : Number(e.target.value) } })} />
            </Field>
            <Field label="Extra engine options" hint="Advanced. For example --backend vulkan1 to choose a different graphics card.">
              <input
                value={argsText ?? local.extraArgs}
                onChange={(e) => setArgsText(e.target.value)}
                onBlur={() => {
                  if (argsText !== null) void updateSettings({ local: { extraArgs: argsText } })
                  setArgsText(null)
                }}
              />
            </Field>
          </div>
        </details>
      )}

      <div className="row wrap">
        {!running || engine.state === 'error' ? (
          <Btn kind="primary" disabled={busy} onClick={() => void start()}>
            {busy ? 'Starting…' : 'Start engine'}
          </Btn>
        ) : (
          <Btn disabled={busy || engine.state === 'stopping'} onClick={() => void stop()}>
            Stop engine
          </Btn>
        )}
        <Btn kind="quiet" onClick={() => setLogsOpen((v) => !v)}>
          {logsOpen ? 'Hide messages' : 'Show engine messages'}
        </Btn>
        <Btn kind={settings.engine === 'local' ? 'quiet' : 'secondary'} disabled={settings.engine === 'local'} onClick={() => void updateSettings({ engine: 'local' })}>
          {settings.engine === 'local' ? 'Local engine is the active engine' : 'Use the local engine for generation'}
        </Btn>
      </div>
      <p className="muted small">{engine.message}</p>
      <TestGenerate engine="local" disabled={busy || engine.state === 'starting'} />
      {error && <Banner tone="bad">{error}</Banner>}
      {logsOpen && <pre className="logs">{logs.length ? logs.join('\n') : 'No messages yet.'}</pre>}
    </Card>
  )
}
