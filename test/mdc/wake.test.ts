import dgram from 'node:dgram'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { magicPacket, wakeOnLan } from '../../src/lib/mdc/index.js'

describe('magicPacket', () => {
  it('is 6 × FF followed by the MAC 16 times', () => {
    const packet = magicPacket('00:1A:2b:3c:4D:5e')
    expect(packet.length).toBe(102)
    expect(packet.subarray(0, 6)).toEqual(Buffer.alloc(6, 0xff))
    for (let i = 0; i < 16; i++) {
      expect(packet.subarray(6 + i * 6, 12 + i * 6).toString('hex')).toBe('001a2b3c4d5e')
    }
  })

  it('accepts dashes or no separator', () => {
    expect(magicPacket('00-1A-2B-3C-4D-5E')).toEqual(magicPacket('001A2B3C4D5E'))
  })

  it.each(['', '00:1A:2B:3C:4D', '00:1A:2B:3C:4D:5G', '00:1A-2B:3C:4D:5E', '00:1A:2B:3C:4D:5E:6F'])(
    'rejects %j',
    (mac) => {
      expect(() => magicPacket(mac)).toThrow('invalid MAC address')
    },
  )
})

describe('wakeOnLan', () => {
  it('sends the magic packet over UDP', async () => {
    const receiver = dgram.createSocket('udp4')
    receiver.bind(0, '127.0.0.1')
    await once(receiver, 'listening')
    try {
      const received = once(receiver, 'message')
      await wakeOnLan('00:1A:2B:3C:4D:5E', { address: '127.0.0.1', port: receiver.address().port })
      const [message] = (await received) as [Buffer]
      expect(message).toEqual(magicPacket('00:1A:2B:3C:4D:5E'))
    } finally {
      receiver.close()
    }
  })

  it('rejects an invalid MAC before sending anything', async () => {
    await expect(wakeOnLan('nope')).rejects.toThrow('invalid MAC address')
  })
})
