import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CONTENT_SOURCE_CUSTOM,
  MAX_URL_LENGTH,
  MdcAuthError,
  MdcClient,
  MdcConnectionError,
  MdcError,
} from '../../src/lib/mdc/index.js'
import { type CommandHandler, type FakePanel, reply, startFakePanel } from '../helpers/fake-panel.js'

const texts: Record<number, string> = {
  0x0b: 'SN-0001\0\0',
  0x0e: 'S-1130.7',
  0x10: 'EM32DX',
  0x67: 'Lobby',
}

/** Answers like a healthy EM32DX. */
const healthy: CommandHandler = ({ command, data }) => {
  if (command in texts) return reply(command, Buffer.from(texts[command]!))
  if (command === 0x1b && data[0] === 0x73) return reply(command, [0x73, 0, 0, 0, 64, 0, 0x02])
  if (command === 0x1b && data[0] === 0x81) return reply(command, [0x81, ...Buffer.from('280708ef18c5')])
  if (command === 0xb5) return reply(command, data.length ? [] : [0x01])
  if (command === 0xc7 && data[0] === 0x81) return reply(command, data.length > 1 ? [] : [0x81, CONTENT_SOURCE_CUSTOM])
  if (command === 0xc7 && data[0] === 0x82 && data.length === 1) return reply(command, [0x82, ...Buffer.from('http://10.0.0.2/app')])
  if (command === 0xc7 || command === 0x11) return reply(command)
  return reply(command, [], { ack: false })
}

let panel: FakePanel | undefined
afterEach(async () => {
  await panel?.close()
  panel = undefined
})

async function session(handle: CommandHandler = healthy, options: ConstructorParameters<typeof MdcClient>[2] = {}) {
  panel = await startFakePanel({ handle })
  const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, commandIntervalMs: 0, timeoutMs: 1000, ...options })
  await client.connect()
  return client
}

describe('MdcClient handshake', () => {
  it('opens a TLS session without sending SNI and closes it', async () => {
    const client = await session()
    expect(client.connected).toBe(true)
    expect(panel!.servernames).toEqual([false])
    await client.close()
    expect(client.connected).toBe(false)
  })

  it('reports a wrong PIN as an auth error', async () => {
    panel = await startFakePanel({ pin: '1234' })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, timeoutMs: 1000 })
    await expect(client.connect()).rejects.toThrow(MdcAuthError)
    await expect(client.connect()).rejects.toThrow('incorrect PIN')
  })

  it('reports a panel that blocks further attempts', async () => {
    panel = await startFakePanel({ authReply: Buffer.from('MDCAUTH<<FAIL:0x02>>') })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, timeoutMs: 1000 })
    await expect(client.connect()).rejects.toThrow('blocked after too many failed attempts')
  })

  it('rejects an unexpected greeting', async () => {
    panel = await startFakePanel({ greeting: Buffer.from('SOMETHINGELSE!!') })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, timeoutMs: 1000 })
    await expect(client.connect()).rejects.toThrow(/unexpected greeting/)
  })

  it('times out when the panel never greets', async () => {
    const server = net.createServer(() => {})
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as net.AddressInfo
    const client = new MdcClient('127.0.0.1', '0000', { port, timeoutMs: 200 })
    try {
      await expect(client.connect()).rejects.toThrow(MdcConnectionError)
    } finally {
      server.close()
    }
  })

  it('reports an unreachable panel and retries when asked', async () => {
    const free = await freePort()
    const client = new MdcClient('127.0.0.1', '0000', { port: free, timeoutMs: 1000 })
    const started = Date.now()
    await expect(client.connect({ attempts: 2, retryDelayMs: 100 })).rejects.toThrow(/cannot reach 127\.0\.0\.1/)
    expect(Date.now() - started).toBeGreaterThanOrEqual(90)
  })
})

