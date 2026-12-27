import { createRoute, z } from '@hono/zod-openapi'
import type { MiddlewareHandler } from 'hono'
import type { Context } from '../lib/context.js'
import { removePanelFiles } from '../lib/panel-app/paths.js'
import { panelWithStatus } from '../lib/api-views.js'
import type { Panel } from '../lib/panels/registry.js'
import {
  AppStatusSchema as AppStatus,
  ImageInfoSchema as ImageInfo,
  LogEntrySchema,
  PanelInputSchema as PanelInput,
  PanelWithStatusSchema as PanelWithStatus,
  RotationInputSchema as RotationInput,
  EntryInputSchema as EntryInput,
  SchedulerEntrySchema as SchedulerEntry,
  SchedulerInputSchema as SchedulerInput,
  PlaylistOrderSchema as PlaylistOrder,
  PlaylistPositionSchema as PlaylistPosition,
  PlaylistSkipSchema as PlaylistSkip,
  PlaylistStepSchema as PlaylistStep,
  PanelTimelineSchema as PanelTimeline,
  ShowWorkSchema as ShowWork,
} from '../lib/api-schemas.js'
import { createRouter, ErrorSchema } from '../lib/router.js'
import { json, oneUpload, readBody, withPictures } from './body.js'
import { JPEG, PREVIEW_HEADERS, previewOptions, PreviewOptions, type PreviewRequest } from './preview.js'

const Id = z
  .object({
    id: z
      .string()
      .min(1)
      .openapi({
        param: { name: 'id', in: 'path' },
        description: 'The panel id, or its name (ignoring case; a name it had before a rename resolves too)',
        example: '3f9a1c0b2e',
      }),
  })
const PanelByName = z.object({
  name: z.string().min(1).openapi({ param: { name: 'name', in: 'path' }, example: 'Living room' }),
})
const EntryId = Id.extend({ entryId: z.coerce.number().int().min(1).openapi({ param: { name: 'entryId', in: 'path' }, example: 12 }) })
const PlaylistId = Id.extend({ playlistId: z.coerce.number().int().min(1).openapi({ param: { name: 'playlistId', in: 'path' }, example: 3 }) })

const errors = {
  400: json(ErrorSchema, 'Not possible'),
  404: json(ErrorSchema, 'No such panel'),
  422: json(ErrorSchema, 'Invalid input'),
}

const tags = ['panels']
const schedulerTags = ['scheduler']
const playlistTags = ['playlist']
const previewTags = ['preview']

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
  description: 'The panel with this id, or with this name (ignoring case; an older name included).',
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Panel'), ...errors },
})

/**
 * Looking a panel up by its own path: /api/panels/by-name/<name>. Its own
 * router and path, so the /{id} routes cannot shadow it (Hono would otherwise
 * match "/by-name/<name>" as an id first).
 */
/** A picture laid out as on the panel's screen (its size from its rotation), `width` pixels wide. */
async function renderPreview(
  ctx: Context,
  panel: Panel,
  picture: string | Uint8Array,
  { options, w, target }: PreviewRequest,
): Promise<Buffer | null> {
  return ctx.renders.preview(panel.id, ctx.screen.size(panel, ctx.states.get(panel.id)), picture, [panel.options, options], w, target)
}

