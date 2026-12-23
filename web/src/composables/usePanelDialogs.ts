import { watch, type ComputedRef, type Ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import type { PanelWithStatus, Playlist } from '../api'
import { takePicture } from '../pending-picture'
import type { EntryType } from '../scheduler-entries'
import type { useScheduleEditor } from './useScheduleEditor'
import type { usePlaylistEditor } from './usePlaylistEditor'

/*
 * A panel page's dialogs on routes of their own (router.ts): the panel's
 * settings (…/settings), a scheduler entry (…/entries/{id}, a new one
 * …/entries/new/{type}) and a playlist (…/playlists/{id}). The editors keep
 * their own state as before; this keeps it and the route in step, both ways:
 * a route opens its dialog (once the panel, or its playlists, are there), a
 * dialog opened leads to its route, one closed (saved, cancelled) back to the
 * page, and the page's route closes them all. So Back closes a dialog, and a
 * dialog can be linked to. A playlist's picture dialog is the playlist's own:
 * it has no route (a new picture has no id, nor a file a URL).
 *
 * Leaving a dialog by the route (Back, a link) while its draft has changes
 * asks first; closing it in the dialog itself does not.
 */

type Schedule = ReturnType<typeof useScheduleEditor>
type Lists = ReturnType<typeof usePlaylistEditor>

/** A draft as text, to tell a changed one: a new file by its name, size and time (it does not stringify). */
const snapshot = (x: unknown) => JSON.stringify(x, (_k, v: unknown) => (v instanceof File ? `file:${v.name}:${v.size}:${v.lastModified}` : v))

export function usePanelDialogs(
  panelId: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  playlists: ComputedRef<Playlist[]>,
  settings: { editing: Ref<boolean>; form: object; edit: () => void },
  schedule: Schedule,
  lists: Lists,
) {
  const route = useRoute()
  const router = useRouter()

  const page = (): RouteLocationRaw => ({ name: 'panel', params: { id: panelId() } })

  /** The route of the dialog open now; null: none. */
  function routeOfOpen(): RouteLocationRaw | null {
    const id = panelId()
    if (settings.editing.value) return { name: 'panel-settings', params: { id } }
    const entry = schedule.open.value
    if (entry)
      return entry.id === null
        ? { name: 'panel-entry-new', params: { id, type: entry.draft.type } }
        : { name: 'panel-entry', params: { id, entryId: String(entry.id) } }
    if (lists.open.value) return { name: 'panel-playlist', params: { id, playlistId: String(lists.open.value.id) } }
    return null
  }

  /** What the open dialog's draft was when it opened (or when its route came), to tell whether it changed. */
  let opened: string | null = null
  const current = () =>
    settings.editing.value ? snapshot(settings.form) : schedule.open.value ? snapshot(schedule.open.value) : lists.open.value ? snapshot([lists.open.value, lists.picture.value]) : null
  const dirty = () => {
    const now = current()
    return now !== null && now !== opened
  }

  /** Back to the page: back in the history when the page is where the dialog came from, else in its place (no dialog to come back to). */
  function toPage() {
    const target = router.resolve(page())
    if (router.options.history.state.back === target.fullPath) router.back()
    else void router.replace(target)
  }

  function closeAll() {
    settings.editing.value = false
    schedule.open.value = null
    lists.picture.value = null
    lists.open.value = null
  }

  /** The dialog the route names, opened (if it is not open already); a route to an entry or playlist there is not goes to the page. */
  function fromRoute() {
    if (!data.value) return
    switch (route.name) {
      case 'panel-settings':
        if (!settings.editing.value) settings.edit()
        break
      case 'panel-entry-new': {
        const type = String(route.params.type) as EntryType
        const at = schedule.open.value
        // A picture handed over from another page (pending-picture.ts) opens as an upload.
        if (!at || at.id !== null || at.draft.type !== type) schedule.add(type, takePicture() ?? undefined)
        break
      }
      case 'panel-entry': {
        const id = Number(route.params.entryId)
        if (schedule.open.value?.id === id) break
        const entry = data.value.status.scheduler.entries.find((e) => e.id === id)
        if (entry) schedule.edit(entry)
        else return void router.replace(page())
        break
      }
      case 'panel-playlist': {
        const id = Number(route.params.playlistId)
        if (lists.open.value?.id === id) break
        const list = playlists.value.find((l) => l.id === id)
        if (list) lists.edit(list)
        // The playlists load with the panel: one not among them is not there.
        else return void router.replace(page())
        break
      }
      default:
        closeAll()
    }
    opened = current()
  }

  // The route opens its dialog: when it changes, and when the panel or its playlists first come.
  watch(() => [route.fullPath, !!data.value, playlists.value.length > 0], fromRoute, { immediate: true })

  // A dialog opened or closed by the page leads to its route, or back to the page.
  watch(
    () => [settings.editing.value, schedule.open.value?.id, schedule.open.value?.draft.type, lists.open.value?.id],
    () => {
      if (!data.value) return
      const to = routeOfOpen()
      if (to === null) {
        if (route.name !== 'panel') toPage()
        return
      }
      if (router.resolve(to).fullPath === route.fullPath) return
      opened = current()
      // From the page, a new step in the history (Back closes it); from another dialog's route (a new entry's type changed), in its place.
      void (route.name === 'panel' ? router.push(to) : router.replace(to))
    },
  )

  const confirmed = () => !dirty() || confirm('Leave the dialog? Its changes are not saved.')
  onBeforeRouteUpdate((to) => {
    // Only when the route takes the open dialog away (not when it is the route of what is open).
    const open = routeOfOpen()
    return (open !== null && router.resolve(open).fullPath === to.fullPath) || confirmed()
  })
  onBeforeRouteLeave(confirmed)
}
