import { useState } from 'react'
import { Cloud, HardDrive, Info, Sliders, Users } from 'lucide-react'
import { BRAND } from '../../../../shared/brand.ts'
import { Btn, Card } from '../../components/ui.tsx'
import { PageHeader } from '../../components/PageHeader.tsx'
import { invoke, useAsync } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { EngineTab } from './EngineTab.tsx'
import { LocalModelsTab } from './LocalModels.tsx'
import { StorageTab } from './StorageTab.tsx'
import { TeamTab } from './TeamTab.tsx'

type Tab = 'engine' | 'local' | 'storage' | 'team' | 'about'

function AboutTab(): React.JSX.Element {
  const info = useAsync(() => invoke('app:info', undefined), 'info')
  const d = info.data
  const { settings, updateSettings } = useApp()
  return (
    <Card title={BRAND.name} eyebrow="ABOUT">
      <p className="muted">{BRAND.description}</p>
      {d && (
        <dl className="facts">
          <div><dt>Version</dt><dd>{d.version}</dd></div>
          <div><dt>Electron</dt><dd>{d.electron}</dd></div>
          <div><dt>Chromium</dt><dd>{d.chrome}</dd></div>
          <div><dt>Node.js</dt><dd>{d.node}</dd></div>
          <div><dt>Platform</dt><dd>{d.platform} ({d.arch})</dd></div>
          <div><dt>Created by</dt><dd><a href={BRAND.creator.url} target="_blank" rel="noreferrer">{BRAND.creator.name}</a> · github.com/Jannat63</dd></div>
          <div><dt>Data folder</dt><dd className="mono">{d.dataDir}</dd></div>
        </dl>
      )}
      <p className="muted">If something goes wrong, copy the diagnostics and send them to whoever is helping you. Keys and your Windows user name are removed.</p>
      <label className="check">
        <input type="checkbox" checked={settings.ui.checkUpdates} onChange={(e) => void updateSettings({ ui: { checkUpdates: e.target.checked } })} /> Check for updates automatically (contacts GitHub)
      </label>
      <Btn onClick={() => void invoke('app:diagnostics', undefined).then((t) => navigator.clipboard.writeText(t))}>Copy diagnostics</Btn>
    </Card>
  )
}

const TABS: { id: Tab; label: string; icon: typeof Cloud }[] = [
  { id: 'engine', label: 'Image engine', icon: Cloud },
  { id: 'local', label: 'Local models', icon: HardDrive },
  { id: 'storage', label: 'Output & storage', icon: Sliders },
  { id: 'team', label: 'Team sharing', icon: Users },
  { id: 'about', label: 'About', icon: Info }
]

export default function SettingsPage(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('engine')
  return (
    <div className="page">
      <PageHeader title="Settings" subtitle="Choose how images are made, where they go, and how they are saved." />
      <div className="settings-layout">
        <nav className="subnav" aria-label="Settings sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <t.icon size={18} strokeWidth={1.9} aria-hidden="true" />
              {t.label}
            </button>
          ))}
        </nav>
        <div>
          {tab === 'engine' && <EngineTab onGoLocal={() => setTab('local')} />}
          {tab === 'local' && <LocalModelsTab />}
          {tab === 'storage' && <StorageTab />}
          {tab === 'team' && <TeamTab />}
          {tab === 'about' && <AboutTab />}
        </div>
      </div>
    </div>
  )
}
