import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../src/lib/db.js'
import { migratePlaylists } from '../../src/lib/migrate-playlists.js'
import { panelDir, playlistDir } from '../../src/lib/panel-app/paths.js'

/** A database from before the global playlists (0000), then 0001's renames: the state a real upgrade starts from. */
const sql = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')

let dataDir: string
let db: Database.Database

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'em32dx-migrate-'))
  db = new Database(join(dataDir, 'app.db'))
  db.pragma('foreign_keys = ON')
  db.exec(sql('0000_init.sql'))
  db.exec(sql('0001_playlists_global.sql'))
})

afterEach(() => {
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const panel = (id: string, name: string) =>
  db.prepare('INSERT INTO panels (id, name, host, render_options, created_at) VALUES (?, ?, ?, ?, ?)').run(id, name, 'host', '{}', '2026-10-01T00:00:00.000Z')

describe('migrating the old per-panel playlists to global ones', () => {
  it('copies the playlists, their per-panel cursors, entries and pictures, and drops the old tables', () => {
    panel('p1', 'One')
    panel('p2', 'Two')

    // Two panels each had a "Kitchen": the second gets a disambiguated name.
    db.prepare('INSERT INTO panel_playlists_legacy (id, panel_id, name, cursor, taken_at) VALUES (?, ?, ?, ?, ?)').run(1, 'p1', 'Kitchen', 1, '2026-10-28T12:00:00.000Z')
    db.prepare('INSERT INTO panel_playlists_legacy (id, panel_id, name, cursor, taken_at) VALUES (?, ?, ?, ?, ?)').run(2, 'p2', 'Kitchen', 0, null)

    // The first playlist has an image and a url; the second shows the same image file again.
    db.prepare('INSERT INTO playlist_entries_legacy (id, playlist_id, position, type, image, url, render_options) VALUES (?, ?, ?, ?, ?, ?, ?)').run(1, 1, 0, 'image', 'file1', null, '{}')
    db.prepare('INSERT INTO playlist_entries_legacy (id, playlist_id, position, type, image, url, render_options) VALUES (?, ?, ?, ?, ?, ?, ?)').run(2, 1, 1, 'url', null, 'https://example.com/b.jpg', '{}')
    db.prepare('INSERT INTO playlist_entries_legacy (id, playlist_id, position, type, image, url, render_options) VALUES (?, ?, ?, ?, ?, ?, ?)').run(3, 2, 0, 'image', 'file1', null, '{}')

    // Pictures: the shared one belongs to the playlist after the migration; the other stays with its panel.
    db.prepare('INSERT INTO scheduler_images_legacy (panel_id, file_id, file_name, mime, title, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)').run('p1', 'file1', 'file1.png', 'image/png', 'a', '2026-10-28T10:00:00.000Z')
    db.prepare('INSERT INTO scheduler_images_legacy (panel_id, file_id, file_name, mime, title, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)').run('p2', 'file1', 'file1.png', 'image/png', 'b', '2026-10-28T10:00:00.000Z')
    db.prepare('INSERT INTO scheduler_images_legacy (panel_id, file_id, file_name, mime, title, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)').run('p1', 'file2', 'file2.png', 'image/png', 'c', '2026-10-28T10:00:00.000Z')

    // A scheduler entry on p2 picks the second playlist; it is copied with its FK to the global playlist.
    db.prepare('INSERT INTO scheduler_entries_legacy (id, panel_id, position, type, cron, image, url, playlist, render_options, set_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(1, 'p2', 0, 'playlist', '0 7 * * *', null, null, 2, '{}', '2026-10-28T09:00:00.000Z')

    // The bytes of a playlist-owned picture live in the panel that had them; the migration copies them into playlists/<id>/.
    mkdirSync(join(panelDir(dataDir, 'p1'), 'scheduler-images'), { recursive: true })
    mkdirSync(join(panelDir(dataDir, 'p2'), 'scheduler-images'), { recursive: true })
    writeFileSync(join(panelDir(dataDir, 'p1'), 'scheduler-images', 'file1.png'), Buffer.from('one'))
    writeFileSync(join(panelDir(dataDir, 'p2'), 'scheduler-images', 'file1.png'), Buffer.from('two'))
    writeFileSync(join(panelDir(dataDir, 'p1'), 'scheduler-images', 'file2.png'), Buffer.from('panel'))

    const legacy = { $client: db, transaction: (fn: () => void) => db.transaction(fn)() } as unknown as Db
    migratePlaylists(legacy, dataDir)

    // Names unique globally, the duplicate disambiguated; the old ids are kept.
    expect(db.prepare('SELECT id, name FROM playlists ORDER BY id').all()).toEqual([
      { id: 1, name: 'Kitchen' },
      { id: 2, name: 'Kitchen (2)' },
    ])
    // Each panel keeps its own cursor and last-taken time.
    expect(db.prepare('SELECT panel_id, playlist_id, cursor, taken_at FROM panel_playlist_rotation ORDER BY panel_id, playlist_id').all()).toEqual([
      { panel_id: 'p1', playlist_id: 1, cursor: 1, taken_at: '2026-10-28T12:00:00.000Z' },
      { panel_id: 'p2', playlist_id: 2, cursor: 0, taken_at: null },
    ])
    // Entries and the scheduler entry (its playlist now global) are copied.
    expect(db.prepare('SELECT id, playlist_id, position, type, image, url FROM playlist_entries ORDER BY id').all()).toEqual([
      { id: 1, playlist_id: 1, position: 0, type: 'image', image: 'file1', url: null },
      { id: 2, playlist_id: 1, position: 1, type: 'url', image: null, url: 'https://example.com/b.jpg' },
      { id: 3, playlist_id: 2, position: 0, type: 'image', image: 'file1', url: null },
    ])
    expect(db.prepare('SELECT playlist FROM scheduler_entries WHERE id = 1').get()).toEqual({ playlist: 2 })

    // The shared picture is playlist-owned (the oldest playlist that shows it); the other stays panel-owned.
    const images = db.prepare('SELECT panel_id, playlist_id, file_id FROM scheduler_images ORDER BY file_id, panel_id').all() as { panel_id: string | null; playlist_id: number | null; file_id: string }[]
    expect(images).toContainEqual({ panel_id: null, playlist_id: 1, file_id: 'file1' })
    expect(images).toContainEqual({ panel_id: 'p1', playlist_id: null, file_id: 'file2' })

    // Its bytes are copied into the playlist's folder, the panel's own untouched.
    expect(existsSync(join(playlistDir(dataDir, 1), 'file1.png'))).toBe(true)
    expect(existsSync(join(panelDir(dataDir, 'p1'), 'scheduler-images', 'file2.png'))).toBe(true)

    // The old tables are gone, and a second run is a no-op (no legacy tables).
    for (const table of ['panel_playlists_legacy', 'playlist_entries_legacy', 'scheduler_images_legacy', 'scheduler_entries_legacy'])
      expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)).toBeUndefined()
    expect(() => migratePlaylists(legacy, dataDir)).not.toThrow()
  })
})