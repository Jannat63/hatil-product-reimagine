import { Badge, Btn, Card } from '../../components/ui.tsx'
import { useApp } from '../../lib/state.tsx'
import { CloudCard } from './CloudCard.tsx'

export function EngineTab({ onGoLocal }: { onGoLocal: () => void }): React.JSX.Element {
  const { settings, keys, engine, updateSettings } = useApp()
  const cloudReady = keys[settings.cloud.provider].saved || (settings.cloud.provider === 'custom' && settings.cloud.custom.baseUrl.length > 0)
  const localReady = engine.state === 'running'
  const choices = [
    { id: 'cloud' as const, title: 'Cloud API', note: 'Uses an online service. Best quality today. Costs money per image (or uses trial credit).', ready: cloudReady, readyText: 'Key saved', notReadyText: 'Needs an API key' },
    { id: 'local' as const, title: 'Local model (free)', note: 'Runs on this computer. No per-image cost. Needs a strong graphics card and large downloads.', ready: localReady, readyText: 'Engine running', notReadyText: 'Engine not running' }
  ]
  return (
    <div className="stack">
      <Card title="Which engine makes the images?" eyebrow="IMAGE ENGINE">
        <div className="choice-grid" role="radiogroup" aria-label="Image engine">
          {choices.map((c) => (
            <label key={c.id} className={`choice ${settings.engine === c.id ? 'selected' : ''}`}>
              <input type="radio" name="engine" checked={settings.engine === c.id} onChange={() => void updateSettings({ engine: c.id })} />
              <span>
                <strong>{c.title}</strong>
                <small>{c.note}</small>
                <Badge tone={c.ready ? 'ok' : 'warn'}>{c.ready ? c.readyText : c.notReadyText}</Badge>
              </span>
            </label>
          ))}
        </div>
        <p className="muted small">You can change this for each batch later. Nothing is sent anywhere until you press Generate.</p>
        <div className="row">
          <Btn kind="quiet" onClick={onGoLocal}>
            Set up the free local model →
          </Btn>
        </div>
      </Card>
      <CloudCard />
    </div>
  )
}
