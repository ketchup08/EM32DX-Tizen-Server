import { computed, ref, watch, type ComputedRef } from 'vue'
import { api, type PanelWithStatus, type Playlist } from '../api'

/*
 * A panel's playlists, oldest first (GET /api/panels/{id}/playlists): what a
 * playlist entry picks from, the picture each brings next, and what the
 * Playlists card edits. Loaded with the panel, and again when it took a
 * picture or its scheduler changed (a playlist's next picture moves on), or
 * after a change to them (`load`). Only ever this panel's: another panel's
 * do not show while its own load.
 */
export function usePlaylists(panelId: () => string, data: ComputedRef<PanelWithStatus | null>) {
  const loaded = ref<{ panelId: string; list: Playlist[] } | null>(null)
  const playlists = computed(() => (loaded.value?.panelId === panelId() ? loaded.value.list : []))

  async function load(): Promise<void> {
    const id = panelId()
    try {
      loaded.value = { panelId: id, list: await api.playlists(id, 1) }
    } catch {
      loaded.value = { panelId: id, list: [] }
    }
  }

  watch(
    () => data.value && [panelId(), data.value.status.state.shown, JSON.stringify(data.value.status.scheduler)].join('|'),
    (key) => key && load(),
    { immediate: true },
  )

  return { playlists, load }
}
