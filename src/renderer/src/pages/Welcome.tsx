import { useEffect, useState } from 'react'
import type { HardwareInfo, Recommendation } from '../../../shared/types.ts'
import { BRAND } from '../../../shared/brand.ts'
import { Badge, Banner, Btn, Card } from '../components/ui.tsx'
import { invoke } from '../lib/api.ts'
import { useApp } from '../lib/state.tsx'

type Way = 'free' | 'paid' | 'local'

// Shown once. Looks at this PC and suggests the way of making pictures that will actually work on it.
export function Welcome({ onDone }: { onDone: (page: 'settings' | 'workspace') => void }): React.JSX.Element {
  const { updateSettings } = useApp()
  const [hw, setHw] = useState<{ hardware: HardwareInfo; recommendation: Recommendation } | null>(null)
  useEffect(() => {
    void invoke('hardware:get', undefined).then(setHw).catch(() => undefined)
  }, [])

  const weak = hw ? hw.recommendation.suitability === 'not-recommended' : false
  const best: Way = weak || !hw ? 'free' : hw.recommendation.suitability === 'slow' ? 'free' : 'local'

  const choose = async (way: Way): Promise<void> => {
    if (way === 'local') await updateSettings({ engine: 'local', ui: { welcomed: true } })
    else await updateSettings({ engine: 'cloud', cloud: way === 'free' ? { provider: 'cloudflare' } : {}, ui: { welcomed: true } })
    onDone('settings')
  }

  const option = (way: Way, title: string, text: string, disabled = false): React.JSX.Element => (
    <Card title={title} actions={best === way ? <Badge tone="ok">Best for this PC</Badge> : undefined}>
      <p>{text}</p>
      <Btn kind={best === way ? 'primary' : 'secondary'} disabled={disabled} onClick={() => void choose(way)}>
        {disabled ? 'Needs more memory' : 'Use this'}
      </Btn>
    </Card>
  )

  return (
    <div role="dialog" aria-modal="true" aria-label={`Welcome to ${BRAND.name}`} style={{ marginBottom: 24 }}>
      <h2>Welcome to {BRAND.name}</h2>
      <p>Choose how pictures are made. You can change this later in Settings.</p>
      {hw && (
        <Banner tone={weak ? 'warn' : 'info'}>
          This PC has {hw.hardware.ramGb} GB of memory. {weak ? 'That is too little for the offline model, so the free cloud option is the best choice.' : hw.recommendation.reasons[0]}
        </Banner>
      )}
      <div className="grid-2">
        {option('free', 'Free cloud', 'Uses a free Cloudflare account, about 80 pictures a day. Nothing heavy runs on this PC. You need your own free account.')}
        {option('paid', 'Your own paid key', 'Best picture quality. Use a key from OpenAI, Google or Black Forest Labs. You pay them per picture.')}
        {option('local', 'On this PC', 'Free and private, but it needs about 16 GB of memory and a good graphics card.', weak)}
      </div>
      <Btn kind="quiet" onClick={() => void updateSettings({ ui: { welcomed: true } }).then(() => onDone('workspace'))}>
        Skip for now
      </Btn>
    </div>
  )
}
