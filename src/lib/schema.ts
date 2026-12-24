import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { Activity, Reading, Run } from './panel-app/battery/model.js'
import type { Rotation } from './rotation.js'
import type { RenderOptions } from './panel-app/render/index.js'
import { ENTRY_TYPES, type Scheduler, STANDBY } from './panel-app/scheduler/model.js'
import { PLAYLIST_TYPES } from './panel-app/playlist/model.js'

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
  /**
   * The screen's rotation, clockwise in degrees (0 and 180 landscape, 90 and
   * 270 portrait), as last read or set over MDC; null until then.
   */
  rotation: integer('rotation').$type<Rotation>(),
  /**
   * The panel's render options (render/: those of level `panel`, as
   * overrides of the defaults): the light where it hangs (`lift.roomLux`),
   * and its look.
   */
  options: text('render_options', { mode: 'json' }).$type<RenderOptions>().notNull().default(sql`'{}'`),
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
  /** Network standby through the current sleep (false: the Wi-Fi is off). */
  standby: integer('standby', { mode: 'boolean' }).notNull().default(true),
  /** Every alarm set for the current sleep. */
  wakes: text('wakes', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  /**
   * The scheduler the panel follows: a copy of its configured one, taken
   * whenever the app asks. A change made while the panel sleeps (out of reach
   * with the Wi-Fi off) only reaches it at its next wake.
   */
  scheduler: text('scheduler', { mode: 'json' }).$type<Scheduler>(),
  /** What the panel's clock gains per second asleep with the Wi-Fi off, learnt from its "clock" reports. */
  clockGain: real('clock_gain'),
  clockSetAt: text('clock_set_at'),
})

/**
 * What each panel does and its battery readings on battery, from which the
 * cost of each is learnt (panel-app/battery/model.ts).
 */
export const panelBattery = sqliteTable('panel_battery', {
  panelId: text('panel_id')
    .primaryKey()
    .references(() => panels.id, { onDelete: 'cascade' }),
  activity: text('activity', { mode: 'json' }).$type<Activity>().notNull(),
  /** Each stretch on battery: `[seconds, level, ...totals]` readings. */
  runs: text('runs', { mode: 'json' }).$type<Run[]>().notNull().default(sql`'[]'`),
  /** The last run goes on. */
  open: integer('open', { mode: 'boolean' }).notNull().default(false),
  /** The last reading on battery, also when the run did not keep it. */
  last: text('last', { mode: 'json' }).$type<Reading>(),
})

/** How each panel sleeps (panel-app/scheduler/model.ts); its entries are below. */
export const panelSchedulers = sqliteTable('panel_schedulers', {
  panelId: text('panel_id')
    .primaryKey()
    .references(() => panels.id, { onDelete: 'cascade' }),
  standby: text('standby', { enum: STANDBY }).notNull(),
})

/** What wakes each panel, and when: one row per entry, in order. */
export const schedulerEntries = sqliteTable(
  'scheduler_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    panelId: text('panel_id')
      .notNull()
      .references(() => panels.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    type: text('type', { enum: ENTRY_TYPES }).notNull(),
    /** Five-field cron, in the server's time zone; null for a now entry. */
    cron: text('cron'),
    /** An image or now entry's picture: a file id in scheduler_images. */
    image: text('image'),
    /** Where a url entry downloads its picture from (each time it comes; see url_pictures). */
    url: text('url'),
    /** The playlist a playlist entry shows (its id, playlists below; the oldest global when null). */
    playlist: integer('playlist').references(() => playlists.id, { onDelete: 'set null' }),
    /** How the picture is shown: the entry's render options (render/: those of level `entry`, as overrides of the panel's and the defaults). */
    options: text('render_options', { mode: 'json' }).$type<RenderOptions>().notNull().default(sql`'{}'`),
    /** When a now entry was set. */
    setAt: text('set_at'),
  },
  (t) => [index('scheduler_entries_by_panel').on(t.panelId, t.position)],
)

