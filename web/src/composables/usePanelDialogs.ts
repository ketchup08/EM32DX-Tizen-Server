import type { ComputedRef, Ref } from 'vue'
import type { PanelWithStatus } from '../api'
import { takePicture } from '../pending-picture'
import type { EntryType } from '../scheduler-entries'
import { useDialogRoutes } from './useDialogRoutes'
import type { useScheduleEditor } from './useScheduleEditor'

/*
 * A panel page's dialogs on routes of their own (useDialogRoutes): the
 * panel's settings (…/settings) and a scheduler entry (…/entries/{id}, a new
 * one …/entries/new/{type}).
 */
export function usePanelDialogs(
  panelId: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  settings: { editing: Ref<boolean>; form: object; edit: () => void },
  schedule: ReturnType<typeof useScheduleEditor>,
) {
  useDialogRoutes({
    page: () => ({ name: 'panel', params: { id: panelId() } }),
    ready: () => !!data.value,
    routeOfOpen: () => {
      const id = panelId()
      if (settings.editing.value) return { name: 'panel-settings', params: { id } }
      const entry = schedule.open.value
      if (!entry) return null
      return entry.id === null
        ? { name: 'panel-entry-new', params: { id, type: entry.draft.type } }
        : { name: 'panel-entry', params: { id, entryId: String(entry.id) } }
    },
    draft: () => (settings.editing.value ? settings.form : schedule.open.value),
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
        default:
          settings.editing.value = false
          schedule.open.value = null
          return true
      }
    },
  })
}
