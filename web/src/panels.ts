/*
 * Every panel with its status, kept up to date from the server's live
 * updates (live.ts): provided once at the root (App.vue), read by the views
 * with usePanels(). A 'hello' (each connection, also after a reconnect)
 * reloads the list; an activity change patches its row; any other event
 * refetches the one panel it is about (several at once: one fetch, once
 * they settle).
 */
import { computed, type ComputedRef, inject, type InjectionKey, provide, ref, type Ref } from 'vue'
import { api, type PanelWithStatus } from './api'
import { onLiveUpdate } from './live'

export interface PanelStore {
  panels: Ref<PanelWithStatus[]>
  /** Whether the list was loaded at least once. */
  loaded: Ref<boolean>
  /** The last load's error; '' when it went through. */
  error: Ref<string>
  get(id: string): ComputedRef<PanelWithStatus | undefined>
  /** Loads the whole list again. */
  reload(): Promise<void>
  /** Loads one panel again (added to the list if it is not in it). Throws if it cannot be loaded. */
  refresh(id: string): Promise<void>
  /** Drops a panel from the list (once removed on the server). */
  remove(id: string): void
}

export const PANELS: InjectionKey<PanelStore> = Symbol('panels')

const SETTLE_MS = 300

export function createPanelStore(): PanelStore {
  const panels = ref<PanelWithStatus[]>([])
  const loaded = ref(false)
  const error = ref('')

  async function reload(): Promise<void> {
    try {
      panels.value = await api.panels()
      loaded.value = true
      error.value = ''
    } catch (err) {
      error.value = (err as Error).message
    }
  }

  async function refresh(id: string): Promise<void> {
    const fresh = await api.panel(id)
    const i = panels.value.findIndex((p) => p.panel.id === id)
    if (i === -1) panels.value.push(fresh)
    else panels.value[i] = fresh
  }

  function remove(id: string): void {
    panels.value = panels.value.filter((p) => p.panel.id !== id)
  }

  let reloadTimer: ReturnType<typeof setTimeout> | undefined
  const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()

  onLiveUpdate((u) => {
    if (u === 'hello') {
      clearTimeout(reloadTimer)
      reloadTimer = setTimeout(reload, SETTLE_MS)
      return
    }
    if (u.type === 'activityChanged') {
      const row = panels.value.find((p) => p.panel.id === u.panelId)
      if (row) row.status.activity = u.activity
      return
    }
    clearTimeout(refreshTimers.get(u.panelId))
    refreshTimers.set(
      u.panelId,
      setTimeout(() => {
        refreshTimers.delete(u.panelId)
        refresh(u.panelId).catch(() => reload())
      }, SETTLE_MS),
    )
  })

  void reload()

  return {
    panels,
    loaded,
    error,
    get: (id) => computed(() => panels.value.find((p) => p.panel.id === id)),
    reload,
    refresh,
    remove,
  }
}

/** Creates the store and provides it to every component below: call once, at the root. */
export function providePanels(): PanelStore {
  const store = createPanelStore()
  provide(PANELS, store)
  return store
}

export function usePanels(): PanelStore {
  const store = inject(PANELS)
  if (!store) throw new Error('usePanels() needs providePanels() at the root (App.vue)')
  return store
}
