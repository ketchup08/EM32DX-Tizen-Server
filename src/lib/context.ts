import { join, resolve } from 'node:path'
import { CertificateStore } from './certificates/store.js'
import { type Db, openDb } from './db.js'
import { PanelApps, type PanelAppsOptions } from './panel-app/service.js'
import { Supervisor } from './panel-app/supervisor.js'
import { PanelRegistry } from './panels/registry.js'
import { Settings } from './settings.js'

/** Everything the routes work with; one per server (and one per test). */
export interface Context {
  dataDir: string
  db: Db
  settings: Settings
  panels: PanelRegistry
  certs: CertificateStore
  apps: PanelApps
  /** Keeps the panels' apps running; started by the server (src/app.ts), not here. */
  supervisor: Supervisor
}

export interface ContextOptions {
  /** Defaults to DATA_DIR, else ./data. */
  dataDir?: string
  /** ':memory:' for tests; defaults to <dataDir>/em32dx.db. */
  dbPath?: string
  env?: NodeJS.ProcessEnv
  apps?: PanelAppsOptions
}

export function createContext(options: ContextOptions = {}): Context {
  const env = options.env ?? process.env
  const dataDir = resolve(options.dataDir ?? env.DATA_DIR ?? 'data')
  const db = openDb(options.dbPath ?? join(dataDir, 'em32dx.db'))
  const settings = new Settings(env)
  const certs = new CertificateStore(db, dataDir)
  const panels = new PanelRegistry(db)
  const apps = new PanelApps(db, dataDir, settings, certs, options.apps)
  apps.moveLegacyPictures()
  return {
    dataDir,
    db,
    settings,
    panels,
    certs,
    apps,
    supervisor: new Supervisor(panels, apps, { log: options.apps?.log }),
  }
}