export function panelByNameRoutes(ctx: Context) {
  const routes = createRouter<{ Variables: { panel: Panel } }>()
  const missing = { error: 'No such panel', issues: [] }

  /**
   * The timeline under the lookup-by-name path: /api/panels/by-name/<name>/timeline
   * (and its show/skip/back). The same actions as /api/panels/{id}/timeline,
   * addressed by the frame's user-given name, an older name included.
   */
  const lookUpByName: MiddlewareHandler<PanelEnv> = async (c, next) => {
    // Middleware runs before the route's params are validated: read the raw param.
    const panel = ctx.panels.getByName(c.req.param('name') ?? '')
    if (!panel) return c.json(missing, 404)
    c.set('panel', panel)
    await next()
  }
  routes.use('/:name/*', lookUpByName)

  const lookup = createRoute({
    method: 'get',
    path: '/{name}',
    summary: 'Look a panel up by its name',
    description: 'The panel called this (ignoring case), or one of the older names it kept from a rename. 404 when no panel has it.',
    tags,
    request: { params: PanelByName },
    responses: { 200: json(PanelWithStatus, 'Panel'), 404: json(ErrorSchema, 'No such panel') },
  })

  const timelineByNameGet = createRoute({
    method: 'get',
    path: '/{name}/timeline',
    summary: 'The panel’s timeline, looked up by its name',
    description: 'The same timeline as /api/panels/{id}/timeline, for the panel called this name (ignoring case; an older name included).',
    tags: timelineTags,
    request: { params: PanelByName, query: timelineQuery },
    responses: { 200: json(PanelTimeline, 'The timeline'), 404: json(ErrorSchema, 'No such panel') },
  })

  const timelineByNameShow = createRoute({
    method: 'post',
    path: '/{name}/timeline/show',
    summary: 'Show a work now, on the panel called this name',
    description: 'The same action as /api/panels/{id}/timeline/show, addressed by the panel’s name.',
    tags: timelineTags,
    request: { params: PanelByName, body: { required: true, content: { 'application/json': { schema: ShowWork } } } },
    responses: { 200: json(PanelTimeline, 'The timeline after the action'), 404: json(ErrorSchema, 'No such panel'), 422: json(ErrorSchema, 'Invalid input') },
  })

  const timelineByNameSkip = createRoute({
    method: 'post',
    path: '/{name}/timeline/skip',
    summary: 'Skip to the next work, on the panel called this name',
    description: 'The same action as /api/panels/{id}/timeline/skip, addressed by the panel’s name.',
    tags: timelineTags,
    request: { params: PanelByName, body: { required: true, content: { 'application/json': { schema: z.object({}) } } } },
    responses: { 200: json(PanelTimeline, 'The timeline after the action'), 404: json(ErrorSchema, 'No such panel'), 409: json(ErrorSchema, 'No next work') },
  })

  const timelineByNameBack = createRoute({
    method: 'post',
    path: '/{name}/timeline/back',
    summary: 'Go back to the previous work, on the panel called this name',
    description: 'The same action as /api/panels/{id}/timeline/back, addressed by the panel’s name.',
    tags: timelineTags,
    request: { params: PanelByName, body: { required: true, content: { 'application/json': { schema: z.object({}) } } } },
    responses: { 200: json(PanelTimeline, 'The timeline after the action'), 404: json(ErrorSchema, 'No such panel'), 409: json(ErrorSchema, 'No previous work') },
  })

  routes.openapi(lookup, (c) => {
    const panel = ctx.panels.getByName(c.req.valid('param').name)
    if (!panel) return c.json({ error: 'No such panel', issues: [] }, 404)
    return c.json(panelWithStatus(ctx.status, panel), 200)
  })
  routes.openapi(timelineByNameGet, (c) => c.json(ctx.timeline.get(c.var.panel, c.req.valid('query')), 200))
  routes.openapi(timelineByNameShow, (c) => {
    const { workId, pictureId } = c.req.valid('json')
    return c.json(ctx.timeline.show(c.var.panel, workId ?? pictureId!), 200)
  })
  routes.openapi(timelineByNameSkip, (c) => c.json(ctx.timeline.skip(c.var.panel), 200))
  routes.openapi(timelineByNameBack, (c) => c.json(ctx.timeline.back(c.var.panel), 200))

  /** A stored picture's preview, for the panel called this name (the same route as /api/panels/{id}/preview/{fileId}). */
  const previewByName = createRoute({
    method: 'get',
    path: '/{name}/preview/{fileId}',
    summary: 'Preview a stored picture, by the panel’s name',
    description: `The same preview as /api/panels/{id}/preview/{fileId}, for the panel called this name (ignoring case; an older name included). ${previewDescription}`,
    tags: previewTags,
    request: {
      params: z.object({ name: z.string().min(1), fileId: z.string().min(1) }),
      query: PreviewOptions,
    },
    responses: { 200: JPEG, 404: json(ErrorSchema, 'No such panel or picture'), 422: json(ErrorSchema, 'Invalid input') },
  })
  routes.openapi(previewByName, async (c) => {
    const options = previewOptions(c.req.valid('query'))
    if ('issues' in options) return c.json({ error: 'Invalid input', issues: options.issues }, 422)
    const preview = await renderPreview(ctx, c.var.panel, c.req.valid('param').fileId, options)
    if (!preview) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(preview), 200, PREVIEW_HEADERS)
  })
  return routes
}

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
  summary: 'Initialize the panel',
  description: "Point its launcher at the app and start it; installs the app first when the panel's version differs.",
  tags,
  request: { params: Id },
  responses: { 200: json(AppStatus, 'Installed and started'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const wakePanel = createRoute({
  method: 'post',
  path: '/{id}/wake',
  summary: 'Wake the panel',
  description: 'Send Wake-on-LAN magic packets until its app asks. Needs its MAC (read at install) and network standby on.',
  tags,
  request: { params: Id },
  responses: { 200: json(PanelWithStatus, 'Magic packets going out'), ...errors },
})

const setRotation = createRoute({
  method: 'put',
  path: '/{id}/rotation',
  summary: "Turn the screen",
  description: 'Over MDC: landscape (0, 180) or portrait (90, 270). The panel draws its picture again.',
  tags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: RotationInput } } } },
  responses: { 200: json(PanelWithStatus, 'Set, read back and stored'), 502: json(ErrorSchema, 'The panel did not answer over MDC'), ...errors },
})