describe('MdcClient commands', () => {
  it('reads text fields and strips trailing NULs', async () => {
    const client = await session()
    expect(await client.modelName()).toBe('EM32DX')
    expect(await client.serialNumber()).toBe('SN-0001')
    expect(await client.softwareVersion()).toBe('S-1130.7')
    expect(await client.deviceName()).toBe('Lobby')
    await client.close()
  })

  it('reads battery, MAC, network standby, content source and app URL', async () => {
    const client = await session()
    expect(await client.macAddress()).toBe('28:07:08:EF:18:C5')
    expect(await client.battery()).toMatchObject({ level: 64, externalPower: true })
    expect(await client.networkStandby()).toBe(true)
    expect(await client.contentSource()).toBe(CONTENT_SOURCE_CUSTOM)
    expect(await client.customAppUrl()).toBe('http://10.0.0.2/app')
    await client.close()
  })

  it('sends setters with the right bytes', async () => {
    const client = await session(healthy, { displayId: 3 })
    await client.setPower(true)
    await client.setNetworkStandby(false)
    await client.setContentSource(CONTENT_SOURCE_CUSTOM)
    await client.setCustomAppUrl('http://10.0.0.2/app/')
    await client.close()
    expect(panel!.received.map((r) => [r.command, r.displayId, r.data.toString('hex')])).toEqual([
      [0x11, 3, '01'],
      [0xb5, 3, '00'],
      [0xc7, 3, '8101'],
      [0xc7, 3, '82' + Buffer.from('http://10.0.0.2/app/').toString('hex')],
    ])
  })

  it('rejects an app URL that is too long or not ASCII', async () => {
    const client = await session()
    await expect(client.setCustomAppUrl('x'.repeat(MAX_URL_LENGTH + 1))).rejects.toThrow(MdcError)
    await expect(client.setCustomAppUrl('http://ü/')).rejects.toThrow('ASCII')
    expect(panel!.received).toEqual([])
    await client.close()
  })

  it('throws on NAK, and commandRaw returns it instead', async () => {
    const client = await session()
    await expect(client.command(0x42)).rejects.toThrow('NAK for command 0x42')
    expect((await client.commandRaw(0x42)).ack).toBe(false)
    await client.close()
  })

  it('ignores replies for other commands', async () => {
    const client = await session((cmd) => [reply(0x99, [1]), healthy(cmd) as Buffer])
    expect(await client.modelName()).toBe('EM32DX')
    await client.close()
  })

  it('times out when the panel does not answer, and stays usable', async () => {
    const client = await session((cmd) => (cmd.command === 0x10 ? undefined : healthy(cmd)), { timeoutMs: 200 })
    await expect(client.modelName()).rejects.toThrow(/no reply to 0x10/)
    expect(await client.deviceName()).toBe('Lobby')
    await client.close()
  })

  it('reports a dropped connection', async () => {
    const client = await session(() => {
      void panel!.close()
      return undefined
    })
    await expect(client.modelName()).rejects.toThrow(MdcConnectionError)
    await client.close()
  })

  it('throws when not connected', async () => {
    const client = new MdcClient('127.0.0.1', '0000')
    await expect(client.modelName()).rejects.toThrow('not connected')
  })

  it('runs concurrent commands one at a time with a pause between them', async () => {
    const client = await session(healthy, { commandIntervalMs: 50 })
    const results = await Promise.all([client.modelName(), client.deviceName(), client.serialNumber()])
    expect(results).toEqual(['EM32DX', 'Lobby', 'SN-0001'])
    const at = panel!.received.map((r) => r.at)
    // Timers can fire a millisecond early.
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(45)
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(45)
    await client.close()
  })

  it('fails at once when the panel has hung up in the meantime', async () => {
    panel = await startFakePanel({ handle: healthy, closeAfterAuth: true })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, commandIntervalMs: 0, timeoutMs: 5000 })
    await client.connect()
    await new Promise((resolve) => setTimeout(resolve, 50))
    const started = Date.now()
    await expect(client.modelName()).rejects.toThrow(/connection closed by panel/)
    expect(Date.now() - started).toBeLessThan(1000)
    await client.close()
  })
})

describe('MdcClient replies', () => {
  const battery = (payload: number[]) => session(({ command }) => reply(command, payload))

  it('reads external power from the battery reply, or leaves it unknown', async () => {
    const plugged = await battery([0x73, 1, 2, 3, 87, 0, 0x02])
    expect(await plugged.battery()).toMatchObject({ level: 87, externalPower: true, flags: [1, 2, 3, 0, 2] })
    await plugged.close()
    await panel!.close()

    const short = await battery([0x73, 0, 0, 0, 50])
    expect(await short.battery()).toMatchObject({ level: 50, externalPower: null })
    await short.close()
  })

  it('rejects a battery reply for another sub-command', async () => {
    const client = await battery([0x74, 0, 0, 0, 50])
    await expect(client.battery()).rejects.toThrow(/unexpected battery reply 74 00/)
    await client.close()
  })

  it('reports an unknown auth failure code as is', async () => {
    panel = await startFakePanel({ authReply: Buffer.from('MDCAUTH<<FAIL:0x7F>>') })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, timeoutMs: 1000 })
    await expect(client.connect()).rejects.toThrow('authentication failed: 0x7F')
  })

  it('treats any other auth reply as a connection error', async () => {
    panel = await startFakePanel({ authReply: Buffer.from('HELLO<<>>') })
    const client = new MdcClient('127.0.0.1', '0000', { port: panel.port, timeoutMs: 1000 })
    await expect(client.connect()).rejects.toThrow(MdcConnectionError)
  })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}
