import dgram from 'node:dgram'
import { networkInterfaces } from 'node:os'

export interface WakeOptions {
  /** The local address to send from: picks the network interface. */
  from?: string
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
export async function wakeOnLan(mac: string, { address = '255.255.255.255', port = 9, from }: WakeOptions = {}): Promise<void> {
  const packet = magicPacket(mac)
  const socket = dgram.createSocket('udp4')
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(0, from, () => {
        socket.setBroadcast(true)
        socket.send(packet, port, address, (err) => (err ? reject(err) : resolve()))
      })
    })
  } finally {
    socket.close()
  }
}

/** Where a magic packet for a panel goes: a local IPv4 address and its subnet's broadcast address. */
export interface WakeRoute {
  from: string
  address: string
}

const toInt = (ip: string) => ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0
const toIp = (n: number) => [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join('.')

/**
 * The routes to a panel: from each network interface whose subnet holds the
 * panel's IPv4 address, to that subnet's broadcast address; when none does
 * (a host name, another subnet), from every interface. 255.255.255.255 leaves
 * through one interface only, which on a machine with several (a VPN, WSL)
 * may not be the panel's.
 */
export function wakeRoutes(host?: string, interfaces = networkInterfaces()): WakeRoute[] {
  const all = Object.values(interfaces)
    .flat()
    .filter((a) => !!a && a.family === 'IPv4' && !a.internal)
    .map((a) => {
      const mask = toInt(a!.netmask)
      const net = (toInt(a!.address) & mask) >>> 0
      return { from: a!.address, address: toIp((net | ~mask) >>> 0), net, mask }
    })
  const ipv4 = !!host && /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  const same = ipv4 ? all.filter((r) => ((toInt(host) & r.mask) >>> 0) === r.net) : []
  return (same.length ? same : all).map(({ from, address }) => ({ from, address }))
}

/** Wakes a panel: a magic packet along every route to it (wakeRoutes). Fails only when every send failed. */
export async function wakePanel(mac: string, host?: string, port = 9): Promise<void> {
  magicPacket(mac) // an invalid MAC fails before anything is sent
  const routes = wakeRoutes(host)
  if (!routes.length) return wakeOnLan(mac, { port })
  const sent = await Promise.allSettled(routes.map((r) => wakeOnLan(mac, { ...r, port })))
  const failed = sent.filter((r) => r.status === 'rejected')
  if (failed.length === sent.length) throw (failed[0] as PromiseRejectedResult).reason
}
