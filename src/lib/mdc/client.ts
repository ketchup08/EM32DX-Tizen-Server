import { once } from 'node:events'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import tls from 'node:tls'
import type { Rotation } from '../rotation.js'
import { buildFrame, hex, MdcAuthError, MdcConnectionError, MdcError, type MdcReply, parseReply } from './protocol.js'

/*
 * Session setup as observed on the EM32DX:
 *
 *     TCP :1515  <- "MDCSTART<<TLS>>"
 *                -> TLS handshake on the same socket (self-signed cert)
 *                -> PIN as ASCII
 *                <- "MDCAUTH<<PASS>>" | "MDCAUTH<<FAIL:0xNN>>"
 */
export const PORT = 1515
const GREETING = 'MDCSTART<<TLS>>'
const AUTH_PASS = 'MDCAUTH<<PASS>>'
const AUTH_FAIL = /^MDCAUTH<<FAIL:(.*)>>$/
const AUTH_FAIL_REASONS: Record<string, string> = {
  '0x01': 'incorrect PIN',
  '0x02': 'blocked after too many failed attempts',
}

// Command ids seen working on the EM32DX. Anything else: use MdcClient.command().
export const CMD_SERIAL = 0x0b
export const CMD_SW_VERSION = 0x0e
export const CMD_MODEL_NAME = 0x10
export const CMD_POWER = 0x11
export const CMD_STATUS = 0x1b // sub-command 0x73 = battery
export const CMD_DEVICE_NAME = 0x67
export const CMD_NETWORK_STANDBY = 0xb5
export const CMD_CONTENT_DOWNLOAD = 0xc7
export const CMD_OSD = 0xc8

export const SUB_BATTERY = 0x73
/** 0x1B sub-command: the Wi-Fi MAC as 12 hex digits in ASCII (checked on an EM32DX, 2026-12-14). */
export const SUB_MAC = 0x81
// 0xC7 sub-commands of the content launcher (E16): where content comes from
// (01 = Custom, our own Tizen app; Mobile probably 00) and the Custom app's URL.
export const SUB_CONTENT_SOURCE = 0x81
export const SUB_CUSTOM_URL = 0x82
export const CONTENT_SOURCE_CUSTOM = 0x01
/**
 * 0xC8 sub-command: the screen's orientation (python-samsung-mdc
 * OSD_MENU_ORIENTATION). The only orientation the EM32DX answers: source
 * content (0x82), PIP (0x84) and MagicInfo content (0x1C 83) get a NAK
 * (checked on an EM32DX, 2026-12-14).
 */
export const SUB_ORIENTATION = 0x81

// MDC orientation values: LANDSCAPE_0, PORTRAIT_270, LANDSCAPE_180, PORTRAIT_90.
const ROTATION_OF: Record<number, Rotation> = { 0x00: 0, 0x01: 270, 0x02: 180, 0x03: 90 }
const ROTATION_CODE: Record<Rotation, number> = { 0: 0x00, 270: 0x01, 180: 0x02, 90: 0x03 }

// The data length is a single byte.
export const MAX_URL_LENGTH = 255 - 3

export interface BatteryStatus {
  level: number
  raw: Buffer
  // The meaning of most other bytes is not settled yet (two reference
  // implementations disagree); experiment E1 in docs/EXPERIMENTS.md.
  flags: number[]
  /** USB-C power connected: byte 6 is 0x02 plugged, 0x00 unplugged (E1, fw 1130.7). Null if unknown. */
  externalPower: boolean | null
}

export interface MdcClientOptions {
  port?: number
  displayId?: number
  /** Timeout for each step of the handshake and for each reply. */
  timeoutMs?: number
  /** The panel starts dropping commands after a burst; keep a gentle pace. */
  commandIntervalMs?: number
}

/**
 * One MDC session: `connect()`, send commands, `close()`.
 *
 * The panel serves a single session at a time and keeps a dead one reserved for
 * up to a minute, so callers should open a session, do their work and close it.
 */
export class MdcClient {
  readonly port: number
  readonly displayId: number
  readonly timeoutMs: number
  readonly commandIntervalMs: number

  private socket: tls.TLSSocket | null = null
  /** Bytes received but not used yet. */
  private rx: Buffer = Buffer.alloc(0)
  /** Commands run one at a time, in the order they were issued. */
  private queue: Promise<unknown> = Promise.resolve()
  private lastCommand = 0

  constructor(
    readonly host: string,
    private readonly pin: string,
    options: MdcClientOptions = {},
  ) {
    this.port = options.port ?? PORT
    this.displayId = options.displayId ?? 0x00
    this.timeoutMs = options.timeoutMs ?? 10_000
    this.commandIntervalMs = options.commandIntervalMs ?? 300
  }

  get connected(): boolean {
    return this.socket !== null
  }

