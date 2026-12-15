import { createRoute, z } from '@hono/zod-openapi'
import type { MiddlewareHandler } from 'hono'
import type { Context } from '../lib/context.js'
import { removePanelFiles } from '../lib/panel-app/paths.js'
import type { NewPicture } from '../lib/panel-app/picture-library.js'
import { type Panel, view } from '../lib/panels/registry.js'
import {
  AppStatusSchema as AppStatus,
  ImageInfoSchema as ImageInfo,
  LogEntrySchema,
  PanelInputSchema as PanelInput,
  PanelWithStatusSchema as PanelWithStatus,
  PresentationInputSchema as PresentationInput,
  RotationInputSchema as RotationInput,
  EntryInputSchema as EntryInput,
  SchedulerEntrySchema as SchedulerEntry,
  SchedulerInputSchema as SchedulerInput,
} from '../lib/api-schemas.js'
import { type Presentation, presentationOf } from '../lib/panel-app/presentation.js'
import { createRouter, ErrorSchema } from '../lib/router.js'

const Id = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' }, example: '3f9a1c0b2e' }) })
const EntryId = Id.extend({ entryId: z.coerce.number().int().min(1).openapi({ param: { name: 'entryId', in: 'path' }, example: 12 }) })

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })
/** A preview's width (query or form field `w`). */
const PreviewWidth = z.coerce.number().int().min(16).max(1280).default(480)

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

const readRotation = createRoute({
  method: 'post',
  path: '/{id}/rotation/read',
  summary: "Read the screen's rotation over MDC (wakes the panel when its MAC is known)",
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Read and stored'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const wakePanel = createRoute({
  method: 'post',
  path: '/{id}/wake',
  summary: 'Wake the panel: Wake-on-LAN magic packets until its app asks (needs its MAC, read at install, and network standby on)',
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Magic packets going out'), ...errors },
})

