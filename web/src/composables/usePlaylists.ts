import { computed, type ComputedRef } from 'vue'
import type { Playlist } from '../api'
import { useStore } from '../store'

/*
 * Every playlist, global, oldest first: what a playlist entry picks from and
 * what the Playlists page edits. From the store (store.ts), loaded with the
 * panels and kept up to date live: a change to them, a picture taken, a
 * download, all come back over the WebSocket. Playlists are not a panel's:
 * the same list is for every panel.
 */
export function usePlaylists(): { playlists: ComputedRef<Playlist[]> } {
  return { playlists: computed(() => useStore().playlists.value) }
}

/** One panel's playlists with its own rotation (what it shows now, its cursor, its next): for the Playlists page's chosen panel. */
export function usePlaylistsForPanel(panelId: () => string): { playlists: ComputedRef<Playlist[]> } {
  return { playlists: useStore().playlistsOf(panelId) }
}