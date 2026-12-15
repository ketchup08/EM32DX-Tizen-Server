import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import appJs from '../../../panel-app/app.js?raw'
import configXml from '../../../panel-app/config.xml?raw'
import indexHtml from '../../../panel-app/index.html?raw'
import type { PackageInfo } from '../api-schemas.js'
import type { CertificateStore } from '../certificates/store.js'
import type { Clock } from '../clock.js'
import type { Db } from '../db.js'
import type { Panel } from '../panels/registry.js'
import { panelPackages } from '../schema.js'
import type { Settings } from '../settings.js'
import { toIso } from '../time.js'
import { panelDir } from './paths.js'
import { nextVersion, signPackage } from './signing.js'

/*
 * The panel's app package and where it is served. The server builds and
 * signs a package per panel (its config.js names the panel's URL), serves it
 * to the panel's launcher (sssp_config.xml + .wgt below appUrl), and the app
 * loads its logic (app.js) from the server at every start, so most changes
 * need no new package.
 */

export const WIDGET = 'EM32DX'
/** The app.js the server serves: a different one makes a running app load it at once. */
export const CODE_VERSION = createHash('sha256').update(appJs).digest('hex').slice(0, 10)

// The panel needs an icon; any small PNG will do (1x1 white).
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64')

export class AppPackages {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly settings: Settings,
    private readonly certs: CertificateStore,
    private readonly clock: Clock,
    private readonly log: (panelId: string, message: string) => void,
  ) {}

  /** What the panel's app takes as its server: every request it makes goes below it. */
  serverUrl(panelId: string): string {
    return `${this.settings.requirePublicUrl()}/p/${panelId}`
  }

  /** The launcher's Custom app URL: it fetches sssp_config.xml and the package below it. */
  appUrl(panelId: string): string {
    return `${this.serverUrl(panelId)}/panel/app`
  }

  path(panelId: string): string {
    return join(panelDir(this.dataDir, panelId), `${WIDGET}.wgt`)
  }

  /** The app's logic as the server serves it, with its version in front. */
  appCode(): string {
    return `window.FRAME_CODE = "${CODE_VERSION}";\n${appJs}`
  }

  info(panelId: string): PackageInfo | null {
    const row = this.db.select().from(panelPackages).where(eq(panelPackages.panelId, panelId)).get()
    if (!row || !existsSync(this.path(panelId))) return null
    const { panelId: _, ...info } = row
    return info
  }

  /** What goes into the package: the page, the fallback copy of the logic, config.xml with `version` and where the server is. */
  files(panel: Panel, version: string): Record<string, Uint8Array> {
    const config = configXml.replace(/version="[^"]*" viewmodes/, `version="${version}" viewmodes`)
    const where = `window.FRAME_SERVER = ${JSON.stringify(this.serverUrl(panel.id))};\nwindow.FRAME_BUILD = ${JSON.stringify(version)};\n`
    return {
      'app.js': Buffer.from(appJs),
      'config.js': Buffer.from(where),
      'config.xml': Buffer.from(config),
      'icon.png': ICON,
      'index.html': Buffer.from(indexHtml),
    }
  }

  /** What a package depends on; a change means a new one. Not app.js, which the app loads from the server anyway. */
  source(panel: Panel): string | null {
    const fingerprint = this.certs.fingerprint()
    const url = this.settings.publicUrl
    if (!fingerprint || !url) return null
    const digest = createHash('sha256')
    for (const part of [configXml, indexHtml, `${url}/p/${panel.id}`, fingerprint]) digest.update(createHash('sha256').update(part).digest())
    return digest.digest('hex').slice(0, 12)
  }

  /**
   * The package for the current files, address and certificates, built and
   * signed when it is missing or out of date (and the certificates and the
   * public URL are there). A new version makes the app reboot the panel to
   * install it at its next question.
   */
  ensure(panel: Panel): PackageInfo | null {
    const current = this.info(panel.id)
    const source = this.source(panel)
    if (source === null || current?.source === source) return current
    return this.build(panel, source, current?.version ?? null)
  }

  /**
   * The package again with the next version: the launcher installs it afresh
   * and starts it, the way out for an app it takes for running but that does
   * not run (Frame's _reinstall). Null without certificates or public URL.
   */
  rebuild(panel: Panel): PackageInfo | null {
    const source = this.source(panel)
    if (source === null) return null
    return this.build(panel, source, this.info(panel.id)?.version ?? null)
  }

  /** What the launcher reads to decide whether to install the package. */
  ssspConfig(panelId: string): string | null {
    const info = this.info(panelId)
    if (!info) return null
    return (
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<widget>\n<ver>${info.version}</ver>\n<size>${info.size}</size>\n` +
      `<widgetname>${WIDGET}</widgetname>\n<webtype>tizen</webtype>\n</widget>\n`
    )
  }

  private build(panel: Panel, source: string, previous: string | null): PackageInfo {
    const version = nextVersion(previous)
    const data = signPackage(this.files(panel, version), this.certs.identity('author'), this.certs.identity('distributor'))
    mkdirSync(panelDir(this.dataDir, panel.id), { recursive: true })
    const tmp = `${this.path(panel.id)}.part`
    writeFileSync(tmp, data)
    renameSync(tmp, this.path(panel.id))
    const info: PackageInfo = { version, size: data.length, source, builtAt: toIso(this.clock.now()) }
    this.db
      .insert(panelPackages)
      .values({ panelId: panel.id, ...info })
      .onConflictDoUpdate({ target: panelPackages.panelId, set: info })
      .run()
    this.log(panel.id, `app package ${version} (${data.length} bytes) built and signed`)
    return info
  }
}
