import type { ComputedRef, Ref } from 'vue'
import type { PanelWithStatus } from '../api'
import { takePicture } from '../pending-picture'
import type { EntryType } from '../scheduler-entries'
import { useDialogRoutes } from './useDialogRoutes'
import type { usePlaylistPicture } from './usePlaylistPicture'
import type { useScheduleEditor } from './useScheduleEditor'

/*
 * A panel page's dialogs on routes of their own (useDialogRoutes): the
 * panel's settings (…/settings), a scheduler entry (…/entries/{id}, a new
 * one …/entries/new/{type}) and a playlist's picture (…/pictures/{id}).
 */
export function usePanelDialogs(
  panel: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  settings: { editing: Ref<boolean>; form: object; edit: () => void },
  schedule: ReturnType<typeof useScheduleEditor>,
  picture: ReturnType<typeof usePlaylistPicture>,
) {
  useDialogRoutes({
    page: () => ({ name: 'panel', params: { panel: panel() } }),
    ready: () => !!data.value,
    routeOfOpen: () => {
      const id = panel()
      if (settings.editing.value) return { name: 'panel-settings', params: { panel: id } }
      if (picture.open.value) return { name: 'panel-picture', params: { panel: id, entryId: String(picture.open.value.entryId) } }
      const entry = schedule.open.value
      if (!entry) return null
      return entry.id === null
        ? { name: 'panel-entry-new', params: { panel: id, type: entry.draft.type } }
        : { name: 'panel-entry', params: { panel: id, entryId: String(entry.id) } }
    },
    draft: () => (settings.editing.value ? settings.form : (picture.open.value ?? schedule.open.value)),
    open: (route) => {
      switch (route.name) {
        case 'panel-settings':
          if (!settings.editing.value) settings.edit()
          return true
        case 'panel-entry-new': {
          const type = String(route.params.type) as EntryType
          const at = schedule.open.value
          // A picture handed over from another page (pending-picture.ts) opens as an upload.
          if (!at || at.id !== null || at.draft.type !== type) schedule.add(type, takePicture() ?? undefined)
          return true
        }
        case 'panel-entry': {
          const id = Number(route.params.entryId)
          if (schedule.open.value?.id === id) return true
          const entry = data.value!.status.scheduler.entries.find((e) => e.id === id)
          if (entry) schedule.edit(entry)
          return !!entry
        }
        case 'panel-picture': {
          const id = Number(route.params.entryId)
          return picture.open.value?.entryId === id || picture.edit(id)
        }
        default:
          settings.editing.value = false
          picture.open.value = null
          schedule.open.value = null
          return true
      }
    },
  })
}
