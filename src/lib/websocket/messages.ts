/*
 * What the server sends its WebSocket clients (/ws): the data itself, as the
 * API returns it, each time it changes. A client loads everything once over
 * HTTP (after each 'hello': also after a reconnect) and from then on only
 * applies these. Shared with the web UI (web/src/live.ts) as types only.
 */

import type { CertificatesView, PanelActivity, PanelWithStatus, PlaylistView } from '../api-schemas.js'

/** How many upcoming pictures each pushed playlist carries (its `next`); the web UI shows the first. */
export const LIVE_PLAYLIST_PREVIEWS = 1

export type LiveMessage =
  /** The first message on each connection: load everything (again). */
  | { type: 'hello'; at: string }
  /** A panel as it is now, with its status: one added, or one that changed in any way. */
  | { type: 'panel'; panel: PanelWithStatus }
  /** A panel was removed (with its playlists). */
  | { type: 'panelRemoved'; panelId: string }
  /** What a panel is doing right now changed (sent at once: wakes and downloads move along quickly). */
  | { type: 'activity'; panelId: string; activity: PanelActivity }
  /** A panel's playlists, all of them, as they are now (each with LIVE_PLAYLIST_PREVIEWS upcoming pictures). */
  | { type: 'playlists'; panelId: string; playlists: PlaylistView[] }
  /** The signing certificates as they are now. */
  | { type: 'certificates'; certificates: CertificatesView }

export type LiveMessageType = LiveMessage['type']
