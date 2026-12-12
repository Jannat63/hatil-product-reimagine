import { RefreshCw, Users, WifiOff, FolderOpen } from 'lucide-react'
import { useApp } from '../lib/state.tsx'

// Shows how the fabric library is shared: just this computer, a shared folder, or a team server.
export function SyncChip(): React.JSX.Element {
  const { settings, sync } = useApp()
  if (settings.team.mode === 'server') {
    const bad = sync.state === 'error' || sync.state === 'offline'
    return (
      <span className={`sync-chip ${bad ? (sync.state === 'offline' ? 'warn' : 'bad') : sync.state === 'syncing' ? '' : 'ok'}`} title={sync.message}>
        {bad ? <WifiOff size={15} aria-hidden="true" /> : sync.state === 'syncing' ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <Users size={15} aria-hidden="true" />}
        {sync.state === 'offline' ? 'Offline · changes saved here' : sync.state === 'error' ? 'Sync problem' : sync.state === 'syncing' ? 'Syncing…' : `Team synced${sync.lastSyncAt ? ` · ${new Date(sync.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`}
      </span>
    )
  }
  return (
    <span className="sync-chip" title="The library is stored in the folder chosen under Settings. Put that folder on a shared network drive to share it, or turn on a team server.">
      <FolderOpen size={15} aria-hidden="true" /> Local or shared folder
    </span>
  )
}
