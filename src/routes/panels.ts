import { createRoute, z } from '@hono/zod-openapi'
import type { Context } from '../lib/context.js'
import type { NewPicture } from '../lib/panel-app/service.js'
import { view } from '../lib/panels/registry.js'
import {
  AppStatusSchema as AppStatus,
  ImageInfoSchema as ImageInfo,
  LogEntrySchema,
  PanelInputSchema as PanelInput,
  PanelWithStatusSchema as PanelWithStatus,
  RotationInputSchema as RotationInput,
  SchedulerInputSchema as SchedulerInput,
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

const readRotation = createRoute({
  method: 'post',
  path: '/{id}/rotation/read',
  summary: "Read the screen's rotation over MDC (wakes the panel when its MAC is known)",
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Read and stored'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const setRotation = createRoute({
  method: 'put',
  path: '/{id}/rotation',
  summary: "Turn the screen over MDC: landscape (0, 180) or portrait (90, 270); the panel draws its picture again",
  tags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: RotationInput } } } },
  responses: { 200: json(PanelWithStatus, 'Set, read back and stored'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const setScheduler = createRoute({
  method: 'put',
  path: '/{id}/scheduler',
  summary: 'Set how the panel sleeps and what wakes it (entries with a cron expression each), with the new pictures its entries show',
  description:
    'JSON when no entry gets a new picture. Otherwise multipart: the scheduler as JSON in the field `scheduler`, and the new ' +
    'pictures (PNG or JPEG) as `pictures` files; an image entry shows one of them with `upload`, its index. Everything is ' +
    'checked before anything is stored.',
  tags,
  request: {
    params: Id,
    // Not "required": with it, every declared body validator runs, whatever the request's content type.
    body: {
      content: {
        'application/json': { schema: SchedulerInput },
        'multipart/form-data': {
          schema: z.object({
            scheduler: z.string().openapi({ description: 'The scheduler as JSON (SchedulerInput)' }),
            pictures: z.any().optional().openapi({ type: 'array', items: { type: 'string', format: 'binary' } }),
          }),
        },
      },
    },
  },
  responses: { 200: json(PanelWithStatus, 'Saved; the panel follows it from its next question'), ...errors },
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
    .openapi(readRotation, async (c) => {
      const panel = ctx.panels.get(c.req.valid('param').id)
      if (!panel) return c.json(notFound, 404)
      await ctx.apps.readRotation(panel)
      return c.json(withStatus(panel.id)!, 200)
    })
    .openapi(setRotation, async (c) => {
      const panel = ctx.panels.get(c.req.valid('param').id)
      if (!panel) return c.json(notFound, 404)
      await ctx.apps.setRotation(panel, c.req.valid('json').rotation)
      return c.json(withStatus(panel.id)!, 200)
    })
    .openapi(setImage, async (c) => {
      const { id } = c.req.valid('param')
      const panel = ctx.panels.get(id)
      if (!panel) return c.json(notFound, 404)
      const form = await c.req.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return c.json({ error: 'send the picture as the form field "file"', issues: [] }, 400)
      const title = form.get('title')
      const info = ctx.apps.setImage(id, new Uint8Array(await file.arrayBuffer()), typeof title === 'string' ? title : file.name)
      await ctx.apps.wakeForChange(panel, 'a new picture')
      return c.json(info, 200)
    })
    .openapi(setScheduler, async (c) => {
      const { id } = c.req.valid('param')
      const panel = ctx.panels.get(id)
      if (!panel) return c.json(notFound, 404)
      const multipart = (c.req.header('content-type') ?? '').startsWith('multipart/form-data')
      let raw: unknown = c.req.valid('json')
      const pictures: NewPicture[] = []
      if (multipart) {
        const form = c.req.valid('form') as { scheduler: string; pictures?: unknown }
        try {
          raw = JSON.parse(form.scheduler)
        } catch {
          return c.json({ error: 'Invalid input', issues: [{ path: ['scheduler'], message: 'not JSON' }] }, 422)
        }
        for (const file of [form.pictures ?? []].flat()) {
          if (!(file instanceof File)) return c.json({ error: 'send the pictures as files in the form field "pictures"', issues: [] }, 400)
          pictures.push({ data: new Uint8Array(await file.arrayBuffer()), title: file.name })
        }
      }
      const input = SchedulerInput.safeParse(raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      ctx.apps.setScheduler(id, input.data, pictures)
      await ctx.apps.wakeForChange(panel, 'its new scheduler')
      return c.json(withStatus(id)!, 200)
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
  // Any of the panel's pictures by file name: the one uploaded by hand, or an image entry's.
  routes.get('/:id/images/:name', (c) => {
    const image = ctx.apps.imageFile(c.req.param('id'), c.req.param('name'))
    if (!image) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(image.data), 200, { 'Content-Type': image.mime, 'Cache-Control': 'max-age=31536000, immutable' })
  })

  return routes
}
