import type { AppStatus } from '../api-schemas.js'
import type { CertificateStore } from '../certificates/store.js'
import type { Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import type { Settings } from '../settings.js'
import { toIso } from '../time.js'
import { PanelAppError } from './errors.js'
import type { AppPackages } from './packages.js'
import type { PanelDevice } from './panel-device.js'
import type { PanelLog } from './store/panel-log.js'
import type { PanelStateStore } from './state-store.js'
import type { PanelStatus } from './status.js'

export interface InstallerParts {
  settings: Settings
  certs: CertificateStore
  packages: AppPackages
  device: PanelDevice
  states: PanelStateStore
  panelLog: PanelLog
  status: PanelStatus
  clock: Clock
  log: (panelId: string, message: string) => void
}

/** Getting the app onto a panel: its package built, the launcher pointed at it and the app started over MDC. */
export class AppInstaller {
  constructor(private readonly p: InstallerParts) {}

  /**
   * Initializes the panel: points its launcher at this panel's app and selects
   * the Custom source, so it downloads and installs the package (when the
   * version differs) and starts the app at once. Wakes it when it does not
   * answer and its MAC is known (`waking`), and reads the MAC for the next time.
   */
  async install(panel: Panel, { waking = true } = {}): Promise<AppStatus> {
    const { settings, certs, packages, device, states, panelLog, status, clock, log } = this.p
    settings.requirePublicUrl()
    if (!certs.present()) throw new PanelAppError('no signing certificates yet: upload them on the Certificates page first')
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
    if (!packages.ensure(panel)) throw new PanelAppError('the app package could not be built')
    await device.session(
      panel,
      async (mdc) => {
        try {
          const mac = await mdc.macAddress()
          if (mac !== panel.mac) device.storeMac(panel.id, mac)
        } catch (err) {
          log(panel.id, `reading the MAC failed: ${(err as Error).message}`)
        }
        try {
          device.storeRotation(panel.id, await mdc.rotation())
        } catch (err) {
          log(panel.id, `reading the screen rotation failed: ${(err as Error).message}`)
        }
        await device.startApp(mdc, panel.id)
      },
      { waking },
    )
    const runtime = states.runtime(panel.id)
    runtime.unanswered++
    runtime.kickedAt = clock.now() // a start: the launcher's question right after it needs none
    states.update(panel.id, (s) => {
      s.asleep = false
      s.installedAt = toIso(clock.now())
    })
    panelLog.add(panel.id, 'install', JSON.stringify({ url: packages.appUrl(panel.id) }))
    log(panel.id, `launcher pointed at ${packages.appUrl(panel.id)} and the app started`)
    return status.of(panel)
  }
}
