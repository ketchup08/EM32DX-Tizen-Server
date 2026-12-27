import { z } from '@hono/zod-openapi'
import { createSchemaFactory } from 'drizzle-zod'
import { ROTATIONS, SETTABLE_ROTATIONS } from './rotation.js'
import { isCron } from './panel-app/scheduler/cron.js'
import { entryOptionsSchema, panelOptionsSchema, requestOptionsSchema } from './panel-app/render/index.js'
import { ENTRY_TYPES, MAX_ENTRIES, STANDBY } from './panel-app/scheduler/model.js'
import { MAX_PLAYLIST_NAME, ORIENTATIONS, PLAYLIST_TYPES } from './panel-app/playlist/model.js'
import { certificates, panelPackages, panels, panelState, schedulerEntries, schedulerImages, urlPictures } from './schema.js'

/*
 * The API's shapes. The ones that mirror a table are derived from it
 * (src/lib/schema.ts), so a new column reaches the API, its docs and the web
 * UI's types (web/src/api.ts imports the types below) without being copied;
 * what the API leaves out or adds is spelled out here.
 *
 * Only for what the API sends. Input is validated by the hand-written input
 * schemas below and normalised by the registry (panels/registry.ts).
 */

/** The screen's rotation, clockwise in degrees: 0 and 180 landscape, 90 and 270 portrait. */
export const RotationSchema = z
  .literal(ROTATIONS)
  .openapi({ description: 'Clockwise in degrees: 0 and 180 landscape, 90 and 270 portrait', example: 90 })

// The Zod that @hono/zod-openapi extends, so these schemas appear in /docs.
const { createSelectSchema } = createSchemaFactory({ zodInstance: z })

/*
 * Render options (panel-app/render/, proposal 14): overrides of the
 * defaults, by task and option (`{ "layout": { "type": "mat", "mat": { "colour": "cream" } } }`),
 * generated from the options the render tasks declare. They are built
 * with plain zod (render/ stays browser-safe), so they are named with
 * zod's own .meta({ id }), which the OpenAPI generator reads too.
 */
const OPTIONS = 'Render options, as overrides of the defaults, by task and option'
export const EntryOptionsSchema = entryOptionsSchema.meta({
  id: 'EntryOptions',
  description: `${OPTIONS}: how this picture is shown (options of level entry), over the panel's options and the defaults`,
  example: { layout: { type: 'mat', mat: { colour: 'cream', margin: 20 } } },
})
export const PanelOptionsSchema = panelOptionsSchema.meta({
  id: 'PanelOptions',
  description: `${OPTIONS}: the panel's (options of level panel), under each entry's: the light where it hangs, its look`,
  example: { lift: { roomLux: 28 } },
})
export const RenderOptionsSchema = requestOptionsSchema.meta({ id: 'RenderOptions', description: `${OPTIONS}: any of them` })

/** A panel as the API shows it: the PIN itself never leaves the server. */
export const PanelSchema = createSelectSchema(panels)
  .omit({ pin: true })
  .extend({ pinSet: z.boolean(), rotation: RotationSchema.nullable(), options: PanelOptionsSchema })
  .openapi('Panel')

const entryRow = createSelectSchema(schedulerEntries)

/** One entry of the scheduler: what, and when (five-field cron, in the server's time zone). */
export const SchedulerEntrySchema = z
  .object({
    id: entryRow.shape.id.openapi({ description: 'The entry, for changing or removing it alone' }),
    type: entryRow.shape.type.openapi({
      description:
        'image: the picture changes, to its own; url: the picture changes, to one downloaded from its URL anew each time it comes; ' +
        'playlist: the picture changes, to the next picture of the playlist it picks, taken once each time the entry comes (not on a boot, poll or wake alone); ' +
        'wake: the panel only wakes; now: its picture shows from the next wake until the next picture entry',
    }),
    cron: entryRow.shape.cron.openapi({ description: 'When an image, url, playlist or wake entry comes; null for a now entry', example: '0 7 * * *' }),
    image: entryRow.shape.image.openapi({ description: "An image or now entry's picture (a file id, see schedulerImages); null for the others (a playlist entry shows the playlist's picture)" }),
    url: entryRow.shape.url.openapi({ description: "Where a url entry's picture is downloaded from (see urlPictures); null for the others" }),
    playlist: entryRow.shape.playlist.openapi({
      description: "The playlist a playlist entry shows (its id, see playlists); null for the others, and for a playlist entry whose playlist was removed (it shows nothing)",
    }),
    setAt: entryRow.shape.setAt.openapi({ description: 'When a now entry was set' }),
    takenAt: z.string().nullable().openapi({ description: 'When the panel took a now entry (only in the copy the panel follows)' }),
    options: EntryOptionsSchema,
  })
  .openapi('SchedulerEntry')

