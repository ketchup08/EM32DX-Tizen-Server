import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext, panelApp } from '../../../src/lib/context.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { type FakePanel, reply, startFakePanel } from '../../helpers/fake-panel.js'
import { setup, URL_, withCerts as certify } from '../../helpers/panel-app.js'

let ctx: Context
let env: NodeJS.ProcessEnv
let panel: Panel
let cleanup: () => void
beforeEach(() => ({ ctx, env, panel, cleanup } = setup()))
afterEach(() => cleanup())
const withCerts = () => certify(ctx)

describe('install', () => {
  let fake: FakePanel | undefined
  afterEach(async () => {
    await fake?.close()
    fake = undefined
  })

  /** The panel's apps, talking MDC to the fake panel. */
  const apps = () => panelApp(ctx.db, ctx.dataDir, ctx.settings, ctx.certs, ctx.panels, { mdc: { port: fake!.port, commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} })

  it('reads the MAC, points the launcher at the panel’s app and selects the Custom source', async () => {
    fake = await startFakePanel({
      handle: ({ command, data }) =>
        command === 0x1b && data[0] === 0x81
          ? reply(command, [0x81, ...Buffer.from('280708ef18c5')])
          : command === 0xc8
            ? reply(command, [0x81, 0x03])
            : reply(command),
    })
    withCerts()
    const status = await apps().installer.install(panel)
    const sent = fake.received.map((c) => [c.command, c.data.toString('latin1')])
    expect(sent).toEqual([
      [0x1b, '\x81'],
      [0xc8, '\x81'],
      [0xc7, `\x82${URL_}/p/${panel.id}/panel/app`],
      [0xc7, '\x81\x01'],
    ])
    expect(ctx.panels.get(panel.id)!.rotation).toBe(90)
    expect(status.package?.version).toBe('2.0.0')
    expect(status.state.installedAt).not.toBeNull()
    expect(ctx.panels.get(panel.id)!.mac).toBe('28:07:08:EF:18:C5')
  })

  it('installs even when the MAC and the rotation cannot be read', async () => {
    fake = await startFakePanel({ handle: ({ command }) => reply(command, [], { ack: command === 0xc7 }) })
    withCerts()
    await apps().installer.install(panel)
    expect(ctx.panels.get(panel.id)!).toMatchObject({ mac: null, rotation: null })
    expect(fake.received.map((c) => c.command)).toEqual([0x1b, 0xc8, 0xc7, 0xc7])
  })

  it('reads and turns the screen over MDC', async () => {
    let code = 0x00
    fake = await startFakePanel({
      handle: ({ command, data }) => {
        if (command !== 0xc8 || data[0] !== 0x81) return reply(command, [], { ack: false })
        if (data.length > 1) code = data[1]!
        return reply(command, [0x81, code])
      },
    })
    expect(await apps().device.session(panel, (mdc) => mdc.rotation())).toBe(0)
    expect(await apps().device.setRotation(panel, 270)).toBe(270)
    expect(fake.received.map((c) => c.data.toString('hex'))).toEqual(['81', '8101', '81'])
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
  })

  it('refuses without certificates', async () => {
    await expect(ctx.installer.install(panel)).rejects.toThrow('no signing certificates')
  })
})

describe('PUBLIC_URL', () => {
  it('is required for installing and refused at start when it cannot be right', async () => {
    delete env.PUBLIC_URL
    await expect(ctx.installer.install(panel)).rejects.toThrow('Set PUBLIC_URL')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: 'ftp://10.0.0.2' } })).toThrow('http:// or https://')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: '10.0.0.2:37291' } })).toThrow('PUBLIC_URL')
  })
})
