import { createRoute, z } from '@hono/zod-openapi'
import type { Context } from '../lib/context.js'
import { playlistView, playlistViews, type PlaylistSources } from '../lib/api-views.js'
import {
  PlaylistCreateSchema as PlaylistCreate,
  PlaylistEntryInputSchema as PlaylistEntryInput,
  PlaylistEntrySchema as PlaylistEntry,
  PlaylistInputSchema as PlaylistInput,
  PlaylistSchema as Playlist,
  PlaylistStepSchema as PlaylistStep,
} from '../lib/api-schemas.js'
import { createRouter, ErrorSchema } from '../lib/router.js'
import { NoSuchPanel } from '../lib/panel-app/errors.js'

/**
 * The playlists, global: `/api/playlists` (create/rename/delete + entries
 * CRUD), no panel in the path. A playlist's rotation is per panel, so the
 * views that show one take a panel: `?panelId=` for the list/save (that
 * panel's cursor, its next pictures) and a `panelId` in the step's body (the
 * panel whose place moves). Without a panel the view is the playlist itself:
 * its entries, no cursor (the first), no url pictures.
 */

const PlaylistId = z.object({ playlistId: z.coerce.number().int().min(1).openapi({ param: { name: 'playlistId', in: 'path' }, example: 3 }) })
const EntryId = PlaylistId.extend({ entryId: z.coerce.number().int().min(1).openapi({ param: { name: 'entryId', in: 'path' }, example: 12 }) })
const PanelQuery = z.object({ panelId: z.string().min(1).openapi({ description: 'The panel whose rotation the view shows (its cursor, its next pictures)' }), count: z.coerce.number().int().min(1).max(24).default(5).openapi({ description: 'How many of the next pictures to show' }) })
const StepBody = z.object({ panelId: z.string().min(1), by: z.union([z.literal(1), z.literal(-1)]) })

/** A multipart body: the playlist (or entry) as JSON in the field `playlist`/`entry`, and the new pictures as `pictures` files. */
const multipartPlaylist = z.object({
  playlist: z.string().openapi({ description: 'The playlist as JSON (PlaylistInput)' }),
  pictures: z.any().optional().openapi({ description: 'The new pictures (PNG or JPEG), one or many' }),
})
const multipartEntry = z.object({
  entry: z.string().openapi({ description: 'The entry as JSON (PlaylistEntryInput)' }),
  pictures: z.any().optional().openapi({ description: 'The new picture (PNG or JPEG)' }),
})
const withPictures = (schema: z.ZodTypeAny, field: string, description: string) => ({
  // Not "required": with it, every declared body validator runs, whatever the request's content type.
  content: {
    'application/json': { schema },
    'multipart/form-data': { schema: field === 'playlist' ? multipartPlaylist : multipartEntry },
  },
})

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })
const errors = {
  400: json(ErrorSchema, 'Not possible'),
  404: json(ErrorSchema, 'No such playlist or panel'),
  422: json(ErrorSchema, 'Invalid input'),
}
const tags = ['playlists']

const PlaylistsResponse = z.object({ playlists: z.array(Playlist) }).openapi('Playlists')

const listPlaylists = createRoute({
  method: 'get',
  path: '/',
  summary: 'All playlists, with one panel\'s rotation',
  description:
    'Every playlist (global), oldest first, each with its entries in order, the next few pictures and where its rotation is — for the panel in `panelId`. Without it, the playlist itself: its entries, the first picture next, no cursor.',
  tags,
  request: { query: PanelQuery.partial() },
  responses: { 200: json(PlaylistsResponse, 'The playlists') },
})

const createPlaylist = createRoute({
  method: 'post',
  path: '/',
  summary: 'Add an empty playlist',
  description: 'A new, empty playlist (its name unique globally, ignoring case); add its entries right after. Its rotation is per panel and starts at the first.',
  tags,
  request: { body: { required: true, content: { 'application/json': { schema: PlaylistCreate } } } },
  responses: { 201: json(Playlist, 'Added, empty'), ...errors },
})