const setScheduler = createRoute({
  method: 'put',
  path: '/{id}/scheduler',
  summary: 'Set the scheduler',
  description:
    'How the panel sleeps and what wakes it: entries with a cron expression each, with the new pictures they show. ' +
    'JSON when no entry gets a new picture. Otherwise multipart: the scheduler as JSON in the field `scheduler`, and the new ' +
    'pictures (PNG or JPEG) as `pictures` files; an image or now entry shows one of them with `upload`, its index. The ' +
    'entries replace all there were (with new ids). Everything is checked before anything is stored.',
  tags: schedulerTags,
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
  tags: schedulerTags,
  request: { params: Id, body: withPictures(EntryInput, 'entry', 'The entry (EntryInput)') },
  responses: { 201: json(SchedulerEntry, 'Added; the panel follows it from its next question'), ...errors },
})

const updateEntry = createRoute({
  method: 'put',
  path: '/{id}/scheduler/entries/{entryId}',
  summary: 'Change one scheduler entry, in its place',
  description: entryDescription,
  tags: schedulerTags,
  request: { params: EntryId, body: withPictures(EntryInput, 'entry', 'The entry (EntryInput)') },
  responses: { 200: json(SchedulerEntry, 'Changed; the panel follows it from its next question'), ...errors },
})

const removeEntry = createRoute({
  method: 'delete',
  path: '/{id}/scheduler/entries/{entryId}',
  summary: 'Remove one scheduler entry',
  tags: schedulerTags,
  request: { params: EntryId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const stepPlaylist = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/step',
  summary: 'Move the panel in a playlist forward or back',
  description:
    'The panel shows the picture of the playlist after (by 1) or before (by -1) the one it shows of it now, wrapping around: it ' +
    'gets it at its next question, and goes on from there. Other panels showing the playlist stay where they are.',
  tags: playlistTags,
  request: { params: PlaylistId, body: { required: true, content: { 'application/json': { schema: PlaylistStep } } } },
  responses: { 200: json(PlaylistPosition, 'Moved: where the panel is now'), ...errors },
})

const skipPicture = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/skip',
  summary: 'Skip one picture of a playlist once',
  description:
    'The picture is left out the next time the panel comes to it, and the ones after it come earlier; the time after, it is back. `skip: false` ' +
    'takes that back. What the panel shows now stays, and other panels showing the playlist are not affected.',
  tags: playlistTags,
  request: { params: PlaylistId, body: { required: true, content: { 'application/json': { schema: PlaylistSkip } } } },
  responses: { 200: json(PlaylistPosition, 'Set: where the panel is now'), ...errors },
})

const orderPlaylist = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/order',
  summary: 'Show a playlist in random order, or in its own',
  description:
    'The panel gets a random order of its own (a new one each time), which it keeps, also when the playlist changes. It stays at the picture ' +
    'it shows and goes on from there. Other panels showing the playlist are not affected.',
  tags: playlistTags,
  request: { params: PlaylistId, body: { required: true, content: { 'application/json': { schema: PlaylistOrder } } } },
  responses: { 200: json(PlaylistPosition, 'Set: where the panel is now'), ...errors },
})

const events = createRoute({
  method: 'get',
  path: '/{id}/events',
  summary: "The app's latest reports",
  tags,
  request: { params: Id, query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }) },
  responses: { 200: json(z.array(LogEntrySchema), 'Reports, newest first'), ...errors },
})

const timelineTags = ['timeline']

