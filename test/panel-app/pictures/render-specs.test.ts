import { afterEach, describe, expect, it } from 'vitest'
import { renderName, type RenderSpec, SCREEN, specOf } from '../../../src/lib/panel-app/pictures/render-specs.js'
import { BATTERY, FILL, fresh, inRoom, JPEG, matIn, PNG, setup } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

const FILE = '3f2a9c0d1e4b5a6c'
const mat = matIn
const dim = { options: inRoom(28) }
const unsaid = { options: {} }
const name = (spec: RenderSpec, target: 'panel' | 'view' = 'panel') => renderName(spec, target)

describe('render names', () => {
  it('are the picture, the screen size and a hash of the values', () => {
    expect(name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape))).toMatch(/^3f2a9c0d1e4b5a6c-2560x1440-[0-9a-f]{8}$/)
    expect(name(specOf(unsaid, FILE, mat('white'), SCREEN.portrait))).toMatch(/^3f2a9c0d1e4b5a6c-1440x2560-[0-9a-f]{8}$/)
  })

  it('change with anything the panel would see differently', () => {
    const plain = name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape))
    const others = [
      specOf(unsaid, FILE, mat('cream'), SCREEN.landscape),
      specOf(unsaid, FILE, mat('white', 21), SCREEN.landscape),
      specOf(unsaid, FILE, FILL, SCREEN.landscape),
      specOf(unsaid, FILE, { layout: { type: 'auto', cropShare: 50 } }, SCREEN.landscape),
      specOf(dim, FILE, mat('white'), SCREEN.landscape),
      { ...specOf(unsaid, FILE, mat('white'), SCREEN.landscape), layers: [{ sharpen: { amount: 1 } }] },
      { ...specOf(unsaid, FILE, mat('white'), SCREEN.landscape), layers: [{ jpeg: { quality: 90 } }] },
    ].map((s) => name(s))
    expect(new Set([plain, ...others]).size).toBe(others.length + 1)
  })

  it('stay when only what the target does not read differs', () => {
    // The default presentation said or not; the room's light for the view; a variant not chosen.
    expect(name({ fileId: FILE, size: SCREEN.landscape, layers: [] })).toBe(name(specOf(unsaid, FILE, { layout: { type: 'auto' } }, SCREEN.landscape)))
    expect(name(specOf(dim, FILE, mat('white'), SCREEN.landscape), 'view')).toBe(name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape), 'view'))
    expect(name({ fileId: FILE, size: SCREEN.landscape, layers: [{ layout: { type: 'fill', mat: { colour: 'black' } } }] })).toBe(
      name(specOf(unsaid, FILE, FILL, SCREEN.landscape)),
    )
  })

  it('differ between the panel’s copy and the view', () => {
    const spec = specOf(unsaid, FILE, mat('white'), SCREEN.landscape)
    expect(name(spec, 'panel')).not.toBe(name(spec, 'view'))
  })
})

describe('the renders a panel may be given', () => {
  let cleanup = () => {}
  afterEach(() => cleanup())

  it('hold every name an answer gives, for both screens, until the panel follows another scheduler', () => {
    const test = setup()
    cleanup = test.cleanup
    const { ctx } = test
    const panel = ctx.panels.update(test.panel.id, { name: 'P', host: '127.0.0.1', options: inRoom(28) })
    const ask = (local: string, screen = '2560x1440@1') => ctx.conversation.answer(panel, { ...BATTERY, screen }, at(local)).file_id
    const found = (name: string) => ctx.renderSpecs.find(panel.id, name) !== null

    const defaults = [ask('2026-10-28T06:00'), ask('2026-10-28T06:00', '1440x2560@1')]
    ctx.schedulers.replace(
      panel.id,
      { standby: 'wifi', entries: [fresh('0 7 * * *', 0), { ...fresh('0 19 * * *', 1), options: FILL }] },
      [{ data: PNG }, { data: JPEG }],
    )
    const given = [...defaults, ask('2026-10-28T12:00'), ask('2026-10-28T20:00'), ask('2026-10-28T20:00', '1440x2560@1')]
    expect(new Set(given).size).toBe(given.length)
    for (const name of given) expect(found(name)).toBe(true)

    // Changed: the evening picture is still followed until the panel asks again, then it is not given any more.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'image', cron: '0 7 * * *', image: ctx.pictures.list(panel.id)[0]!.fileId }] })
    expect(found(given[3]!)).toBe(true)
    ask('2026-10-28T20:05')
    expect(found(given[3]!)).toBe(false)
    expect(found(given[2]!)).toBe(true)
  })
})

