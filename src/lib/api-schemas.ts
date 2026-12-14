import { z } from '@hono/zod-openapi'
import { createSchemaFactory } from 'drizzle-zod'
import { certificates, panelImages, panelPackages, panels, panelState } from './schema.js'

/*
 * The API's shapes. The ones that mirror a table are derived from it
 * (src/lib/schema.ts), so a new column reaches the API, its docs and the web
 * UI's types (web/src/api.ts imports the types below) without being copied;
 * what the API leaves out or adds is spelled out here.
 *
 * Only for what the API sends. Input is validated by the hand-written input
 * schemas below and normalised by the registry (panels/registry.ts).
 */

// The Zod that @hono/zod-openapi extends, so these schemas appear in /docs.
const { createSelectSchema } = createSchemaFactory({ zodInstance: z })

/** A panel as the API shows it: the PIN itself never leaves the server. */
export const PanelSchema = createSelectSchema(panels).omit({ pin: true }).extend({ pinSet: z.boolean() }).openapi('Panel')

/** What the panel's app last said and was told. */
export const AppStateSchema = createSelectSchema(panelState).omit({ panelId: true }).openapi('AppState')

export const PackageInfoSchema = createSelectSchema(panelPackages).omit({ panelId: true }).openapi('PackageInfo')

export const ImageInfoSchema = createSelectSchema(panelImages).omit({ panelId: true }).openapi('ImageInfo')

export const AppStatusSchema = z
  .object({
    state: AppStateSchema,
    package: PackageInfoSchema.nullable(),
    /** The package for the current files, address and certificates is not built yet. */
    packageOutdated: z.boolean(),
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