/** How the panel sleeps, and what wakes it (panel-app/scheduler/model.ts). */
export const SchedulerSchema = z
  .object({
    standby: z.enum(STANDBY).openapi({ description: 'deep: Wi-Fi off asleep; wifi: network standby on, a new picture wakes it' }),
    entries: z.array(SchedulerEntrySchema),
  })
  .openapi('Scheduler')

/** What the panel's app last said and was told. */
export const AppStateSchema = createSelectSchema(panelState)
  .omit({ panelId: true })
  .extend({ scheduler: SchedulerSchema.nullable().openapi({ description: 'The scheduler the panel follows, as given at its last question' }) })
  .openapi('AppState')

export const PackageInfoSchema = createSelectSchema(panelPackages).omit({ panelId: true }).openapi('PackageInfo')

export const ImageInfoSchema = createSelectSchema(schedulerImages).omit({ panelId: true }).openapi('ImageInfo')

/** The picture last downloaded for a url entry's URL. */
export const UrlPictureSchema = createSelectSchema(urlPictures)
  .omit({ panelId: true })
  .extend({ forAt: z.string().openapi({ description: 'The time of the entry it was downloaded for' }) })
  .openapi('UrlPicture')

/** What the panel shows: which picture, and why. */
export const ShowingSchema = z
  .object({
    image: ImageInfoSchema,
    from: z.enum(['now', 'entry', 'default']).openapi({ description: "now: the scheduler's now entry; entry: the latest image or url entry; default: nothing yet" }),
    /** The rendered picture: the file id the panel reports as shown. */
    file: z.string(),
    options: EntryOptionsSchema,
  })
  .openapi('Showing')

/** What the panel is doing right now, for the web UI (lifecycle/activity.ts). */
export const ActivityStepSchema = z
  .object({
    key: z.enum(['wake', 'app', 'download', 'render', 'display']),
    at: z.string(),
    label: z.string(),
  })
  .openapi('ActivityStep')

export const PanelActivitySchema = z
  .object({
    phase: z.enum(['idle', 'waking', 'installing', 'rebooting', 'app', 'downloading', 'rendering', 'displayed', 'sleeping']),
    since: z.string().nullable().openapi({ description: 'When this phase started; null when idle' }),
    label: z.string(),
    detail: z.string(),
    steps: z.array(ActivityStepSchema),
    image: z
      .object({
        fileId: z.string(),
        title: z.string().optional(),
        loaded: z.number(),
        total: z.number().nullable().openapi({ description: 'Null when the size is unknown; the bar is then indeterminate' }),
      })
      .optional()
      .openapi({ description: 'The picture being downloaded, while phase is downloading' }),
    wakeAt: z.string().nullable().openapi({ description: 'When the current sleep ends, while phase is sleeping' }),
    why: z.string().optional(),
  })
  .openapi('PanelActivity')

