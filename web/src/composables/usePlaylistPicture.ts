import { computed, ref, type Ref } from 'vue'
import { api, type PanelWithStatus, type Playlist } from '../api'
import { draftProblem, toDraft, type Draft } from '../scheduler-entries'
import { panelsShowing } from './usePlaylistEditor'

interface OpenPicture {
  playlistId: number
  entryId: number
  draft: Draft
}

/**
 * One picture of a playlist edited from a panel's page, in the scheduler's
 * picture dialog (EntryModal), and saved alone. The playlist is shared, so it
 * changes on every panel showing it; what it
 * skips and its order are this panel's alone.
 */
export function usePlaylistPicture(
  panel: () => string,
  panels: Ref<PanelWithStatus[]>,
  playlists: Ref<Playlist[]>,
  run: (what: () => Promise<unknown>, done?: string) => Promise<boolean>,
) {
  const open = ref<OpenPicture | null>(null) as Ref<OpenPicture | null>
  const problem = computed(() => (open.value ? draftProblem(open.value.draft, () => true) : null))
  /** The names of the other panels that show the open picture's playlist. */
  const others = computed(() =>
    open.value ? panelsShowing({ id: open.value.playlistId }, panels.value).filter((p) => p.panel.id !== panel() && p.panel.name !== panel()).map((p) => p.panel.name) : [],
  )

  /** Opens a playlist entry by its id; false when there is none such. */
  function edit(entryId: number): boolean {
    const list = playlists.value.find((l) => l.entries.some((e) => e.id === entryId))
    const entry = list?.entries.find((e) => e.id === entryId)
    if (!list || !entry) return false
    open.value = { playlistId: list.id, entryId, draft: toDraft(entry) }
    return true
  }

  async function save() {
    const at = open.value
    if (!at || problem.value) return
    const { type, url, picture } = at.draft
    const { file, image, options } = picture
    const saved =
      type === 'url'
        ? () => api.updatePlaylistEntry(at.playlistId, at.entryId, { type, url: url.trim(), options })
        : () => api.updatePlaylistEntry(at.playlistId, at.entryId, file ? { type: 'image', options } : { type: 'image', image, options }, file ?? undefined)
    if (await run(saved, 'Picture saved.')) open.value = null
  }

  /** A picture left out the next time this panel comes to it, or not after all. */
  const skip = (playlistId: number, entryId: number, on: boolean) => run(() => api.skipPicture(panel(), playlistId, entryId, on))

  /** This panel's order of a playlist: a new random one, or the playlist's own. */
  const setRandom = (playlistId: number, random: boolean) => run(() => api.orderPlaylist(panel(), playlistId, random))

  return { open, problem, others, edit, save, skip, setRandom }
}
