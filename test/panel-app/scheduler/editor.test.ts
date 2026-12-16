import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../../src/lib/context.js'
import { NoSuchEntry } from '../../../src/lib/panel-app/errors.js'
import { DEFAULT_IMAGE_TITLE } from '../../../src/lib/panel-app/pictures/library.js'
import { defaultScheduler, sameScheduler } from '../../../src/lib/panel-app/scheduler/model.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { toIso } from '../../../src/lib/time.js'
import { BATTERY, type Entry, fresh, image, JPEG, pictureIn, PNG, setup, TEST_PICTURE, wake } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
beforeEach(() => ({ ctx, panel, cleanup } = setup()))
afterEach(() => cleanup())

describe('editing the scheduler', () => {
  const wifi = (...entries: Entry[]) => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries }, [TEST_PICTURE])
  /** The picture an entry got. */
  const pictureOf = (n: number) => ctx.pictures.list(panel.id).find((i) => i.fileId === ctx.schedulers.get(panel.id).entries[n]!.image)!

  it('adds, changes and removes single entries; a new now entry takes the place of the old one', () => {
    const iso = (local: string) => toIso(at(local))
    wifi(wake('0 7 * * *'))
    const evening = ctx.schedulers.add(panel.id, { type: 'image', cron: '0 19 * * *', upload: 0 }, [{ data: PNG, title: 'evening' }])
    expect(evening).toMatchObject({ type: 'image', cron: '0 19 * * *', image: pictureOf(1).fileId })
    expect(ctx.schedulers.get(panel.id).entries.map((e) => [e.id, e.type])).toEqual([[ctx.schedulers.get(panel.id).entries[0]!.id, 'wake'], [evening.id, 'image']])

    // Changed in its place, keeping its id; the picture it no longer shows goes.
    const late = ctx.schedulers.update(panel.id, evening.id, { type: 'image', cron: '0 20 * * *', upload: 0 }, [{ data: JPEG, title: 'late' }])
    expect(ctx.schedulers.get(panel.id).entries[1]).toEqual({ ...late, id: evening.id, cron: '0 20 * * *' })
    expect(ctx.pictures.list(panel.id).map((i) => i.title)).toEqual(['late'])

    // At most one now entry: a new one takes the old one's place, set anew with its new picture.
    const first = ctx.schedulers.add(panel.id, { type: 'now', image: late.image }, [], at('2026-10-28T10:00'))
    expect(first).toMatchObject({ type: 'now', cron: null, setAt: iso('2026-10-28T10:00') })
    const second = ctx.schedulers.add(panel.id, { type: 'now', upload: 0 }, [{ data: PNG, title: 'now' }], at('2026-10-28T11:00'))
    expect(second).toMatchObject({ id: first.id, setAt: iso('2026-10-28T11:00') })
    // The same picture again: still the one set at 11:00; shown another way, it is set anew.
    expect(ctx.schedulers.update(panel.id, first.id, { type: 'now', image: second.image }, [], at('2026-10-28T12:00')).setAt).toBe(iso('2026-10-28T11:00'))
    const filled = ctx.schedulers.update(panel.id, first.id, { type: 'now', image: second.image, options: { layout: { type: 'fill' } } }, [], at('2026-10-28T12:30'))
    expect(filled).toMatchObject({ options: { layout: { type: 'fill' } }, setAt: iso('2026-10-28T12:30') })
    // Another entry turned into a now entry: the old one goes.
    const wakeId = ctx.schedulers.get(panel.id).entries[0]!.id
    ctx.schedulers.update(panel.id, wakeId, { type: 'now', image: late.image })
    expect(ctx.schedulers.get(panel.id).entries.map((e) => [e.id, e.type])).toEqual([[wakeId, 'now'], [evening.id, 'image']])
    expect(ctx.pictures.list(panel.id).map((i) => i.title)).toEqual(['late'])

    ctx.schedulers.remove(panel.id, evening.id)
    expect(ctx.schedulers.get(panel.id).entries.map((e) => e.id)).toEqual([wakeId])
    expect(() => ctx.schedulers.remove(panel.id, evening.id)).toThrow(NoSuchEntry)
    expect(() => ctx.schedulers.update(panel.id, 999, { type: 'wake', cron: '0 7 * * *' })).toThrow('no scheduler entry 999')
    expect(() => ctx.schedulers.add(panel.id, { type: 'image', upload: 0 }, [{ data: PNG }])).toThrow('the entry: an image entry needs a time')
    // Another panel's entries are not this one's.
    const other = ctx.panels.add({ name: 'Other', host: '10.0.0.8' })
    expect(() => ctx.schedulers.remove(other.id, wakeId)).toThrow(NoSuchEntry)
  })

  it("never holds back an entry's picture with the default one", () => {
    expect(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))).toMatchObject({ title: DEFAULT_IMAGE_TITLE })
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }])
    const morning = pictureOf(0)
    // The 07:00 entry came before the default was shown, and still replaces it.
    expect(pictureIn(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:01')))).toBe(morning.fileId)
  })

  it('refuses a picture entry without a picture, or with one it does not have', () => {
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'image', cron: '0 7 * * *', image: null }] })).toThrow(
      'entry 1: a picture entry needs a picture',
    )
    expect(() => wifi(image('0 7 * * *', 'nope'))).toThrow('entry 1: no stored picture nope')
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [wake('0 6 * * *'), fresh('0 7 * * *', 0)] })).toThrow(
      'entry 2: no new picture 0 was sent',
    )
    // Nothing is stored when one of the pictures is not one.
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }, { data: Buffer.from('GIF89a') }])).toThrow(
      'PNG and JPEG',
    )
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now' }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'wake' }] })).toThrow('entry 1: a wake entry needs a time')
    expect(ctx.pictures.list(panel.id)).toEqual([])
    expect(sameScheduler(ctx.schedulers.get(panel.id), { ...defaultScheduler(), entries: ctx.schedulers.get(panel.id).entries })).toBe(true)
    expect(ctx.schedulers.get(panel.id)).toMatchObject({ standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    // A wake entry carries no picture.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *', image: 'nope' }] })
    expect(ctx.schedulers.get(panel.id).entries[0]!.image).toBeNull()
  })

  it('removes pictures no entry uses any more, but not one the sleeping panel still follows', () => {
    // b is sent, but no entry shows it.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }, { data: JPEG }])
    const a = pictureOf(0)
    expect(ctx.pictures.list(panel.id).map((i) => i.fileId)).toEqual([a.fileId])
    ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00')) // the panel now follows a
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: Buffer.concat([JPEG, Buffer.from([2])]) }])
    const c = pictureOf(0)
    expect(ctx.pictures.list(panel.id).map((i) => i.fileId).sort()).toEqual([a.fileId, c.fileId].sort())
    // Kept as it is: a stored picture by its file id.
    wifi(image('0 7 * * *', c.fileId), image('0 8 * * *', a.fileId))
    expect(pictureOf(1).fileId).toBe(a.fileId)
  })
})
