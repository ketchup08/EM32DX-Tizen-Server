import { ref } from 'vue'
import { api, ApiError, type PanelTimeline } from '../api'

/**
 * The Następne (Next) menu's state for one frame: the timeline (current work,
 * upcoming works, recent history), its loading/action errors, and the actions.
 *
 * Every call addresses the frame by its user-given name (the by-name lookup
 * endpoint). The server returns the timeline after each action; it is applied at
 * once (so the menu moves with the click), the panel is told to refresh (so the
 * card's picture updates), and the timeline is re-read, so the menu and the
 * frame agree. A failed action puts the previous timeline back and says why.
 */
export function useNastepne(name: string, changed?: () => void | Promise<void>) {
  const timeline = ref<PanelTimeline | null>(null)
  const open = ref(false)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  let request = 0

  function message(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.status === 409) {
        const lower = err.message.toLowerCase()
        if (lower.includes('no next')) return 'Nothing to skip to.'
        if (lower.includes('no previous')) return 'Nothing to go back to.'
      }
      if (err.status === 404) return 'That frame is gone.'
    }
    return err instanceof Error ? err.message : String(err)
  }

  /** Read the timeline; the last reader wins (a slow older response cannot overwrite a newer one). */
  async function load(): Promise<PanelTimeline | null> {
    const ask = ++request
    loading.value = true
    try {
      const next = await api.timeline(name)
      if (ask === request) {
        timeline.value = next
        error.value = ''
      }
      return next
    } catch (err) {
      if (ask === request) error.value = message(err)
      return null
    } finally {
      if (ask === request) loading.value = false
    }
  }

  /** One action: apply the server's timeline at once, tell the caller to refresh the frame, then refresh the menu. */
  async function run(action: () => Promise<PanelTimeline>) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    const previous = timeline.value
    try {
      const next = await action()
      timeline.value = next
      await changed?.()
      await load()
    } catch (err) {
      timeline.value = previous
      error.value = message(err)
    } finally {
      busy.value = false
    }
  }

  function openMenu() {
    open.value = true
    void load()
  }
  function close() {
    open.value = false
  }
  function toggle() {
    if (open.value) close()
    else openMenu()
  }

  return {
    timeline,
    open,
    loading,
    busy,
    error,
    openMenu,
    close,
    toggle,
    /** Show one of the timeline's works now (by its picture id). */
    show: (workId: string) => run(() => api.showWork(name, workId)),
    /** Skip to the next work in the timeline and show it. */
    skip: () => run(() => api.skipNext(name)),
    /** Show the work the panel showed before the current one. */
    back: () => run(() => api.back(name)),
    /** Re-read the timeline (used after an action and when the menu opens). */
    refresh: load,
  }
}