/*
 * What the web UI shows, pushed to it as it changes (messages.ts): a panel
 * with its status after anything about the panel happened, its activity at
 * once, a removed panel, the playlists, the certificates. What triggers
 * these is wired in panelApp() (src/lib/context.ts). The data goes out as
 * it is when it is sent, not as it was when the change happened: a burst of
 * changes to one panel (an app's report, a scheduler saved) settles for
 * SETTLE_MS and goes out once.
 */

import { panelWithStatus, playlistViews, type PlaylistSources } from '../api-views.js'
import type { CertificateStore } from '../certificates/store.js'
import type { PanelEvent } from '../panel-app/events.js'
import type { PanelStatus } from '../panel-app/status.js'
import type { PanelRegistry } from '../panels/registry.js'
import type { WebSocketHub } from './hub.js'

/** How long changes to one panel gather before it goes out. */
export const SETTLE_MS = 25

export interface LiveSources extends PlaylistSources {
  panels: PanelRegistry
  status: PanelStatus
  certs: CertificateStore
}

export class LiveUpdates {
  private readonly due = new Map<string, ReturnType<typeof setTimeout>>()
  /** The playlists are due to go out. */
  private playlistsDue: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly hub: WebSocketHub,
    private readonly p: LiveSources,
    private readonly log: (panelId: string, message: string) => void = () => {},
    private readonly settleMs = SETTLE_MS,
  ) {}

  /**
   * Something happened: a panel's activity goes out at once, anything else
   * sends the panel again. An edited playlist sends the playlists and every
   * panel (each says where it is in them); a url picture downloaded sends the
   * playlists too, which may show it.
   */
  panelEvent(e: PanelEvent): void {
    if (e.type === 'playlistChanged') {
      this.playlistsChanged()
      if (this.hub.hasClients) for (const panel of this.p.panels.list()) this.panelChanged(panel.id)
      return
    }
    if (e.type === 'urlPictureStored') this.playlistsChanged()
    if (e.type === 'activityChanged') this.hub.broadcast({ type: 'activity', panelId: e.panelId, activity: e.activity })
    else this.panelChanged(e.panelId)
  }

  /** The playlists go out once their changes settled. */
  playlistsChanged(): void {
    if (!this.hub.hasClients || this.playlistsDue) return
    this.playlistsDue = setTimeout(() => {
      this.playlistsDue = undefined
      try {
        this.hub.broadcast({ type: 'playlists', playlists: playlistViews(this.p) })
      } catch (err) {
        this.log('playlists', `live update: ${(err as Error).message}`)
      }
    }, this.settleMs)
    this.playlistsDue.unref?.()
  }

  /** The panel goes out once its changes settled. */
  panelChanged(panelId: string): void {
    if (!this.hub.hasClients || this.due.has(panelId)) return
    const timer = setTimeout(() => {
      this.due.delete(panelId)
      this.send(panelId)
    }, this.settleMs)
    timer.unref?.()
    this.due.set(panelId, timer)
  }

  panelRemoved(panelId: string): void {
    clearTimeout(this.due.get(panelId))
    this.due.delete(panelId)
    this.hub.broadcast({ type: 'panelRemoved', panelId })
  }

  /** New certificates: they go out, and every panel with them (its app is rebuilt for them). */
  certificatesChanged(): void {
    if (!this.hub.hasClients) return
    this.hub.broadcast({ type: 'certificates', certificates: this.p.certs.view() })
    for (const panel of this.p.panels.list()) this.panelChanged(panel.id)
  }

  /** Nothing more goes out (a dev-server reload). */
  close(): void {
    for (const timer of this.due.values()) clearTimeout(timer)
    this.due.clear()
    clearTimeout(this.playlistsDue)
    this.playlistsDue = undefined
  }

  private send(panelId: string): void {
    const panel = this.p.panels.get(panelId)
    if (!panel) return // removed meanwhile: panelRemoved went out
    try {
      this.hub.broadcast({ type: 'panel', panel: panelWithStatus(this.p.status, panel) })
    } catch (err) {
      this.log(panelId, `live update: ${(err as Error).message}`)
    }
  }
}