/** The timeline query: how many upcoming works and recent entries to return. */
const timelineQuery = z.object({
  upcoming: z.coerce.number().int().min(0).max(50).default(20).openapi({ description: 'How many upcoming works to list' }),
  recent: z.coerce.number().int().min(0).max(200).default(10).openapi({ description: 'How many recent entries to list' }),
})

const timelineGet = createRoute({
  method: 'get',
  path: '/{id}/timeline',
  summary: 'The panel’s timeline: current, upcoming and recent',
  description:
    'The work the panel shows (from the scheduler it follows; a change made through this API is what the panel’s next question serves), the works after it in the order they come ' +
    '(the scheduler and its playlists, within a week), and the recent display history ' +
    '(the app’s shown/displayed reports and this API’s actions), newest first. A work carries its picture and its title only: the server keeps no author or year. ' +
    'It reads only — it does not change what the panel shows.',
  tags: timelineTags,
  request: { params: Id, query: timelineQuery },
  responses: { 200: json(PanelTimeline, 'The timeline'), ...errors },
})

const showWork = createRoute({
  method: 'post',
  path: '/{id}/timeline/show',
  summary: 'Show a work now',
  description:
    'Make one of the panel’s works display at once: it becomes the scheduler’s now entry, so /panel/next serves it from the panel’s next question, and the action is kept in the panel’s history. ' +
    'The work is one of the timeline’s works (workId, or the pictureId the work objects use). Returns the timeline after the action.',
  tags: timelineTags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: ShowWork } } } },
  responses: { 200: json(PanelTimeline, 'The timeline after the action'), ...errors },
})

const skipNext = createRoute({
  method: 'post',
  path: '/{id}/timeline/skip',
  summary: 'Skip to the next work',
  description:
    'Advance to the next work in the timeline and show it at once (as show-now does); 409 when there is no next work. Returns the timeline after the action.',
  tags: timelineTags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: z.object({}) } } } },
  responses: { 200: json(PanelTimeline, 'The timeline after the action'), 409: json(ErrorSchema, 'No next work'), ...errors },
})

const goBack = createRoute({
  method: 'post',
  path: '/{id}/timeline/back',
  summary: 'Go back to the previous work',
  description:
    'Show the work the panel showed before the current one (the previous entry of the history); 409 when there is none. Returns the timeline after the action.',
  tags: timelineTags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: z.object({}) } } } },
  responses: { 200: json(PanelTimeline, 'The timeline after the action'), 409: json(ErrorSchema, 'No previous work'), ...errors },
})

const notFound = { error: 'No such panel', issues: [] }

const FileId = Id.extend({ fileId: z.string().openapi({ param: { name: 'fileId', in: 'path' }, example: '3f2a9c0d1e4b5a6c' }) })
const previewDescription =
  "Laid out as on the panel's screen (its size from the panel's rotation), scaled to `w`. With target view (the default) as the web UI " +
  "shows it: the picture's own colours, not graded for the panel's inks, and without the room's lift; with target panel as the panel gets it."

const previewStored = createRoute({
  method: 'get',
  path: '/{id}/preview/{fileId}',
  summary: 'Preview a stored picture',
  description: `A preview of one of the panel's pictures, or a default one, with render options. ${previewDescription}`,
  tags: previewTags,
  request: { params: FileId, query: PreviewOptions },
  responses: { 200: JPEG, 404: json(ErrorSchema, 'No such panel or picture'), 422: json(ErrorSchema, 'Invalid input') },
})

const previewNew = createRoute({
  method: 'post',
  path: '/{id}/preview',
  summary: 'Preview a new picture',
  description: `A preview of a new picture, kept nowhere, with render options. ${previewDescription} The picture (PNG or JPEG) comes as the form field \`file\`, the options as the other fields.`,
  tags: previewTags,
  request: {
    params: Id,
    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: PreviewOptions.extend({ file: z.instanceof(File).openapi({ type: 'string', format: 'binary', description: 'The picture, PNG or JPEG' }) }),
        },
      },
    },
  },
  responses: { 200: JPEG, ...errors },
})

type PanelEnv = { Variables: { panel: Panel } }

