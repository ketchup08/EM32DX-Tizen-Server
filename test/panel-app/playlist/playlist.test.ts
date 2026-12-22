import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../../src/lib/context.js'
import { NoSuchEntry } from '../../../src/lib/panel-app/errors.js'
import { playlistNext, type PlaylistEntry } from '../../../src/lib/panel-app/playlist/model.js'
import { toIso } from '../../../src/lib/time.js'
import { type Panel } from '../../../src/lib/panels/registry.js'
import { BATTERY, JPEG, picture, pictureIn, PNG, setup } from '../../helpers/panel-app.js'
import { FakeClock } from '../../helpers/fake-clock.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
// One fixed clock, so the playlists' stamps are exact.
const noon = () => at('2026-10-28T12:00')
beforeEach(() => ({ ctx, panel, cleanup } = setup({ clock: new FakeClock(noon()) })))
afterEach(() => cleanup())

describe('the playlists', () => {
  it('takes the next entry, wrapping around (playlistNext)', () => {
    const entries: PlaylistEntry[] = [0, 1, 2].map((i) => ({ id: i + 1, type: 'image', image: `f${i}`, url: null, options: {} }))
    expect(playlistNext([], 0)).toBeNull()
    expect(playlistNext(entries, 2)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    // A cursor before the first and past the last wrap too.
    expect(playlistNext(entries, -1)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    expect(playlistNext(entries, 4)).toMatchObject({ entry: { id: 2 }, cursor: 2 })
  })

  it('creates, renames (with a save) and removes playlists', () => {
    const one = ctx.playlists.create(panel.id, 'One')
    const two = ctx.playlists.create(panel.id, 'Two')
    expect(one).toMatchObject({ panelId: panel.id, name: 'One', cursor: 0, lastTakenAt: null })
    expect(ctx.playlists.list(panel.id).map((p) => p.name)).toEqual(['One', 'Two'])

    const renamed = ctx.playlists.replace(panel.id, two.id, { name: 'Kitchen', entries: [] })
    expect(renamed).toMatchObject({ id: two.id, name: 'Kitchen' })
    expect(ctx.playlists.list(panel.id).map((p) => p.name)).toEqual(['One', 'Kitchen'])

    ctx.playlists.remove(panel.id, one.id)
    expect(ctx.playlists.list(panel.id).map((p) => p.name)).toEqual(['Kitchen'])
    expect(() => ctx.playlists.remove(panel.id, one.id)).toThrow(NoSuchEntry)
  })

  it('replaces, adds, changes and removes entries', () => {
    const one = ctx.playlists.create(panel.id, 'One')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'url', url: 'http://example.com/b.jpg' }] }, [{ data: PNG, title: 'a' }])
    const stored = ctx.pictures.list(panel.id)[0]!
    const [first, second] = ctx.playlists.entries(one)
    expect(first).toMatchObject({ type: 'image', image: stored.fileId, url: null })
    expect(second).toMatchObject({ type: 'url', url: 'http://example.com/b.jpg', image: null })

    // Added at the end, with its new picture; changed in its place; removed.
    const added = ctx.playlists.addEntry(panel.id, one.id, { type: 'image', upload: 0 }, [{ data: JPEG, title: 'c' }])
    expect(ctx.playlists.entries(one).map((e) => e.id)).toEqual([first.id, second.id, added.id])
    ctx.playlists.changeEntry(panel.id, one.id, added.id, { type: 'url', url: 'https://example.com/c.png' })
    expect(ctx.playlists.entries(one)[2]).toMatchObject({ id: added.id, type: 'url', url: 'https://example.com/c.png', image: null })
    ctx.playlists.removeEntry(panel.id, one.id, added.id)
    expect(ctx.playlists.entries(one).map((e) => e.id)).toEqual([first.id, second.id])
    expect(() => ctx.playlists.removeEntry(panel.id, one.id, added.id)).toThrow(NoSuchEntry)
    expect(() => ctx.playlists.changeEntry(panel.id, one.id, 999, { type: 'url', url: 'http://example.com/x' })).toThrow('no playlist entry 999')
  })

  it('refuses entries without a picture or a URL', () => {
    const one = ctx.playlists.create(panel.id, 'One')
    expect(() => ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', image: null }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.playlists.addEntry(panel.id, one.id, { type: 'url', url: 'ftp://example.com/x' })).toThrow('the entry: only http and https URLs')
    expect(() => ctx.playlists.addEntry(panel.id, one.id, { type: 'url', url: null })).toThrow('a url entry needs a URL')
    expect(ctx.playlists.entries(one)).toEqual([])
  })

  it('takes any number of entries (no 24 cap)', () => {
    const one = ctx.playlists.create(panel.id, 'One')
    const many = Array.from({ length: 25 }, (_, i) => ({ type: 'url' as const, url: `http://example.com/${i}.jpg` }))
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: many })
    expect(ctx.playlists.entries(one)).toHaveLength(25)
    const extra = ctx.playlists.addEntry(panel.id, one.id, { type: 'url', url: 'http://example.com/last.jpg' })
    expect(ctx.playlists.entries(one)).toHaveLength(26)
    expect(extra.url).toBe('http://example.com/last.jpg')
  })

  it('refuses blank and taken names, and names that are too long', () => {
    ctx.playlists.create(panel.id, 'One')
    expect(() => ctx.playlists.create(panel.id, '  ')).toThrow('a playlist needs a name')
    expect(() => ctx.playlists.create(panel.id, 'one')).toThrow('a playlist named one already exists')
    expect(() => ctx.playlists.create(panel.id, 'x'.repeat(41))).toThrow('a playlist name of at most 40 characters')
  })

  it('takes any number of playlists per panel (no 8 cap)', () => {
    for (let i = 0; i < 12; i++) ctx.playlists.create(panel.id, `P${i}`)
    expect(ctx.playlists.list(panel.id)).toHaveLength(12)
  })

  it('each playlist rotates on its own, from its own cursor', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    // An empty playlist takes nothing.
    expect(ctx.playlistRotation.take(one.id, new Map())).toBeNull()
    const two = ctx.playlists.create(panel.id, 'Two')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a1' },
      { data: await picture(64, 32, '#a36'), title: 'b1' },
    ])
    ctx.playlists.replace(panel.id, two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#63a'), title: 'a2' }])
    const [first, second] = ctx.playlists.entries(one)
    const a2 = ctx.playlists.entries(two)[0]!

    // Nothing taken yet: the peek shows the first picture, with its options.
    expect(ctx.playlistRotation.peek(one.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The first take: the first picture, the cursor moves on, the take is stamped.
    const taken = ctx.playlistRotation.take(one.id, new Map(), noon())
    expect(taken).toMatchObject({ picture: first.image, entry: { id: first.id } })
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })
    // The other playlist is untouched.
    expect(ctx.playlists.get(panel.id, two.id)).toMatchObject({ cursor: 0, lastTakenAt: null })
    expect(ctx.playlistRotation.peek(two.id, new Map())).toEqual({ picture: a2.image, options: a2.options })

    // The peek keeps showing the picture taken last.
    expect(ctx.playlistRotation.peek(one.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The next take wraps the second picture; the cursor wraps to 0.
    expect(ctx.playlistRotation.take(one.id, new Map(), noon() + 3_600_000)).toMatchObject({
      picture: second.image,
      entry: { id: second.id },
    })
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: toIso(noon() + 3_600_000) })
    expect(ctx.playlistRotation.peek(one.id, new Map())).toEqual({ picture: second.image, options: second.options })
  })

  it('evaluate only reads: it names the take that keeps the new picture, and storing it twice changes nothing', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 1 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a' },
      { data: await picture(64, 32, '#a36'), title: 'b' },
    ])
    const [first, second] = ctx.playlists.entries(one)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: one.id }] })
    const scheduler = ctx.schedulers.get(panel.id)
    const state = ctx.states.get(panel.id)

    // Nothing taken: noon's occurrence brings the first picture, and the take for it.
    const atNoon = ctx.screen.evaluate(panel, state, scheduler, noon())
    expect(atNoon.showing.image.fileId).toBe(first.image)
    expect(atNoon.take).toEqual({ playlistId: one.id, at: noon(), cursor: 1 })
    // Evaluating again changes nothing: it only reads.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon()).take).toEqual(atNoon.take)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: null })

    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(true)
    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(false)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })

    // Taken: the same picture, no take, until 13:00's occurrence brings the second.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon() + 30 * 60_000)).toMatchObject({ take: null, showing: { image: { fileId: first.image } } })
    const at13 = ctx.screen.evaluate(panel, state, scheduler, noon() + 60 * 60_000)
    expect(at13.showing.image.fileId).toBe(second.image)
    expect(at13.take).toEqual({ playlistId: one.id, at: noon() + 60 * 60_000, cursor: 0 })
  })

  it('removing an entry before the cursor keeps the next picture the next one', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [0, 1, 2].map((upload) => ({ type: 'image' as const, upload })) }, [
      { data: await picture(64, 32, '#3a6'), title: 'a' },
      { data: await picture(64, 32, '#a36'), title: 'b' },
      { data: await picture(64, 32, '#36a'), title: 'c' },
    ])
    const [a, b, c] = ctx.playlists.entries(one)
    ctx.playlistRotation.take(one.id, new Map(), noon())
    ctx.playlistRotation.take(one.id, new Map(), noon() + 1)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 2 })

    // a goes: c is still next (the cursor moves back with it).
    ctx.playlists.removeEntry(panel.id, one.id, a!.id)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 1 })
    expect(ctx.playlistRotation.take(one.id, new Map(), noon() + 2)).toMatchObject({ picture: c!.image })
    // An entry at or after the cursor leaves it where it is.
    ctx.playlists.removeEntry(panel.id, one.id, c!.id)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 0 })
    expect(ctx.playlistRotation.take(one.id, new Map(), noon() + 3)).toMatchObject({ picture: b!.image })
  })

  it('lists the url picture the next take needs, and downloads it anew each time around', () => {
    const one = ctx.playlists.create(panel.id, 'One')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'url', url: 'http://example.com/a.jpg' }] })
    // Not downloaded yet: due.
    expect(ctx.playlistRotation.due(one.id, new Map(), noon())).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() }])
    // Downloaded after the playlist last took: not due.
    const fresh = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() + 1 }]])
    expect(ctx.playlistRotation.due(one.id, fresh, noon())).toEqual([])
    // Downloaded before the last take: due anew when it comes around again.
    const stale = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() - 1 }]])
    ctx.playlistRotation.take(one.id, stale, noon())
    expect(ctx.playlistRotation.due(one.id, stale, noon() + 1)).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() + 1 }])
  })

  it('a scheduler entry shows the playlist it picks, and it advances when the entry comes around', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    const two = ctx.playlists.create(panel.id, 'Two')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a1' },
      { data: await picture(64, 32, '#a36'), title: 'b1' },
    ])
    ctx.playlists.replace(panel.id, two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#63a'), title: 'a2' },
      { data: await picture(64, 32, '#36a'), title: 'b2' },
    ])
    const [firstTwo, secondTwo] = ctx.playlists.entries(two)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: two.id }] })

    // A fresh wake takes the picked playlist's first picture (nothing taken yet).
    const firstAnswer = ctx.conversation.answer(panel, BATTERY, noon())
    expect(pictureIn(firstAnswer)).toBe(firstTwo.image)
    expect(ctx.playlists.get(panel.id, two.id)).toMatchObject({ cursor: 1 })
    // The other playlist stays where it is.
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: null })

    // A poll before the entry comes again: no take, the picture stays.
    const sameMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 30_000)
    expect(pictureIn(sameMinute)).toBe(firstTwo.image)
    expect(ctx.playlists.get(panel.id, two.id)).toMatchObject({ cursor: 1 })

    // A poll after the entry came again (every 5 minutes, wider than the early window a wake takes): the picked playlist's next picture, on a poll (not a wake).
    const nextMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 5 * 60_000)
    expect(pictureIn(nextMinute)).toBe(secondTwo.image)
    expect(ctx.playlists.get(panel.id, two.id)).toMatchObject({ cursor: 0 })
  })

  it('reading the status does not move a playlist on: only the panel asking does', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 1 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a' },
      { data: await picture(64, 32, '#a36'), title: 'b' },
    ])
    const [first, second] = ctx.playlists.entries(one)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: one.id }] })
    expect(pictureIn(ctx.conversation.answer(panel, BATTERY, noon()))).toBe(first.image)
    const taken = ctx.playlists.get(panel.id, one.id)

    // The entry came around again, but only the web UI looked: nothing taken, the status shows what the panel shows.
    ctx.status.of(panel, noon() + 5 * 60_000)
    ctx.status.of(panel, noon() + 10 * 60_000)
    expect(ctx.playlists.get(panel.id, one.id)).toMatchObject({ cursor: taken.cursor, lastTakenAt: taken.lastTakenAt })

    // The panel asks: now it moves on.
    expect(pictureIn(ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 10 * 60_000))).toBe(second.image)
  })

  it("a scheduler playlist entry picks one of the panel's playlists", () => {
    const one = ctx.playlists.create(panel.id, 'One')
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: 999 }] })).toThrow(
      'entry 1: no playlist 999 on this panel',
    )
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: one.id }] })
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: one.id })
    // Removed with the playlist: the entry picks none again (the panel's first).
    ctx.playlists.remove(panel.id, one.id)
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: null })
  })

  it('keeps the pictures the playlists use, and prunes them once they go', async () => {
    const one = ctx.playlists.create(panel.id, 'One')
    const two = ctx.playlists.create(panel.id, 'Two')
    ctx.playlists.replace(panel.id, one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#3a6'), title: 'a' }])
    ctx.playlists.replace(panel.id, two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#a36'), title: 'b' }])
    // The scheduler shows its default; both playlists' pictures stay.
    expect(ctx.pictures.list(panel.id).map((i) => i.title).sort()).toEqual(['a', 'b'])
    // The playlist removed: its picture is pruned at once, the other playlist's stays.
    ctx.playlists.remove(panel.id, one.id)
    expect(ctx.pictures.list(panel.id).map((i) => i.title)).toEqual(['b'])
  })
})