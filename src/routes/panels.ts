import { createRoute, z } from '@hono/zod-openapi'
import type { MiddlewareHandler } from 'hono'
import type { Context } from '../lib/context.js'
import { removePanelFiles } from '../lib/panel-app/paths.js'
import type { NewPicture } from '../lib/panel-app/pictures/library.js'
import { panelWithStatus, playlistView, playlistViews } from '../lib/api-views.js'
import type { Panel } from '../lib/panels/registry.js'
import type { Playlist as StoredPlaylist } from '../lib/panel-app/playlist/model.js'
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
  PlaylistCreateSchema as PlaylistCreate,
  PlaylistEntryInputSchema as PlaylistEntryInput,
  PlaylistEntrySchema as PlaylistEntry,
  PlaylistInputSchema as PlaylistInput,
  PlaylistSchema as Playlist,
  PlaylistStepSchema as PlaylistStep,
} from '../lib/api-schemas.js'
import { type RenderOptions, requestOptionsSchema, type Target } from '../lib/panel-app/render/index.js'
import { createRouter, ErrorSchema } from '../lib/router.js'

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
const PlaylistEntryId = PlaylistId.extend({ entryId: z.coerce.number().int().min(1).openapi({ param: { name: 'entryId', in: 'path' }, example: 12 }) })

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })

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
export function panelByNameRoutes(ctx: Context) {
  const routes = createRouter<{ Variables: { panel: Panel } }>()
  const lookup = createRoute({
    method: 'get',
    path: '/{name}',
    summary: 'Look a panel up by its name',
    description: 'The panel called this (ignoring case), or one of the older names it kept from a rename. 404 when no panel has it.',
    tags,
    request: { params: PanelByName },
    responses: { 200: json(PanelWithStatus, 'Panel'), 404: json(ErrorSchema, 'No such panel') },
  })
  routes.openapi(lookup, (c) => {
    const panel = ctx.panels.getByName(c.req.valid('param').name)
    if (!panel) return c.json({ error: 'No such panel', issues: [] }, 404)
    return c.json(panelWithStatus(ctx.status, panel), 200)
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

const playlistDescription =
  "A panel's playlists, each the panel rotates through: a playlist scheduler entry shows the playlist it picks (its id, the panel's first when it picks none), and takes the next picture when that entry comes around (its cron) — not on waking alone — " +
  'and shows it until the next picture entry comes. Each entry is a stored picture (image) or one downloaded from a URL (url), with its own render options.'

const PlaylistsView = z.object({ playlists: z.array(Playlist) }).openapi('Playlists')

const listPlaylists = createRoute({
  method: 'get',
  path: '/{id}/playlists',
  summary: "The panel's playlists",
  description: `${playlistDescription} Each playlist: its entries, in order (for editing), the next few pictures (starting at the cursor, wrapping), and where its rotation is.`,
  tags: playlistTags,
  request: { params: Id, query: z.object({ count: z.coerce.number().int().min(1).max(24).default(5).openapi({ description: 'How many of the next pictures to show' }) }) },
  responses: { 200: json(PlaylistsView, "The panel's playlists, with the next few pictures"), ...errors },
})

const createPlaylist = createRoute({
  method: 'post',
  path: '/{id}/playlists',
  summary: 'Add an empty playlist',
  description: `${playlistDescription} Its name is unique per panel; add its entries right after.`,
  tags: playlistTags,
  request: { params: Id, body: { required: true, content: { 'application/json': { schema: PlaylistCreate } } } },
  responses: { 201: json(Playlist, 'Added, empty'), ...errors },
})

const setPlaylist = createRoute({
  method: 'put',
  path: '/{id}/playlists/{playlistId}',
  summary: 'Set a playlist',
  description:
    `${playlistDescription} JSON when no entry gets a new picture. Otherwise multipart: the playlist (its name and entries) as JSON in the field \`playlist\`, ` +
    'and the new pictures (PNG or JPEG) as `pictures` files; an image entry shows one of them with `upload`, its index. The ' +
    'entries replace all there were (with new ids); the rotation starts over. Everything is checked before anything is stored.',
  tags: playlistTags,
  request: { params: PlaylistId, body: withPictures(PlaylistInput, 'playlist', 'The playlist (PlaylistInput)') },
  responses: { 200: json(Playlist, 'Saved; the panel takes it from its next fresh wake'), ...errors },
})

const shufflePlaylist = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/shuffle',
  summary: 'Randomize a playlist',
  description: `${playlistDescription} The entries get a new, random order — the server picks it, keeping every entry and its id — and the rotation starts over.`,
  tags: playlistTags,
  request: { params: PlaylistId },
  responses: { 200: json(Playlist, 'Randomized; the panel takes it from its next fresh wake'), ...errors },
})

const stepPlaylist = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/step',
  summary: 'Move a playlist forward or back',
  description:
    `${playlistDescription} The playlist shows the picture after (by 1) or before (by -1) the one it shows now, wrapping around; ` +
    'the panel gets it at its next question, and the rotation goes on from there.',
  tags: playlistTags,
  request: { params: PlaylistId, body: { required: true, content: { 'application/json': { schema: PlaylistStep } } } },
  responses: { 200: json(Playlist, 'Moved; the panel takes it at its next question'), ...errors },
})

