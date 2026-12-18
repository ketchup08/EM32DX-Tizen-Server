import { z } from '@hono/zod-openapi'
import { createSchemaFactory } from 'drizzle-zod'
import { ROTATIONS, SETTABLE_ROTATIONS } from './rotation.js'
import { isCron } from './panel-app/scheduler/cron.js'
import { entryOptionsSchema, panelOptionsSchema, requestOptionsSchema } from './panel-app/render/index.js'
import { ENTRY_TYPES, MAX_ENTRIES, STANDBY } from './panel-app/scheduler/model.js'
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
        'wake: the panel only wakes; now: its picture shows from the next wake until the next image or url entry',
    }),
    cron: entryRow.shape.cron.openapi({ description: 'When an image, url or wake entry comes; null for a now entry', example: '0 7 * * *' }),
    image: entryRow.shape.image.openapi({ description: "An image or now entry's picture (a file id, see schedulerImages); null for the others" }),
    url: entryRow.shape.url.openapi({ description: "Where a url entry's picture is downloaded from (see urlPictures); null for the others" }),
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

export const AppStatusSchema = z
  .object({
    state: AppStateSchema,
    /** The configured scheduler; the panel takes it at its next question. */
    scheduler: SchedulerSchema,
    /** Saved while the panel sleeps: it follows the older one until it wakes. */
    schedulerPending: z.boolean(),
    /** The next picture change by the scheduler the panel follows. */
    nextImageAt: z.string().nullable(),
    /** The pictures uploaded for image entries, and downloaded for url entries. */
    schedulerImages: z.array(ImageInfoSchema),
    /** The picture last downloaded for each url entry's URL (its file id is among schedulerImages). */
    urlPictures: z.array(UrlPictureSchema),
    package: PackageInfoSchema.nullable(),
    /** The package for the current files, address and certificates is not built yet. */
    packageOutdated: z.boolean(),
    /** What the panel shows by the scheduler it follows. */
    showing: ShowingSchema,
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
 * One entry as it is saved. Its picture (image and now entries) is a stored
 * one by its file id, or a new one sent along, by its index among the
 * `pictures` files.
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
      .openapi({ description: 'When an image, url or wake entry comes; left out for a now entry', example: '0 7 * * *' }),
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
      .openapi({ description: "A url entry's URL: its picture (PNG, JPEG or any other kind, made a PNG) is downloaded from it anew each time the entry comes", example: 'https://example.com/today.jpg' }),
    options: EntryOptionsSchema.optional().openapi({ description: "How the picture is shown (EntryOptions); left out: the panel's options and the defaults" }),
  })
  .refine((e) => e.type === 'wake' || e.type === 'url' || hasPicture(e), {
    message: 'a picture entry needs a picture: a stored one (image) or a new one (upload)',
    path: ['image'],
  })
  .refine((e) => e.type !== 'url' || !!e.url, { message: 'a url entry needs a URL to download its picture from', path: ['url'] })
  .refine((e) => e.type === 'now' || !!e.cron, { message: 'an image, url or wake entry needs a time (cron)', path: ['cron'] })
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

export type PanelView = z.infer<typeof PanelSchema>
export type AppState = z.infer<typeof AppStateSchema>
export type PackageInfo = z.infer<typeof PackageInfoSchema>
export type ImageInfo = z.infer<typeof ImageInfoSchema>
export type UrlPicture = z.infer<typeof UrlPictureSchema>
export type AppStatus = z.infer<typeof AppStatusSchema>
export type PanelWithStatus = z.infer<typeof PanelWithStatusSchema>
export type LogEntry = z.infer<typeof LogEntrySchema>
export type CertificateInfo = z.infer<typeof CertificateInfoSchema>
export type CertificatesView = z.infer<typeof CertificatesSchema>
export type Settings = z.infer<typeof SettingsSchema>
export type RenderOptionInfo = z.infer<typeof RenderOptionInfoSchema>
export type PanelInput = z.infer<typeof PanelInputSchema>
export type SchedulerView = z.infer<typeof SchedulerSchema>
export type SchedulerInput = z.input<typeof SchedulerInputSchema>
export type EntryInput = z.input<typeof EntryInputSchema>
export type Showing = z.infer<typeof ShowingSchema>
export type BatteryEstimateView = z.infer<typeof BatteryEstimateSchema>
export type PanelActivity = z.infer<typeof PanelActivitySchema>
export type ActivityStep = z.infer<typeof ActivityStepSchema>
