/*
 * The shapes the API returns, built from what is stored: shared by the routes
 * (src/routes/panels.ts) and the live updates (websocket/live-updates.ts), so
 * a panel or a playlist looks the same over HTTP and over the WebSocket.
 */

import type { PanelWithStatus, PlaylistView } from './api-schemas.js'
import type { PlaylistEditor } from './panel-app/playlist/editor.js'
import { activePosition, type Playlist } from './panel-app/playlist/model.js'
import type { PlaylistRotation } from './panel-app/playlist/rotation.js'
import type { PanelStatus } from './panel-app/status.js'
import type { UrlPictureRepo } from './panel-app/store/url-picture-repo.js'
import { type Panel, view } from './panels/registry.js'

/** A panel (without its PIN) with its app's status. */
export function panelWithStatus(status: PanelStatus, panel: Panel): PanelWithStatus {
  return { panel: view(panel), status: status.of(panel) }
}

export interface PlaylistSources {
  playlists: PlaylistEditor
  playlistRotation: PlaylistRotation
  downloads: UrlPictureRepo
}

/** One playlist (global) as the API shows it for one panel: its entries, the next `count` pictures (from that panel's rotation), and where its rotation is. */
export function playlistView(p: PlaylistSources, list: Playlist, panelId: string, count = 5): PlaylistView {
  const entries = p.playlists.entries(list.id)
  const rotation = p.playlists.getRotation(panelId, list.id)
  return {
    id: list.id,
    name: list.name,
    entries,
    next: p.playlistRotation.upcoming(panelId, list.id, p.downloads.downloaded(panelId), count),
    active: activePosition(rotation, entries.length),
    cursor: rotation.cursor,
    lastTakenAt: rotation.lastTakenAt,
  }
}

/** Every playlist, oldest first, each as it is for one panel (its rotation, its next pictures). */
export function playlistViews(p: PlaylistSources, panelId: string, count = 5): PlaylistView[] {
  return p.playlists.list().map((list) => playlistView(p, list, panelId, count))
}
