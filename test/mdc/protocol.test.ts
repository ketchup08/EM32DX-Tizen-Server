import { describe, expect, it } from 'vitest'
import { buildFrame, MdcError, type MdcReply, parseReply } from '../../src/lib/mdc/protocol.js'
import { reply } from '../helpers/fake-panel.js'

const bytes = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'hex')

/** Feeds chunks to parseReply the way the client does and collects every reply. */
function parseAll(...chunks: Buffer[]): { replies: MdcReply[]; rest: Buffer } {
  const replies: MdcReply[] = []
  let rest: Buffer = Buffer.alloc(0)
  for (const chunk of chunks) {
    rest = Buffer.concat([rest, chunk])
    for (;;) {
      const [reply, left] = parseReply(rest)
      rest = left
      if (!reply) break
      replies.push(reply)
    }
  }
  return { replies, rest }
}

describe('buildFrame', () => {
  it('builds a frame without data', () => {
    // AA cmd id len chk, chk = (0x10 + 0x00 + 0x00) & 0xFF
    expect(buildFrame(0x10)).toEqual(bytes('AA 10 00 00 10'))
  })

  it('includes data, display id and a wrapped checksum', () => {
    // 0xC7 + 0x05 + 0x02 + 0x81 + 0x01 = 0x250 -> 0x50
    expect(buildFrame(0xc7, Buffer.from([0x81, 0x01]), 0x05)).toEqual(bytes('AA C7 05 02 81 01 50'))
  })

  it('rejects data longer than one length byte', () => {
    expect(() => buildFrame(0xc7, Buffer.alloc(256))).toThrow(MdcError)
    expect(() => buildFrame(0xc7, Buffer.alloc(255))).not.toThrow()
  })
})

describe('parseReply', () => {
  it('parses a complete ACK reply', () => {
    const [r, rest] = parseReply(reply(0x10, Buffer.from('EM32DX')))
    expect(r).toMatchObject({ ack: true, command: 0x10, displayId: 0 })
    expect(r?.payload.toString()).toBe('EM32DX')
    expect(rest.length).toBe(0)
  })

  it('parses a NAK reply', () => {
    expect(parseReply(reply(0x11, [0x01], { ack: false }))[0]).toMatchObject({ ack: false, command: 0x11 })
  })

  it('waits for the rest of a frame that arrives byte by byte', () => {
    const frame = reply(0x0b, Buffer.from('SN123'))
    const partial = parseAll(...[...frame.subarray(0, -1)].map((b) => Buffer.from([b])))
    expect(partial.replies).toEqual([])
    expect(partial.rest).toEqual(frame.subarray(0, -1))
    expect(parseAll(partial.rest, frame.subarray(-1)).replies[0]?.payload.toString()).toBe('SN123')
  })

  it.each([
    ['one too large', 1],
    ['one too small', -1],
  ])('accepts a length byte that is %s when the checksum matches', (_, lengthDelta) => {
    const { replies } = parseAll(Buffer.concat([reply(0x1b, [0x73, 0, 0, 0, 80, 0, 2], { lengthDelta }), reply(0x10, [0x41])]))
    expect(replies.map((r) => r.command)).toEqual([0x1b, 0x10])
  })

  it('skips garbage and a header byte that does not start a reply', () => {
    const { replies } = parseAll(Buffer.concat([bytes('01 02 AA 10'), reply(0x0e, Buffer.from('1130.7'))]))
    expect(replies.map((r) => r.payload.toString())).toEqual(['1130.7'])
  })

  it('drops everything when no header byte is present', () => {
    expect(parseReply(bytes('01 02 03 04'))).toEqual([null, Buffer.alloc(0)])
  })

  it('resyncs past a frame with a bad checksum', () => {
    const bad = reply(0x10, [1, 2, 3])
    bad[bad.length - 1]! ^= 0xff
    // Plenty of bytes after it, so the parser knows the bad frame is complete.
    const { replies } = parseAll(Buffer.concat([bad, reply(0x67, Buffer.from('Lobby'))]))
    expect(replies.map((r) => r.payload.toString())).toEqual(['Lobby'])
  })

  it('returns several replies from one chunk in order', () => {
    const { replies, rest } = parseAll(Buffer.concat([reply(0x0b), reply(0x0e), reply(0x10)]))
    expect(replies.map((r) => r.command)).toEqual([0x0b, 0x0e, 0x10])
    expect(rest.length).toBe(0)
  })
})
