import { join } from 'node:path'

/** A panel's own folder below the data directory: its package, pictures and rendered copies. */
export function panelDir(dataDir: string, panelId: string): string {
  return join(dataDir, 'panels', panelId)
}
