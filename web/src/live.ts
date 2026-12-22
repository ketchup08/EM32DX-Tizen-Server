/*
 * The server's updates as they come in: one WebSocket connection to /ws
 * (src/lib/websocket/hub.ts), read by the store (store.ts). Each message is
 * data as it is now (src/lib/websocket/messages.ts). It reconnects on its
 * own, with a growing pause; the hub's greeting ("hello") marks each
 * connection, also after a reconnect: the cue to load afresh.
 */
import { ref } from 'vue'
import type { LiveMessage } from '../../src/lib/websocket/messages'

export type { LiveMessage }

/** Whether the connection is up; false while it is down or reconnecting. */
export const connected = ref(false)

type Listener = (m: LiveMessage) => void
const listeners = new Set<Listener>()

let attempt = 0
let started = false

function connect(): void {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  ws.onmessage = (m) => {
    let msg: LiveMessage
    try {
      msg = JSON.parse(m.data as string) as LiveMessage
    } catch {
      return
    }
    if (typeof msg?.type !== 'string') return
    if (msg.type === 'hello') {
      connected.value = true
      attempt = 0
    }
    for (const fn of listeners) fn(msg)
  }
  // A dropped or refused connection ends in close (an error is followed by one); that is the one place to retry.
  ws.onclose = () => {
    connected.value = false
    setTimeout(connect, Math.min(30_000, 500 * 2 ** attempt++))
  }
}

/**
 * Every message as it arrives, a 'hello' first on each connection (re)opened.
 * The first listener opens the connection. Returns the unsubscribe.
 */
export function onLiveMessage(fn: Listener): () => void {
  listeners.add(fn)
  if (!started) {
    started = true
    connect()
  }
  return () => listeners.delete(fn)
}