export function panelsRoutes(ctx: Context) {
  const withStatus = (panel: Panel) => panelWithStatus(ctx.status, panel)
  /** The panel as it is now (after a change), with its status. */
  const fresh = (id: string) => withStatus(ctx.panels.get(id)!)

  const routes = createRouter<PanelEnv>()

  // Every route below /{id} is about one panel: looked up once here (by id or by
  // name), 404 when there is none.
  const lookUp: MiddlewareHandler<PanelEnv> = async (c, next) => {
    const panel = ctx.panels.resolve(c.req.param('id') ?? '')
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
    .openapi(wakePanel, async (c) => {
      await ctx.wol.wakeNow(c.var.panel)
      ctx.activity.wake(c.var.panel.id, 'a wake from the web UI')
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
      ctx.schedulers.replace(panel.id, input.data, body.pictures)
      return c.json(fresh(panel.id), 200)
    })
    .openapi(addEntry, async (c) => {
      const panel = c.var.panel
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = EntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.schedulers.add(panel.id, input.data, body.pictures)
      return c.json(entry, 201)
    })
    .openapi(updateEntry, async (c) => {
      const panel = c.var.panel
      const { entryId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = EntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.schedulers.update(panel.id, entryId, input.data, body.pictures)
      return c.json(entry, 200)
    })
    .openapi(removeEntry, (c) => {
      ctx.schedulers.remove(c.var.panel.id, c.req.valid('param').entryId)
      return c.body(null, 204)
    })
    .openapi(stepPlaylist, (c) => {
      const { playlistId } = c.req.valid('param')
      const { id } = c.var.panel
      ctx.playlists.step(id, playlistId, c.req.valid('json').by)
      return c.json(ctx.status.playlist(id, playlistId), 200)
    })
    .openapi(skipPicture, (c) => {
      const { playlistId } = c.req.valid('param')
      const { id } = c.var.panel
      const { entry, skip } = c.req.valid('json')
      ctx.playlists.skip(id, playlistId, entry, skip)
      return c.json(ctx.status.playlist(id, playlistId), 200)
    })
    .openapi(orderPlaylist, (c) => {
      const { playlistId } = c.req.valid('param')
      const { id } = c.var.panel
      ctx.playlists.setRandom(id, playlistId, c.req.valid('json').random)
      return c.json(ctx.status.playlist(id, playlistId), 200)
    })
    .openapi(events, (c) => c.json(ctx.panelLog.latest(c.var.panel.id, c.req.valid('query').limit), 200))
    .openapi(timelineGet, (c) => c.json(ctx.timeline.get(c.var.panel, c.req.valid('query')), 200))
    .openapi(showWork, (c) => {
      const { workId, pictureId } = c.req.valid('json')
      return c.json(ctx.timeline.show(c.var.panel, workId ?? pictureId!), 200)
    })
    .openapi(skipNext, (c) => c.json(ctx.timeline.skip(c.var.panel), 200))
    .openapi(goBack, (c) => c.json(ctx.timeline.back(c.var.panel), 200))
    .openapi(previewStored, async (c) => {
      const options = previewOptions(c.req.valid('query'))
      if ('issues' in options) return c.json({ error: 'Invalid input', issues: options.issues }, 422)
      const preview = await renderPreview(ctx, c.var.panel, c.req.valid('param').fileId, options)
      if (!preview) return c.json({ error: 'No such picture', issues: [] }, 404)
      return c.body(new Uint8Array(preview), 200, PREVIEW_HEADERS)
    })
    .openapi(previewNew, async (c) => {
      const { file, ...fields } = c.req.valid('form')
      const options = previewOptions(fields)
      if ('issues' in options) return c.json({ error: 'Invalid input', issues: options.issues }, 422)
      const preview = await renderPreview(ctx, c.var.panel, new Uint8Array(await file.arrayBuffer()), options)
      return c.body(new Uint8Array(preview!), 200, PREVIEW_HEADERS)
    })

  // A picture of the panel's (or a default one) by its file name, as uploaded: for the web UI, not in the API docs.
  routes.get('/:id/images/:name', (c) => {
    const picture = ctx.pictures.file(c.var.panel.id, c.req.param('name'))
    if (!picture) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(picture.data), 200, { 'Content-Type': picture.mime, 'Cache-Control': 'no-cache' })
  })

  // A picture of the panel's (or a default one) by its file id, as uploaded: for the web UI's crop by hand, not in the API docs.
  routes.get('/:id/originals/:fileId', (c) => {
    const picture = ctx.pictures.original(c.var.panel.id, c.req.param('fileId'))
    if (!picture) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(picture.data), 200, { 'Content-Type': picture.mime, 'Cache-Control': 'no-cache' })
  })

  return routes
}
