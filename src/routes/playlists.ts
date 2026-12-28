import type { Context as HonoContext } from 'hono'
import { createRoute, z } from '@hono/zod-openapi'
import type { Context } from '../lib/context.js'
import { playlistEntryView, playlistView, playlistViews } from '../lib/api-views.js'
import {
  PlaylistCreateSchema as PlaylistCreate,
  PlaylistEntryInputSchema as PlaylistEntryInput,
  PlaylistEntrySchema as PlaylistEntry,
  PlaylistInputSchema as PlaylistInput,
  PlaylistSchema as Playlist,
} from '../lib/api-schemas.js'
import { ORIENTATIONS } from '../lib/panel-app/playlist/model.js'
import { SCREEN, type ScreenSize } from '../lib/panel-app/pictures/render-specs.js'
import { createRouter, ErrorSchema } from '../lib/router.js'
import { json, oneUpload, readBody, withPictures } from './body.js'
import { JPEG, NEW_PREVIEW_HEADERS, matchesIfNoneMatch, previewHeaders, previewOptions, PreviewOptions, type PreviewRequest } from './preview.js'

/* The playlists, shared by all panels. Where a panel is in them is in its status, and moved below /api/panels/{id}/playlists. */

const PlaylistId = z.object({ playlistId: z.coerce.number().int().min(1).openapi({ param: { name: 'playlistId', in: 'path' }, example: 3 }) })
const EntryId = PlaylistId.extend({ entryId: z.coerce.number().int().min(1).openapi({ param: { name: 'entryId', in: 'path' }, example: 12 }) })
const FileId = z.object({ fileId: z.string().openapi({ param: { name: 'fileId', in: 'path' }, example: '3f2a9c0d1e4b5a6c' }) })

const errors = {
  400: json(ErrorSchema, 'Not possible'),
  404: json(ErrorSchema, 'No such playlist or entry'),
  422: json(ErrorSchema, 'Invalid input'),
}

const tags = ['playlist']

const about =
  'The playlists are shared by all panels: a playlist scheduler entry of a panel picks one, and the panel takes its next picture each time that ' +
  'entry comes around (its cron) — not on waking alone — and shows it until the next picture entry comes. Each panel goes through a playlist on its ' +
  "own (playlists in the panel's status). Each entry is a stored picture (image) or one downloaded from a URL (url), with its own render options."

const list = createRoute({
  method: 'get',
  path: '/',
  summary: 'The playlists',
  description: about,
  tags,
  responses: { 200: json(z.object({ playlists: z.array(Playlist) }).openapi('Playlists'), 'The playlists, oldest first') },
})

const create = createRoute({
  method: 'post',
  path: '/',
  summary: 'Add an empty playlist',
  description: `${about} Its name is unique; add its entries right after.`,
  tags,
  request: { body: { required: true, content: { 'application/json': { schema: PlaylistCreate } } } },
  responses: { 201: json(Playlist, 'Added, empty'), ...errors },
})

const save = createRoute({
  method: 'put',
  path: '/{playlistId}',
  summary: 'Set a playlist',
  description:
    `${about} JSON when no entry gets a new picture. Otherwise multipart: the playlist (its name and entries) as JSON in the field \`playlist\`, ` +
    'and the new pictures (PNG or JPEG) as `pictures` files; an image entry shows one of them with `upload`, its index. The entries replace all ' +
    'there were. Send the `id` of each entry that stays: every panel then stays at the picture it shows, or goes on with the next one left when ' +
    'its picture is gone. Without ids all entries are new, and every panel starts over. Everything is checked before anything is stored.',
  tags,
  request: { params: PlaylistId, body: withPictures(PlaylistInput, 'playlist', 'The playlist (PlaylistInput)') },
  responses: { 200: json(Playlist, 'Saved; the panels take it at their next question'), ...errors },
})

const shuffle = createRoute({
  method: 'post',
  path: '/{playlistId}/shuffle',
  summary: 'Randomize a playlist',
  description: 'The entries get a new, random order — the server picks it, keeping every entry and its id. Every panel stays at the picture it shows, and goes on from there.',
  tags,
  request: { params: PlaylistId },
  responses: { 200: json(Playlist, 'Randomized'), ...errors },
})