/** How long the battery lasts (panel-app/battery/model.ts): the costs learnt from the readings on battery, and a day at the scheduler. */
export const BatteryEstimateSchema = z
  .object({
    perDay: z.number().openapi({ description: 'Percent a day at the scheduler set' }),
    days: z.number().nullable().openapi({ description: 'Days left on battery; null on the charger' }),
    daysLow: z.number().nullable(),
    daysHigh: z.number().nullable(),
    fullDays: z.number().openapi({ description: 'Days on a full battery' }),
    fullDaysLow: z.number(),
    fullDaysHigh: z.number(),
    hoursMeasured: z.number().openapi({ description: 'Hours on battery behind the costs' }),
    readings: z.number().int(),
    costs: z.object({
      standbyPerDay: z.number().openapi({ description: 'Percent for a day asleep in the network' }),
      deepPerDay: z.number().openapi({ description: 'Percent for a day asleep with the Wi-Fi off' }),
      perWake: z.number().openapi({ description: 'Percent for a wake, with the time it keeps the panel up' }),
      perChange: z.number().openapi({ description: 'Percent for drawing a picture, on top of its wake' }),
      perChangeWake: z.number(),
      learnt: z
        .object({ standby: z.number(), deep: z.number(), wake: z.number(), change: z.number() })
        .openapi({ description: 'How well each cost is known: 0 (still the assumption) to 1 (measured)' }),
      appAwakeMinutes: z.number(),
    }),
    day: z.object({
      standbyHours: z.number(),
      deepHours: z.number(),
      wakes: z.number(),
      changes: z.number(),
      sends: z.number().openapi({ description: 'Wakes over the network for a changed scheduler, a day' }),
      lines: z.array(
        z.object({
          kind: z.enum(['standby', 'deep', 'changes', 'wakes', 'sends']),
          count: z.number().openapi({ description: 'Hours for standby and deep, else times a day' }),
          each: z.number(),
          cost: z.number().openapi({ description: 'Percent a day' }),
        }),
      ),
    }),
    level: z.number().int().nullable().openapi({ description: 'Asleep: the level now as estimated from the last reading on battery' }),
    readLevel: z.number().int().nullable(),
    readAt: z.string().nullable(),
    recent: z.array(z.object({ at: z.string(), level: z.number().int() })).openapi({ description: 'The readings on battery of the last week' }),
    check: z
      .object({ hours: z.number(), used: z.number(), expected: z.number() })
      .nullable()
      .openapi({ description: 'The last day on battery: percent used against what the costs expected' }),
  })
  .openapi('BatteryEstimate')

/** One playlist entry as the API shows it: where its picture comes from, how it is shown, and the picture it brings right now. */
export const PlaylistEntrySchema = z
  .object({
    id: z.number().int().openapi({ description: 'The entry, for changing or removing it alone, and to keep it when the whole playlist is saved' }),
    type: z.enum(PLAYLIST_TYPES),
    image: z.string().nullable().openapi({ description: "An image entry's picture (a file id); null for the others" }),
    url: z.string().nullable().openapi({ description: "A url entry's URL; null for the others" }),
    options: EntryOptionsSchema,
    picture: z.string().nullable().openapi({
      description: "The picture it brings right now (a file id): an image entry's own, a url's last download (by the panel in a panel's status, by any panel in the playlists); null when there is none",
    }),
  })
  .openapi('PlaylistEntry')

/** Where a panel is in a playlist: its own, whatever other panels show of it. */
export const PlaylistPositionSchema = z
  .object({
    id: z.number().int().openapi({ description: 'The playlist (see /api/playlists)' }),
    random: z.boolean().openapi({ description: 'The panel shows it in a random order of its own, not in the playlist\u2019s' }),
    order: z.array(z.number().int()).openapi({ description: 'The entries (ids) in the order the panel shows them' }),
    active: z
      .number()
      .int()
      .nullable()
      .openapi({ description: 'The entry the panel shows of it (its index in order): the one taken last, or the cursor\u2019s when none was taken since it was moved by hand; null when empty' }),
    cursor: z.number().int().openapi({ description: 'Where the panel goes on when a playlist entry of its scheduler that shows it comes around: at the first entry from this position in order that is not skipped (next)' }),
    skipped: z.array(z.number().int()).openapi({ description: 'The entries (ids) left out the next time the panel comes to them' }),
    lastTakenAt: z.string().nullable().openapi({ description: 'When the panel last took a picture of it; null for none' }),
    next: PlaylistEntrySchema.nullable().openapi({ description: 'The entry the panel takes next; null when empty' }),
  })
  .openapi('PlaylistPosition')