/**
 * The pictures of the scheduler's entries (the images themselves are files),
 * kept while an entry uses them. A row is owned by either a panel
 * (`panelId`, its file in <panel>/scheduler-images/) or a playlist
 * (`playlistId`, its file in playlists/<playlistId>/), never both; the file
 * ids are content hashes, so a row's file stays the same file.
 */
export const schedulerImages = sqliteTable(
  'scheduler_images',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** A panel-owned picture; null for a playlist-owned one. */
    panelId: text('panel_id'),
    /** A playlist-owned picture; null for a panel-owned one. */
    playlistId: integer('playlist_id').references(() => playlists.id, { onDelete: 'no action' }),
    fileId: text('file_id').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    title: text('title').notNull().default(''),
    uploadedAt: text('uploaded_at').notNull(),
  },
  (t) => [
    uniqueIndex('scheduler_images_by_panel').on(t.panelId, t.fileId),
    uniqueIndex('scheduler_images_by_playlist').on(t.playlistId, t.fileId),
    check('scheduler_images_one_owner', sql`(${t.panelId} is not null) <> (${t.playlistId} is not null)`),
  ],
)

/**
 * The picture last downloaded for each url of a panel's url entries (the
 * picture itself is in scheduler_images), and the time of the entry it was
 * downloaded for: an entry that comes later downloads it anew.
 */
export const urlPictures = sqliteTable(
  'url_pictures',
  {
    panelId: text('panel_id')
      .notNull()
      .references(() => panels.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    fileId: text('file_id').notNull(),
    /** The time the entry came (or comes, for a panel woken a little early) that it was downloaded for. */
    forAt: text('for_at').notNull(),
    fetchedAt: text('fetched_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.panelId, t.url] })],
)

/**
 * A playlist, global: one row, no panel of its own (playlists below). Its
 * entries are playlist_entries; where each panel's rotation is is
 * panel_playlist_rotation (one row per panel and playlist). A playlist
 * scheduler entry picks one by id, taking its next picture while that entry
 * is current.
 */
export const playlists = sqliteTable(
  'playlists',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** What the playlist is called (unique globally, ignoring case: playlists_unique_name). */
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('playlists_unique_name').on(sql`${t.name} COLLATE NOCASE`)],
)

/**
 * Where one panel's rotation of one playlist is: the position of the next
 * picture to take (cursor), and when it last took one (null: none since it
 * was created or last saved). One row per panel and playlist, no name. The
 * panel app writes it (PlaylistRotation); the web UI reads it to show where
 * the playlist is for that panel.
 */
export const panelPlaylistRotation = sqliteTable(
  'panel_playlist_rotation',
  {
    panelId: text('panel_id')
      .notNull()
      .references(() => panels.id, { onDelete: 'cascade' }),
    playlistId: integer('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    /** The position of the next picture to take, wrapping around the playlist. */
    cursor: integer('cursor').notNull().default(0),
    /** When the playlist last took a picture (null: none since it was created or last saved). */
    takenAt: text('taken_at'),
  },
  (t) => [primaryKey({ columns: [t.panelId, t.playlistId] })],
)

/** What a playlist shows, in order: one row per entry, by `position`. Its pictures are the scheduler's scheduler_images. */
export const playlistEntries = sqliteTable(
  'playlist_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    playlistId: integer('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    /** Where the picture comes from: a stored one (image), or one downloaded from `url` (as scheduler picture entries'). */
    type: text('type', { enum: PLAYLIST_TYPES }).notNull(),
    /** An image entry's picture: a file id in scheduler_images. */
    image: text('image'),
    /** Where a url entry downloads its picture from (each time it comes around; see url_pictures). */
    url: text('url'),
    /** How the picture is shown: the entry's render options (as a scheduler entry's). */
    options: text('render_options', { mode: 'json' }).$type<RenderOptions>().notNull().default(sql`'{}'`),
  },
  (t) => [index('playlist_entries_by_playlist').on(t.playlistId, t.position)],
)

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
