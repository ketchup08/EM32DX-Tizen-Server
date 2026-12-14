import { createContext } from './lib/context.js'
import { loadDotEnv } from './lib/env.js'
import { createApp } from './server.js'

loadDotEnv()

export const ctx = createContext()
export const app = createApp(ctx)

// The dev server loads this module again after a change: the previous supervisor stops.
const running = globalThis as { em32dxSupervisor?: { stop(): void } }
running.em32dxSupervisor?.stop()
running.em32dxSupervisor = ctx.supervisor
ctx.supervisor.start()
