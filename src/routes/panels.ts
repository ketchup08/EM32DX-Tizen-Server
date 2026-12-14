import { createRoute, z } from '@hono/zod-openapi'
import type { Context } from '../lib/context.js'
import { view } from '../lib/panels/registry.js'
import {
  AppStatusSchema as AppStatus,
  ImageInfoSchema as ImageInfo,
  LogEntrySchema,
  PanelInputSchema as PanelInput,
  PanelWithStatusSchema as PanelWithStatus,
} from '../lib/api-schemas.js'
import { createRouter, ErrorSchema } from '../lib/router.js'

const Id = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' }, example: '3f9a1c0b2e' }) })

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })
const errors = {
  400: json(ErrorSchema, 'Not possible'),
  404: json(ErrorSchema, 'No such panel'),
  422: json(ErrorSchema, 'Invalid input'),
}

const tags = ['panels']

const listPanels = createRoute({
  method: 'get',
  path: '/',
  summary: 'List panels with their app status',
  tags,
  responses: { 200: json(z.array(PanelWithStatus), 'Panels') },
})

const addPanel = createRoute({
  method: 'post',
  path: '/',
  summary: 'Add a panel',
  tags,
  request: { body: { required: true, content: { 'application/json': { schema: PanelInput } } } },
  responses: { 201: json(PanelWithStatus, 'Added'), ...errors },
})

const getPanel = createRoute({
  method: 'get',
  path: '/{id}',
  summary: 'One panel with its app status',
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Panel'), ...errors },
})

const updatePanel = createRoute({
  method: 'put',
  path: '/{id}',
  summary: 'Change a panel',
  tags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: PanelInput } } } },
  responses: { 200: json(PanelWithStatus, 'Changed'), ...errors },
})

const deletePanel = createRoute({
  method: 'delete',
  path: '/{id}',
  summary: 'Remove a panel',
  tags,
  request: { params: Id },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const installApp = createRoute({
  method: 'post',
  path: '/{id}/install',
  summary: "Initialize the panel: point its launcher at the app and start it (installs it when the panel's version differs)",
  tags,
  request: { params: Id },
  responses: { 200: json(AppStatus, 'Installed and started'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const setImage = createRoute({
  method: 'post',
  path: '/{id}/image',
  summary: 'Set the picture the panel shows (PNG or JPEG, ideally 2560x1440)',
  tags,
  request: {
    params: Id,
    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: z.object({ file: z.any().openapi({ type: 'string', format: 'binary' }), title: z.string().optional() }),
        },
      },
    },
  },
  responses: { 200: json(ImageInfo, 'Stored; shown at the panel’s next question'), ...errors },
})

const events = createRoute({
  method: 'get',
  path: '/{id}/events',
  summary: "The app's latest reports",
  tags,
  request: { params: Id, query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }) },
  responses: { 200: json(z.array(LogEntrySchema), 'Reports, newest first'), ...errors },
})

const notFound = { error: 'No such panel', issues: [] }

export function panelsRoutes(ctx: Context) {
  const withStatus = (id: string) => {
    const panel = ctx.panels.get(id)
    return panel ? { panel: view(panel), status: ctx.apps.status(panel) } : null
  }

  const routes = createRouter()
    .openapi(listPanels, (c) => c.json(ctx.panels.list().map((p) => ({ panel: view(p), status: ctx.apps.status(p) })), 200))
    .openapi(addPanel, (c) => {
      const panel = ctx.panels.add(c.req.valid('json'))
      return c.json(withStatus(panel.id)!, 201)
    })
    .openapi(getPanel, (c) => {
      const found = withStatus(c.req.valid('param').id)
      return found ? c.json(found, 200) : c.json(notFound, 404)
    })
    .openapi(updatePanel, (c) => {
      const { id } = c.req.valid('param')
      if (!ctx.panels.get(id)) return c.json(notFound, 404)
      ctx.panels.update(id, c.req.valid('json'))
      return c.json(withStatus(id)!, 200)
    })
    .openapi(deletePanel, (c) => {
      const { id } = c.req.valid('param')
      if (!ctx.panels.remove(id)) return c.json(notFound, 404)
      ctx.apps.removeFiles(id)
      return c.body(null, 204)
    })
    .openapi(installApp, async (c) => {
      const panel = ctx.panels.get(c.req.valid('param').id)
      if (!panel) return c.json(notFound, 404)
      return c.json(await ctx.apps.install(panel), 200)
    })
    .openapi(setImage, async (c) => {
      const { id } = c.req.valid('param')
      if (!ctx.panels.get(id)) return c.json(notFound, 404)
      const form = await c.req.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return c.json({ error: 'send the picture as the form field "file"', issues: [] }, 400)
      const title = form.get('title')
      const info = ctx.apps.setImage(id, new Uint8Array(await file.arrayBuffer()), file.type, typeof title === 'string' ? title : file.name)
      return c.json(info, 200)
    })
    .openapi(events, (c) => {
      const { id } = c.req.valid('param')
      if (!ctx.panels.get(id)) return c.json(notFound, 404)
      return c.json(ctx.apps.events(id, c.req.valid('query').limit), 200)
    })

  // Binary answers, for the web UI; not in the API docs.
  routes.get('/:id/image', (c) => {
    const image = ctx.apps.imageData(c.req.param('id'))
    if (!image) return c.json(notFound, 404)
    return c.body(new Uint8Array(image.data), 200, { 'Content-Type': image.mime, 'Cache-Control': 'no-cache' })
  })

  return routes
}
