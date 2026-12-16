import { describe, expect, it } from 'vitest'
import { PanelEvents } from '../../src/lib/panel-app/events.js'

const changed = { type: 'schedulerChanged', panelId: 'p1', what: 'a test' } as const

describe('PanelEvents', () => {
  it('runs the subscribers of the event, in the order they subscribed', () => {
    const events = new PanelEvents()
    const ran: string[] = []
    events.on('schedulerChanged', (e) => void ran.push(`first ${e.what}`))
    events.on('schedulerChanged', (e) => void ran.push(`second ${e.panelId}`))
    events.emit(changed)
    expect(ran).toEqual(['first a test', 'second p1'])
  })

  it('runs an async subscriber up to its first await before emit returns, and does not wait for the rest', async () => {
    const events = new PanelEvents()
    const ran: string[] = []
    let go = () => {}
    events.on('schedulerChanged', async () => {
      ran.push('started')
      await new Promise<void>((r) => (go = r))
      ran.push('done')
    })
    events.emit(changed)
    expect(ran).toEqual(['started'])
    go()
    await Promise.resolve()
    expect(ran).toEqual(['started', 'done'])
  })

  it('logs a failing subscriber, sync or async, and still runs the others', async () => {
    const logged: string[] = []
    const events = new PanelEvents((id, message) => void logged.push(`${id}: ${message}`))
    const ran: string[] = []
    events.on('schedulerChanged', () => {
      throw new Error('sync')
    })
    events.on('schedulerChanged', async () => {
      throw new Error('async')
    })
    events.on('schedulerChanged', () => void ran.push('last'))
    events.emit(changed)
    expect(ran).toEqual(['last'])
    await Promise.resolve()
    expect(logged).toEqual(['p1: after schedulerChanged: sync', 'p1: after schedulerChanged: async'])
  })

  it('does nothing without subscribers', () => {
    expect(() => new PanelEvents().emit(changed)).not.toThrow()
  })
})
