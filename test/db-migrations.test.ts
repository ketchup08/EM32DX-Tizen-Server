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
