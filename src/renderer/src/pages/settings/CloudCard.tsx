import { useMemo, useState } from 'react'
import type { CloudProvider, CloudTestResult } from '../../../../shared/types.ts'
import { PROVIDERS, detectKey, providerInfo } from '../../../../shared/providers.ts'
import { Badge, Banner, Btn, Card, Field } from '../../components/ui.tsx'
import { errorText, invoke } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { TestGenerate } from './TestGenerate.tsx'

const QUALITY = ['auto', 'low', 'medium', 'high'] as const
const SIZES = [
  ['1024x1024', 'Square (1024 × 1024)'],
  ['1536x1024', 'Landscape (1536 × 1024)'],
  ['1024x1536', 'Portrait (1024 × 1536)'],
  ['auto', 'Let the service decide']
] as const

export function CloudCard(): React.JSX.Element {
  const { settings, keys, updateSettings, setKeys } = useApp()
  const cloud = settings.cloud
  const info = providerInfo(cloud.provider)
  const saved = keys[cloud.provider]
  const [keyInput, setKeyInput] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CloudTestResult | null>(null)
  const [error, setError] = useState('')
  const [modelText, setModelText] = useState<string | null>(null)
  const [urlText, setUrlText] = useState<string | null>(null)
  const detection = useMemo(() => detectKey(keyInput), [keyInput])

  const model = cloud.provider === 'custom' ? cloud.custom.model : cloud[cloud.provider].model
  const setModel = (value: string): Promise<void> => updateSettings({ cloud: { [cloud.provider]: { model: value } } })
  const detected = detection.provider && detection.provider !== 'huggingface' ? detection.provider : null

  const switchProvider = (id: CloudProvider): void => {
    setResult(null)
    setError('')
    setModelText(null)
    void updateSettings({ cloud: { provider: id } })
  }

  const onKeyChange = (value: string): void => {
    setKeyInput(value)
    const d = detectKey(value)
    if (d.provider && d.provider !== 'huggingface' && d.confidence === 'high' && d.provider !== cloud.provider) switchProvider(d.provider)
  }

  const saveAndTest = async (): Promise<void> => {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      if (keyInput.trim()) {
        setKeys(await invoke('keys:save', { name: cloud.provider, value: keyInput }))
        setKeyInput('')
      }
      const r = await invoke('cloud:test', undefined)
      setResult(r)
      if (r.models.length > 0 && !model) await setModel(r.models[0])
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const removeKey = async (): Promise<void> => {
    setKeys(await invoke('keys:remove', { name: cloud.provider }))
    setResult(null)
  }

  const modelOptions = [...new Set([...(result?.models ?? []), ...info.suggestedModels])]
  const canTest = keyInput.trim().length > 0 || saved.saved || (cloud.provider === 'custom' && cloud.custom.baseUrl.length > 0)

  return (
    <Card title="Cloud API" eyebrow="PAID OR TRIAL SERVICES" actions={settings.engine === 'cloud' ? <Badge tone="ok">In use</Badge> : undefined}>
      <div className="grid-2">
        <Field label="API source" hint={info.summary}>
          <select value={cloud.provider} onChange={(e) => switchProvider(e.target.value as CloudProvider)}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        {info.needsAccountId && (
          <Field label="Account ID" hint="Shown on the Cloudflare dashboard, right side of the home page">
            <input value={cloud.cloudflare.accountId} placeholder="32 letters and numbers" onChange={(e) => void updateSettings({ cloud: { cloudflare: { accountId: e.target.value } } })} />
          </Field>
        )}
        {info.needsBaseUrl && (
          <Field label="Server address" hint="For example https://example.com/v1">
            <input
              value={urlText ?? cloud.custom.baseUrl}
              placeholder="https://…/v1"
              onChange={(e) => setUrlText(e.target.value)}
              onBlur={() => {
                if (urlText !== null) void updateSettings({ cloud: { custom: { baseUrl: urlText } } })
                setUrlText(null)
              }}
            />
          </Field>
        )}
      </div>

      <Banner tone="info">
        <strong>About cost:</strong> {info.costNote}
      </Banner>

      <Field label={`API key${info.keyUrl ? '' : ' (optional)'}`} hint={info.keyHint}>
        <div className="row">
          <input
            type={show ? 'text' : 'password'}
            value={keyInput}
            placeholder={saved.saved ? `Key saved (ends in ${saved.last4}). Paste a new one to replace it.` : 'Paste your API key here'}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onKeyChange(e.target.value)}
            aria-label="API key"
          />
          <Btn kind="quiet" onClick={() => setShow((v) => !v)}>
            {show ? 'Hide' : 'Show'}
          </Btn>
        </div>
      </Field>

      {keyInput && detection.message && (
        <Banner tone={detection.provider === null || detection.provider === 'huggingface' ? 'warn' : 'info'}>
          {detection.message}
          {detected && detected !== cloud.provider && (
            <>
              {' '}
              <Btn small kind="primary" onClick={() => switchProvider(detected)}>
                Use {providerInfo(detected).label}
              </Btn>
            </>
          )}
        </Banner>
      )}
      {!saved.canProtect && <Banner tone="bad">This computer cannot protect saved keys, so keys cannot be saved here.</Banner>}

      <div className="row wrap">
        <Btn kind="primary" disabled={busy || !canTest || !saved.canProtect} onClick={() => void saveAndTest()}>
          {busy ? 'Checking…' : keyInput.trim() ? 'Save & test' : 'Test connection'}
        </Btn>
        {saved.saved && (
          <Btn kind="quiet" disabled={busy} onClick={() => void removeKey()}>
            Remove saved key
          </Btn>
        )}
        {info.keyUrl && (
          <a className="link" href={info.keyUrl} target="_blank" rel="noreferrer">
            Get a key
          </a>
        )}
        {saved.saved && <Badge tone="ok">Key saved ••••{saved.last4}</Badge>}
      </div>

      {error && <Banner tone="bad">{error}</Banner>}
      {result && <Banner tone={result.status === 'ok' ? 'ok' : result.status === 'limited' ? 'warn' : 'bad'}>{result.message}</Banner>}

      <TestGenerate engine="cloud" disabled={!canTest || busy} />

      <div className="grid-2">
        <Field label="Model" hint={info.suggestedModels.length || result?.models.length ? 'Pick from the list or type a name.' : 'Type the model name your provider gave you.'}>
          <input
            list="model-options"
            value={modelText ?? model}
            placeholder="Model name"
            onChange={(e) => setModelText(e.target.value)}
            onBlur={() => {
              if (modelText !== null) void setModel(modelText.trim())
              setModelText(null)
            }}
          />
          <datalist id="model-options">
            {modelOptions.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        {info.supports.size && (
          <Field label="Image shape">
            <select value={cloud.size} onChange={(e) => void updateSettings({ cloud: { size: e.target.value as typeof cloud.size } })}>
              {SIZES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        )}
        {info.supports.quality && (
          <Field label="Quality" hint="Higher quality costs more. Use Low for tests.">
            <select value={cloud.quality} onChange={(e) => void updateSettings({ cloud: { quality: e.target.value as typeof cloud.quality } })}>
              {QUALITY.map((q) => (
                <option key={q} value={q}>
                  {q[0].toUpperCase() + q.slice(1)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {info.supports.inputFidelity && (
          <Field label="Keep photo detail" hint="Asks the model to stay closer to your photo. Used only by models that support it.">
            <select value={cloud.inputFidelity} onChange={(e) => void updateSettings({ cloud: { inputFidelity: e.target.value as typeof cloud.inputFidelity } })}>
              <option value="auto">Automatic (high)</option>
              <option value="high">High</option>
              <option value="low">Low</option>
              <option value="off">Off</option>
            </select>
          </Field>
        )}
        <Field label="Cost per image, USD (optional)" hint="Used for the estimate shown before a batch. Leave empty if unknown.">
          <input
            type="number"
            min="0"
            step="0.001"
            value={cloud.costPerImageUsd ?? ''}
            placeholder="e.g. 0.04"
            onChange={(e) => void updateSettings({ cloud: { costPerImageUsd: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) } })}
          />
        </Field>
      </div>
    </Card>
  )
}
