// Small typed client for the server's JSON API. The shapes are the server's own
// (src/lib/api-schemas.ts, derived from the database schema); this import is
// type-only, so no server code reaches the browser bundle.
import type {
  ActivityStep,
  AppState,
  AppStatus,
  CertificatesView as Certificates,
  EntryInput,
  ImageInfo,
  LogEntry,
  PanelActivity,
  PanelView as Panel,
  PanelInput,
  PanelWithStatus,
  PanelTimeline,
  RenderOptionInfo,
  SchedulerInput,
  SchedulerView,
  PlaylistEntryView,
  PlaylistInput,
  PlaylistPosition,
  PlaylistView,
  Settings,
  ShowWork,
  Showing,
  TimelineEntry,
  TimelineWork,
  UrlPicture,
} from '../../src/lib/api-schemas'
// Plain constants and functions, no Node: shared with the server as they are.
import { COLOUR_LABELS, MARGIN_MM } from '../../src/lib/panel-app/render/mat-board'
export { LIFT_GONE, liftForLux } from '../../src/lib/panel-app/render/room-light'

export type Rotation = NonNullable<Panel['rotation']>
/** What the EM32DX can be set to: landscape and portrait (270°); it refuses 90° and 180°. */
export const SETTABLE_ROTATIONS = [0, 270] as const
export type SettableRotation = (typeof SETTABLE_ROTATIONS)[number]

export type SchedulerEntry = SchedulerView['entries'][number]
/** Render options (src/lib/panel-app/render/), as overrides of the defaults: an entry's, the panel's, a preview's. */
export type RenderOptions = SchedulerEntry['options']
/** Who a preview is for: the web (the picture's own colours) or the panel (as it gets it: "show raw"). */
export type PreviewTarget = 'view' | 'panel'
export type {
  ActivityStep,
  AppState,
  AppStatus,
  Certificates,
  EntryInput,
  ImageInfo,
  LogEntry,
  Panel,
  PanelInput,
  PanelWithStatus,
  PanelTimeline,
  PanelActivity,
  RenderOptionInfo,
  SchedulerInput,
  SchedulerView,
  PlaylistEntryView as PlaylistEntry,
  PlaylistInput,
  PlaylistPosition,
  PlaylistView as Playlist,
  Settings,
  ShowWork,
  Showing,
  TimelineEntry,
  TimelineWork,
  UrlPicture,
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method }
  if (body instanceof FormData) init.body = body
  else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  const res = await fetch(path, init)
  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => ({}))) as { error?: string; issues?: { path?: unknown[]; message?: string }[] }
  if (!res.ok) {
    const issues = (data.issues ?? []).map((i) => `${(i.path ?? []).join('.')}: ${i.message}`).join('; ')
    throw new ApiError(res.status, [data.error ?? `HTTP ${res.status}`, issues].filter(Boolean).join(' — '))
  }
  return data as T
}

