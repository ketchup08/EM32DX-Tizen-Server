import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { CODE_VERSION, DEFAULT_IMAGE_TITLE, PanelApps, REBOOT_RETRY_MS, REBOOT_TRIES } from '../../src/lib/panel-app/service.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { tempDir, testCertificates } from '../helpers/certs.js'
import { type FakePanel, reply, startFakePanel } from '../helpers/fake-panel.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const URL_ = 'http://10.0.0.2:37291'

let ctx: Context
let env: NodeJS.ProcessEnv
let cleanup: () => void
let panel: Panel

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  ctx = createContext({
    dataDir: tmp.dir,
    dbPath: ':memory:',
    env: (env = { PUBLIC_URL: URL_ }),
    apps: { mdc: { commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} },
  })
  panel = ctx.panels.add({ name: 'Living room', host: '127.0.0.1', pin: '0000' })
})
afterEach(() => cleanup())

const withCerts = () => ctx.certs.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true })

describe('the package', () => {
  it('is not built without certificates', () => {
    expect(ctx.apps.ensurePackage(panel)).toBeNull()
    expect(ctx.apps.ssspConfig(panel.id)).toBeNull()
  })

  it('is built per panel, with the panel’s own server URL, and only rebuilt when its source changes', () => {
    withCerts()
    const first = ctx.apps.ensurePackage(panel)!
    expect(first.version).toBe('2.0.0')
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.0')

    const zip = unzipSync(readFileSync(ctx.apps.packagePath(panel.id)))
    expect(strFromU8(zip['config.js']!)).toContain(`window.FRAME_SERVER = "${URL_}/p/${panel.id}"`)
    expect(strFromU8(zip['config.js']!)).toContain('window.FRAME_BUILD = "2.0.0"')
    expect(strFromU8(zip['config.xml']!)).toContain('version="2.0.0" viewmodes')
    expect(zip['signature1.xml']).toBeDefined()

    expect(ctx.apps.ssspConfig(panel.id)).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<widget>\n<ver>2.0.0</ver>\n<size>${first.size}</size>\n` +
        '<widgetname>EM32DX</widgetname>\n<webtype>tizen</webtype>\n</widget>\n',
    )

    env.PUBLIC_URL = 'http://10.0.0.3:37291'
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.1')
    withCerts()
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.2')
  })
})

describe('answer', () => {
  it('sleeps an hour on battery, with the current picture', () => {
    ctx.apps.setImage(panel.id, PNG, 'image/png', 'Sunset')
    const now = new Date('2026-12-14T10:00:00Z')
    const answer = ctx.apps.answer(panel, { reason: 'wake', charging: false, shown: '' }, now)
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', code: CODE_VERSION, title: 'Sunset', redraw: false })
    expect(answer.wake_ms).toBe(now.getTime() + 60 * 60_000)
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${answer.file_id}.png`)
    expect(ctx.apps.state(panel.id)).toMatchObject({ active: true, asleep: true, wakeAt: '2026-12-14T11:00:00Z' })
  })

  it('gives a panel without a picture the default one, stored like an upload', () => {
    expect(ctx.apps.image(panel.id)).toBeNull()
    const answer = ctx.apps.answer(panel, { reason: 'start' })
    const stored = ctx.apps.image(panel.id)!
    expect(stored).toMatchObject({ title: DEFAULT_IMAGE_TITLE, mime: 'image/png' })
    expect(answer).toMatchObject({ file_id: stored.fileId, title: DEFAULT_IMAGE_TITLE })
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${stored.fileName}`)
    const file = ctx.apps.imageFile(panel.id, stored.fileName)!
    expect(file.mime).toBe('image/png')
    expect(file.data.subarray(0, 8)).toEqual(PNG.subarray(0, 8))
    expect(file.data.readUInt32BE(16)).toBe(2560) // the panel's page, pixel for pixel
    expect(file.data.readUInt32BE(20)).toBe(1440)

    const image = ctx.apps.setImage(panel.id, PNG, 'image/png')
    expect(ctx.apps.answer(panel, { reason: 'wake' }).file_id).toBe(image.fileId)
    expect(ctx.apps.imageFile(panel.id, image.fileName)!.data).toEqual(PNG)
    expect(ctx.apps.imageFile(panel.id, stored.fileName)).toBeNull()
  })

  it('stays up on the charger and while kept awake', () => {
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: true })).toMatchObject({ action: 'stay', wait_s: 10 })
    const now = new Date()
    ctx.apps.keepAwake(panel.id, 10, now)
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: false }, now).action).toBe('stay')
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: false }, new Date(now.getTime() + 11 * 60_000)).action).toBe('sleep')
  })

  it('asks for a screenshot while it stays up for it', () => {
    ctx.apps.askCapture(panel.id)
    expect(ctx.apps.answer(panel, { reason: 'wake', charging: false })).toMatchObject({ action: 'stay', capture: true })
    expect(ctx.apps.saveCapture(panel.id, Buffer.from([0xff, 0xd8, 0xff]))).toBe(true)
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: false }).action).toBe('sleep')
    expect(ctx.apps.saveCapture(panel.id, Buffer.from('not a jpeg'))).toBe(false)
  })

  it('has a freshly started page draw the picture again', () => {
    const image = ctx.apps.setImage(panel.id, PNG, 'image/png')
    expect(ctx.apps.answer(panel, { reason: 'start', shown: image.fileId }).redraw).toBe(true)
    expect(ctx.apps.answer(panel, { reason: 'wake', shown: image.fileId }).redraw).toBe(false)
  })

  it('reboots the panel once per newer package, retried a few times', () => {
    withCerts()
    const version = ctx.apps.ensurePackage(panel)!.version
    const t0 = new Date()
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t0).action).toBe('reboot')
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t0.getTime() + 60_000)).action).not.toBe('reboot')
    let t = t0.getTime()
    for (let i = 1; i < REBOOT_TRIES; i++) {
      t += REBOOT_RETRY_MS
      expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t)).action).toBe('reboot')
    }
    t += REBOOT_RETRY_MS
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t)).action).not.toBe('reboot')
    expect(ctx.apps.answer(panel, { reason: 'start', build: version }).action).not.toBe('reboot')
  })
})

describe('images', () => {
  it('keeps only the current picture and checks its type', () => {
    const first = ctx.apps.setImage(panel.id, PNG, 'image/png')
    const second = ctx.apps.setImage(panel.id, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')
    expect(ctx.apps.imagePath(panel.id, first.fileName)).toBeNull()
    expect(ctx.apps.imagePath(panel.id, second.fileName)).not.toBeNull()
    expect(() => ctx.apps.setImage(panel.id, PNG, 'image/jpeg')).toThrow('not a JPG')
    expect(() => ctx.apps.setImage(panel.id, PNG, 'image/gif')).toThrow('PNG and JPEG')
  })
})

describe('install', () => {
  let fake: FakePanel | undefined
  afterEach(async () => {
    await fake?.close()
    fake = undefined
  })

  /** The panel's apps, talking MDC to the fake panel. */
  const apps = () => new PanelApps(ctx.db, ctx.dataDir, ctx.settings, ctx.certs, { mdc: { port: fake!.port, commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} })

  it('reads the MAC, points the launcher at the panel’s app and selects the Custom source', async () => {
    fake = await startFakePanel({
      handle: ({ command, data }) => (command === 0x1b && data[0] === 0x81 ? reply(command, [0x81, ...Buffer.from('280708ef18c5')]) : reply(command)),
    })
    withCerts()
    const status = await apps().install(panel)
    const sent = fake.received.map((c) => [c.command, c.data.toString('latin1')])
    expect(sent).toEqual([
      [0x1b, '\x81'],
      [0xc7, `\x82${URL_}/p/${panel.id}/panel/app`],
      [0xc7, '\x81\x01'],
    ])
    expect(status.package?.version).toBe('2.0.0')
    expect(status.state.installedAt).not.toBeNull()
    expect(ctx.panels.get(panel.id)!.mac).toBe('28:07:08:EF:18:C5')
  })

  it('installs even when the MAC cannot be read', async () => {
    fake = await startFakePanel({ handle: ({ command }) => reply(command, [], { ack: command !== 0x1b }) })
    withCerts()
    await apps().install(panel)
    expect(ctx.panels.get(panel.id)!.mac).toBeNull()
    expect(fake.received.map((c) => c.command)).toEqual([0x1b, 0xc7, 0xc7])
  })

  it('refuses without certificates', async () => {
    await expect(ctx.apps.install(panel)).rejects.toThrow('no signing certificates')
  })
})

describe('PUBLIC_URL', () => {
  it('is required for installing and refused at start when it cannot be right', async () => {
    delete env.PUBLIC_URL
    await expect(ctx.apps.install(panel)).rejects.toThrow('Set PUBLIC_URL')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: 'ftp://10.0.0.2' } })).toThrow('http:// or https://')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: '10.0.0.2:37291' } })).toThrow('PUBLIC_URL')
  })
})
