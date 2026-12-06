import { useState } from 'react'
import { providerInfo } from '../../shared/providers.ts'
import { AppProvider, useApp } from './lib/state.tsx'
import LibraryPage from './pages/LibraryPage.tsx'
import WorkspacePage from './pages/workspace/WorkspacePage.tsx'
import Placeholder from './pages/Placeholder.tsx'
import SettingsPage from './pages/settings/SettingsPage.tsx'

type Page = 'workspace' | 'library' | 'history' | 'settings'

const NAV: { id: Page; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'library', label: 'Fabric library' },
  { id: 'history', label: 'History' },
  { id: 'settings', label: 'Settings' }
]

function EngineBadge(): React.JSX.Element {
  const { settings, keys, engine } = useApp()
  if (settings.engine === 'local') {
    const ok = engine.state === 'running'
    return <span className={`tag ${ok ? 'ok' : engine.state === 'error' ? 'bad' : ''}`}>{ok ? 'Local engine running' : engine.state === 'starting' ? 'Local engine starting…' : 'Local engine stopped'}</span>
  }
  const ready = keys[settings.cloud.provider].saved
  return <span className={`tag ${ready ? 'ok' : 'warn'}`}>{ready ? `${providerInfo(settings.cloud.provider).label} · key saved` : 'API key needed'}</span>
}

function Shell(): React.JSX.Element {
  const [page, setPage] = useState<Page>('workspace')
  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <div className="wordmark">HATIL</div>
          <div className="brand-sub">Product Reimagine</div>
        </div>
        <p className="eyebrow">WORKSPACE</p>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <button key={n.id} type="button" className={`nav ${page === n.id ? 'active' : ''}`} aria-current={page === n.id ? 'page' : undefined} onClick={() => setPage(n.id)}>
              {n.label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          <span className="crumb">Product imaging / {NAV.find((n) => n.id === page)?.label}</span>
          <EngineBadge />
        </header>
        <div className="content">
          {/* Every page stays mounted so a half-filled job is not lost when you look at Settings. */}
          <div hidden={page !== 'workspace'}><WorkspacePage /></div>
          <div hidden={page !== 'library'}><LibraryPage /></div>
          <div hidden={page !== 'history'}><Placeholder title="History" phase={6} text="Reopen past batches, export images, and see usage." /></div>
          <div hidden={page !== 'settings'}><SettingsPage /></div>
        </div>
      </main>
    </div>
  )
}

export default function App(): React.JSX.Element {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