export const api = {
  panels: () => request<PanelWithStatus[]>('GET', '/api/panels'),
  panel: (id: string) => request<PanelWithStatus>('GET', `/api/panels/${id}`),
  addPanel: (input: PanelInput) => request<PanelWithStatus>('POST', '/api/panels', input),
  updatePanel: (id: string, input: PanelInput) => request<PanelWithStatus>('PUT', `/api/panels/${id}`, input),
  deletePanel: (id: string) => request<void>('DELETE', `/api/panels/${id}`),
  install: (id: string) => request<AppStatus>('POST', `/api/panels/${id}/install`),
  /** Wake-on-LAN until the app asks. */
  wake: (id: string) => request<PanelWithStatus>('POST', `/api/panels/${id}/wake`),
  setRotation: (id: string, rotation: SettableRotation) => request<PanelWithStatus>('PUT', `/api/panels/${id}/rotation`, { rotation }),
  /** The scheduler, with the new pictures its entries show (by `upload`, their index) in the same request. */
  setScheduler: (id: string, input: SchedulerInput, pictures: File[] = []) => {
    if (!pictures.length) return request<PanelWithStatus>('PUT', `/api/panels/${id}/scheduler`, input)
    const form = new FormData()
    form.append('scheduler', JSON.stringify(input))
    for (const p of pictures) form.append('pictures', p)
    return request<PanelWithStatus>('PUT', `/api/panels/${id}/scheduler`, form)
  },
  /** One entry added, with its new picture if it brings one (a new now entry takes the place of the old one). */
  addEntry: (id: string, entry: EntryInput, picture?: File) => request<SchedulerEntry>('POST', `/api/panels/${id}/scheduler/entries`, entryBody(entry, picture)),
  updateEntry: (id: string, entryId: number, entry: EntryInput, picture?: File) =>
    request<SchedulerEntry>('PUT', `/api/panels/${id}/scheduler/entries/${entryId}`, entryBody(entry, picture)),
  removeEntry: (id: string, entryId: number) => request<void>('DELETE', `/api/panels/${id}/scheduler/entries/${entryId}`),
  /** The playlists, shared by all panels, oldest first: each with its entries in order. */
  playlists: async () => (await request<{ playlists: PlaylistView[] }>('GET', '/api/playlists')).playlists,
  /** A new, empty playlist (its name unique, ignoring case). */
  createPlaylist: (name: string, orientation: PlaylistView['orientation']) => request<PlaylistView>('POST', '/api/playlists', { name, orientation }),
  /** A playlist (its name and entries), with the new pictures its entries show (by `upload`, their index) in the same request; the entries replace all there were, those with an `id` kept. */
  setPlaylist: (playlistId: number, input: PlaylistInput, pictures: File[] = []) => {
    const path = `/api/playlists/${playlistId}`
    if (!pictures.length) return request<PlaylistView>('PUT', path, input)
    const form = new FormData()
    form.append('playlist', JSON.stringify(input))
    for (const p of pictures) form.append('pictures', p)
    return request<PlaylistView>('PUT', path, form)
  },
  /** One entry of a playlist changed, with its new picture if it brings one. */
  updatePlaylistEntry: (playlistId: number, entryId: number, entry: PlaylistInput['entries'][number], picture?: File) =>
    request<PlaylistEntryView>('PUT', `/api/playlists/${playlistId}/entries/${entryId}`, entryBody(entry, picture)),
  /** A playlist's entries in a new, random order (the server picks it, keeping every entry). */
  shufflePlaylist: (playlistId: number) => request<PlaylistView>('POST', `/api/playlists/${playlistId}/shuffle`),
  /** A playlist removed with its entries; the scheduler entries that showed it pick none. */
  removePlaylist: (playlistId: number) => request<void>('DELETE', `/api/playlists/${playlistId}`),
  /** An entry left out the next time the panel comes to it (or not after all); other panels are not affected. */
  skipPicture: (id: string, playlistId: number, entry: number, skip: boolean) => request<PlaylistPosition>('POST', `/api/panels/${id}/playlists/${playlistId}/skip`, { entry, skip }),
  /** The panel's own order of a playlist: a new random one, or the playlist's; other panels are not affected. */
  orderPlaylist: (id: string, playlistId: number, random: boolean) => request<PlaylistPosition>('POST', `/api/panels/${id}/playlists/${playlistId}/order`, { random }),
  events: (id: string) => request<LogEntry[]>('GET', `/api/panels/${id}/events?limit=30`),
  /** The panel's timeline — the work shown, the works after it, the recent history — looked up by the frame's user-given name. */
  timeline: (name: string, options: { upcoming?: number; recent?: number } = {}) =>
    request<PanelTimeline>(
      'GET',
      `/api/panels/by-name/${encodeURIComponent(name)}/timeline?upcoming=${options.upcoming ?? 20}&recent=${options.recent ?? 10}`,
    ),
  /** Show one of the panel's works now, by its name (the server returns the timeline after the action). */
  showWork: (name: string, workId: string) =>
    request<PanelTimeline>('POST', `/api/panels/by-name/${encodeURIComponent(name)}/timeline/show`, { workId }),
  /** Skip to the next work and show it, by name. */
  skipNext: (name: string) => request<PanelTimeline>('POST', `/api/panels/by-name/${encodeURIComponent(name)}/timeline/skip`, {}),
  /** Go back to the previous work, by name. */
  back: (name: string) => request<PanelTimeline>('POST', `/api/panels/by-name/${encodeURIComponent(name)}/timeline/back`, {}),
  /** A new picture as the screen would show it, not stored: a JPEG. For no panel in particular (null), on a screen of `portrait`. */
  previewOf: async (id: string | null, file: File, options: RenderOptions, width: number, target: PreviewTarget = 'view', portrait = false) => {
    const form = new FormData()
    form.append('file', file)
    for (const [k, v] of Object.entries(previewQuery(options, width, target))) form.append(k, v)
    if (id === null) form.append('orientation', portrait ? 'portrait' : 'landscape')
    const res = await fetch(`${picturesOf(id)}/preview`, { method: 'POST', body: form })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`)
    }
    return res.blob()
  },
  certificates: () => request<Certificates>('GET', '/api/certificates'),
  uploadP12: (author: File, distributor: File, password: string, newAuthor = false) => {
    const form = new FormData()
    form.append('author', author)
    form.append('distributor', distributor)
    form.append('password', password)
    form.append('newAuthor', String(newAuthor))
    return request<Certificates>('PUT', '/api/certificates', form)
  },
  settings: () => request<Settings>('GET', '/api/settings'),
  /** What the render options are: the forms for them are built from these. */
  renderOptions: () => request<RenderOptionInfo[]>('GET', '/api/render-options'),
}

/** An entry as JSON, or with its picture as multipart. */
function entryBody<T extends object>(entry: T, picture?: File): T | FormData {
  if (!picture) return entry
  const form = new FormData()
  form.append('entry', JSON.stringify({ ...entry, upload: 0 }))
  form.append('pictures', picture)
  return form
}

function previewQuery(options: RenderOptions, width: number, target: PreviewTarget): Record<string, string> {
  return { options: JSON.stringify(options), w: String(Math.round(width)), target }
}

/** Where a panel's pictures are served, or the playlists' (null), shown for no panel in particular. */
const picturesOf = (panel: string | null) => (panel === null ? '/api/playlists' : `/api/panels/${encodeURIComponent(panel)}`)

/**
 * A stored picture (or a default one) as the screen shows it with `options`
 * (over the panel's), `width` pixels wide. For no panel in particular (null):
 * a playlist's, on a screen of `portrait` (a panel's own is known).
 */
export function previewUrl(panel: string | null, fileId: string, options: RenderOptions, width: number, target: PreviewTarget = 'view', portrait = false): string {
  const query = { ...previewQuery(options, width, target), ...(panel === null && portrait ? { orientation: 'portrait' } : {}) }
  return `${picturesOf(panel)}/preview/${fileId}?${new URLSearchParams(query)}`
}

/** A stored picture (or a default one) as uploaded, by its file id: for the crop by hand. */
export function originalUrl(panel: string | null, fileId: string): string {
  return `${picturesOf(panel)}/originals/${encodeURIComponent(fileId)}`
}

/** The light at the panel, as its options say; null: not said. */
export function roomLuxOf(panel: Panel): number | null {
  return panel.options.lift?.roomLux ?? null
}

const TYPE_LABELS = { fill: 'Fill the screen', mat: 'Passe-partout', auto: 'Auto' } as const

/** How a picture is shown, in words: "fill the screen", "in a white passe-partout (20 mm)". */
export function describeOptions(options: RenderOptions): string {
  const layout = options.layout
  const type = layout?.type ?? 'auto' // the default: the picture chooses
  if (type === 'fill') return TYPE_LABELS.fill.toLowerCase()
  if (type === 'auto') return 'fill or in a passe-partout, as the picture asks'
  const colour = layout?.mat?.colour ?? 'self'
  const mm = layout?.mat?.margin ?? MARGIN_MM.default
  if (colour === 'self') return `in a passe-partout of the picture itself, blurred (${mm} mm)`
  return `in a ${COLOUR_LABELS[colour].toLowerCase()} passe-partout (${mm} mm)`
}

export function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : '—'
}

export const ROTATION_LABELS: Record<Rotation, string> = {
  0: 'Landscape',
  90: 'Portrait (90°)',
  180: 'Landscape, upside down',
  270: 'Portrait',
}

/**
 * The screen stands upright: turned by 90 or 270 degrees, or (rotation not
 * read yet) the app's page is taller than wide. Mirrors the server's portrait().
 */
export function isPortrait({ panel, status }: PanelWithStatus): boolean {
  if (panel.rotation !== null) return panel.rotation === 90 || panel.rotation === 270
  const size = /^(\d+)x(\d+)/.exec(status.state.screen ?? '')
  return !!size && Number(size[2]) > Number(size[1])
}
