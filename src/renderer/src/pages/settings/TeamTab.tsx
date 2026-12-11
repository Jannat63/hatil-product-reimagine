import { useState } from 'react'
import { Badge, Banner, Btn, Card, Field } from '../../components/ui.tsx'
import { errorText, invoke } from '../../lib/api.ts'
import { useApp } from '../../lib/state.tsx'
import { SyncChip } from '../../components/SyncChip.tsx'

export function TeamTab(): React.JSX.Element {
  const { settings, keys, sync, updateSettings, setKeys } = useApp()
  const t = settings.team
  const [name, setName] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [token, setToken] = useState('')
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const saveToken = async (): Promise<void> => {
    setError('')
    try {
      setKeys(await invoke('keys:save', { name: 'team', value: token }))
      setToken('')
    } catch (e) {
      setError(errorText(e))
    }
  }
  const test = async (): Promise<void> => {
    setBusy(true)
    setResult(null)
    try {
      setResult(await invoke('sync:test', { url: url ?? t.serverUrl, token: token || undefined }))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <Card title="Share fabrics and stock with your team" eyebrow="TEAM SHARING" actions={<SyncChip />}>
        <p className="muted">
          When one person marks a fabric out of stock, everyone else sees it. There are two ways to set this up. Choose the one that fits how your team works.
        </p>
        <Field label="Your name" hint="Shown to teammates next to stock changes. Leave empty to use this computer's user name.">
          <input
            value={name ?? t.displayName}
            maxLength={40}
            placeholder="For example Sara"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (name !== null) void updateSettings({ team: { displayName: name } })
              setName(null)
            }}
          />
        </Field>
      </Card>

      <Card title="Option 1: A shared folder" eyebrow="SIMPLEST · SAME OFFICE">
        <p className="muted">
          Put the fabric library on a shared network drive (or a synced folder) that every computer can open, then choose that same folder on each computer under <strong>Output &amp; storage → Fabric library</strong>. Stock changes appear on the other computers within a few seconds. No server and no account needed.
        </p>
        <dl className="facts">
          <div><dt>This computer uses</dt><dd className="mono">{settings.storage.libraryDir ?? 'The default folder inside the app data (not shared)'}</dd></div>
        </dl>
        <Banner tone="info">Works best on a wired or office network. Do not put it in a folder that is only copied now and then, because people could overwrite each other's changes.</Banner>
      </Card>

      <Card title="Option 2: A team server" eyebrow="FOR PEOPLE IN DIFFERENT PLACES" actions={settings.team.mode === 'server' ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>}>
        <p className="muted">
          A small program you host once (on your website host or any computer that stays on). Everyone connects to it with an address and a team token. The library, pictures and stock status are kept in step in real time, and each computer keeps a local copy so it still works offline. The setup guide is in <span className="mono">server/README.md</span> in the project.
        </p>
        <label className="check">
          <input type="checkbox" checked={t.mode === 'server'} onChange={(e) => void updateSettings({ team: { mode: e.target.checked ? 'server' : 'off' } })} />
          <span>Share my fabric library through a team server</span>
        </label>
        <div className="grid-2">
          <Field label="Server address" hint="For example https://fabrics.example.com">
            <input
              value={url ?? t.serverUrl}
              placeholder="https://…"
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => {
                if (url !== null) void updateSettings({ team: { serverUrl: url } })
                setUrl(null)
              }}
            />
          </Field>
          <Field label="Team token" hint="The secret the server was started with. Ask your administrator.">
            <div className="row">
              <input type="password" autoComplete="off" spellCheck={false} aria-label="Team token" value={token} placeholder={keys.team.saved ? `Token saved (ends in ${keys.team.last4})` : 'Paste the team token'} onChange={(e) => setToken(e.target.value)} />
              <Btn kind="primary" disabled={!token.trim()} onClick={() => void saveToken()}>Save token</Btn>
            </div>
          </Field>
        </div>
        <div className="row wrap">
          <Btn disabled={busy} onClick={() => void test()}>{busy ? 'Checking…' : 'Test connection'}</Btn>
          <Btn disabled={t.mode !== 'server'} onClick={() => void invoke('sync:syncNow', undefined)}>Sync now</Btn>
          {keys.team.saved && <Btn kind="quiet" onClick={() => void invoke('keys:remove', { name: 'team' }).then(setKeys)}>Remove token</Btn>}
        </div>
        {error && <Banner tone="bad">{error}</Banner>}
        {result && <Banner tone={result.ok ? 'ok' : 'bad'}>{result.message}</Banner>}
        {t.mode === 'server' && <Banner tone={sync.state === 'error' ? 'bad' : sync.state === 'offline' ? 'warn' : 'info'}>{sync.message}</Banner>}
        <p className="muted small">
          If a fabric with the same code already exists on the server, the server's version is kept. Removing a fabric here removes it for the whole team.
        </p>
      </Card>
    </div>
  )
}
