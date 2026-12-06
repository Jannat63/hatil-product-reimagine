export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`
}

export function fmtSpeed(bps: number): string {
  return bps > 0 ? `${fmtBytes(bps)}/s` : ''
}

export function fmtEta(sec: number | null): string {
  if (sec === null) return ''
  if (sec < 60) return `${sec}s left`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m}m ${sec % 60}s left`
  return `${Math.floor(m / 60)}h ${m % 60}m left`
}

export function pct(received: number, total: number | null): number {
  if (!total) return 0
  return Math.max(0, Math.min(100, Math.round((received / total) * 100)))
}
