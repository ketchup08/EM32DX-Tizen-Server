import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createContext } from '../src/lib/context.js'
import { migrationsFolder } from '../src/lib/db.js'
import { fileIdOf } from '../src/lib/panel-app/pictures/image-file.js'
import { tempDir } from './helpers/certs.js'

let tmp: { dir: string; cleanup: () => void }
beforeEach(() => (tmp = tempDir()))
afterEach(() => tmp.cleanup())

/** A database with the migrations up to `last` applied, as an older server left it. */
function databaseAt(last: number, path: string): Database.Database {
  const folder = join(tmp.dir, 'migrations')
  cpSync(migrationsFolder(), folder, { recursive: true })
  const journal = join(folder, 'meta', '_journal.json')
  const all = JSON.parse(readFileSync(journal, 'utf8')) as { entries: { idx: number }[] }
  writeFileSync(journal, JSON.stringify({ ...all, entries: all.entries.filter((e) => e.idx <= last) }))
  const db = new Database(path)
  db.pragma('foreign_keys = ON')
  migrate(drizzle(db), { migrationsFolder: folder })
  return db
}

describe('the migration to global playlists', () => {
  it("carries each panel's playlists over: ids, entries, places, picks and pictures", () => {
    const dataDir = join(tmp.dir, 'data')
    mkdirSync(dataDir)
    const old = databaseAt(0, join(dataDir, 'em32dx.db'))
    const run = (sql: string, ...values: unknown[]) => old.prepare(sql).run(...values)
    const taken = '2026-12-20T08:00:00.000Z'
    const data = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const fileId = fileIdOf(data)
    for (const id of ['aaa', 'bbb']) {
      run('insert into panels (id, name, host, created_at) values (?, ?, ?, ?)', id, id, '10.0.0.1', taken)
      run("insert into panel_schedulers (panel_id, standby) values (?, 'wifi')", id)
      // Both have the picture: a playlist of the one's uses it, the scheduler of the other's.
      run('insert into scheduler_images (panel_id, file_id, file_name, mime, title, uploaded_at) values (?, ?, ?, ?, ?, ?)', id, fileId, `${fileId}.png`, 'image/png', 'Sunset', taken)
      mkdirSync(join(dataDir, 'panels', id, 'scheduler-images'), { recursive: true })
      writeFileSync(join(dataDir, 'panels', id, 'scheduler-images', `${fileId}.png`), data)
    }
    run("update panels set rotation = 270 where id = 'aaa'")
    const playlist = (id: number, panel: string, name: string, cursor: number, at: string | null) =>
      run('insert into panel_playlists (id, panel_id, name, cursor, taken_at) values (?, ?, ?, ?, ?)', id, panel, name, cursor, at)
    playlist(3, 'aaa', 'Art', 1, taken)
    playlist(5, 'aaa', 'Family', 0, null)
    playlist(8, 'bbb', 'art', 0, null) // the name of one there is, in another case
    run("insert into playlist_entries (id, playlist_id, position, type, image) values (10, 3, 0, 'image', ?)", fileId)
    run("insert into playlist_entries (id, playlist_id, position, type, url) values (11, 3, 1, 'url', 'http://127.0.0.1:1/a.jpg')")
    run("insert into playlist_entries (id, playlist_id, position, type, url) values (12, 8, 0, 'url', 'http://127.0.0.1:1/b.jpg')")
    const entry = (id: number, panel: string, type: string, picked: number | null, image: string | null = null) =>
      run('insert into scheduler_entries (id, panel_id, position, type, cron, playlist, image) values (?, ?, ?, ?, ?, ?, ?)', id, panel, id, type, '0 7 * * *', picked, image)
    entry(20, 'aaa', 'playlist', null)
    entry(21, 'aaa', 'playlist', 5)
    entry(22, 'aaa', 'wake', null)
    entry(23, 'bbb', 'playlist', null)
    entry(24, 'bbb', 'image', null, fileId)
    const followed = {
      standby: 'wifi',
      entries: [
        { id: 22, type: 'wake', cron: '0 7 * * *', image: null, url: null, playlist: null, setAt: null, takenAt: null, options: {} },
        { id: 20, type: 'playlist', cron: '0 7 * * *', image: null, url: null, playlist: null, setAt: null, takenAt: null, options: { layout: { type: 'fill' } } },
      ],
    }
    run('insert into panel_state (panel_id, scheduler) values (?, ?)', 'aaa', JSON.stringify(followed))
    run('insert into panel_state (panel_id) values (?)', 'bbb')
    old.close()

    const ctx = createContext({ dataDir, env: {}, app: { log: () => {}, download: () => Promise.reject(new Error('no')) } })
    try {
      expect(ctx.playlists.list()).toEqual([
        { id: 3, name: 'Art', orientation: 'portrait' }, // as the panel showing it
        { id: 5, name: 'Family', orientation: 'portrait' },
        { id: 8, name: 'art (#8)', orientation: 'landscape' },
      ])
      expect(ctx.playlists.entries({ id: 3 })).toMatchObject([{ id: 10, image: fileId }, { id: 11, url: 'http://127.0.0.1:1/a.jpg' }])
      expect(ctx.playlists.entries({ id: 8 })).toMatchObject([{ id: 12 }])
      expect(ctx.playlistRotation.position('aaa', 3)).toEqual({ cursor: 1, lastTakenAt: taken, skipped: [], random: false, order: [10, 11], active: 0 })
      expect(ctx.playlistRotation.position('bbb', 3)).toEqual({ cursor: 0, lastTakenAt: null, skipped: [], random: false, order: [10, 11], active: 0 })
      // An entry that picked none picks its panel's first; the others are as they were.
      expect(ctx.schedulers.get('aaa').entries.map((e) => [e.id, e.playlist])).toEqual([[20, 3], [21, 5], [22, null]])
      expect(ctx.schedulers.get('bbb').entries.map((e) => [e.id, e.playlist, e.image])).toEqual([[23, 8, null], [24, null, fileId]])
      const { scheduler } = ctx.states.get('aaa')
      expect(scheduler).toMatchObject({ standby: 'wifi', entries: [{ id: 22, playlist: null }, { id: 20, playlist: 3, options: { layout: { type: 'fill' } } }] })
      expect(ctx.states.get('bbb').scheduler).toBeNull()

      // The picture, also once the panels' own copies are pruned.
      expect(ctx.pictures.list(null)).toMatchObject([{ fileId, title: 'Sunset' }])
      ctx.playlists.create('New')
      expect(ctx.pictures.list('aaa')).toEqual([])
      expect(existsSync(join(dataDir, 'panels', 'aaa', 'scheduler-images', `${fileId}.png`))).toBe(false)
      expect(ctx.pictures.source('aaa', fileId)).toEqual(data)
      expect(ctx.pictures.list('bbb')).toHaveLength(1) // its scheduler shows it
      expect(ctx.db.$client.pragma('foreign_key_check')).toEqual([])
      expect(ctx.db.$client.prepare("select name from sqlite_master where name like '%panel_playlists%'").all()).toEqual([])
    } finally {
      ctx.db.$client.close()
    }
  })
})

