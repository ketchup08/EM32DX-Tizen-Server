/*
 * Everything the web UI shows from the server, in one place: the panels with
 * their status, every playlist (global) and each panel's playlists with its
 * rotation, the certificates, the settings and the render options. Provided
 * once at the root (App.vue), read by the views with useStore().
 *
 * On each 'hello' (each WebSocket connection, also after a reconnect) it
 * loads everything over HTTP; after that, only the WebSocket changes it
 * (live.ts): the server sends the data itself as it changes. A view that
 * changes something only sends the change; what it changed comes back that
 * way, as for every other open page. What arrives while a load is under way
 * waits for it and goes on top, so a slow load cannot undo a newer update.
 *
 * While the WebSocket is down (never came up, or dropped and not yet back)
 * it falls back to loading everything over HTTP every so often, so the page
 * still shows data and catches up, only not instantly. Once the WebSocket is
 * back its 'hello' loads afresh and the polling stops.
 */
import { computed, type ComputedRef, inject, type InjectionKey, provide, ref, type Ref, watch } from 'vue'
import { LIVE_PLAYLIST_PREVIEWS } from '../../src/lib/websocket/messages'
import { api, type Certificates, type PanelWithStatus, type Playlist, type RenderOptionInfo, type Settings } from './api'
import { connected, type LiveMessage, onLiveMessage } from './live'

export interface Store {
  panels: Ref<PanelWithStatus[]>
  /** Every playlist, global, oldest first (for pickers and the editor; its `next` is whichever panel's view arrived last). */
  playlists: Ref<Playlist[]>
  /** Each panel's playlists with that panel's rotation, by panel id. */
  playlistsByPanel: Ref<Record<string, Playlist[]>>
  certificates: Ref<Certificates | null>
  /** Set in the server's environment: loaded once. */
  settings: Ref<Settings | null>
  /** What the render options are (the forms are built from these): loaded once. */
  renderOptions: Ref<RenderOptionInfo[]>
  /** Whether everything was loaded at least once. */
  loaded: Ref<boolean>
  /** The last load's error; '' when it went through. */
  error: Ref<string>
  /** One panel, by its id; null while not there (not loaded, or no such panel). */
  panel(id: () => string): ComputedRef<PanelWithStatus | null>
  /** One panel's playlists with its rotation; empty while not there. */
  playlistsOf(id: () => string): ComputedRef<Playlist[]>
}

export const STORE: InjectionKey<Store> = Symbol('store')

/** After a failed load, while connected, it tries again this much later. */
const RETRY_MS = 5_000
/** How long the WebSocket gets to come up (or back) before the polling starts. */
const POLL_GRACE_MS = 3_000
/** While the WebSocket is down, everything is loaded again this often. */
const POLL_MS = 15_000

export function createStore(): Store {
  const panels = ref<PanelWithStatus[]>([])
  const playlists = ref<Playlist[]>([])
  const playlistsByPanel = ref<Record<string, Playlist[]>>({})
  const certificates = ref<Certificates | null>(null)
  const settings = ref<Settings | null>(null)
  const renderOptions = ref<RenderOptionInfo[]>([])
  const loaded = ref(false)
  const error = ref('')

  /** The newest load: an older one that finishes later is dropped. */
  let generation = 0
  /** What came over the WebSocket while a load is under way; null when none is. */
  let waiting: LiveMessage[] | null = null
  let retry: ReturnType<typeof setTimeout> | undefined

  async function load(): Promise<void> {
    const gen = ++generation
    // What waited for a load before is from the connection before, older than this load: dropped.
    waiting = []
    clearTimeout(retry)
    try {
      const [list, certs, s, options] = await Promise.all([
        api.panels(),
        api.certificates(),
        settings.value ?? api.settings(),
        renderOptions.value.length ? renderOptions.value : api.renderOptions(),
      ])
      const global = await api.playlists(LIVE_PLAYLIST_PREVIEWS).catch(() => [])
      const lists = await Promise.all(
        list.map(async (p) => [p.panel.id, await api.playlistsForPanel(p.panel.id, LIVE_PLAYLIST_PREVIEWS).catch(() => [])] as const),
      )
      if (gen !== generation) return
      panels.value = list
      playlists.value = global
      playlistsByPanel.value = Object.fromEntries(lists)
      certificates.value = certs
      settings.value = s
      renderOptions.value = options
      loaded.value = true
      error.value = ''
    } catch (err) {
      if (gen !== generation) return
      error.value = (err as Error).message
      if (connected.value) retry = setTimeout(load, RETRY_MS)
    }
    const pending = waiting
    waiting = null
    for (const m of pending ?? []) apply(m)
  }

  function apply(m: LiveMessage): void {
    switch (m.type) {
      case 'panel': {
        const i = panels.value.findIndex((p) => p.panel.id === m.panel.panel.id)
        if (i === -1) panels.value.push(m.panel)
        else panels.value[i] = m.panel
        break
      }
      case 'panelRemoved': {
        panels.value = panels.value.filter((p) => p.panel.id !== m.panelId)
        const { [m.panelId]: _, ...rest } = playlistsByPanel.value
        playlistsByPanel.value = rest
        break
      }
      case 'activity': {
        const row = panels.value.find((p) => p.panel.id === m.panelId)
        if (row) row.status.activity = m.activity
        break
      }
      case 'playlists':
        playlistsByPanel.value = { ...playlistsByPanel.value, [m.panelId]: m.playlists }
        // The definitions are global; the rotation is the sender's. Keep the list for pickers/editors.
        playlists.value = m.playlists
        break
      case 'certificates':
        certificates.value = m.certificates
        break
    }
  }

  onLiveMessage((m) => {
    if (m.type === 'hello') void load()
    else if (waiting) waiting.push(m)
    else apply(m)
  })

  // The fallback while the WebSocket is down: a load now and then. (A failed
  // load is not retried on RETRY_MS then: the next poll is the retry.)
  let poll: ReturnType<typeof setTimeout> | undefined
  function schedulePoll(delay: number): void {
    clearTimeout(poll)
    poll = setTimeout(() => {
      if (connected.value) return
      void load()
      schedulePoll(POLL_MS)
    }, delay)
  }
  watch(connected, (up) => {
    if (up) clearTimeout(poll)
    else schedulePoll(POLL_GRACE_MS)
  })
  schedulePoll(POLL_GRACE_MS)

  return {
    panels,
    playlists,
    playlistsByPanel,
    certificates,
    settings,
    renderOptions,
    loaded,
    error,
    panel: (id) => computed(() => panels.value.find((p) => p.panel.id === id()) ?? null),
    playlistsOf: (id) => computed(() => playlistsByPanel.value[id()] ?? []),
  }
}

/** Creates the store and provides it to every component below: call once, at the root. */
export function provideStore(): Store {
  const store = createStore()
  provide(STORE, store)
  return store
}

export function useStore(): Store {
  const store = inject(STORE)
  if (!store) throw new Error('useStore() needs provideStore() at the root (App.vue)')
  return store
}
