import { beforeEach, describe, expect, it } from 'vitest'
import { openDb } from '../../src/lib/db.js'
import { cleanHost, PanelRegistry, view } from '../../src/lib/panels/registry.js'

let panels: PanelRegistry
beforeEach(() => {
  panels = new PanelRegistry(openDb(':memory:'))
})

describe('PanelRegistry', () => {
  it('adds panels with defaults and lists them in order', () => {
    const a = panels.add({ name: ' Living room ', host: 'http://192.168.1.50/', pin: '1234' })
    const b = panels.add({ name: 'Hall', host: '192.168.1.51' })
    expect(a).toMatchObject({ name: 'Living room', host: '192.168.1.50', pin: '1234', mac: null })
    expect(a.id).toMatch(/^[0-9a-f]{10}$/)
    expect(panels.list().map((p) => p.id)).toEqual([a.id, b.id])
  })

  it('never shows the PIN', () => {
    const panel = panels.add({ name: 'A', host: '10.0.0.5', pin: '1234' })
    const shown = view(panel)
    expect(shown).not.toHaveProperty('pin')
    expect(shown.pinSet).toBe(true)
  })

  it('keeps the PIN on update unless it is given, and removes it with ""', () => {
    const panel = panels.add({ name: 'A', host: '10.0.0.5', pin: '1234' })
    expect(panels.update(panel.id, { name: 'B', host: '10.0.0.6' }).pin).toBe('1234')
    expect(panels.update(panel.id, { name: 'B', host: '10.0.0.6', pin: '' }).pin).toBeNull()
  })

  it('refuses bad values', () => {
    expect(() => panels.add({ name: 'B', host: 'bad host!' })).toThrow('invalid panel address')
    expect(() => panels.add({ name: ' ', host: '10.0.0.6' })).toThrow('name')
  })

  it('cleans addresses', () => {
    expect(cleanHost('http://192.168.1.50/x')).toBe('192.168.1.50')
    expect(cleanHost(' panel.local ')).toBe('panel.local')
    // MDC always uses port 1515; an address with a port is a mistake.
    expect(() => cleanHost('panel.local:1515')).toThrow('invalid panel address')
  })

  it('refuses a name another panel uses, ignoring case, and keeps the old name after a rename', () => {
    const a = panels.add({ name: 'Hall', host: '10.0.0.5' })
    const kitchen = panels.add({ name: 'Kitchen', host: '10.0.0.6' })
    expect(() => panels.add({ name: ' hall ', host: '10.0.0.7' })).toThrow('already named "hall"')
    expect(() => panels.update(a.id, { name: 'KITCHEN', host: '10.0.0.5' })).toThrow('already named "KITCHEN"')

    // A case-only change of the panel's own name is not a new name.
    expect(panels.update(a.id, { name: 'HALL', host: '10.0.0.5' }).name).toBe('HALL')

    expect(panels.update(a.id, { name: 'Living room', host: '10.0.0.5' }).name).toBe('Living room')
    // The old name is kept, so devices and links built on it still resolve.
    expect(panels.getByName('HALL')?.id).toBe(a.id)
    expect(panels.resolve('living room')?.id).toBe(a.id)
    expect(panels.resolve(a.id)?.name).toBe('Living room')
    // ...and no other panel may take it while it is kept.
    expect(() => panels.update(kitchen.id, { name: 'Hall', host: '10.0.0.6' })).toThrow('older name')
  })

  it('keeps every older name and resolves it, and allows a rename back to one of its own', () => {
    const a = panels.add({ name: 'One', host: '10.0.0.5' })
    panels.update(a.id, { name: 'Two', host: '10.0.0.5' })
    panels.update(a.id, { name: 'Three', host: '10.0.0.5' })
    expect(panels.getByName('one')?.id).toBe(a.id)
    expect(panels.getByName('two')?.id).toBe(a.id)
    expect(panels.getByName('THREE')?.id).toBe(a.id)
    expect(panels.getByName('four')).toBeNull()

    expect(() => panels.update(a.id, { name: 'One', host: '10.0.0.5' })).not.toThrow()
    expect(panels.getByName('Three')?.id).toBe(a.id)
  })

  it('does not alias a rename that did not change the name', () => {
    const a = panels.add({ name: 'Hall', host: '10.0.0.5' })
    panels.update(a.id, { name: 'Hall', host: '10.0.0.6' })
    expect(panels.getByName('Hall')?.id).toBe(a.id)
    expect(panels.list()).toHaveLength(1)
  })
})
