import { useState } from 'react'
import { Banner, Btn, Card, Field } from '../../components/ui.tsx'
import { errorText, invoke, useAsync } from '../../lib/api.ts'
import { fmtBytes } from '../../lib/format.ts'
import { OutputControls } from '../../components/OutputControls.tsx'
import { useApp } from '../../lib/state.tsx'

function FolderRow({ label, hint, value, fallback, onChange }: { label: string; hint: string; value: string | null; fallback: string; onChange: (v: string | null) => void }): React.JSX.Element {
  const [error, setError] = useState('')
  return (
    <Field label={label} hint={hint}>
      <div className="row">
        <input readOnly value={value ?? fallback} aria-label={label} />
        <Btn
          onClick={() =>
            void invoke('dialog:pickFolder', { title: label, defaultPath: value ?? undefined }).then((p) => {
              if (p) onChange(p)
            })
          }
        >
          Change…
        </Btn>
        <Btn kind="quiet" disabled={!value} onClick={() => onChange(null)}>
          Use default
        </Btn>
        <Btn
          kind="quiet"
          onClick={() =>
            void invoke('shell:openPath', { path: value ?? fallback }).then((m) => setError(m), (e: unknown) => setError(errorText(e)))
          }
        >
          Open
        </Btn>
      </div>
      {error && <span className="field-error">{error}</span>}
    </Field>
  )
}

export function StorageTab(): React.JSX.Element {
  const { settings, updateSettings } = useApp()
  const info = useAsync(() => invoke('storage:info', undefined), settings.storage.modelsDir)
  return (
    <div className="stack">
      <Card title="Picture format" eyebrow="OUTPUT">
        <p className="muted small">New pictures are saved in this format. You can change it for a single batch, and convert finished pictures again when you export them.</p>
        <OutputControls value={settings.output} onChange={(v) => void updateSettings({ output: v })} />
      </Card>
      <Card title="Folders" eyebrow="STORAGE">
        <FolderRow
          label="Model files"
          hint="Where downloaded models are kept. They are large; choose a drive with free space. Moving this does not move existing files."
          value={settings.storage.modelsDir}
          fallback={info.data?.modelsDir ?? 'Default (inside the app data folder)'}
          onChange={(v) => void updateSettings({ storage: { modelsDir: v } })}
        />
        <FolderRow label="Finished images" hint="Where generated images are saved." value={settings.storage.outputDir} fallback="Default (Documents › Reweave)" onChange={(v) => void updateSettings({ storage: { outputDir: v } })} />
        <FolderRow label="Fabric library" hint="Can be a shared network folder so the whole team uses the same fabrics." value={settings.storage.libraryDir} fallback="Default (inside the app data folder)" onChange={(v) => void updateSettings({ storage: { libraryDir: v } })} />
        {info.data && (
          <p className="muted small">
            Models use {fmtBytes(info.data.modelsBytes)} · free on that drive: {fmtBytes(info.data.freeBytes)}
          </p>
        )}
      </Card>
      <Card title="Generation" eyebrow="DEFAULTS">
        <div className="grid-2">
          <Field label="Images at the same time" hint="Higher is faster but may hit rate limits. Local models should use 1.">
            <select value={settings.generation.concurrency} onChange={(e) => void updateSettings({ generation: { concurrency: Number(e.target.value) } })}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Default fabric texture" hint="Soft hides the weave; Detailed shows it.">
            <select value={settings.generation.texture} onChange={(e) => void updateSettings({ generation: { texture: e.target.value as typeof settings.generation.texture } })}>
              <option value="soft">Soft</option>
              <option value="natural">Natural</option>
              <option value="detailed">Detailed</option>
            </select>
          </Field>
        </div>
      </Card>
      <Card title="Appearance" eyebrow="LOOK">
        <div className="seg" role="group" aria-label="Theme">
          {(['system', 'light', 'dark'] as const).map((t) => (
            <button key={t} type="button" className={settings.ui.theme === t ? 'on' : ''} aria-pressed={settings.ui.theme === t} onClick={() => void updateSettings({ ui: { theme: t } })}>
              {t === 'system' ? 'Match my computer' : t === 'light' ? 'Light' : 'Dark'}
            </button>
          ))}
        </div>
      </Card>
      <Banner tone="info">Keys are stored encrypted with Windows' built-in protection and never leave this computer except to the service they belong to.</Banner>
    </div>
  )
}
