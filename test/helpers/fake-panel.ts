import { readFileSync } from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'

// Written out here rather than imported, so the fake panel does not share bugs with the client.
const HEADER = 0xaa
const RESPONSE = 0xff
const ACK = 0x41
const NAK = 0x4e
const GREETING = Buffer.from('MDCSTART<<TLS>>')

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url))
// Self-signed and test-only, like the certificate a real panel presents.
const key = fixture('panel-key.pem')
const cert = fixture('panel-cert.pem')

export interface ReceivedCommand {
  command: number
  displayId: number
  data: Buffer
  at: number
}

/** What the panel sends back for a command: bytes to write, or nothing (silence). */
export type CommandHandler = (cmd: ReceivedCommand) => Buffer | Buffer[] | undefined

export interface FakePanelOptions {
  pin?: string
  greeting?: Buffer
  /** Reply to a correct PIN; defaults to PASS. */
  authReply?: Buffer
  handle?: CommandHandler
  /** Hang up right after a successful login. */
  closeAfterAuth?: boolean
}

export interface FakePanel {
  port: number
  received: ReceivedCommand[]
  /** SNI host names the clients sent (false when none). */
  servernames: (string | false)[]
  sessionsOpened: number
  maxConcurrentSessions: number
  close(): Promise<void>
}

/** Builds a reply frame: AA FF id len A|N cmd data... chk. */
export function reply(command: number, data: number[] | Buffer = [], { ack = true, displayId = 0, lengthDelta = 0 } = {}) {
  const payload = Buffer.from(data)
  const body = Buffer.from([RESPONSE, displayId, payload.length + 2 + lengthDelta, ack ? ACK : NAK, command, ...payload])
  const chk = body.reduce((a, b) => a + b, 0) & 0xff
  return Buffer.from([HEADER, ...body, chk])
}

export async function startFakePanel(options: FakePanelOptions = {}): Promise<FakePanel> {
  const pin = options.pin ?? '0000'
  const sockets = new Set<net.Socket>()
  let concurrent = 0

  const panel: FakePanel = {
    port: 0,
    received: [],
    servernames: [],
    sessionsOpened: 0,
    maxConcurrentSessions: 0,
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      }),
  }

  const server = net.createServer((raw) => {
    sockets.add(raw)
    raw.on('error', () => {})
    concurrent++
    panel.sessionsOpened++
    panel.maxConcurrentSessions = Math.max(panel.maxConcurrentSessions, concurrent)
    raw.on('close', () => {
      concurrent--
      sockets.delete(raw)
    })

    raw.write(options.greeting ?? GREETING)
    if (options.greeting && !options.greeting.equals(GREETING)) return

    const secure = new tls.TLSSocket(raw, { isServer: true, key, cert })
    secure.on('error', () => {})
    secure.on('secure', () => panel.servernames.push((secure as tls.TLSSocket & { servername: string | false }).servername))

    let authed = false
    let buf = Buffer.alloc(0)
    secure.on('data', (chunk: Buffer) => {
      if (!authed) {
        const ok = chunk.toString('ascii') === pin
        secure.write(ok ? (options.authReply ?? Buffer.from('MDCAUTH<<PASS>>')) : Buffer.from('MDCAUTH<<FAIL:0x01>>'))
        if (ok) authed = true
        if (!ok || options.closeAfterAuth) secure.end()
        return
      }
      buf = Buffer.concat([buf, chunk])
      // Command frame: AA cmd id len data... chk
      while (buf.length >= 4 && buf.length >= 5 + buf[3]!) {
        const len = buf[3]!
        const cmd: ReceivedCommand = { command: buf[1]!, displayId: buf[2]!, data: buf.subarray(4, 4 + len), at: Date.now() }
        buf = buf.subarray(5 + len)
        panel.received.push(cmd)
        const out = options.handle?.(cmd)
        for (const frame of Array.isArray(out) ? out : out ? [out] : []) secure.write(frame)
      }
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  panel.port = (server.address() as net.AddressInfo).port
  return panel
}