export const AppStatusSchema = z
  .object({
    state: AppStateSchema,
    /** The configured scheduler; the panel takes it at its next question. */
    scheduler: SchedulerSchema,
    /** Saved while the panel sleeps: it follows the older one until it wakes. */
    schedulerPending: z.boolean(),
    /** The next picture change by the scheduler the panel follows. */
    nextImageAt: z.string().nullable(),
    /** The configured scheduler's entry whose picture comes next (image, url or playlist, within a week); null for none. */
    nextEntryId: z.number().nullable(),
    /** The pictures uploaded for image entries, and downloaded for url entries. */
    schedulerImages: z.array(ImageInfoSchema),
    /** The picture last downloaded for each url entry's URL (its file id is among schedulerImages). */
    urlPictures: z.array(UrlPictureSchema),
    package: PackageInfoSchema.nullable(),
    /** The package for the current files, address and certificates is not built yet. */
    packageOutdated: z.boolean(),
    /** Where the panel is in each playlist, oldest playlist first. */
    playlists: z.array(PlaylistPositionSchema),
    /** What the panel shows by the scheduler it follows. */
    showing: ShowingSchema,
    /**
     * The picture the panel reports on its screen, with its entry's options:
     * `showing` once the panel has it. Drawn with options since changed, it is
     * the same picture with its entry's options now. Null when the panel
     * reported none, or a picture no longer kept.
     */
    screen: z.object({ fileId: z.string(), options: EntryOptionsSchema }).nullable(),
    /** What the panel shows once it takes the configured scheduler (schedulerPending), when that is another picture; else null. */
    pendingShowing: ShowingSchema.nullable(),
    /** What the panel is doing right now (a wake, a download, a picture shown, an install). */
    activity: PanelActivitySchema,
    /** How long the battery lasts; null until the app read its level. */
    battery: BatteryEstimateSchema.nullable(),
    /** The address set as the launcher's Custom app URL. */
    appUrl: z.string().nullable(),
    /** The version of app.js the server serves. */
    code: z.string(),
  })
  .openapi('AppStatus')

export const PanelWithStatusSchema = z.object({ panel: PanelSchema, status: AppStatusSchema }).openapi('PanelWithStatus')

export const LogEntrySchema = z.object({ at: z.string(), event: z.string(), data: z.unknown() }).openapi('LogEntry')

/** One work on a panel's timeline: its picture and its title, and nothing else (the server keeps no author or year). */
export const TimelineWorkSchema = z
  .object({
    pictureId: z.string().openapi({ description: 'The picture (its file id, the one the panel serves)' }),
    title: z.string().openapi({ description: "The picture's title; empty when it has none" }),
  })
  .openapi('TimelineWork')

/** One entry of a panel's recent history: what the app showed, or a timeline action. */
export const TimelineEntrySchema = z
  .object({
    at: z.string(),
    event: z.string().openapi({ description: 'shown/displayed from the app, or timeline for an action of this API' }),
    pictureId: z.string().nullable().openapi({ description: 'The picture shown (its file id), when it is known' }),
    title: z.string().nullable().openapi({ description: 'Its title, when the picture is still kept (or the action logged one)' }),
    action: z.enum(['show', 'skip', 'back']).nullable().openapi({ description: 'For a timeline entry: the action that asked for the picture' }),
  })
  .openapi('TimelineEntry')

/** A panel's timeline: the work it shows now, the works after it in order, and the recent history (newest first). */
export const PanelTimelineSchema = z
  .object({
    current: TimelineWorkSchema.nullable(),
    upcoming: z.array(TimelineWorkSchema),
    recent: z.array(TimelineEntrySchema),
  })
  .openapi('PanelTimeline')

/** The work to show now: its id (the timeline's pictureId, sent as workId). */
export const ShowWorkSchema = z
  .object({
    workId: z.string().min(1).optional().openapi({ description: 'The work to show: its picture id (one of the timeline’s works)' }),
    pictureId: z.string().min(1).optional().openapi({ description: 'The same, under the name the work objects use' }),
  })
  .refine((value) => value.workId !== undefined || value.pictureId !== undefined, { message: 'a work (workId or pictureId) is required' })
  .openapi('ShowWork')

const certificateRow = createSelectSchema(certificates)

export const CertificateInfoSchema = z
  .object({ role: z.enum(['author', 'distributor']), subject: z.string(), expiresAt: z.string() })
  .openapi('CertificateInfo')

