import { useEffect, useState } from 'react'
import type { AppInfo } from '../../shared/ipc'

const PHASES: { id: number; title: string; note: string }[] = [
  { id: 0, title: 'Foundation', note: 'Project, build and installer' },
  { id: 1, title: 'Shell and Settings', note: 'API key, local model, engine choice' },
  { id: 2, title: 'Fabric library', note: 'Import, thumbnails, search' },
  { id: 3, title: 'Job setup', note: 'SKU, photos, angles, fabrics' },
  { id: 4, title: 'Generation engine', note: 'Cloud API and local model' },
  { id: 5, title: 'Review and retry', note: 'Gallery, compare, retries' },
  { id: 6, title: 'History and export', note: 'ZIP, CSV manifest, usage' },
  { id: 7, title: 'Fidelity checks', note: 'Color match warnings' },
  { id: 8, title: 'Release', note: 'Installer, updates, guide' }
]

const CURRENT_PHASE = 0

const NAV = [
  { label: 'Workspace', phase: 3 },
  { label: 'Fabric library', phase: 2 },
  { label: 'History', phase: 6 },
  { label: 'Settings', phase: 1 }
]

export default function App(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string>('')

  useEffect(() => {
    window.api
      .getAppInfo()
      .then(setInfo)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  const rows: [string, string][] = info
    ? [
        ['App version', info.version],
        ['Electron', info.electron],
        ['Chromium', info.chrome],
        ['Node.js', info.node],
        ['Platform', `${info.platform} (${info.arch})`],
        ['Data folder', info.dataDir]
      ]
    : []

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <div className="wordmark">HATIL</div>
          <div className="brand-sub">Product Reimagine</div>
        </div>
        <p className="eyebrow">WORKSPACE</p>
        <nav>
          {NAV.map((item) => (
            <div key={item.label} className="nav disabled" title={`Coming in Phase ${item.phase}`}>
              {item.label}
              <span className="soon">Phase {item.phase}</span>
            </div>
          ))}
        </nav>
      </aside>

      <main className="main">
        <header className="topbar">
          <span className="crumb">Product imaging / Foundation</span>
          <span className={`tag ${info ? 'ok' : error ? 'bad' : ''}`}>
            {info ? 'App is running' : error ? 'Bridge error' : 'Starting…'}
          </span>
        </header>

        <div className="content">
          <section className="card">
            <p className="eyebrow">PHASE 0</p>
            <h1>Foundation check</h1>
            <p className="muted">
              The app window, the secure bridge to the backend and the Windows build are working. Features arrive phase by phase.
            </p>
            {error && <p className="error">{error}</p>}
            {rows.length > 0 && (
              <dl className="facts">
                {rows.map(([k, v]) => (
                  <div key={k} className="fact">
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="card">
            <p className="eyebrow">ROADMAP</p>
            <h2>Build phases</h2>
            <ol className="phases">
              {PHASES.map((p) => (
                <li key={p.id} className={p.id === CURRENT_PHASE ? 'current' : p.id < CURRENT_PHASE ? 'done' : ''}>
                  <span className="num">{p.id}</span>
                  <span>
                    <strong>{p.title}</strong>
                    <small>{p.note}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </main>
    </div>
  )
}
