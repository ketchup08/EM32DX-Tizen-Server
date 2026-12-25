import { rmSync } from 'node:fs'
import { join } from 'node:path'

/** A panel's own folder below the data directory: its package, pictures and rendered copies. */
export function panelDir(dataDir: string, panelId: string): string {
  return join(dataDir, 'panels', panelId)
}

/** The playlists' own folder below the data directory: their pictures and the web UI's rendered copies of them. */
export function playlistsDir(dataDir: string): string {
  return join(dataDir, 'playlists')
}

/** Forgets everything on disk for a removed panel (its rows go with the panel). */
export function removePanelFiles(dataDir: string, panelId: string): void {
  rmSync(panelDir(dataDir, panelId), { recursive: true, force: true })
}