/** The stored certificate set (one row, spread out per role), and which panels it does not cover. */
export const CertificatesSchema = z
  .object({
    present: z.boolean(),
    certificates: z.array(CertificateInfoSchema),
    duids: z.array(z.string()),
    createdAt: certificateRow.shape.createdAt.nullable(),
    /** The earliest end of validity in either chain. */
    expiresAt: z.string().nullable(),
  })
  .openapi('Certificates')

export const SettingsSchema = z
  .object({
    publicUrl: z
      .string()
      .nullable()
      .openapi({ description: 'PUBLIC_URL: the address panels reach this server at (null when unset)', example: 'http://192.168.1.10:37291' }),
  })
  .openapi('Settings')

const TargetSchema = z.enum(['panel', 'view'])
/** One render option, as the render tasks declare it (render/describe.ts): the web UI's forms are built from these. */
export const RenderOptionInfoSchema = z
  .object({
    key: z.string().openapi({ description: 'Its place in RenderOptions, dotted', example: 'layout.mat.colour' }),
    label: z.string(),
    description: z.string().nullable(),
    unit: z.string().nullable().openapi({ example: 'mm' }),
    input: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('choice'), values: z.array(z.string()), labels: z.record(z.string(), z.string()) }),
        z.object({ kind: z.literal('number'), min: z.number().nullable(), max: z.number().nullable(), integer: z.boolean(), nullable: z.boolean() }),
        z.object({ kind: z.literal('toggle') }),
        z.object({ kind: z.literal('text'), max: z.number().nullable() }),
      ])
      .openapi({ description: 'The form field it takes, from its type and range' }),
    default: z.record(TargetSchema, z.unknown()).openapi({ description: 'Its value when nothing overrides it, for the panel and for the view (the previews)' }),
    levels: z.array(z.enum(['panel', 'entry'])).openapi({ description: "Where it may be stored: in the panel's options, in an entry's. A preview may override any." }),
    ui: z.enum(['main', 'advanced', 'api']).openapi({ description: 'main: in the form; advanced: behind "Advanced"; api: over the API only' }),
    targets: z.array(TargetSchema).openapi({ description: "The renders that read it: one only the panel's reads shows only in its copy (preview target panel)" }),
    when: z
      .object({ key: z.string(), is: z.string() })
      .nullable()
      .openapi({ description: 'It matters only while the option `key` has the value `is`', example: { key: 'layout.type', is: 'mat' } }),
  })
  .openapi('RenderOptionInfo')

/** Adding or changing a panel. */
export const PanelInputSchema = z
  .object({
    name: z.string().min(1).openapi({ example: 'Living room' }),
    host: z.string().min(1).openapi({ example: '192.168.1.50' }),
    pin: z.string().nullable().optional().openapi({ description: 'MDC PIN. Left out keeps it, "" or null removes it.' }),
    options: PanelOptionsSchema.optional().openapi({ description: "The panel's render options (PanelOptions), replacing those it had; left out keeps them" }),
  })
  .openapi('PanelInput')

/** Turning a panel's screen. */
export const RotationInputSchema = z
  .object({
    rotation: z.literal(SETTABLE_ROTATIONS).openapi({ description: '0: landscape, 270: portrait (the EM32DX refuses 90 and 180)', example: 270 }),
  })
  .openapi('RotationInput')

const hasPicture = (e: { image?: string | null; upload?: number | null }) => !!e.image || (e.upload !== undefined && e.upload !== null)

/**
 * Where an entry's picture comes from — the part scheduler entries and
 * playlist entries share: a stored picture (`image`, its file id), a new
 * upload (`upload`, its index among the request's pictures), or a `url` to
 * download its picture from. Each entry kind adds its own fields and checks
 * on top of these (scheduler entries: a time; playlist entries: none).
 */
export const PictureInputSchema = z
  .object({
    image: z.string().nullable().optional().openapi({ description: "Keep a stored picture (its file id, from the status's schedulerImages)" }),
    upload: z
      .number()
      .int()
      .min(0)
      .nullable()
      .optional()
      .openapi({ description: 'Show a new picture sent along (its index among the `pictures` files)' }),
    url: z
      .string()
      .trim()
      .url()
      .refine((v) => /^https?:/i.test(v), 'only http and https URLs')
      .nullable()
      .optional()
      .openapi({
        description: "A url entry's URL: its picture (PNG, JPEG or any other kind, made a PNG) is downloaded from it, anew each time it comes",
        example: 'https://example.com/today.jpg',
      }),
  })
  .openapi('PictureInput')

