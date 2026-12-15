import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import type { PackageInfo } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { panelPackages } from '../../schema.js'
import { panelDir } from '../paths.js'

/** The widget's name: the package's file, and what the launcher installs. */
export const WIDGET = 'EM32DX'

/*
 * The panel's signed package: its row in `panel_packages` and its file
 * <panel>/EM32DX.wgt, handled together. Saved file first (written aside and
 * renamed, so the launcher never gets half a package), then row; a row
 * whose file is gone counts as no package.
 */
export class PackageRepo {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  get(panelId: string): PackageInfo | null {
    const row = this.db.select().from(panelPackages).where(eq(panelPackages.panelId, panelId)).get()
    if (!row || !existsSync(this.path(panelId))) return null
    const { panelId: _, ...info } = row
    return info
  }

  /** The package file, as the launcher downloads it. */
  read(panelId: string): Buffer | null {
    return this.get(panelId) ? readFileSync(this.path(panelId)) : null
  }

  save(panelId: string, info: PackageInfo, data: Uint8Array): void {
    mkdirSync(panelDir(this.dataDir, panelId), { recursive: true })
    const tmp = `${this.path(panelId)}.part`
    writeFileSync(tmp, data)
    renameSync(tmp, this.path(panelId))
    this.db.insert(panelPackages).values({ panelId, ...info }).onConflictDoUpdate({ target: panelPackages.panelId, set: info }).run()
  }

  path(panelId: string): string {
    return join(panelDir(this.dataDir, panelId), `${WIDGET}.wgt`)
  }
}
