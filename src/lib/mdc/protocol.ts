/**
 * Samsung MDC (Multiple Display Control) frames for the EM32DX e-paper panel.
 * Pure functions, no I/O: the connection lives in client.ts.
 *
 *     command:   AA cmd id len data... chk        chk = sum(cmd..data) & 0xFF
 *     reply:     AA FF id len A|N rcmd data... chk chk = sum(FF..data) & 0xFF
 */

const HEADER = 0xaa
const RESPONSE = 0xff
const ACK = 0x41

/** Protocol-level failure (NAK, malformed reply, bad argument). */
export class MdcError extends Error {
  override name = 'MdcError'
}

/** Panel unreachable, asleep, busy with another session, or link dropped. */
export class MdcConnectionError extends MdcError {
  override name = 'MdcConnectionError'
}

/** PIN rejected or panel locked after failed attempts. */
export class MdcAuthError extends MdcError {
  override name = 'MdcAuthError'
}

export interface MdcReply {
  displayId: number
  ack: boolean
  command: number
  payload: Buffer
  raw: Buffer
}

export function buildFrame(command: number, data: Uint8Array = Buffer.alloc(0), displayId = 0x00): Buffer {
  if (data.length > 0xff) throw new MdcError(`MDC payload too long (${data.length} bytes)`)
  const body = Buffer.from([command, displayId, data.length, ...data])
  return Buffer.from([HEADER, ...body, sum(body) & 0xff])
}

/**
 * Takes one reply frame off the front of `buf`. Returns the reply (null when
 * more bytes are needed) and the bytes that are left.
 *
 * Garbage before a header byte is discarded. The EM32DX is not consistent about
 * the length byte (it is off by one for some replies), so each plausible frame
 * size is accepted only if its checksum matches.
 */
export function parseReply(buf: Buffer): [MdcReply | null, Buffer] {
  for (;;) {
    const start = buf.indexOf(HEADER)
    if (start === -1) return [null, Buffer.alloc(0)]
    buf = buf.subarray(start)
    if (buf.length < 4) return [null, buf]
    if (buf[1] !== RESPONSE) {
      buf = buf.subarray(1)
      continue
    }
    const sizes = [0, 1, -1].map((extra) => 5 + buf[3]! + extra).filter((n) => n >= 7)
    const size = sizes.find((n) => n <= buf.length && checksumOk(buf.subarray(0, n)))
    if (size === undefined && Math.max(...sizes) > buf.length) return [null, buf] // wait for more
    if (size !== undefined) {
      const frame = Buffer.from(buf.subarray(0, size))
      const reply = { displayId: frame[2]!, ack: frame[4] === ACK, command: frame[5]!, payload: frame.subarray(6, -1), raw: frame }
      return [reply, buf.subarray(size)]
    }
    buf = buf.subarray(1) // header byte that does not start a valid frame: resync
  }
}

function sum(bytes: Uint8Array): number {
  return bytes.reduce((a, b) => a + b, 0)
}

function checksumOk(frame: Uint8Array): boolean {
  return frame[frame.length - 1] === (sum(frame.subarray(1, -1)) & 0xff)
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ')
}
