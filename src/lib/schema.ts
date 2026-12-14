import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/*
 * The database schema. After changing it, run `npm run db:generate` to write
 * the migration into drizzle/; the server applies pending migrations at start.
 */

export const panels = sqliteTable('panels', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  pin: text('pin'),
  /** Read over MDC at install, for Wake-on-LAN. */
  mac: text('mac'),
  createdAt: text('created_at').notNull(),
})

/** What the panel's app last said and was told. */
export const panelState = sqliteTable('panel_state', {
  panelId: text('panel_id')
    .primaryKey()
    .references(() => panels.id, { onDelete: 'cascade' }),
  active: integer('active', { mode: 'boolean' }).notNull().default(false),
  seenAt: text('seen_at'),
  build: text('build'),
  code: text('code'),
  screen: text('screen'),
  battery: integer('battery'),
  charging: integer('charging', { mode: 'boolean' }),
  shown: text('shown'),
  asleep: integer('asleep', { mode: 'boolean' }).notNull().default(false),
  wakeAt: text('wake_at'),
  sleptAt: text('slept_at'),
  rebootFor: text('reboot_for'),
  rebootAt: text('reboot_at'),
  rebootTries: integer('reboot_tries').notNull().default(0),
  installedAt: text('installed_at'),
})

/** The signed package built for each panel (the .wgt itself is a file). */
export const panelPackages = sqliteTable('panel_packages', {
  panelId: text('panel_id')
    .primaryKey()
    .references(() => panels.id, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  size: integer('size').notNull(),
  source: text('source').notNull(),
  builtAt: text('built_at').notNull(),
})

/** The picture each panel shows (the image itself is a file). */
export const panelImages = sqliteTable('panel_images', {
  panelId: text('panel_id')
    .primaryKey()
    .references(() => panels.id, { onDelete: 'cascade' }),
  fileId: text('file_id').notNull(),
  fileName: text('file_name').notNull(),
  mime: text('mime').notNull(),
  title: text('title').notNull().default(''),
  uploadedAt: text('uploaded_at').notNull(),
})

/** The one signing certificate set (the keys and chains are files). */
export const certificates = sqliteTable(
  'certificates',
  {
    id: integer('id').primaryKey(),
    authorSubject: text('author_subject').notNull(),
    authorExpires: text('author_expires').notNull(),
    distributorSubject: text('distributor_subject').notNull(),
    distributorExpires: text('distributor_expires').notNull(),
    duids: text('duids', { mode: 'json' }).$type<string[]>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [check('certificates_single_row', sql`${t.id} = 1`)],
)

/** The app's reports, the latest few hundred per panel. */
export const panelLog = sqliteTable(
  'panel_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    panelId: text('panel_id')
      .notNull()
      .references(() => panels.id, { onDelete: 'cascade' }),
    at: text('at').notNull(),
    event: text('event').notNull(),
    data: text('data').notNull(),
  },
  (t) => [index('panel_log_by_panel').on(t.panelId, t.id)],
)
