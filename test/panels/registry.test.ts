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
})
