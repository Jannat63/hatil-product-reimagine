import { screen, type BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'

interface State { x?: number; y?: number; width: number; height: number; maximized: boolean }

// Opens the window where it was left, unless that place is no longer on a connected screen.
export function loadWindowState(file: string, fallback: { width: number; height: number }): State {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as State
    if (!(s.width >= 1024 && s.height >= 680)) return { ...fallback, maximized: false }
    const onScreen =
      typeof s.x === 'number' &&
      typeof s.y === 'number' &&
      screen.getAllDisplays().some((d) => s.x! >= d.workArea.x - 20 && s.y! >= d.workArea.y - 20 && s.x! < d.workArea.x + d.workArea.width - 100 && s.y! < d.workArea.y + d.workArea.height - 100)
    return onScreen ? s : { width: s.width, height: s.height, maximized: s.maximized }
  } catch {
    return { ...fallback, maximized: false }
  }
}

export function trackWindowState(win: BrowserWindow, file: string): void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const save = (): void => {
    try {
      writeFileSync(file, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }))
    } catch {
      // Not being able to remember the position is not worth an error.
    }
  }
  const later = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  win.on('resize', later)
  win.on('move', later)
  win.on('close', save)
}
