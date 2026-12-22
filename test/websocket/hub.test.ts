import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { type Context, createContext } from '../../src/lib/context.js'
import { WebSocketHub, WS_PATH } from '../../src/lib/websocket/hub.js'
import { tempDir } from '../helpers/certs.js'

/** A connected client and the messages it got (the hub's hello, then what was broadcast). */
type Client = { ws: WebSocket; messages: Record<string, unknown>[] }

function connect(url: string, sockets: WebSocket[]): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const messages: Client['messages'] = []
    sockets.push(ws)
    ws.on('message', (data) => messages.push(JSON.parse(String(data))))
    ws.on('open', () => resolve({ ws, messages }))
    ws.on('error', reject)
  })
}

describe('the WebSocket hub', () => {
  let ctx: Context
  let server: ReturnType<typeof createServer>
  let port: number
  const sockets: WebSocket[] = []
  // Every connection the server accepted, so teardown can destroy them all: an upgrade
  // the hub leaves alone (a path it does not serve) keeps its socket open otherwise.
  const serverSockets: Duplex[] = []
  let cleanup: () => void

  beforeAll(async () => {
    const tmp = tempDir()
    cleanup = tmp.cleanup
    ctx = createContext({ dataDir: tmp.dir, dbPath: ':memory:', env: { PUBLIC_URL: 'http://10.0.0.2:37291' }, app: { log: () => {} } })
    server = createServer((_req, res) => res.writeHead(404).end())
    server.on('connection', (sock) => serverSockets.push(sock))
    ctx.websocket.attach(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    for (const ws of sockets) ws.terminate()
    for (const sock of serverSockets) sock.destroy()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    cleanup()
  })

  const url = () => `ws://127.0.0.1:${port}${WS_PATH}`

  it('greets a client and sends every message to every client', async () => {
    const a = await connect(url(), sockets)
    const b = await connect(url(), sockets)

    await vi.waitFor(() => expect(a.messages).toHaveLength(1))
    expect(a.messages[0]).toMatchObject({ type: 'hello' })
    expect(typeof a.messages[0]!.at).toBe('string')
    expect(ctx.websocket.hasClients).toBe(true)

    ctx.websocket.broadcast({ type: 'panelRemoved', panelId: 'p1' })
    ctx.websocket.broadcast({ type: 'panelRemoved', panelId: 'p2' })

    await vi.waitFor(() => expect(b.messages).toHaveLength(3))
    await vi.waitFor(() => expect(a.messages).toHaveLength(3))
    expect(a.messages.slice(1)).toEqual([
      { type: 'panelRemoved', panelId: 'p1' },
      { type: 'panelRemoved', panelId: 'p2' },
    ])
  })

  it('leaves upgrades for other paths alone', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/elsewhere`)
    sockets.push(ws)
    const opened = await Promise.race([
      new Promise<boolean>((resolve) => {
        ws.once('open', () => resolve(true))
        ws.once('error', () => resolve(false))
      }),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 250)),
    ])
    expect(opened).toBe(false)
    ws.terminate()
  })

  it('close() closes every connection', async () => {
    const hub = new WebSocketHub()
    const server2 = createServer((_req, res) => res.writeHead(404).end())
    hub.attach(server2)
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve))
    const client = await connect(`ws://127.0.0.1:${(server2.address() as AddressInfo).port}${WS_PATH}`, sockets)
    const closed = new Promise<void>((resolve) => client.ws.once('close', () => resolve()))
    hub.close()
    await closed
    await new Promise<void>((resolve) => server2.close(() => resolve()))
  })
})