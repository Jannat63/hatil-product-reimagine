import { useState } from 'react'
import { Card, Tabs } from '../../components/ui.tsx'
import { invoke, useAsync } from '../../lib/api.ts'
import { EngineTab } from './EngineTab.tsx'
import { LocalModelsTab } from './LocalModels.tsx'
import { StorageTab } from './StorageTab.tsx'

type Tab = 'engine' | 'local' | 'storage' | 'about'

function AboutTab(): React.JSX.Element {
  const info = useAsync(() => invoke('app:info', undefined), 'info')
  const d = info.data
  return (
    <Card title="About" eyebrow="HATIL PRODUCT REIMAGINE">
      {d && (
        <dl className="facts">
          <div><dt>Version</dt><dd>{d.version}</dd></div>
          <div><dt>Electron</dt><dd>{d.electron}</dd></div>
          <div><dt>Chromium</dt><dd>{d.chrome}</dd></div>
          <div><dt>Node.js</dt><dd>{d.node}</dd></div>
          <div><dt>Platform</dt><dd>{d.platform} ({d.arch})</dd></div>
          <div><dt>Data folder</dt><dd className="mono">{d.dataDir}</dd></div>
        </dl>
      )}
    </Card>
  )
}

export default function SettingsPage(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('engine')
  return (
    <div className="page">
      <h1>Settings</h1>
      <Tabs
        tabs={[
          { id: 'engine', label: 'Image engine' },
          { id: 'local', label: 'Local models' },
          { id: 'storage', label: 'Storage & defaults' },
          { id: 'about', label: 'About' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'engine' && <EngineTab onGoLocal={() => setTab('local')} />}
      {tab === 'local' && <LocalModelsTab />}
      {tab === 'storage' && <StorageTab />}
      {tab === 'about' && <AboutTab />}
    </div>
  )
}