/** Reads a migration file and runs its statements the way the migrator does. */
const sql = (file: string) => readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8')
const runMigration = (sqlite: Database.Database, file: string) => {
  for (const statement of sql(file).split('--> statement-breakpoint').map((part) => part.trim()).filter(Boolean)) sqlite.exec(statement)
}

describe('the panel-name migration', () => {
  it('keeps the first of the panels sharing a name and suffixes the later ones, then indexes the name uniquely', () => {
    const sqlite = new Database(':memory:')
    sqlite.exec(sql('0000_init.sql')) // the schema as it was before this change
    const insert = sqlite.prepare('insert into panels (id, name, host, render_options, created_at) values (?, ?, ?, \'{}\', ?)')
    insert.run('a', 'Hall', '10.0.0.1', '2026-01-01T00:00:00Z')
    insert.run('b', 'hall', '10.0.0.2', '2026-01-01T00:00:00Z')
    insert.run('c', 'HALL', '10.0.0.3', '2026-01-01T00:00:00Z')

    runMigration(sqlite, '0006_unique_panel_names.sql')

    // The first panel keeps the name; the others get a suffix, so the unique
    // index can be built and nothing was lost.
    expect(sqlite.prepare('select id, name from panels order by rowid').all()).toEqual([
      { id: 'a', name: 'Hall' },
      { id: 'b', name: 'hall (2)' },
      { id: 'c', name: 'HALL (3)' },
    ])
    expect((sqlite.prepare("select count(*) as n from sqlite_master where type = 'index' and name = 'panels_unique_name'").get() as { n: number }).n).toBe(1)
    // The index holds, case-insensitive: a duplicate is refused by the database.
    expect(() => insert.run('d', 'hall', '10.0.0.4', '2026-01-01T00:00:00Z')).toThrow()
    // The aliases table exists, keyed to its panel, with no aliases yet.
    expect((sqlite.prepare("select count(*) as n from sqlite_master where type = 'table' and name = 'panel_name_aliases'").get() as { n: number }).n).toBe(1)
    expect((sqlite.prepare('select count(*) as n from panel_name_aliases').get() as { n: number }).n).toBe(0)
    sqlite.close()
  })
})
