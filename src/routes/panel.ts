import { Hono } from 'hono'
import type { Context } from '../lib/context.js'
import { HelloSchema, isFreshWake } from '../lib/panel-app/protocol/hello.js'
import { parseReport, REPORT_BYTES } from '../lib/panel-app/protocol/report.js'
import { WIDGET } from '../lib/panel-app/store/package-repo.js'
import type { Panel } from '../lib/panels/registry.js'

/**
 * What the panel's app and its launcher call, below /p/<panel id>/panel.
 * Not in the API docs: the app's protocol is Frame's, kept as it is.
 * The app's page is a file:// origin, so every answer allows any origin.
 */
export function panelRoutes(ctx: Context) {
  const routes = new Hono<{ Variables: { panel: Panel } }>()

  routes.use('*', async (c, next) => {
    const panel = ctx.panels.get(c.req.param('panelId') ?? '')
    if (!panel) return c.text('unknown panel', 404)
    c.set('panel', panel)
    await next()
    c.header('Access-Control-Allow-Origin', '*')
  })

  routes.get('/app/sssp_config.xml', (c) => {
    const panel = c.get('panel')
    ctx.packages.ensure(panel)
    const xml = ctx.packages.ssspConfig(panel.id)
    if (!xml) return c.text('no app package yet: generate the signing certificates first', 404)
    // A cold-booted launcher asks this and waits: the moment to start the app (supervisor.ts).
    void ctx.supervisor.launcherAsked(panel)
    return c.body(xml, 200, { 'Content-Type': 'application/xml' })
  })

  routes.get(`/app/${WIDGET}.wgt`, (c) => {
    const panel = c.get('panel')
    const wgt = ctx.packages.file(panel.id)
    if (!wgt) return c.text('no app package yet', 404)
    // The launcher is getting the package: the web UI can say "installing" while it does.
    ctx.activity.installing(panel.id, 'downloading-package')
    return c.body(new Uint8Array(wgt), 200, { 'Content-Type': 'application/widget' })
  })

  // The app's logic, loaded by the signed package at every start.
  routes.get('/app/app.js', (c) => c.body(ctx.packages.appCode(), 200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' }))

  routes.get('/next', async (c) => {
    const parsed = HelloSchema.safeParse(c.req.query())
    if (!parsed.success) return c.json({ error: 'Invalid input', issues: parsed.error.issues }, 422)
    const hello = parsed.data
    const panel = c.get('panel')
    // A url entry that has come gets its picture downloaded now, to be shown in this answer.
    await ctx.conversation.fetchDue(panel.id, { fresh: isFreshWake(hello.reason) })
    return c.json(ctx.conversation.answer(panel, hello))
  })

  // Sent as text/plain (a simple request from the file:// page): JSON with `event`.
  routes.post('/report', async (c) => {
    ctx.conversation.report(c.get('panel').id, parseReport((await c.req.text()).slice(0, REPORT_BYTES)))
    return c.json({})
  })

  // The picture as laid out for the screen (the answer's file_id, rendered the first time it is asked for).
  routes.get('/images/:name', async (c) => {
    const name = c.req.param('name').replace(/\.jpg$/, '')
    const jpeg = await ctx.renders.rendered(c.get('panel').id, name)
    if (!jpeg) return c.text('no such image', 404)
    return c.body(new Uint8Array(jpeg), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' })
  })

  return routes
}
