/*
 * The server's updates going out over WebSocket: each LiveMessage
 * (messages.ts, sent by live-updates.ts) to every client connected at /ws, as
 * JSON, after a 'hello' on each connection. One hub per server; it takes the
 * connections over the HTTP server's 'upgrade' event (src/index.ts in
 * production, the plugin in vite.config.ts in dev), so both run the same code.
 */

import { type IncomingMessage } from 'node:http'
import { type Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type WebSocket as Client } from 'ws'
import { nowIso } from '../time.js'
import type { LiveMessage } from './messages.js'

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
      ws.send(JSON.stringify({ type: 'hello', at: nowIso() } satisfies LiveMessage))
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

  /** Whether anyone listens: with no client, there is nothing to work out. */
  get hasClients(): boolean {
    return this.clients.size > 0
  }

  /** One message to every client connected; a client tells the kinds apart by `type`. */
  broadcast(message: LiveMessage): void {
    if (!this.clients.size) return
    const text = JSON.stringify(message)
    for (const client of this.clients) if (client.readyState === WebSocket.OPEN) client.send(text)
  }

  /** Closes every connection (a dev-server reload: the clients reconnect to the new hub). */
  close(): void {
    for (const client of this.clients) client.close()
    this.clients.clear()
    this.wss.close()
  }
}