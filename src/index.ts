import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { app, ctx } from './app.js'

const publicDir = fileURLToPath(new URL('./public', import.meta.url))
app.get('/', serveStatic({ root: publicDir, path: 'index.html' }))
app.use('/assets/*', serveStatic({ root: publicDir }))

const port = Number(process.env.PORT ?? 37291)
if (!ctx.settings.publicUrl) console.warn('PUBLIC_URL is not set: panels cannot be installed until it is.')

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Server listening on http://localhost:${info.port}`)
  console.log(`API docs:          http://localhost:${info.port}/docs`)
})
// The WebSocket clients (/ws): their upgrades go to the hub, not to Hono.
ctx.websocket.attach(server)
