import type { ComputedRef } from 'vue'
import type { Playlist } from '../api'
import { useStore } from '../store'

/*
 * A panel's playlists, oldest first: what a playlist entry picks from, the
 * picture each brings next, and what the Playlists card edits. From the
 * store (store.ts), loaded with the panels and kept up to date live: a change
 * to them, a picture taken, a download, all come back over the WebSocket.
 * Only ever this panel's.
 */
export function usePlaylists(panelId: () => string): { playlists: ComputedRef<Playlist[]> } {
  return { playlists: useStore().playlistsOf(panelId) }
}
