import dgram from 'node:dgram'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { magicPacket, wakeOnLan, wakeRoutes, wakeTargets } from '../../src/lib/mdc/index.js'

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

describe('wakeRoutes', () => {
  const nic = (address: string, netmask: string, internal = false) => ({ address, netmask, family: 'IPv4' as const, internal, mac: '', cidr: null })
  const interfaces = {
    lo: [nic('127.0.0.1', '255.0.0.0', true)],
    lan: [nic('192.168.178.45', '255.255.255.0')],
    vpn: [nic('100.64.1.2', '255.192.0.0')],
    wsl: [nic('172.29.48.1', '255.255.240.0')],
  }

  it("goes out on the interface of the panel's subnet, to its broadcast address", () => {
    expect(wakeRoutes('192.168.178.189', interfaces)).toEqual([{ from: '192.168.178.45', address: '192.168.178.255' }])
  })

  it('goes out on every interface when no subnet holds the panel (a host name, another network)', () => {
    const everywhere = [
      { from: '192.168.178.45', address: '192.168.178.255' },
      { from: '100.64.1.2', address: '100.127.255.255' },
      { from: '172.29.48.1', address: '172.29.63.255' },
    ]
    expect(wakeRoutes('frame.local', interfaces)).toEqual(everywhere)
    expect(wakeRoutes('10.0.0.5', interfaces)).toEqual(everywhere)
  })

  it("adds a copy to the panel's own address, which routers forward and access points deliver at once", () => {
    expect(wakeTargets('192.168.178.189', interfaces)).toEqual([
      { from: '192.168.178.45', address: '192.168.178.255' },
      { address: '192.168.178.189' },
    ])
    expect(wakeTargets('frame.local', { lo: interfaces.lo })).toEqual([{ address: '255.255.255.255' }])
  })
})
