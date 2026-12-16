import { createContext } from './lib/context.js'
import { loadDotEnv } from './lib/env.js'
import { createApp } from './server.js'

loadDotEnv()

export const ctx = createContext()
export const app = createApp(ctx)

// The dev server loads this module again after a change: the previous supervisor stops, and
// the WebSocket clients of the previous hub are closed so they reconnect to the new one.
const running = globalThis as { em32dxSupervisor?: { stop(): void }; em32dxWebSocket?: { close(): void } }
running.em32dxSupervisor?.stop()
running.em32dxWebSocket?.close()
running.em32dxSupervisor = ctx.supervisor
running.em32dxWebSocket = ctx.websocket
ctx.supervisor.start()