const setPlaylist = createRoute({
  method: 'put',
  path: '/{playlistId}',
  summary: 'Set a playlist',
  description:
    'The playlist (its name and entries); the entries replace all there were (new ids) and every panel\'s rotation starts over at `active` (the first when left out). JSON when no entry gets a new picture; otherwise multipart: the playlist as JSON in the field `playlist`, and the new pictures (PNG or JPEG) as `pictures` files; an image entry shows one of them with `upload`, its index. Everything is checked before anything is stored.',
  tags,
  request: { params: PlaylistId, query: PanelQuery.partial(), body: withPictures(PlaylistInput, 'playlist', 'The playlist (PlaylistInput)') },
  responses: { 200: json(Playlist, 'Saved; every panel starts over at the active picture'), ...errors },
})

const shufflePlaylist = createRoute({
  method: 'post',
  path: '/{playlistId}/shuffle',
  summary: 'Randomize a playlist',
  description: 'The entries get a new, random order — the server picks it, keeping every entry and its id — and every panel\'s rotation starts over at the first.',
  tags,
  request: { params: PlaylistId, query: PanelQuery.partial() },
  responses: { 200: json(Playlist, 'Randomized; every panel starts over at its first picture'), ...errors },
})

const stepPlaylist = createRoute({
  method: 'post',
  path: '/{playlistId}/step',
  summary: 'Move one panel\'s playlist forward or back',
  description:
    'The given panel\'s playlist shows the picture after (by 1) or before (by -1) the one it shows now, wrapping around; that panel gets it at its next question, and its rotation goes on from there. Other panels keep their place.',
  tags,
  request: { params: PlaylistId, body: { required: true, content: { 'application/json': { schema: StepBody } } } },
  responses: { 200: json(Playlist, 'Moved; that panel takes it at its next question'), ...errors },
})