/**
 * One entry as it is saved. Its picture (image and now entries) is a stored
 * one by its file id, or a new one sent along, by its index among the
 * `pictures` files; a url entry has a URL to download it from; a playlist
 * entry has no picture of its own — it shows one of the playlists (its
 * `playlist`).
 */
export const EntryInputSchema = z
  .object({
    type: z.enum(ENTRY_TYPES),
    cron: z
      .string()
      .transform((v) => v.trim().split(/\s+/).join(' '))
      .refine(isCron, 'not a five-field cron expression (minute hour day month weekday)')
      .nullable()
      .optional()
      .openapi({ description: 'When an image, url, playlist or wake entry comes; left out for a now entry', example: '0 7 * * *' }),
    playlist: z
      .number()
      .int()
      .nullable()
      .optional()
      .openapi({ description: 'The playlist a playlist entry shows (its id). Only in a whole scheduler may it be null: an entry whose playlist was removed, which shows nothing' }),
    options: EntryOptionsSchema.optional().openapi({ description: "How the picture is shown (EntryOptions); left out: the panel's options and the defaults" }),
  })
  .merge(PictureInputSchema)
  .refine((e) => e.type === 'wake' || e.type === 'url' || e.type === 'playlist' || hasPicture(e), {
    message: 'a picture entry needs a picture: a stored one (image) or a new one (upload)',
    path: ['image'],
  })
  .refine((e) => e.type !== 'url' || !!e.url, { message: 'a url entry needs a URL to download its picture from', path: ['url'] })
  .refine((e) => e.type !== 'playlist' || (!hasPicture(e) && !e.url), {
    message: "a playlist entry has no picture of its own: it shows its playlist's",
    path: ['image'],
  })
  .refine((e) => e.type === 'playlist' || e.playlist == null, { message: 'only a playlist entry picks a playlist', path: ['playlist'] })
  .refine((e) => e.type === 'now' || !!e.cron, { message: 'an image, url, playlist or wake entry needs a time (cron)', path: ['cron'] })
  .refine((e) => e.type !== 'now' || !e.cron, { message: 'a now entry has no time', path: ['cron'] })
  .openapi('EntryInput')

/** Changing a panel's whole scheduler. */
export const SchedulerInputSchema = z
  .object({
    standby: z.enum(STANDBY),
    entries: z
      .array(EntryInputSchema)
      .max(MAX_ENTRIES)
      .refine((entries) => entries.filter((e) => e.type === 'now').length <= 1, 'at most one now entry'),
  })
  .openapi('SchedulerInput')

/** A playlist, shared by all panels: what it is called, and its entries in order. Where a panel is in it is in that panel's status (playlists). */
export const PlaylistSchema = z
  .object({
    id: z.number().int().openapi({ description: 'The playlist: what the scheduler entries that show it pick, and the way to edit or remove it' }),
    name: z.string().openapi({ description: 'What the playlist is called (unique)' }),
    orientation: z.enum(ORIENTATIONS).openapi({ description: 'The screen its pictures are chosen for: how the web UI lays them out. A panel shows them the way up it is' }),
    entries: z.array(PlaylistEntrySchema).openapi({ description: 'The playlist, in order' }),
  })
  .openapi('Playlist')

/** One playlist entry as it is saved: its picture (as EntryInput's), and how it is shown. */
export const PlaylistEntryInputSchema = z
  .object({
    type: z.enum(PLAYLIST_TYPES),
    options: EntryOptionsSchema.optional().openapi({ description: "How the picture is shown (EntryOptions); left out: the panel's options and the defaults" }),
  })
  .merge(PictureInputSchema)
  .refine((e) => e.type === 'url' || hasPicture(e), {
    message: 'a picture entry needs a picture: a stored one (image) or a new one (upload)',
    path: ['image'],
  })
  .refine((e) => e.type !== 'url' || !!e.url, { message: 'a url entry needs a URL to download its picture from', path: ['url'] })
  .openapi('PlaylistEntryInput')

