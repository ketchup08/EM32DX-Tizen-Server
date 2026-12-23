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

/** One of a panel's playlists: its entries, the next `count` pictures, and where its rotation is. */
export function playlistView(p: PlaylistSources, { id, panelId, name, cursor, lastTakenAt }: Playlist, count = 5): PlaylistView {
  const entries = p.playlists.entries({ id })
  return {
    id,
    name,
    entries,
    next: p.playlistRotation.upcoming(id, p.downloads.downloaded(panelId), count),
    active: activePosition({ cursor, lastTakenAt }, entries.length),
    cursor,
    lastTakenAt,
  }
}

/** All of a panel's playlists, oldest first. */
export function playlistViews(p: PlaylistSources, panelId: string, count = 5): PlaylistView[] {
  return p.playlists.list(panelId).map((list) => playlistView(p, list, count))
}