const removePlaylist = createRoute({
  method: 'delete',
  path: '/{playlistId}',
  summary: 'Remove a playlist',
  description: 'The playlist and its entries go; the scheduler entries that showed it pick none again (the oldest global), and its pictures go with it.',
  tags,
  request: { params: PlaylistId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

const playlistEntryDescription =
  'JSON, or multipart with the entry as JSON in the field `entry` and its new picture (PNG or JPEG) as a `pictures` file ' +
  '(the entry shows it with `upload: 0`, or without `image` and `upload`). An image entry needs a stored or new picture, a url entry its URL. The picture is stored with the playlist (playlists/<id>/).'

const addPlaylistEntry = createRoute({
  method: 'post',
  path: '/{playlistId}/entries',
  summary: 'Add one playlist entry, at the end',
  description: playlistEntryDescription,
  tags,
  request: { params: PlaylistId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 201: json(PlaylistEntry, 'Added'), ...errors },
})

const updatePlaylistEntry = createRoute({
  method: 'put',
  path: '/{playlistId}/entries/{entryId}',
  summary: 'Change one playlist entry, in its place',
  description: playlistEntryDescription,
  tags,
  request: { params: EntryId, body: withPictures(PlaylistEntryInput, 'entry', 'The entry (PlaylistEntryInput)') },
  responses: { 200: json(PlaylistEntry, 'Changed'), ...errors },
})

const removePlaylistEntry = createRoute({
  method: 'delete',
  path: '/{playlistId}/entries/{entryId}',
  summary: 'Remove one playlist entry',
  description: 'The entry goes; every panel\'s cursor moves back one when it was before the cursor (so the next picture stays the next one).',
  tags,
  request: { params: EntryId },
  responses: { 204: { description: 'Removed' }, ...errors },
})

type BodyContext = { req: { header: (name: string) => string | undefined; json: () => Promise<unknown>; formData: () => Promise<FormData> } }

/** The JSON of a request (as is, or from the multipart field `field`) and the pictures sent with it. */
async function readBody(c: BodyContext, field: string): Promise<{ raw: unknown; pictures: { data: Uint8Array; title?: string }[] } | { failed: { error: string; issues: unknown[] }; status: 400 | 422 }> {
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
  const pictures: { data: Uint8Array; title?: string }[] = []
  for (const file of form.getAll('pictures')) {
    if (!(file instanceof File)) return { failed: { error: 'send the pictures as files in the form field "pictures"', issues: [] }, status: 400 }
    pictures.push({ data: new Uint8Array(await file.arrayBuffer()), title: file.name })
  }
  return { raw, pictures }
}

/** One picture sent with an entry that names none: it is the entry's. */
function oneUpload(raw: unknown, pictures: { data: Uint8Array }[]): unknown {
  if (pictures.length !== 1 || !raw || typeof raw !== 'object') return raw
  const e = raw as { image?: unknown; upload?: unknown }
  return e.image || (e.upload !== undefined && e.upload !== null) ? raw : { ...e, upload: 0 }
}

/** A playlist view without a panel: its entries, the first picture next, no cursor. */
function summaryView(sources: PlaylistSources, list: { id: number; name: string }, entries: ReturnType<PlaylistSources['playlists']['entries']>, count: number) {
  return {
    id: list.id,
    name: list.name,
    entries,
    next: entries.slice(0, count).map((entry) => ({ entry, picture: entry.type === 'image' ? entry.image : null })),
    active: entries.length ? 0 : null,
    cursor: 0,
    lastTakenAt: null,
  }
}

export function playlistsRoutes(ctx: Context) {
  const sources: PlaylistSources = { playlists: ctx.playlists, playlistRotation: ctx.playlistRotation, downloads: ctx.downloads }
  const viewOf = (playlistId: number, panelId?: string, count = 5) => {
    const list = ctx.playlists.get(playlistId)
    if (!list) throw new Error(`no playlist ${playlistId}`)
    return panelId ? playlistView(sources, list, panelId, count) : summaryView(sources, list, ctx.playlists.entries(playlistId), count)
  }

  const routes = createRouter()

  routes
    .openapi(listPlaylists, (c) => {
      const query = c.req.valid('query')
      const lists = ctx.playlists.list()
      if (!query.panelId) {
        return c.json({ playlists: lists.map((l) => summaryView(sources, l, ctx.playlists.entries(l.id), query.count ?? 5)) }, 200)
      }
      if (!ctx.panels.get(query.panelId)) throw new NoSuchPanel(query.panelId)
      return c.json({ playlists: playlistViews(sources, query.panelId, query.count ?? 5) }, 200)
    })
    .openapi(createPlaylist, async (c) => {
      const body = await readBody(c, 'playlist')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistCreate.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const created = ctx.playlists.create(input.data.name)
      return c.json(summaryView(sources, created, ctx.playlists.entries(created.id), 5), 201)
    })
    .openapi(setPlaylist, async (c) => {
      const { playlistId } = c.req.valid('param')
      const body = await readBody(c, 'playlist')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistInput.safeParse(body.raw)
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const panelId = c.req.query('panelId')
      const saved = ctx.playlists.replace(playlistId, input.data, body.pictures)
      return c.json(viewOf(playlistId, panelId), 200)
    })
    .openapi(shufflePlaylist, (c) => {
      const { playlistId } = c.req.valid('param')
      const playlist = ctx.playlists.shuffle(playlistId)
      const panelId = c.req.query('panelId')
      return c.json(panelId ? viewOf(playlistId, panelId) : summaryView(sources, playlist, ctx.playlists.entries(playlistId), 5), 200)
    })
    .openapi(stepPlaylist, (c) => {
      const { playlistId } = c.req.valid('param')
      const { panelId, by } = c.req.valid('json')
      if (!ctx.panels.get(panelId)) throw new NoSuchPanel(panelId)
      ctx.playlists.step(panelId, playlistId, by)
      return c.json(viewOf(playlistId, panelId), 200)
    })
    .openapi(removePlaylist, (c) => {
      ctx.playlists.remove(c.req.valid('param').playlistId)
      return c.body(null, 204)
    })
    .openapi(addPlaylistEntry, async (c) => {
      const { playlistId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.playlists.addEntry(playlistId, input.data, body.pictures)
      return c.json(entry, 201)
    })
    .openapi(updatePlaylistEntry, async (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      const body = await readBody(c, 'entry')
      if ('failed' in body) return c.json(body.failed, body.status)
      const input = PlaylistEntryInput.safeParse(oneUpload(body.raw, body.pictures))
      if (!input.success) return c.json({ error: 'Invalid input', issues: input.error.issues }, 422)
      const entry = ctx.playlists.changeEntry(playlistId, entryId, input.data, body.pictures)
      return c.json(entry, 200)
    })
    .openapi(removePlaylistEntry, (c) => {
      const { playlistId, entryId } = c.req.valid('param')
      ctx.playlists.removeEntry(playlistId, entryId)
      return c.body(null, 204)
    })

  return routes
}