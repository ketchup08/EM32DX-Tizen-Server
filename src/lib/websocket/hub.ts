/*
 * The server's updates going out over WebSocket: every panel event, to every
 * client connected at /ws, as JSON. One hub per server; it takes the
 * connections over the HTTP server's 'upgrade' event (src/index.ts in
 * production, the plugin in vite.config.ts in dev), so both run the same code.
 */

import { type IncomingMessage } from 'node:http'
import { type Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type WebSocket as Client } from 'ws'
import type { PanelEvents } from '../panel-app/events.js'
import { nowIso } from '../time.js'

/** The path clients connect to. */
export const WS_PATH = '/ws'

/** An HTTP server that emits 'upgrade' (http, https, or http2). */
type UpgradableServer = {
  on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown
}

export class WebSocketHub {
  private readonly wss: WebSocketServer
  private readonly clients = new Set<Client>()

  constructor() {
    this.wss = new WebSocketServer({ noServer: true })
    this.wss.on('connection', (ws) => {
      this.clients.add(ws)
      // A client that vanishes (a closed tab, a sleeping laptop) ends in close or error; either drops it.
      ws.on('close', () => this.clients.delete(ws))
      ws.on('error', () => this.clients.delete(ws))
      ws.send(JSON.stringify({ at: nowIso(), type: 'hello' }))
    })
  }

  /** Takes the connections to `path`; upgrades for anything else go on untouched (Vite's HMR has those). */
  attach(server: UpgradableServer, path: string = WS_PATH): void {
    server.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket, head, path))
  }

  /** Answers one upgrade request; those not for `path` are left alone. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, path: string = WS_PATH): void {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    if (pathname !== path) return
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req))
  }

  /** Every event goes to every client; a client tells the types apart by `type`. */
  subscribe(events: PanelEvents): void {
    events.onAny((e) => {
      const text = JSON.stringify(e)
      for (const client of this.clients) if (client.readyState === WebSocket.OPEN) client.send(text)
    })
  }

  /** Closes every connection (a dev-server reload: the clients reconnect to the new hub). */
  close(): void {
    for (const client of this.clients) client.close()
    this.clients.clear()
    this.wss.close()
  }
}