const removePlaylist = createRoute({
  method: 'delete',
  path: '/{id}/playlists/{playlistId}',
  summary: 'Remove a playlist',
  description: "The playlist and its entries go; the scheduler entries that showed it pick the panel's first again.",
  tags: playlistTags,
  request: { params: PlaylistId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const playlistEntryDescription =
  'JSON, or multipart with the entry as JSON in the field `entry` and its new picture (PNG or JPEG) as a `pictures` file ' +
  '(the entry shows it with `upload: 0`, or without `image` and `upload`). An image entry needs a stored or new picture, a url ' +
  'entry its URL.'

const addPlaylistEntry = createRoute({
  method: 'post',
  path: '/{id}/playlists/{playlistId}/entries',
  summary: 'Add one playlist entry, at the end',
  description: playlistEntryDescription,
  tags: playlistTags,
  request: { params: PlaylistId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 201: json(PlaylistEntry, 'Added'), ...errors },
})

const updatePlaylistEntry = createRoute({
  method: 'put',
  path: '/{id}/playlists/{playlistId}/entries/{entryId}',
  summary: 'Change one playlist entry, in its place',
  description: playlistEntryDescription,
  tags: playlistTags,
  request: { params: PlaylistEntryId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 200: json(PlaylistEntry, 'Changed'), ...errors },
})

const removePlaylistEntry = createRoute({
  method: 'delete',
  path: '/{id}/playlists/{playlistId}/entries/{entryId}',
  summary: 'Remove one playlist entry',
  tags: playlistTags,
  request: { params: PlaylistEntryId },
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

/** How a preview is made (query parameters, or form fields next to the file): render options over the panel's, and the width. */
const PreviewOptions = z.object({
  options: z.string().optional().openapi({
    description: "Render options as JSON (RenderOptions), over the panel's own: how the picture is shown, as an entry's options say",
    example: '{"layout":{"type":"mat","mat":{"colour":"cream","margin":20}}}',
  }),
  w: z.coerce.number().int().min(16).max(1280).default(480).openapi({ description: "The preview's width in pixels", example: 480 }),
  target: z.enum(['view', 'panel']).default('view').openapi({
    description: "view: as the web UI shows it, in the picture's own colours; panel: as the panel gets it (graded for its inks, the room's lift), for checking",
    example: 'view',
  }),
})
const FileId = Id.extend({ fileId: z.string().openapi({ param: { name: 'fileId', in: 'path' }, example: '3f2a9c0d1e4b5a6c' }) })
const JPEG = { description: 'The preview, as a JPEG', content: { 'image/jpeg': { schema: z.string().openapi({ type: 'string', format: 'binary' }) } } }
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
  const withStatus = (panel: Panel) => panelWithStatus(ctx.status, panel)
  /** A picture laid out as on the panel's screen (its size from its rotation), `width` pixels wide. */
  const previewOf = (panel: Panel, picture: string | Uint8Array, { options, w, target }: PreviewRequest) =>
    ctx.renders.preview(panel.id, ctx.screen.size(panel, ctx.states.get(panel.id)), picture, [panel.options, options], w, target)
  /** The panel as it is now (after a change), with its status. */
  const fresh = (id: string) => withStatus(ctx.panels.get(id)!)
  /** One of a panel's playlists as the API shows it: its entries, the next few pictures, and where its rotation is. */
  const viewOf = (list: StoredPlaylist, count?: number) => playlistView(ctx, list, count)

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
    .openapi(listPlaylists, (c) => c.json({ playlists: playlistViews(ctx, c.var.panel.id, c.req.valid('query').count) }, 200))
    .openapi(createPlaylist, async (c) => {
      const panel = c.var.panel
      const body = await readBody(c, 'playlist')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistCreate.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      return c.json(viewOf(ctx.playlists.create(panel.id, input.data.name)), 201)
    })
    .openapi(setPlaylist, async (c) => {
      const panel = c.var.panel
      const { playlistId } = c.req.valid('param')
      const body = await readBody(c, 'playlist')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistInput.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      return c.json(viewOf(ctx.playlists.replace(panel.id, playlistId, input.data, body.pictures)), 200)
    })
    .openapi(shufflePlaylist, (c) => c.json(viewOf(ctx.playlists.shuffle(c.var.panel.id, c.req.valid('param').playlistId)), 200))
    .openapi(stepPlaylist, (c) => c.json(viewOf(ctx.playlists.step(c.var.panel.id, c.req.valid('param').playlistId, c.req.valid('json').by)), 200))
    .openapi(removePlaylist, (c) => {
      ctx.playlists.remove(c.var.panel.id, c.req.valid('param').playlistId)
      return c.body(null, 204)
    })
    .openapi(addPlaylistEntry, async (c) => {
      const { playlistId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.playlists.addEntry(c.var.panel.id, playlistId, input.data, body.pictures)
      return c.json(entry, 201)
    })
    .openapi(updatePlaylistEntry, async (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.playlists.changeEntry(c.var.panel.id, playlistId, entryId, input.data, body.pictures)
      return c.json(entry, 200)
    })
    .openapi(removePlaylistEntry, (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      ctx.playlists.removeEntry(c.var.panel.id, playlistId, entryId)
      return c.body(null, 204)
    })
    .openapi(events, (c) => c.json(ctx.panelLog.latest(c.var.panel.id, c.req.valid('query').limit), 200))
    .openapi(previewStored, async (c) => {
      const options = previewOptions(c.req.valid('query'))
      if ('issues' in options) return c.json({ error: 'Invalid input', issues: options.issues }, 422)
      const preview = await previewOf(c.var.panel, c.req.valid('param').fileId, options)
      if (!preview) return c.json({ error: 'No such picture', issues: [] }, 404)
      return c.body(new Uint8Array(preview), 200, PREVIEW_HEADERS)
    })
    .openapi(previewNew, async (c) => {
      const { file, ...fields } = c.req.valid('form')
      const options = previewOptions(fields)
      if ('issues' in options) return c.json({ error: 'Invalid input', issues: options.issues }, 422)
      const preview = await previewOf(c.var.panel, new Uint8Array(await file.arrayBuffer()), options)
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

const PREVIEW_HEADERS = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' }

/** A preview's options: their JSON, checked (any option may be given). */
type PreviewRequest = { options: RenderOptions; w: number; target: Target }

function previewOptions(fields: { options?: string | undefined; w: number; target: Target }): PreviewRequest | { issues: unknown[] } {
  let raw: unknown
  try {
    raw = JSON.parse(fields.options ?? '{}')
  } catch {
    return { issues: [{ path: ['options'], message: 'not JSON' }] }
  }
  const checked = requestOptionsSchema.safeParse(raw)
  if (!checked.success) return { issues: checked.error.issues.map((i) => ({ ...i, path: ['options', ...i.path] })) }
  return { options: checked.data, w: fields.w, target: fields.target }
}
