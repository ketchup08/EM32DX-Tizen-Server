/*
 * The shapes the API returns, built from what is stored: shared by the routes
 * (src/routes/panels.ts, playlists.ts) and the live updates (websocket/live-updates.ts), so
 * a panel or a playlist looks the same over HTTP and over the WebSocket.
 */

import type { PanelWithStatus, PlaylistEntryView, PlaylistView } from './api-schemas.js'
import type { PlaylistEditor } from './panel-app/playlist/editor.js'
import type { Playlist, PlaylistEntry } from './panel-app/playlist/model.js'
import type { PanelStatus } from './panel-app/status.js'
import type { UrlPictureRepo } from './panel-app/store/url-picture-repo.js'
import { type Panel, view } from './panels/registry.js'

/** A panel (without its PIN) with its app's status. */
export function panelWithStatus(status: PanelStatus, panel: Panel): PanelWithStatus {
  return { panel: view(panel), status: status.of(panel) }
}

export interface PlaylistSources {
  playlists: PlaylistEditor
  downloads: UrlPictureRepo
}

/** A playlist: its entries, each with the picture it brings (a stored one, or its url's last download by any panel). */
export function playlistView(p: PlaylistSources, { id, name, orientation }: Playlist, latest = p.downloads.latest()): PlaylistView {
  const entries = p.playlists.entries({ id })
  return { id, name, orientation, entries: entries.map((e) => playlistEntryView(p, e, latest)) }
}

/** All playlists, oldest first. */
export function playlistViews(p: PlaylistSources): PlaylistView[] {
  const latest = p.downloads.latest()
  return p.playlists.list().map((list) => playlistView(p, list, latest))
}

/** One entry of a playlist, with the picture it brings. */
export function playlistEntryView(p: Pick<PlaylistSources, 'downloads'>, entry: PlaylistEntry, latest = p.downloads.latest()): PlaylistEntryView {
  return { ...entry, picture: entry.type === 'url' ? (latest.get(entry.url ?? '') ?? null) : entry.image }
}
