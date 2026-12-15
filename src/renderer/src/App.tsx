import { useEffect, useState } from 'react'
import { History, Layers, Palette, Settings as SettingsIcon, Sparkles } from 'lucide-react'
import { providerInfo } from '../../shared/providers.ts'
import { BRAND } from '../../shared/brand.ts'
import { Logo } from './components/Logo.tsx'
import { AppProvider, useApp } from './lib/state.tsx'
import HistoryPage from './pages/HistoryPage.tsx'
import LibraryPage from './pages/LibraryPage.tsx'
import SettingsPage from './pages/settings/SettingsPage.tsx'
import { Welcome } from './pages/Welcome.tsx'
import StudioPage from './pages/studio/StudioPage.tsx'
import WorkspacePage from './pages/workspace/WorkspacePage.tsx'

type Page = 'workspace' | 'parts' | 'library' | 'history' | 'settings'

// "label" is what you see under the icon; "name" is the full name read out by screen readers.
const NAV = [
  { id: 'workspace' as const, label: 'Studio', name: 'Workspace', icon: Sparkles },
  { id: 'parts' as const, label: 'Parts', name: 'Parts studio: sofa and pillows', icon: Layers },
  { id: 'library' as const, label: 'Fabrics', name: 'Fabric library', icon: Palette },
  { id: 'history' as const, label: 'History', name: 'History', icon: History },
  { id: 'settings' as const, label: 'Settings', name: 'Settings', icon: SettingsIcon }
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
  const { settings } = useApp()
  const [page, setPage] = useState<Page>('workspace')
  useEffect(() => {
    document.documentElement.dataset['theme'] = settings.ui.theme
  }, [settings.ui.theme])
  return (
    <div className="shell">
      <aside className="rail" aria-label="Main">
        <Logo size={44} />
        <nav style={{ display: 'grid', gap: 4 }}>
          {NAV.map((n) => (
            <button key={n.id} type="button" className={`nav ${page === n.id ? 'active' : ''}`} aria-label={n.name} aria-current={page === n.id ? 'page' : undefined} onClick={() => setPage(n.id)}>
              <n.icon size={22} strokeWidth={1.9} aria-hidden="true" />
              <span aria-hidden="true">{n.label}</span>
            </button>
          ))}
        </nav>
        <span className="rail-spacer" />
        <span className="rail-foot">{BRAND.name}</span>
      </aside>
      <main className="main">
        <header className="topbar">
          <span className="crumb">{BRAND.tagline}</span>
          <EngineBadge />
        </header>
        <div className="content">
          {!settings.ui.welcomed && <Welcome onDone={setPage} />}
          {/* Every page stays mounted so a half-filled job is not lost when you look at Settings. */}
          <div hidden={page !== 'workspace'}><WorkspacePage /></div>
          <div hidden={page !== 'parts'}><StudioPage /></div>
          <div hidden={page !== 'library'}><LibraryPage /></div>
          <div hidden={page !== 'history'}><HistoryPage /></div>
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