  /**
   * Opens and authenticates a session. With `attempts > 1` connection failures
   * are retried, which helps when the panel still holds on to a dead session.
   */
  async connect({ attempts = 1, retryDelayMs = 8_000 } = {}): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.connectOnce()
      } catch (err) {
        if (!(err instanceof MdcConnectionError) || attempt >= attempts) throw err
        await sleep(retryDelayMs)
      }
    }
  }

  private async connectOnce(): Promise<void> {
    const raw = net.connect({ host: this.host, port: this.port })
    raw.pause()
    // Errors while nobody is reading must not crash the process; receive() sees the close.
    raw.on('error', () => {})
    let socket: tls.TLSSocket | undefined
    try {
      try {
        await once(raw, 'connect', { signal: AbortSignal.timeout(this.timeoutMs) })
      } catch (err) {
        throw new MdcConnectionError(`cannot reach ${this.host}:${this.port}: ${reason(err)}`)
      }
      this.rx = Buffer.alloc(0)
      const greeting = await this.receive(raw, () => (this.rx.length >= GREETING.length ? this.take() : undefined))
      if (greeting.toString('latin1') !== GREETING) {
        throw new MdcConnectionError(`unexpected greeting ${JSON.stringify(greeting.toString('latin1'))}`)
      }

      // The panel presents a self-signed certificate; there is nothing to verify
      // it against. The PIN is what authenticates the session.
      socket = tls.connect({ socket: raw, rejectUnauthorized: false })
      socket.pause()
      socket.on('error', () => {})
      try {
        await once(socket, 'secureConnect', { signal: AbortSignal.timeout(this.timeoutMs) })
      } catch (err) {
        throw new MdcConnectionError(`handshake with ${this.host} failed: ${reason(err)}`)
      }

      socket.write(Buffer.from(this.pin, 'ascii'))
      const verdict = (await this.receive(socket, () => (this.rx.toString('latin1').endsWith('>>') ? this.take() : undefined))).toString('latin1')
      const failure = AUTH_FAIL.exec(verdict)
      if (failure) {
        throw new MdcAuthError(`authentication failed: ${AUTH_FAIL_REASONS[failure[1]!] ?? failure[1]}`)
      }
      if (verdict !== AUTH_PASS) throw new MdcConnectionError(`unexpected auth reply ${JSON.stringify(verdict)}`)

      this.socket = socket
    } catch (err) {
      socket?.destroy()
      raw.destroy()
      throw err
    }
  }

  async close(): Promise<void> {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    socket.end()
    socket.resume() // let the panel's goodbye through so the socket can close
    await once(socket, 'close', { signal: AbortSignal.timeout(3_000) }).catch(() => socket.destroy())
  }

  /** Sends one command and returns its reply. Throws MdcError on NAK. */
  async command(command: number, data: Uint8Array = Buffer.alloc(0)): Promise<MdcReply> {
    const reply = await this.commandRaw(command, data)
    if (!reply.ack) throw new MdcError(`NAK for command 0x${byteHex(command)}: ${hex(reply.payload)}`)
    return reply
  }

  /** Like command() but returns NAK replies instead of throwing. */
  commandRaw(command: number, data: Uint8Array = Buffer.alloc(0)): Promise<MdcReply> {
    const run = this.queue.then(() => this.exchange(command, data))
    this.queue = run.catch(() => {})
    return run
  }

  private async exchange(command: number, data: Uint8Array): Promise<MdcReply> {
    const socket = this.socket
    if (!socket) throw new MdcError('not connected')
    const wait = this.lastCommand + this.commandIntervalMs - Date.now()
    if (wait > 0) await sleep(wait)
    try {
      socket.write(buildFrame(command, data, this.displayId))
      return await this.receive(socket, () => {
        for (;;) {
          const [reply, rest] = parseReply(this.rx)
          this.rx = rest
          if (!reply || reply.command === command) return reply ?? undefined
          // Not ours (unsolicited, or late for an earlier command): skip it.
        }
      })
    } catch (err) {
      if (err instanceof MdcConnectionError) {
        throw new MdcConnectionError(`no reply to 0x${byteHex(command)}: ${err.message}`)
      }
      throw err
    } finally {
      this.lastCommand = Date.now()
    }
  }

  /**
   * Reads from `socket` into `rx` until `check` returns a value, the socket
   * closes or the timeout passes. The socket stays paused in between, so Node
   * holds on to anything that arrives while nobody is reading.
   */
  private receive<T>(socket: Duplex, check: () => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      const finish = (settle: () => void) => {
        clearTimeout(timer)
        socket.pause()
        socket.off('data', onData).off('error', onError).off('close', onClose)
        settle()
      }
      const attempt = () => {
        const result = check()
        if (result !== undefined) finish(() => resolve(result))
      }
      const onData = (chunk: Buffer) => {
        this.rx = Buffer.concat([this.rx, chunk])
        attempt()
      }
      const onError = (err: Error) => finish(() => reject(new MdcConnectionError(err.message)))
      const onClose = () => finish(() => reject(new MdcConnectionError('connection closed by panel')))
      const timer = setTimeout(() => onError(new Error(`timed out after ${this.timeoutMs} ms`)), this.timeoutMs)

      socket.on('data', onData).on('error', onError).on('close', onClose)
      attempt()
      if (socket.destroyed && socket.readableLength === 0) onClose()
      else socket.resume()
    })
  }

  private take(): Buffer {
    const out = this.rx
    this.rx = Buffer.alloc(0)
    return out
  }

  // -- high level -------------------------------------------------------

  private async text(command: number): Promise<string> {
    const reply = await this.command(command)
    return reply.payload.toString('latin1').replace(/\0+$/, '')
  }

  serialNumber(): Promise<string> {
    return this.text(CMD_SERIAL)
  }

  softwareVersion(): Promise<string> {
    return this.text(CMD_SW_VERSION)
  }

  modelName(): Promise<string> {
    return this.text(CMD_MODEL_NAME)
  }

  deviceName(): Promise<string> {
    return this.text(CMD_DEVICE_NAME)
  }

  async battery(): Promise<BatteryStatus> {
    const p = (await this.command(CMD_STATUS, Buffer.from([SUB_BATTERY]))).payload
    if (p.length < 5 || p[0] !== SUB_BATTERY) throw new MdcError(`unexpected battery reply ${hex(p)}`)
    return {
      level: p[4]!,
      raw: p,
      flags: [...p.subarray(1, 4), ...p.subarray(5)],
      externalPower: p.length > 6 ? p[6] === 0x02 : null,
    }
  }

  /** The Wi-Fi MAC as AA:BB:CC:DD:EE:FF, for Wake-on-LAN. */
  async macAddress(): Promise<string> {
    const p = (await this.command(CMD_STATUS, Buffer.from([SUB_MAC]))).payload
    const digits = p[0] === SUB_MAC ? p.subarray(1).toString('latin1').replace(/[^0-9A-Fa-f]/g, '') : ''
    if (digits.length !== 12) throw new MdcError(`unexpected MAC reply: ${hex(p)}`)
    return digits.match(/../g)!.join(':').toUpperCase()
  }

  async setPower(on: boolean): Promise<void> {
    await this.command(CMD_POWER, Buffer.from([on ? 0x01 : 0x00]))
  }

  async networkStandby(): Promise<boolean> {
    const reply = await this.command(CMD_NETWORK_STANDBY)
    if (reply.payload.length === 0) throw new MdcError('empty network standby reply')
    return reply.payload[0] === 0x01
  }

  async setNetworkStandby(enabled: boolean): Promise<void> {
    await this.command(CMD_NETWORK_STANDBY, Buffer.from([enabled ? 0x01 : 0x00]))
  }

  /** The launcher's content source (`CONTENT_SOURCE_CUSTOM`: our app). */
  async contentSource(): Promise<number> {
    const p = (await this.command(CMD_CONTENT_DOWNLOAD, Buffer.from([SUB_CONTENT_SOURCE]))).payload
    if (p.length < 2 || p[0] !== SUB_CONTENT_SOURCE) throw new MdcError(`unexpected content source reply: ${hex(p)}`)
    return p[1]!
  }

  /** Switching to Custom downloads and installs the app at once (E16). */
  async setContentSource(source: number): Promise<void> {
    await this.command(CMD_CONTENT_DOWNLOAD, Buffer.from([SUB_CONTENT_SOURCE, source]))
  }

  /** Where the Custom launcher finds `sssp_config.xml` and the package. */
  async customAppUrl(): Promise<string> {
    const p = (await this.command(CMD_CONTENT_DOWNLOAD, Buffer.from([SUB_CUSTOM_URL]))).payload
    if (p[0] !== SUB_CUSTOM_URL) throw new MdcError(`unexpected custom app URL reply: ${hex(p)}`)
    return p.subarray(1).toString('latin1')
  }

  /** How the screen shows our app's page. */
  async rotation(): Promise<Rotation> {
    const p = (await this.command(CMD_OSD, Buffer.from([SUB_ORIENTATION]))).payload
    const rotation = p[0] === SUB_ORIENTATION ? ROTATION_OF[p[1]!] : undefined
    if (rotation === undefined) throw new MdcError(`unexpected orientation reply: ${hex(p)}`)
    return rotation
  }

  async setRotation(rotation: Rotation): Promise<void> {
    await this.command(CMD_OSD, Buffer.from([SUB_ORIENTATION, ROTATION_CODE[rotation]]))
  }

  /** Where the Custom launcher finds `sssp_config.xml` and the package (no length byte). */
  async setCustomAppUrl(url: string): Promise<void> {
    if (!/^[\x00-\x7f]*$/.test(url)) throw new MdcError('app URL must be ASCII')
    if (url.length > MAX_URL_LENGTH) throw new MdcError(`app URL longer than ${MAX_URL_LENGTH} characters`)
    await this.command(CMD_CONTENT_DOWNLOAD, Buffer.from([SUB_CUSTOM_URL, ...Buffer.from(url, 'ascii')]))
  }
}

function byteHex(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, '0')
}

function reason(err: unknown): string {
  return err instanceof Error && err.name === 'AbortError' ? 'timed out' : (err as Error).message
}
