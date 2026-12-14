import { createContext } from './lib/context.js'
import { loadDotEnv } from './lib/env.js'
import { createApp } from './server.js'

loadDotEnv()

export const ctx = createContext()
export const app = createApp(ctx)
