import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, describe, expect, it } from 'vitest'
import { migrationsFolder } from '../src/lib/db.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The migrations up to and including `last` (its tag's number), as a folder of their own. */
function migrationsUpTo(last: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'))
  dirs.push(dir)
  cpSync(migrationsFolder(), dir, { recursive: true })
  const journalFile = join(dir, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { idx: number }[] }
  journal.entries = journal.entries.filter((e) => e.idx <= last)
  writeFileSync(journalFile, JSON.stringify(journal))
  return dir
}

describe('migration 0014: render options', () => {
  it('turns the light at a panel and the presentation of its entries into render options', () => {
    const sqlite = new Database(':memory:')
    const db = drizzle(sqlite)
    migrate(db, { migrationsFolder: migrationsUpTo(13) })

    const at = '2026-12-01T00:00:00.000Z'
    sqlite.prepare('INSERT INTO panels (id, name, host, created_at, room_lux) VALUES (?, ?, ?, ?, ?)').run('lit', 'Lit', '10.0.0.5', at, 28)
    sqlite.prepare('INSERT INTO panels (id, name, host, created_at) VALUES (?, ?, ?, ?)').run('dark', 'Dark', '10.0.0.6', at)
    const entry = sqlite.prepare(
      "INSERT INTO scheduler_entries (panel_id, position, type, cron, presentation_type, presentation_config) VALUES ('lit', ?, 'wake', '0 7 * * *', ?, ?)",
    )
    entry.run(0, 'mat', '{"colour":"cream","margin":30}')
    entry.run(1, 'fill', '{}')
    const followed = {
      standby: 'deep',
      entries: [
        { type: 'wake', cron: '0 7 * * *', presentationType: 'mat', presentationConfig: { colour: 'black', margin: 10 } },
        { type: 'wake', cron: '0 9 * * *', presentationType: 'fill', presentationConfig: {} },
      ],
    }
    sqlite.prepare('INSERT OR REPLACE INTO panel_state (panel_id, scheduler) VALUES (?, ?)').run('lit', JSON.stringify(followed))

    migrate(db, { migrationsFolder: migrationsFolder() })

    const panels = sqlite.prepare('SELECT id, render_options AS options FROM panels ORDER BY id').all() as { id: string; options: string }[]
    expect(panels.map((p) => [p.id, JSON.parse(p.options)])).toEqual([
      ['dark', {}],
      ['lit', { lift: { roomLux: 28 } }],
    ])
    const entries = sqlite.prepare('SELECT render_options AS options FROM scheduler_entries ORDER BY position').all() as { options: string }[]
    expect(entries.map((e) => JSON.parse(e.options))).toEqual([
      { layout: { type: 'mat', mat: { colour: 'cream', margin: 30 } } },
      { layout: { type: 'fill' } },
    ])
    const { scheduler } = sqlite.prepare("SELECT scheduler FROM panel_state WHERE panel_id = 'lit'").get() as { scheduler: string }
    expect(JSON.parse(scheduler)).toEqual({
      standby: 'deep',
      entries: [
        { type: 'wake', cron: '0 7 * * *', options: { layout: { type: 'mat', mat: { colour: 'black', margin: 10 } } } },
        { type: 'wake', cron: '0 9 * * *', options: { layout: { type: 'fill' } } },
      ],
    })
    const columns = (table: string) => (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
    expect(columns('panels')).not.toContain('room_lux')
    expect(columns('scheduler_entries')).not.toContain('presentation_type')
    expect(columns('scheduler_entries')).not.toContain('presentation_config')
  })
})

describe('migration 0020: multiple playlists', () => {
  it("turns each panel's playlist into its playlist “Playlist”, with its entries and rotation", () => {
    const sqlite = new Database(':memory:')
    sqlite.pragma('foreign_keys = ON') // as openDb runs the migrations
    const db = drizzle(sqlite)
    migrate(db, { migrationsFolder: migrationsUpTo(19) })

    const at = '2026-12-01T00:00:00.000Z'
    const panel = sqlite.prepare('INSERT INTO panels (id, name, host, created_at) VALUES (?, ?, ?, ?)')
    panel.run('a', 'A', '10.0.0.5', at)
    panel.run('b', 'B', '10.0.0.6', at)
    panel.run('c', 'C', '10.0.0.7', at)
    // a: a playlist that has rotated; b: entries but no rotation row yet; c: none at all.
    sqlite.prepare("INSERT INTO panel_playlists (panel_id, cursor, taken_at) VALUES ('a', 1, ?)").run(at)
    const entry = sqlite.prepare("INSERT INTO playlist_entries (panel_id, position, type, image, url) VALUES (?, ?, ?, ?, ?)")
    entry.run('a', 0, 'image', 'f1', null)
    entry.run('a', 1, 'url', null, 'https://example.com/a.jpg')
    entry.run('b', 0, 'image', 'f2', null)
    const before = sqlite.prepare('SELECT id FROM playlist_entries ORDER BY id').all() as { id: number }[]

    migrate(db, { migrationsFolder: migrationsFolder() })

    const playlists = sqlite.prepare('SELECT id, panel_id AS panelId, name, cursor, taken_at AS takenAt FROM panel_playlists ORDER BY panel_id').all() as { id: number }[]
    expect(playlists).toEqual([
      { id: expect.any(Number), panelId: 'a', name: 'Playlist', cursor: 1, takenAt: at },
      { id: expect.any(Number), panelId: 'b', name: 'Playlist', cursor: 0, takenAt: null },
    ])
    const [a, b] = playlists as [{ id: number }, { id: number }]
    const entries = sqlite.prepare('SELECT id, playlist_id AS playlistId, position, type FROM playlist_entries ORDER BY id').all()
    expect(entries).toEqual([
      { ...before[0], playlistId: a.id, position: 0, type: 'image' },
      { ...before[1], playlistId: a.id, position: 1, type: 'url' },
      { ...before[2], playlistId: b.id, position: 0, type: 'image' },
    ])
    const columns = (table: string) => (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
    expect(columns('playlist_entries')).not.toContain('panel_id')
    expect(columns('scheduler_entries')).toContain('playlist')
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    // Names are unique per panel, ignoring case.
    expect(() => sqlite.prepare("INSERT INTO panel_playlists (panel_id, name) VALUES ('a', 'PLAYLIST')").run()).toThrow(/UNIQUE/)
    // A panel removed takes its playlists and their entries with it.
    sqlite.prepare("DELETE FROM panels WHERE id = 'a'").run()
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM playlist_entries').get()).toEqual({ n: 1 })
  })
})
