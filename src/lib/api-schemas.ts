import { z } from '@hono/zod-openapi'
import { createSchemaFactory } from 'drizzle-zod'
import { ROTATIONS, SETTABLE_ROTATIONS } from './rotation.js'
import { isCron } from './panel-app/cron.js'
import { ENTRY_TYPES, MAX_ENTRIES, STANDBY } from './panel-app/scheduler.js'
import { certificates, panelImages, panelPackages, panels, panelState, schedulerEntries } from './schema.js'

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

/** A panel as the API shows it: the PIN itself never leaves the server. */
export const PanelSchema = createSelectSchema(panels)
  .omit({ pin: true })
  .extend({ pinSet: z.boolean(), rotation: RotationSchema.nullable() })
  .openapi('Panel')

const entryRow = createSelectSchema(schedulerEntries)

/** One thing that wakes the panel: what, and when (five-field cron, in the server's time zone). */
export const SchedulerEntrySchema = z
  .object({
    type: entryRow.shape.type.openapi({ description: 'image: the picture changes; check: a look for a new picture' }),
    cron: entryRow.shape.cron.openapi({ example: '0 7 * * *' }),
    image: entryRow.shape.image.openapi({ description: "An image entry's own picture (a file id, see schedulerImages); null keeps the panel's picture" }),
  })
  .openapi('SchedulerEntry')

/** How the panel sleeps, and what wakes it (panel-app/scheduler.ts). */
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

export const ImageInfoSchema = createSelectSchema(panelImages).omit({ panelId: true }).openapi('ImageInfo')

export const AppStatusSchema = z
  .object({
    state: AppStateSchema,
    /** The configured scheduler; the panel takes it at its next question. */
    scheduler: SchedulerSchema,
    /** Saved while the panel sleeps: it follows the older one until it wakes. */
    schedulerPending: z.boolean(),
    /** The next picture change by the scheduler the panel follows. */
    nextImageAt: z.string().nullable(),
    /** The pictures uploaded for image entries. */
    schedulerImages: z.array(ImageInfoSchema),
    package: PackageInfoSchema.nullable(),
    /** The package for the current files, address and certificates is not built yet. */
    packageOutdated: z.boolean(),
    /** The picture the panel shows now: the latest image entry's, or the one uploaded by hand, whichever came last. */
    image: ImageInfoSchema.nullable(),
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

/** Adding or changing a panel. */
export const PanelInputSchema = z
  .object({
    name: z.string().min(1).openapi({ example: 'Living room' }),
    host: z.string().min(1).openapi({ example: '192.168.1.50' }),
    pin: z.string().nullable().optional().openapi({ description: 'MDC PIN. Left out keeps it, "" or null removes it.' }),
  })
  .openapi('PanelInput')

/** Turning a panel's screen. */
export const RotationInputSchema = z
  .object({
    rotation: z.literal(SETTABLE_ROTATIONS).openapi({ description: '0: landscape, 270: portrait (the EM32DX refuses 90 and 180)', example: 270 }),
  })
  .openapi('RotationInput')

/** Changing a panel's scheduler. */
export const SchedulerInputSchema = z
  .object({
    standby: z.enum(STANDBY),
    entries: z
      .array(
        z.object({
          type: z.enum(ENTRY_TYPES),
          cron: z
            .string()
            .transform((v) => v.trim().split(/\s+/).join(' '))
            .refine(isCron, 'not a five-field cron expression (minute hour day month weekday)'),
          image: z.string().nullable().optional().openapi({ description: "Image entries: keep a stored picture (its file id, from the status's schedulerImages)" }),
          upload: z
            .number()
            .int()
            .min(0)
            .nullable()
            .optional()
            .openapi({ description: 'Image entries: show a new picture sent with the scheduler (its index among the `pictures` files)' }),
        })
        .refine((e) => e.type !== 'image' || !!e.image || (e.upload !== undefined && e.upload !== null), {
          message: 'a picture entry needs a picture: a stored one (image) or a new one (upload)',
          path: ['image'],
        }),
      )
      .max(MAX_ENTRIES),
  })
  .openapi('SchedulerInput')

export type PanelView = z.infer<typeof PanelSchema>
export type AppState = z.infer<typeof AppStateSchema>
export type PackageInfo = z.infer<typeof PackageInfoSchema>
export type ImageInfo = z.infer<typeof ImageInfoSchema>
export type AppStatus = z.infer<typeof AppStatusSchema>
export type PanelWithStatus = z.infer<typeof PanelWithStatusSchema>
export type LogEntry = z.infer<typeof LogEntrySchema>
export type CertificateInfo = z.infer<typeof CertificateInfoSchema>
export type CertificatesView = z.infer<typeof CertificatesSchema>
export type Settings = z.infer<typeof SettingsSchema>
export type PanelInput = z.infer<typeof PanelInputSchema>
export type SchedulerView = z.infer<typeof SchedulerSchema>
export type SchedulerInput = z.input<typeof SchedulerInputSchema>
