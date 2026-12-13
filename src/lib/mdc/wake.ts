import dgram from 'node:dgram'

export interface WakeOptions {
  /**
   * Where to send the packet. The default 255.255.255.255 leaves through one
   * network interface only; on a machine with several, use the panel's subnet
   * broadcast address instead, for example 192.168.178.255.
   */
  address?: string
  port?: number
}

/** Builds a Wake-on-LAN magic packet: 6 × 0xFF, then the MAC address 16 times. */
export function magicPacket(mac: string): Buffer {
  // Six hex pairs, all separated by ':', all by '-', or not at all.
  if (!/^[0-9a-f]{2}([:-]?)(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}$/i.test(mac)) {
    throw new Error(`invalid MAC address ${JSON.stringify(mac)}`)
  }
  const bytes = Buffer.from(mac.replace(/[:-]/g, ''), 'hex')
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array<Buffer>(16).fill(bytes)])
}

/**
 * Wakes a panel that is off or asleep. It only works when network standby is on
 * (see MdcClient.setNetworkStandby). The panel needs a few seconds before it
 * accepts an MDC connection, so connect with `attempts > 1`.
 */
export async function wakeOnLan(mac: string, { address = '255.255.255.255', port = 9 }: WakeOptions = {}): Promise<void> {
  const packet = magicPacket(mac)
  const socket = dgram.createSocket('udp4')
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(() => {
        socket.setBroadcast(true)
        socket.send(packet, port, address, (err) => (err ? reject(err) : resolve()))
      })
    })
  } finally {
    socket.close()
  }
}
