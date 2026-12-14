import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema.js'

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database }

/**
 * drizzle/ holds the migrations `npm run db:generate` writes. It is found
 * next to the code: two levels up from src/lib/ (development, tests) or one
 * up from dist/ (the built server), unless MIGRATIONS_DIR says otherwise.
 */
export function migrationsFolder(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.MIGRATIONS_DIR,
    fileURLToPath(new URL('../../drizzle', import.meta.url)),
    fileURLToPath(new URL('../drizzle', import.meta.url)),
    join(process.cwd(), 'drizzle'),
  ].filter((dir): dir is string => Boolean(dir))
  const found = candidates.find((dir) => existsSync(join(dir, 'meta', '_journal.json')))
  if (!found) throw new Error(`no database migrations found (looked in ${candidates.join(', ')}); set MIGRATIONS_DIR`)
  return found
}

/** Opens (creating if needed) the database and applies pending migrations. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const sqlite = new Database(path)
  sqlite.pragma('foreign_keys = ON')
  if (path !== ':memory:') sqlite.pragma('journal_mode = WAL')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: migrationsFolder() })
  return db
}


export function now(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}