const setRotation = createRoute({
  method: 'put',
  path: '/{id}/rotation',
  summary: "Turn the screen over MDC: landscape (0, 180) or portrait (90, 270); the panel draws its picture again",
  tags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: RotationInput } } } },
  responses: { 200: json(PanelWithStatus, 'Set, read back and stored'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

/** A body that is JSON, or multipart with the JSON in `field` and new pictures as `pictures` files. */
const withPictures = <T extends z.ZodType>(schema: T, field: string, what: string) => ({
  // Not "required": with it, every declared body validator runs, whatever the request's content type.
  content: {
    'application/json': { schema },
    'multipart/form-data': {
      schema: z.object({
        [field]: z.string().openapi({ description: `${what} as JSON` }),
        pictures: z.any().optional().openapi({ type: 'array', items: { type: 'string', format: 'binary' } }),
      }),
    },
  },
})

const setScheduler = createRoute({
  method: 'put',
  path: '/{id}/scheduler',
  summary: 'Set how the panel sleeps and what wakes it (entries with a cron expression each), with the new pictures its entries show',
  description:
    'JSON when no entry gets a new picture. Otherwise multipart: the scheduler as JSON in the field `scheduler`, and the new ' +
    'pictures (PNG or JPEG) as `pictures` files; an image or now entry shows one of them with `upload`, its index. The ' +
    'entries replace all there were (with new ids). Everything is checked before anything is stored.',
  tags,
  request: { params: Id, body: withPictures(SchedulerInput, 'scheduler', 'The scheduler (SchedulerInput)') },
  responses: { 200: json(PanelWithStatus, 'Saved; the panel follows it from its next question'), ...errors },
})

const entryDescription =
  'JSON, or multipart with the entry as JSON in the field `entry` and its new picture (PNG or JPEG) as a `pictures` file ' +
  '(the entry shows it with `upload: 0`, or without `image` and `upload`). An image entry needs a time and a picture, a wake ' +
  'entry a time, a now entry a picture: shown from the next wake until the next image entry. A panel has at most one now ' +
  'entry: a new one takes its place.'

const addEntry = createRoute({
  method: 'post',
  path: '/{id}/scheduler/entries',
  summary: 'Add one scheduler entry, at the end',
  description: entryDescription,
  tags,
  request: { params: Id, body: withPictures(EntryInput, 'entry', 'The entry (EntryInput)') },
  responses: { 201: json(SchedulerEntry, 'Added; the panel follows it from its next question'), ...errors },
})

const updateEntry = createRoute({
  method: 'put',
  path: '/{id}/scheduler/entries/{entryId}',
  summary: 'Change one scheduler entry, in its place',
  description: entryDescription,
  tags,
  request: { params: EntryId, body: withPictures(EntryInput, 'entry', 'The entry (EntryInput)') },
  responses: { 200: json(SchedulerEntry, 'Changed; the panel follows it from its next question'), ...errors },
})

const removeEntry = createRoute({
  method: 'delete',
  path: '/{id}/scheduler/entries/{entryId}',
  summary: 'Remove one scheduler entry',
  tags,
  request: { params: EntryId },
  responses: { 204: { description: 'Removed' }, ...errors },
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

type BodyContext = { req: { header: (name: string) => string | undefined; json: () => Promise<unknown>; formData: () => Promise<FormData> } }

/** The JSON of a request (as is, or from the multipart field `field`) and the pictures sent with it. */
async function readBody(
  c: BodyContext,
  field: string,
): Promise<{ raw: unknown; pictures: NewPicture[] } | { failed: { error: string; issues: unknown[] }; status: 400 | 422 }> {
  if (!(c.req.header('content-type') ?? '').startsWith('multipart/form-data')) {
    try {
      return { raw: await c.req.json(), pictures: [] }
    } catch {
      return { failed: { error: 'Invalid input', issues: [{ path: [], message: 'not JSON' }] }, status: 422 }
    }
  }
  const form = await c.req.formData()
  let raw: unknown
  try {
    raw = JSON.parse(String(form.get(field) ?? ''))
  } catch {
    return { failed: { error: 'Invalid input', issues: [{ path: [field], message: 'not JSON' }] }, status: 422 }
  }
  const pictures: NewPicture[] = []
  for (const file of form.getAll('pictures')) {
    if (!(file instanceof File)) return { failed: { error: 'send the pictures as files in the form field "pictures"', issues: [] }, status: 400 }
    pictures.push({ data: new Uint8Array(await file.arrayBuffer()), title: file.name })
  }
  return { raw, pictures }
}

/** One picture sent with an entry that names none: it is the entry's. */
function oneUpload(raw: unknown, pictures: NewPicture[]): unknown {
  if (pictures.length !== 1 || !raw || typeof raw !== 'object') return raw
  const e = raw as { image?: unknown; upload?: unknown }
  return e.image || (e.upload !== undefined && e.upload !== null) ? raw : { ...e, upload: 0 }
}

type PanelEnv = { Variables: { panel: Panel } }

export function panelsRoutes(ctx: Context) {
  const withStatus = (panel: Panel) => ({ panel: view(panel), status: ctx.status.of(panel) })
  /** A picture laid out as on the panel's screen (its size from its rotation), `width` pixels wide. */
  const previewOf = (panel: Panel, picture: string | Uint8Array, presentation: Presentation, width: number) =>
    ctx.renders.preview(panel.id, ctx.screen.size(panel, ctx.states.get(panel.id)), picture, presentation, width)
  /** The panel as it is now (after a change), with its status. */
  const fresh = (id: string) => withStatus(ctx.panels.get(id)!)

  const routes = createRouter<PanelEnv>()

  // Every route below /{id} is about one panel: looked up once here, 404 when there is none.
  const lookUp: MiddlewareHandler<PanelEnv> = async (c, next) => {
    const panel = ctx.panels.get(c.req.param('id') ?? '')
    if (!panel) return c.json(notFound, 404)
    c.set('panel', panel)
    await next()
  }
  routes.use('/:id/*', lookUp) // matches /{id} itself too

  routes
    .openapi(listPanels, (c) => c.json(ctx.panels.list().map(withStatus), 200))
    .openapi(addPanel, (c) => {
      const panel = ctx.panels.add(c.req.valid('json'))
      return c.json(withStatus(panel), 201)
    })
    .openapi(getPanel, (c) => c.json(withStatus(c.var.panel), 200))
    .openapi(updatePanel, (c) => {
      const panel = ctx.panels.update(c.var.panel.id, c.req.valid('json'))
      return c.json(withStatus(panel), 200)
    })
    .openapi(deletePanel, (c) => {
      const { id } = c.var.panel
      if (!ctx.panels.remove(id)) return c.json(notFound, 404)
      removePanelFiles(ctx.dataDir, id)
      return c.body(null, 204)
    })
    .openapi(installApp, async (c) => c.json(await ctx.installer.install(c.var.panel), 200))
    .openapi(readRotation, async (c) => {
      await ctx.device.readRotation(c.var.panel)
      return c.json(fresh(c.var.panel.id), 200)
    })
    .openapi(wakePanel, async (c) => {
      await ctx.wol.wakeNow(c.var.panel)
      return c.json(fresh(c.var.panel.id), 200)
    })
    .openapi(setRotation, async (c) => {
      await ctx.device.setRotation(c.var.panel, c.req.valid('json').rotation)
      return c.json(fresh(c.var.panel.id), 200)
    })
    .openapi(setScheduler, async (c) => {
      const panel = c.var.panel
      const body = await readBody(c, 'scheduler')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = SchedulerInput.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      ctx.schedulers.replace(panel.id, input.data, body.pictures, ctx.clock.now())
      void ctx.conversation.fetchDue(panel.id) // a new url entry's first picture, for the web UI
      await ctx.wol.wakeForChange(panel, 'its new scheduler')
      return c.json(fresh(panel.id), 200)
    })
    .openapi(addEntry, async (c) => {
      const panel = c.var.panel
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = EntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.schedulers.add(panel.id, input.data, body.pictures, ctx.clock.now())
      void ctx.conversation.fetchDue(panel.id)
      await ctx.wol.wakeForChange(panel, 'a new scheduler entry')
      return c.json(entry, 201)
    })
    .openapi(updateEntry, async (c) => {
      const panel = c.var.panel
      const { entryId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = EntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.schedulers.update(panel.id, entryId, input.data, body.pictures, ctx.clock.now())
      void ctx.conversation.fetchDue(panel.id)
      await ctx.wol.wakeForChange(panel, 'a changed scheduler entry')
      return c.json(entry, 200)
    })
    .openapi(removeEntry, async (c) => {
      const panel = c.var.panel
      ctx.schedulers.remove(panel.id, c.req.valid('param').entryId)
      await ctx.wol.wakeForChange(panel, 'a removed scheduler entry')
      return c.body(null, 204)
    })
    .openapi(events, (c) => c.json(ctx.panelLog.latest(c.var.panel.id, c.req.valid('query').limit), 200))

  // Binary answers, for the web UI; not in the API docs.
  // A picture of the panel's (or a default one) by its file name, as uploaded.
  routes.get('/:id/images/:name', (c) => {
    const picture = ctx.pictures.file(c.var.panel.id, c.req.param('name'))
    if (!picture) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(picture.data), 200, { 'Content-Type': picture.mime, 'Cache-Control': 'no-cache' })
  })
  // Previews: a picture laid out as on the panel's screen, `w` pixels wide. How it is shown comes as
  // `presentationType` and `presentationConfig` (JSON), as in an entry.
  const previewOptions = (q: (name: string) => string | undefined) => {
    let config: unknown
    try {
      config = JSON.parse(q('presentationConfig') ?? '{}')
    } catch {
      return null
    }
    const presentation = PresentationInput.safeParse({ presentationType: q('presentationType'), presentationConfig: config })
    const w = PreviewWidth.safeParse(q('w'))
    return presentation.success && w.success ? { w: w.data, ...presentationOf(presentation.data) } : null
  }
  const jpeg = (data: Buffer) => new Response(new Uint8Array(data), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' } })
  // A stored picture (or a default one) by its file id.
  routes.get('/:id/preview/:fileId', async (c) => {
    const options = previewOptions((n) => c.req.query(n))
    if (!options) return c.json({ error: 'Invalid input', issues: [] }, 422)
    const { w, ...presentation } = options
    const preview = await previewOf(c.var.panel, c.req.param('fileId'), presentation, w)
    return preview ? jpeg(preview) : c.json({ error: 'No such picture', issues: [] }, 404)
  })
  // A new picture, not stored: multipart `file`, with the same options as fields.
  routes.post('/:id/preview', async (c) => {
    const form = await c.req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return c.json({ error: 'send the picture as the form field "file"', issues: [] }, 400)
    const field = (n: string) => {
      const v = form.get(n)
      return typeof v === 'string' ? v : undefined
    }
    const options = previewOptions(field)
    if (!options) return c.json({ error: 'Invalid input', issues: [] }, 422)
    const { w, ...presentation } = options
    return jpeg((await previewOf(c.var.panel, new Uint8Array(await file.arrayBuffer()), presentation, w))!)
  })

  return routes
}