/** Changing a whole playlist: its name (unique), and its entries, which replace all there were (one with an `id` keeps its place in the panels' rotation). */
export const PlaylistInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_PLAYLIST_NAME).openapi({ description: 'What the playlist is called (unique)', example: 'Kitchen' }),
    orientation: z.enum(ORIENTATIONS).optional().openapi({ description: 'The screen its pictures are chosen for; left out: as it is' }),
    entries: z.array(
      PlaylistEntryInputSchema.and(
        z.object({
          id: z
            .number()
            .int()
            .optional()
            .openapi({ description: 'The entry this one was: a panel showing it stays at it, wherever it is moved. Left out: a new entry' }),
        }),
      ),
    ),
  })
  .openapi('PlaylistInput')

/** Moving a panel in a playlist one picture forward (1) or back (-1) from the one it shows now. */
export const PlaylistStepSchema = z
  .object({
    by: z.union([z.literal(1), z.literal(-1)]).openapi({ description: '1: the next picture, -1: the one before (wrapping around)', example: 1 }),
  })
  .openapi('PlaylistStep')

/** Leaving out a picture once, or not after all. */
export const PlaylistSkipSchema = z
  .object({
    entry: z.number().int().openapi({ description: 'The playlist entry (its id)', example: 12 }),
    skip: z.boolean().default(true).openapi({ description: 'false: it is not skipped after all' }),
  })
  .openapi('PlaylistSkip')

/** The order a panel shows a playlist in. */
export const PlaylistOrderSchema = z
  .object({ random: z.boolean().openapi({ description: 'true: a new random order, false: the playlist\u2019s own' }) })
  .openapi('PlaylistOrder')

/** A new, empty playlist; add its entries right after (POST /api/playlists/{playlistId}/entries). */
export const PlaylistCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_PLAYLIST_NAME).openapi({ description: 'What the playlist is called (unique)', example: 'Kitchen' }),
    orientation: z.enum(ORIENTATIONS).default('landscape').openapi({ description: 'The screen its pictures are chosen for' }),
  })
  .openapi('PlaylistCreate')

export type PanelView = z.infer<typeof PanelSchema>
export type AppState = z.infer<typeof AppStateSchema>
export type PackageInfo = z.infer<typeof PackageInfoSchema>
export type ImageInfo = z.infer<typeof ImageInfoSchema>
export type UrlPicture = z.infer<typeof UrlPictureSchema>
export type AppStatus = z.infer<typeof AppStatusSchema>
export type PanelWithStatus = z.infer<typeof PanelWithStatusSchema>
export type LogEntry = z.infer<typeof LogEntrySchema>
export type TimelineWork = z.infer<typeof TimelineWorkSchema>
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>
export type PanelTimeline = z.infer<typeof PanelTimelineSchema>
export type ShowWork = z.infer<typeof ShowWorkSchema>
export type CertificateInfo = z.infer<typeof CertificateInfoSchema>
export type CertificatesView = z.infer<typeof CertificatesSchema>
export type Settings = z.infer<typeof SettingsSchema>
export type RenderOptionInfo = z.infer<typeof RenderOptionInfoSchema>
export type PanelInput = z.infer<typeof PanelInputSchema>
export type SchedulerView = z.infer<typeof SchedulerSchema>
export type SchedulerInput = z.input<typeof SchedulerInputSchema>
export type EntryInput = z.input<typeof EntryInputSchema>
export type PictureInput = z.input<typeof PictureInputSchema>
export type PlaylistView = z.infer<typeof PlaylistSchema>
export type PlaylistEntryView = z.infer<typeof PlaylistEntrySchema>
export type PlaylistPosition = z.infer<typeof PlaylistPositionSchema>
export type PlaylistInput = z.input<typeof PlaylistInputSchema>
export type PlaylistEntryInput = z.input<typeof PlaylistEntryInputSchema>
export type PlaylistCreate = z.input<typeof PlaylistCreateSchema>
export type Showing = z.infer<typeof ShowingSchema>
export type BatteryEstimateView = z.infer<typeof BatteryEstimateSchema>
export type PanelActivity = z.infer<typeof PanelActivitySchema>
export type ActivityStep = z.infer<typeof ActivityStepSchema>
