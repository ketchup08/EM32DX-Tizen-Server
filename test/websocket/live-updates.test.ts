import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { type Context, createContext } from '../../src/lib/context.js'
import type { PanelActivityState } from '../../src/lib/panel-app/lifecycle/activity.js'
import type { LiveMessage } from '../../src/lib/websocket/messages.js'
import { SETTLE_MS } from '../../src/lib/websocket/live-updates.js'
import { WS_PATH } from '../../src/lib/websocket/hub.js'
import { tempDir, testCertificates } from '../helpers/certs.js'

/** What one client got, after the hub's hello. */
type Client = { ws: WebSocket; messages: LiveMessage[] }

const ACTIVITY: PanelActivityState = {
  phase: 'downloading',
  since: '2026-12-17T13:00:00.000Z',
  label: 'Downloading the picture',
  detail: 'The panel is getting “Sunset” from the server.',
  steps: [{ key: 'app', at: '2026-12-17T12:59:00.000Z', label: 'App connected' }],
  image: { fileId: 'f1', title: 'Sunset', loaded: 3, total: 9 },
  wakeAt: null,
}

const of = <T extends LiveMessage['type']>(c: Client, type: T) => c.messages.filter((m): m is Extract<LiveMessage, { type: T }> => m.type === type)
/** Long enough for a settled change to have gone out. */
const settled = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS * 4))

describe('the live updates', () => {
  let ctx: Context
  let server: ReturnType<typeof createServer>
  let port: number
  const sockets: WebSocket[] = []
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

  afterEach(() => {
    for (const ws of sockets.splice(0)) ws.terminate()
  })

  afterAll(async () => {
    ctx.live.close()
    for (const sock of serverSockets) sock.destroy()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    cleanup()
  })

  /** A client, connected and greeted; its messages from then on. */
  async function client(): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`)
    sockets.push(ws)
    const all: LiveMessage[] = []
    ws.on('message', (data) => all.push(JSON.parse(String(data)) as LiveMessage))
    await vi.waitFor(() => expect(all[0]?.type).toBe('hello'))
    all.shift()
    return { ws, messages: all }
  }

  it('sends a panel added', async () => {
    const c = await client()
    const panel = ctx.panels.add({ name: 'Hall', host: '10.0.0.5', pin: null })

    await vi.waitFor(() => expect(of(c, 'panel')).toHaveLength(1))
    const [pushed] = of(c, 'panel')
    expect(pushed!.panel.panel).toMatchObject({ id: panel.id, name: 'Hall', pinSet: false })
    expect(pushed!.panel.panel).not.toHaveProperty('pin')
    expect(pushed!.panel.status.scheduler).toBeDefined()
    expect(of(c, 'playlists')).toHaveLength(0)
  })

  it('sends a panel once for a burst of changes, as it is after the last', async () => {
    const panel = ctx.panels.add({ name: 'Study', host: '10.0.0.6', pin: null })
    await settled()
    const c = await client()

    ctx.panels.update(panel.id, { name: 'Study 2', host: '10.0.0.6' })
    ctx.events.emit({ type: 'pictureDrawn', panelId: panel.id, fileId: 'f1' })

    await vi.waitFor(() => expect(of(c, 'panel')).toHaveLength(1))
    await settled()
    expect(of(c, 'panel')).toHaveLength(1)
    expect(of(c, 'panel')[0]!.panel.panel.name).toBe('Study 2')
  })

  it('sends the playlists once they changed, and every panel with where it is in them', async () => {
    await settled()
    const c = await client()
    const count = ctx.panels.list().length

    const list = ctx.playlists.create('Morning')
    ctx.playlists.addEntry(list.id, { type: 'url', url: 'http://127.0.0.1:1/a.jpg' })

    await vi.waitFor(() => expect(of(c, 'panel')).toHaveLength(count))
    expect(of(c, 'playlists')).toHaveLength(1)
    expect(of(c, 'playlists')[0]!.playlists).toMatchObject([{ id: list.id, name: 'Morning', entries: [{ type: 'url', picture: null }] }])
    expect(of(c, 'panel')[0]!.panel.status.playlists).toMatchObject([{ id: list.id, active: 0, cursor: 0, lastTakenAt: null, next: { type: 'url' } }])
  })

  it('sends what a panel is doing at once, without the panel', async () => {
    const panel = ctx.panels.add({ name: 'Kitchen', host: '10.0.0.7', pin: null })
    await settled()
    const c = await client()

    ctx.events.emit({ type: 'activityChanged', panelId: panel.id, activity: ACTIVITY })

    await vi.waitFor(() => expect(of(c, 'activity')).toHaveLength(1))
    expect(of(c, 'activity')[0]).toEqual({ type: 'activity', panelId: panel.id, activity: ACTIVITY })
    await settled()
    expect(of(c, 'panel')).toHaveLength(0)
  })

  it('sends a removed panel, and nothing more about it', async () => {
    const panel = ctx.panels.add({ name: 'Attic', host: '10.0.0.8', pin: null })
    await settled()
    const c = await client()

    ctx.panels.setRotation(panel.id, 270) // due to go out...
    ctx.panels.remove(panel.id) // ...but removed first

    await vi.waitFor(() => expect(of(c, 'panelRemoved')).toEqual([{ type: 'panelRemoved', panelId: panel.id }]))
    await settled()
    expect(of(c, 'panel')).toHaveLength(0)
  })

  it('sends new certificates, and every panel again', async () => {
    const c = await client()
    const count = ctx.panels.list().length

    ctx.certs.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true })

    await vi.waitFor(() => expect(of(c, 'certificates')).toHaveLength(1))
    expect(of(c, 'certificates')[0]!.certificates).toMatchObject({ present: true, duids: ['ABCDEFGHIJ12'] })
    await vi.waitFor(() => expect(of(c, 'panel')).toHaveLength(count))
  })

  it('works nothing out while no client listens', async () => {
    await vi.waitFor(() => expect(ctx.websocket.hasClients).toBe(false))
    const of_ = vi.spyOn(ctx.status, 'of')
    const panel = ctx.panels.add({ name: 'Garage', host: '10.0.0.9', pin: null })
    ctx.events.emit({ type: 'pictureDrawn', panelId: panel.id, fileId: 'f1' })
    await settled()
    expect(of_).not.toHaveBeenCalled()
    of_.mockRestore()
  })
})