const remove = createRoute({
  method: 'delete',
  path: '/{playlistId}',
  summary: 'Remove a playlist',
  description: 'The playlist and its entries go; the scheduler entries that showed it, of any panel, pick none and show nothing until they pick another.',
  tags,
  request: { params: PlaylistId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const entryDescription =
  'JSON, or multipart with the entry as JSON in the field `entry` and its new picture (PNG or JPEG) as a `pictures` file ' +
  '(the entry shows it with `upload: 0`, or without `image` and `upload`). An image entry needs a stored or new picture, a url ' +
  'entry its URL.'

const addEntry = createRoute({
  method: 'post',
  path: '/{playlistId}/entries',
  summary: 'Add one playlist entry, at the end',
  description: entryDescription,
  tags,
  request: { params: PlaylistId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 201: json(PlaylistEntry, 'Added'), ...errors },
})

const updateEntry = createRoute({
  method: 'put',
  path: '/{playlistId}/entries/{entryId}',
  summary: 'Change one playlist entry, in its place',
  description: entryDescription,
  tags,
  request: { params: EntryId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 200: json(PlaylistEntry, 'Changed'), ...errors },
})

const removeEntry = createRoute({
  method: 'delete',
  path: '/{playlistId}/entries/{entryId}',
  summary: 'Remove one playlist entry',
  tags,
  request: { params: EntryId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const Orientation = PreviewOptions.extend({
  orientation: z.enum(ORIENTATIONS).default('landscape').openapi({ description: 'The screen it is laid out for', example: 'landscape' }),
})
const previewDescription = "For no panel in particular: without any panel's own options."

const previewStored = createRoute({
  method: 'get',
  path: '/preview/{fileId}',
  summary: "Preview a playlist's picture",
  description: `A preview of one of the playlists' pictures, with render options. ${previewDescription}`,
  tags: ['preview'],
  request: { params: FileId, query: Orientation },
  responses: { 200: JPEG, 404: json(ErrorSchema, 'No such picture'), 422: json(ErrorSchema, 'Invalid input') },
})

const previewNew = createRoute({
  method: 'post',
  path: '/preview',
  summary: 'Preview a new picture for a playlist',
  description: `A preview of a new picture, kept nowhere, with render options. ${previewDescription} The picture (PNG or JPEG) comes as the form field \`file\`, the options as the other fields.`,
  tags: ['preview'],
  request: {
    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: Orientation.extend({ file: z.instanceof(File).openapi({ type: 'string', format: 'binary', description: 'The picture, PNG or JPEG' }) }),
        },
      },
    },
  },
  responses: { 200: JPEG, 400: errors[400], 422: errors[422] },
})

export function playlistsRoutes(ctx: Context) {
  const previewOf = (picture: string | Uint8Array, orientation: keyof typeof SCREEN, { options, w, target }: PreviewRequest) =>
    ctx.renders.preview(null, SCREEN[orientation], picture, [options], w, target)
  /** A playlist picture's preview, cacheable like a panel's: a 304 before any work when the client has these bytes, else the preview (404 when there is none). */
  const storedPreview = async (c: HonoContext, picture: string, request: PreviewRequest, size: ScreenSize) => {
    const layers = [request.options]
    const etag = ctx.renders.previewEtag(null, size, picture, layers, request.w, request.target, request.v)
    const headers = previewHeaders(etag, request.v)
    if (matchesIfNoneMatch(c.req.header('If-None-Match'), etag)) return c.body(null, 304, headers)
    const preview = await ctx.renders.preview(null, size, picture, layers, request.w, request.target)
    if (!preview) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(preview), 200, headers)
  }

  const routes = createRouter()

  routes
    .openapi(list, (c) => c.json({ playlists: playlistViews(ctx) }, 200))
    .openapi(create, (c) => {
      const { name, orientation } = c.req.valid('json')
      return c.json(playlistView(ctx, ctx.playlists.create(name, orientation)), 201)
    })
    .openapi(save, async (c) => {
      const body = await readBody(c, 'playlist')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistInput.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      return c.json(playlistView(ctx, ctx.playlists.replace(c.req.valid('param').playlistId, input.data, body.pictures)), 200)
    })
    .openapi(shuffle, (c) => c.json(playlistView(ctx, ctx.playlists.shuffle(c.req.valid('param').playlistId)), 200))
    .openapi(remove, (c) => {
      ctx.playlists.remove(c.req.valid('param').playlistId)
      return c.body(null, 204)
    })
    .openapi(addEntry, async (c) => {
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      return c.json(playlistEntryView(ctx, ctx.playlists.addEntry(c.req.valid('param').playlistId, input.data, body.pictures)), 201)
    })
    .openapi(updateEntry, async (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      return c.json(playlistEntryView(ctx, ctx.playlists.changeEntry(playlistId, entryId, input.data, body.pictures)), 200)
    })
    .openapi(removeEntry, (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      ctx.playlists.removeEntry(playlistId, entryId)
      return c.body(null, 204)
    })
    .openapi(previewStored, async (c) => {
      const { orientation, ...fields } = c.req.valid('query')
      const request = previewOptions(fields)
      if ('issues' in request) return c.json({ error: 'Invalid input', issues: request.issues }, 422)
      return storedPreview(c, c.req.valid('param').fileId, request, SCREEN[orientation])
    })
    .openapi(previewNew, async (c) => {
      const { file, orientation, ...fields } = c.req.valid('form')
      const request = previewOptions(fields)
      if ('issues' in request) return c.json({ error: 'Invalid input', issues: request.issues }, 422)
      const preview = await previewOf(new Uint8Array(await file.arrayBuffer()), orientation, request)
      return c.body(new Uint8Array(preview!), 200, NEW_PREVIEW_HEADERS)
    })

  // A playlist's picture by its file id, as uploaded: for the web UI's crop by hand, not in the API docs.
  routes.get('/originals/:fileId', (c) => {
    const picture = ctx.pictures.original(null, c.req.param('fileId'))
    if (!picture) return c.json({ error: 'No such picture', issues: [] }, 404)
    return c.body(new Uint8Array(picture.data), 200, { 'Content-Type': picture.mime, 'Cache-Control': 'no-cache' })
  })

  return routes
}
