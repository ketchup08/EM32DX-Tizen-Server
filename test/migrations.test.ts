import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const sql = (file: string) => readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8')

/** Runs the migration file the way the migrator does: one statement at a time. */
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

    runMigration(sqlite, '0001_tiresome_wallop.sql')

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