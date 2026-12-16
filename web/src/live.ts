/*
 * The server's updates as they come in: one WebSocket connection to /ws
 * (the hub in src/lib/websocket/hub.ts), shared by the views. It reconnects
 * on its own, with a growing pause; a view reloads what an event touches.
 * The hub's greeting ("hello") marks each connection, also after a
 * reconnect — the cue to load afresh.
 */
import { ref } from 'vue'
import type { PanelEvent } from '../../src/lib/panel-app/events'

/** Whether the connection is up; false while it is down or reconnecting. */
export const connected = ref(false)

type Listener = (u: PanelEvent | 'hello') => void
const listeners = new Set<Listener>()

let attempt = 0

function connect(): void {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  ws.onmessage = (m) => {
    let msg: unknown
    try {
      msg = JSON.parse(m.data as string)
    } catch {
      return
    }
    const { type } = (msg ?? {}) as { type?: string }
    if (type === 'hello') {
      connected.value = true
      attempt = 0
    }
    for (const fn of listeners) fn(type === 'hello' ? 'hello' : (msg as PanelEvent))
  }
  // A dropped or refused connection ends in close (an error is followed by one); that is the one place to retry.
  ws.onclose = () => {
    connected.value = false
    setTimeout(connect, Math.min(30_000, 500 * 2 ** attempt++))
  }
}

connect()

/**
 * Every panel event as it arrives, plus 'hello' on each connection (re)opened.
 * Returns the unsubscribe.
 */
export function onLiveUpdate(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}