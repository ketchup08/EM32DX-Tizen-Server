import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../../src/lib/context.js'
import { NoSuchEntry } from '../../../src/lib/panel-app/errors.js'
import { activePosition, moveCursor, nextPosition, panelOrder, playlistNext, skipsLeft, type PlaylistEntry } from '../../../src/lib/panel-app/playlist/model.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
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
    const one = ctx.playlists.create('One')
    const two = ctx.playlists.create('Two')
    expect(one).toEqual({ id: one.id, name: 'One', orientation: 'landscape' })
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['One', 'Two'])

    const renamed = ctx.playlists.replace(two.id, { name: 'Kitchen', entries: [] })
    expect(renamed).toMatchObject({ id: two.id, name: 'Kitchen' })
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['One', 'Kitchen'])

    ctx.playlists.remove(one.id)
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['Kitchen'])
    expect(() => ctx.playlists.remove(one.id)).toThrow(NoSuchEntry)
  })

  it('replaces, adds, changes and removes entries', () => {
    const one = ctx.playlists.create('One')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'url', url: 'http://example.com/b.jpg' }] }, [{ data: PNG, title: 'a' }])
    const stored = ctx.pictures.list(null)[0]!
    const [first, second] = ctx.playlists.entries(one)
    expect(first).toMatchObject({ type: 'image', image: stored.fileId, url: null })
    expect(second).toMatchObject({ type: 'url', url: 'http://example.com/b.jpg', image: null })

    // Added at the end, with its new picture; changed in its place; removed.
    const added = ctx.playlists.addEntry(one.id, { type: 'image', upload: 0 }, [{ data: JPEG, title: 'c' }])
    expect(ctx.playlists.entries(one).map((e) => e.id)).toEqual([first.id, second.id, added.id])
    ctx.playlists.changeEntry(one.id, added.id, { type: 'url', url: 'https://example.com/c.png' })
    expect(ctx.playlists.entries(one)[2]).toMatchObject({ id: added.id, type: 'url', url: 'https://example.com/c.png', image: null })
    ctx.playlists.removeEntry(one.id, added.id)
    expect(ctx.playlists.entries(one).map((e) => e.id)).toEqual([first.id, second.id])
    expect(() => ctx.playlists.removeEntry(one.id, added.id)).toThrow(NoSuchEntry)
    expect(() => ctx.playlists.changeEntry(one.id, 999, { type: 'url', url: 'http://example.com/x' })).toThrow('no playlist entry 999')
  })

  it('refuses entries without a picture or a URL, and takes any number of them', () => {
    const one = ctx.playlists.create('One')
    expect(() => ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', image: null }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.playlists.addEntry(one.id, { type: 'url', url: 'ftp://example.com/x' })).toThrow('the entry: only http and https URLs')
    expect(() => ctx.playlists.addEntry(one.id, { type: 'url', url: null })).toThrow('a url entry needs a URL')
    const many = Array.from({ length: 25 }, () => ({ type: 'url' as const, url: 'http://example.com/x' }))
    expect(ctx.playlists.entries(one)).toEqual([])
    ctx.playlists.replace(one.id, { name: 'One', entries: many })
    expect(ctx.playlists.entries(one)).toHaveLength(25)
  })

  it('refuses blank, taken and too-long names, but not many playlists', () => {
    ctx.playlists.create('One')
    expect(() => ctx.playlists.create('  ')).toThrow('a playlist needs a name')
    expect(() => ctx.playlists.create('one')).toThrow('a playlist named one already exists')
    expect(() => ctx.playlists.create('x'.repeat(41))).toThrow('a playlist name of at most 40 characters')
    for (let i = 0; i < 9; i++) ctx.playlists.create(`P${i}`)
    expect(ctx.playlists.list()).toHaveLength(10)
  })

  it('each playlist rotates on its own, from its own cursor', async () => {
    const one = ctx.playlists.create('One')
    // An empty playlist takes nothing.
    expect(ctx.playlistRotation.take(panel.id, one.id, new Map())).toBeNull()
    const two = ctx.playlists.create('Two')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a1' },
      { data: await picture(64, 32, '#a36'), title: 'b1' },
    ])
    ctx.playlists.replace(two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#63a'), title: 'a2' }])
    const [first, second] = ctx.playlists.entries(one)
    const a2 = ctx.playlists.entries(two)[0]!

    // Nothing taken yet: the peek shows the first picture, with its options.
    expect(ctx.playlistRotation.peek(panel.id, one.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The first take: the first picture, the cursor moves on, the take is stamped.
    const taken = ctx.playlistRotation.take(panel.id, one.id, new Map(), noon())
    expect(taken).toMatchObject({ picture: first.image, entry: { id: first.id } })
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })
    // The other playlist is untouched.
    expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 0, lastTakenAt: null })
    expect(ctx.playlistRotation.peek(panel.id, two.id, new Map())).toEqual({ picture: a2.image, options: a2.options })

    // The peek keeps showing the picture taken last.
    expect(ctx.playlistRotation.peek(panel.id, one.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The next take wraps the second picture; the cursor wraps to 0.
    expect(ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 3_600_000)).toMatchObject({
      picture: second.image,
      entry: { id: second.id },
    })
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: toIso(noon() + 3_600_000) })
    expect(ctx.playlistRotation.peek(panel.id, one.id, new Map())).toEqual({ picture: second.image, options: second.options })
  })

  it('evaluate only reads: it names the take that keeps the new picture, and storing it twice changes nothing', async () => {
    const one = ctx.playlists.create('One')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 1 }] }, [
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
    expect(atNoon.take).toEqual({ panelId: panel.id, playlistId: one.id, at: noon(), cursor: 1 })
    // Evaluating again changes nothing: it only reads.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon()).take).toEqual(atNoon.take)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: null })

    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(true)
    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(false)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })

    // Taken: the same picture, no take, until 13:00's occurrence brings the second.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon() + 30 * 60_000)).toMatchObject({ take: null, showing: { image: { fileId: first.image } } })
    const at13 = ctx.screen.evaluate(panel, state, scheduler, noon() + 60 * 60_000)
    expect(at13.showing.image.fileId).toBe(second.image)
    expect(at13.take).toEqual({ panelId: panel.id, playlistId: one.id, at: noon() + 60 * 60_000, cursor: 0 })
  })

  it('removing an entry before the cursor keeps the next picture the next one', async () => {
    const one = ctx.playlists.create('One')
    ctx.playlists.replace(one.id, { name: 'One', entries: [0, 1, 2].map((upload) => ({ type: 'image' as const, upload })) }, [
      { data: await picture(64, 32, '#3a6'), title: 'a' },
      { data: await picture(64, 32, '#a36'), title: 'b' },
      { data: await picture(64, 32, '#36a'), title: 'c' },
    ])
    const [a, b, c] = ctx.playlists.entries(one)
    ctx.playlistRotation.take(panel.id, one.id, new Map(), noon())
    ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 1)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 2 })

    // a goes: c is still next (the cursor moves back with it).
    ctx.playlists.removeEntry(one.id, a!.id)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 1 })
    expect(ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 2)).toMatchObject({ picture: c!.image })
    // An entry at or after the cursor leaves it where it is.
    ctx.playlists.removeEntry(one.id, c!.id)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 0 })
    expect(ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 3)).toMatchObject({ picture: b!.image })
  })

  it('lists the url picture the next take needs, and downloads it anew each time around', () => {
    const one = ctx.playlists.create('One')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'url', url: 'http://example.com/a.jpg' }] })
    // Not downloaded yet: due.
    expect(ctx.playlistRotation.due(panel.id, one.id, new Map(), noon())).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() }])
    // Downloaded after the playlist last took: not due.
    const fresh = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() + 1 }]])
    expect(ctx.playlistRotation.due(panel.id, one.id, fresh, noon())).toEqual([])
    // Downloaded before the last take: due anew when it comes around again.
    const stale = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() - 1 }]])
    ctx.playlistRotation.take(panel.id, one.id, stale, noon())
    expect(ctx.playlistRotation.due(panel.id, one.id, stale, noon() + 1)).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() + 1 }])
  })

  it('a scheduler entry shows the playlist it picks, and it advances when the entry comes around', async () => {
    const one = ctx.playlists.create('One')
    const two = ctx.playlists.create('Two')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a1' },
      { data: await picture(64, 32, '#a36'), title: 'b1' },
    ])
    ctx.playlists.replace(two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: await picture(64, 32, '#63a'), title: 'a2' },
      { data: await picture(64, 32, '#36a'), title: 'b2' },
    ])
    const [firstTwo, secondTwo] = ctx.playlists.entries(two)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: two.id }] })

    // A fresh wake takes the picked playlist's first picture (nothing taken yet).
    const firstAnswer = ctx.conversation.answer(panel, BATTERY, noon())
    expect(pictureIn(firstAnswer)).toBe(firstTwo.image)
    expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 1 })
    // The other playlist stays where it is.
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 0, lastTakenAt: null })

    // A poll before the entry comes again: no take, the picture stays.
    const sameMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 30_000)
    expect(pictureIn(sameMinute)).toBe(firstTwo.image)
    expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 1 })

    // A poll after the entry came again (every 5 minutes, wider than the early window a wake takes): the picked playlist's next picture, on a poll (not a wake).
    const nextMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 5 * 60_000)
    expect(pictureIn(nextMinute)).toBe(secondTwo.image)
    expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 0 })
  })

  describe('the "next" button', () => {
    const press = (now: number, key: object = { type: 'keydown', key: 'ArrowRight', key_code: 39 }) => ctx.conversation.report(panel.id, toReport({ event: 'key', ...key }), now)
    const ask = (now: number, shown = '', reason: 'poll' | 'start' = 'poll') => ctx.conversation.answer(panel, { ...BATTERY, reason, shown }, now)
    const three = async (name: string) => {
      const playlist = ctx.playlists.create(name)
      const uploads = await Promise.all(['#3a6', '#a36', '#63a'].map(async (c, i) => ({ data: await picture(64, 32, c), title: `${name}${i}` })))
      ctx.playlists.replace(playlist.id, { name, entries: uploads.map((_, i) => ({ type: 'image' as const, upload: i })) }, uploads)
      return { id: playlist.id, images: ctx.playlists.entries(playlist).map((e) => e.image), ids: ctx.playlists.entries(playlist).map((e) => e.id) }
    }
    const MIN = 60_000

    it('shows the next picture of the playlist, one per press, and the schedule goes on from there', async () => {
      const { id, images } = await three('One')
      ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: id }] })
      const first = ask(noon())
      expect(pictureIn(first)).toBe(images[0])
      press(noon() + 5 * MIN)
      const second = ask(noon() + 5 * MIN + 3_000, first.file_id)
      expect(pictureIn(second)).toBe(images[1])
      // It stays, also through a boot, until the entry comes around.
      expect(pictureIn(ask(noon() + 30 * MIN, second.file_id, 'start'))).toBe(images[1])
      expect(pictureIn(ask(noon() + 60 * MIN, second.file_id))).toBe(images[2])
      press(noon() + 70 * MIN)
      press(noon() + 70 * MIN + 500)
      expect(pictureIn(ask(noon() + 71 * MIN))).toBe(images[1]) // around the end
    })

    it('leaves out a skipped picture', async () => {
      const { id, ids, images } = await three('One')
      ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: id }] })
      ask(noon())
      ctx.playlists.skip(panel.id, id, ids[1]!, true)
      press(noon() + MIN)
      expect(pictureIn(ask(noon() + 2 * MIN))).toBe(images[2])
    })

    it('does not move on again when the entry comes that was shown a little early', async () => {
      const { id, images } = await three('One')
      ctx.schedulers.replace(panel.id, { standby: 'deep', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: id }] })
      const first = ask(noon() - 5 * MIN, '', 'start')
      ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: first.file_id }), noon() - 5 * MIN)
      ask(noon() - 4 * MIN, first.file_id)
      press(noon() - 3 * MIN)
      expect(pictureIn(ask(noon() - 2 * MIN, first.file_id))).toBe(images[1])
      expect(pictureIn(ask(noon() + MIN))).toBe(images[1])
      expect(pictureIn(ask(noon() + 60 * MIN))).toBe(images[2])
    })

    it('changes only the playlist on the screen, and nothing while another picture is', async () => {
      const one = await three('One')
      const two = await three('Two')
      ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 11 * * *', playlist: one.id }, { type: 'playlist', cron: '0 12 * * *', playlist: two.id }, { type: 'image', cron: '0 14 * * *', upload: 0 }] }, [{ data: PNG, title: 'Sunset' }])
      ask(noon() - 30 * MIN)
      ask(noon())
      press(noon() + MIN)
      ask(noon() + 2 * MIN)
      expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: 1 })
      expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 2 })
      const sunset = ask(noon() + 120 * MIN)
      press(noon() + 121 * MIN)
      expect(ask(noon() + 122 * MIN, sunset.file_id).file_id).toBe(sunset.file_id)
      expect(ctx.playlistRotation.position(panel.id, two.id)).toMatchObject({ cursor: 2 })
    })

    it('is that key pressed, no other, and nothing before the panel ever asked', async () => {
      const { id } = await three('One')
      ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: id }] })
      press(noon() - MIN)
      expect(ctx.playlistRotation.position(panel.id, id)).toMatchObject({ cursor: 0, lastTakenAt: null })
      ask(noon())
      press(noon(), { type: 'keyup', key: 'ArrowRight', key_code: 39 })
      press(noon(), { type: 'keydown', key: 'Enter', key_code: 13 })
      expect(ctx.playlistRotation.position(panel.id, id)).toMatchObject({ cursor: 1 })
      press(noon(), { key: 5 })
      expect(ctx.playlistRotation.position(panel.id, id)).toMatchObject({ cursor: 1 })
    })
  })

  it('reading the status does not move a playlist on: only the panel asking does', async () => {
    const one = ctx.playlists.create('One')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 1 }] }, [
      { data: await picture(64, 32, '#3a6'), title: 'a' },
      { data: await picture(64, 32, '#a36'), title: 'b' },
    ])
    const [first, second] = ctx.playlists.entries(one)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: one.id }] })
    expect(pictureIn(ctx.conversation.answer(panel, BATTERY, noon()))).toBe(first.image)
    const taken = ctx.playlistRotation.position(panel.id, one.id)

    // The entry came around again, but only the web UI looked: nothing taken, the status shows what the panel shows.
    ctx.status.of(panel, noon() + 5 * 60_000)
    ctx.status.of(panel, noon() + 10 * 60_000)
    expect(ctx.playlistRotation.position(panel.id, one.id)).toMatchObject({ cursor: taken.cursor, lastTakenAt: taken.lastTakenAt })

    // The panel asks: now it moves on.
    expect(pictureIn(ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 10 * 60_000))).toBe(second.image)
  })

  it("a scheduler playlist entry picks one of the playlists", () => {
    const one = ctx.playlists.create('One')
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: 999 }] })).toThrow(
      'entry 1: no playlist 999',
    )
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: one.id }] })
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: one.id })
    // Removed: the entry picks none, and shows nothing.
    ctx.playlists.remove(one.id)
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: null })
    // The whole scheduler still saves with it (as the sleep setting does); a single entry has to pick one.
    ctx.schedulers.replace(panel.id, { ...ctx.schedulers.get(panel.id), standby: 'deep' })
    expect(ctx.schedulers.get(panel.id)).toMatchObject({ standby: 'deep', entries: [{ type: 'playlist', playlist: null }] })
    expect(() => ctx.schedulers.add(panel.id, { type: 'playlist', cron: '* * * * *' })).toThrow('a playlist entry needs a playlist')
  })

  it('keeps the pictures the playlists use, and prunes them once they go', async () => {
    const one = ctx.playlists.create('One')
    const two = ctx.playlists.create('Two')
    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#3a6'), title: 'a' }])
    ctx.playlists.replace(two.id, { name: 'Two', entries: [{ type: 'image', upload: 0 }] }, [{ data: await picture(64, 32, '#a36'), title: 'b' }])
    // The scheduler shows its default; both playlists' pictures stay.
    expect(ctx.pictures.list(null).map((i) => i.title).sort()).toEqual(['a', 'b'])
    // The playlist removed: its picture is pruned at once, the other playlist's stays.
    ctx.playlists.remove(one.id)
    expect(ctx.pictures.list(null).map((i) => i.title)).toEqual(['b'])
  })

  it('goes past the skipped entries, and is done with those it came past (nextPosition, skipsLeft)', () => {
    const ids = [1, 2, 3, 4]
    const taken = '2026-12-20T08:00:00.000Z'
    expect(nextPosition(ids, 1, [2, 3])).toBe(3)
    expect(nextPosition(ids, 3, [4])).toBe(0)
    expect(nextPosition(ids, 2, ids)).toBe(2)
    // What the panel shows stays; with nothing taken yet it is at the next one.
    expect(activePosition({ cursor: 1, lastTakenAt: taken, skipped: [2] }, ids)).toBe(0)
    expect(activePosition({ cursor: 1, lastTakenAt: null, skipped: [2] }, ids)).toBe(2)
    expect(skipsLeft(ids, [2, 4], 1, 3)).toEqual([4])
    expect(skipsLeft(ids, [4, 2], 3, 1)).toEqual([2])
    expect(skipsLeft(ids, [2, 4], 2, 2)).toEqual([]) // all the way around
  })

  it('skips a picture once, on one panel, unless taken back; the one shown stays', async () => {
    const list = ctx.playlists.create('Skip')
    ctx.playlists.replace(list.id, { name: 'Skip', entries: [0, 1, 2, 3].map((upload) => ({ type: 'image' as const, upload })) }, [
      { data: await picture(64, 32, '#3a6') },
      { data: await picture(64, 32, '#a36') },
      { data: await picture(64, 32, '#63a') },
      { data: await picture(64, 32, '#6a3') },
    ])
    const entries = ctx.playlists.entries(list)
    const other = ctx.panels.add({ name: 'Other', host: '127.0.0.2', pin: null })
    const rotation = ctx.playlistRotation
    let at = 0
    const next = (of = panel) => {
      const taken = rotation.take(of.id, list.id, new Map(), (at += 60_000))
      return entries.findIndex((e) => e.id === taken?.entry.id)
    }
    const skip = (i: number, on = true) => ctx.playlists.skip(panel.id, list.id, entries[i]!.id, on)

    expect(next()).toBe(0)
    skip(1)
    skip(2)
    skip(3)
    skip(3, false)
    expect(rotation.peek(panel.id, list.id, new Map())?.picture).toBe(entries[0]!.image)
    expect(rotation.position(panel.id, list.id).skipped).toEqual([entries[1]!.id, entries[2]!.id])
    expect([next(), next(), next(), next(), next()]).toEqual([3, 0, 1, 2, 3]) // skipped once only
    expect([next(other), next(other)]).toEqual([0, 1])

    // The last one left stays; a removed entry's skip goes with it.
    skip(0)
    skip(1)
    skip(2)
    expect(() => skip(3)).toThrow('one picture of the playlist has to be left to show')
    ctx.playlists.removeEntry(list.id, entries[1]!.id)
    expect(rotation.position(panel.id, list.id).skipped).toEqual([entries[0]!.id, entries[2]!.id])
  })

  it('gives each seed an order that stays when entries come and go (panelOrder)', () => {
    const entries = [1, 2, 3, 4, 5, 6].map((id) => ({ id }))
    const order = (seed: number | null, of = entries) => panelOrder(of, seed).map((e) => e.id)
    expect(order(null)).toEqual([1, 2, 3, 4, 5, 6])
    expect(order(7)).toEqual(order(7, [...entries].reverse()))
    expect(order(7, [...entries, { id: 7 }]).filter((id) => id !== 7)).toEqual(order(7))
    // Every entry comes first about as often.
    const first = new Map<number, number>()
    for (let i = 0; i < 6000; i++) {
      const id = order(i * 357_913)[0]!
      first.set(id, (first.get(id) ?? 0) + 1)
    }
    for (const { id } of entries) expect(Math.abs(first.get(id)! - 1000)).toBeLessThan(200)
  })

  it('shows every picture once around in a random order, on that panel only, going on from the one it shows', async () => {
    const list = ctx.playlists.create('Random')
    const colors = ['#3a6', '#a36', '#63a', '#6a3', '#36a']
    const pictures = await Promise.all(colors.map(async (c) => ({ data: await picture(64, 32, c) })))
    ctx.playlists.replace(list.id, { name: 'Random', entries: colors.map((_, upload) => ({ type: 'image' as const, upload })) }, pictures)
    const ids = ctx.playlists.entries(list).map((e) => e.id)
    const other = ctx.panels.add({ name: 'Other', host: '127.0.0.2', pin: null })
    let at = 0
    const next = (of = panel) => ctx.playlistRotation.take(of.id, list.id, new Map(), (at += 60_000))?.entry.id
    const place = () => ctx.playlistRotation.position(panel.id, list.id)
    const shown = () => place().order[place().active!]

    expect([next(), next()]).toEqual([ids[0], ids[1]])
    ctx.playlists.setRandom(panel.id, list.id, true)
    expect(shown()).toBe(ids[1])
    const { order, cursor } = place()
    const round = [...order.slice(cursor), ...order.slice(0, cursor)]
    ctx.playlists.skip(panel.id, list.id, round[1]!, true)
    expect([next(), next(), next(), next()]).toEqual([round[0], round[2], round[3], round[4]])
    expect(next(other)).toBe(ids[0])

    // Shuffling or shortening the playlist changes nothing in this panel's order.
    ctx.playlists.shuffle(list.id)
    expect(place()).toMatchObject({ order, random: true })
    ctx.playlists.removeEntry(list.id, round[2]!)
    expect(place().order).toEqual(order.filter((id) => id !== round[2]))
    expect(shown()).toBe(round[4])
    ctx.playlists.setRandom(panel.id, list.id, false)
    expect(place()).toMatchObject({ order: ctx.playlists.entries(list).map((e) => e.id), random: false })
    expect(shown()).toBe(round[4])
  })

  it('keeps a panel at the picture it shows when the entries change (moveCursor)', () => {
    const taken = '2026-10-28T11:00:00.000Z'
    // Showing 2 (taken): it moves, the cursor goes after it.
    expect(moveCursor([1, 2, 3], [2, 3, 1], { cursor: 2, lastTakenAt: taken })).toEqual({ cursor: 1, lastTakenAt: taken })
    // Showing the last one (the cursor wrapped): an entry added after it is next.
    expect(moveCursor([1, 2], [1, 2, 9], { cursor: 0, lastTakenAt: taken })).toEqual({ cursor: 2, lastTakenAt: taken })
    // Showing 2, not taken yet: still to be taken.
    expect(moveCursor([1, 2, 3], [3, 1, 2], { cursor: 1, lastTakenAt: null })).toEqual({ cursor: 2, lastTakenAt: null })
    // 2 is gone, 3 too: the next one left (wrapping), shown and not taken yet.
    expect(moveCursor([1, 2, 3], [9, 1], { cursor: 2, lastTakenAt: taken })).toEqual({ cursor: 1, lastTakenAt: null })
    // None of them left, or nothing there before: from the start.
    expect(moveCursor([1, 2], [8, 9], { cursor: 1, lastTakenAt: taken })).toEqual({ cursor: 0, lastTakenAt: null })
    expect(moveCursor([], [8, 9], { cursor: 0, lastTakenAt: null })).toEqual({ cursor: 0, lastTakenAt: null })
    expect(moveCursor([1, 2], [], { cursor: 1, lastTakenAt: taken })).toEqual({ cursor: 0, lastTakenAt: null })
  })

  it('two panels go through one playlist independently, and stay where they are through a save, a shuffle and a removal', async () => {
    const other = ctx.panels.add({ name: 'Hall', host: '127.0.0.2', pin: null })
    const list = ctx.playlists.create('Shared')
    const pictures = await Promise.all(['#3a6', '#a36', '#36a', '#aa3'].map(async (colour) => ({ data: await picture(64, 32, colour), title: colour })))
    ctx.playlists.replace(list.id, { name: 'Shared', entries: pictures.map((_, upload) => ({ type: 'image' as const, upload })) }, pictures)
    const [a, b, c, d] = ctx.playlists.entries(list)
    for (const p of [panel, other]) ctx.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: list.id }] })

    const poll = (p: Panel, minutes: number) => pictureIn(ctx.conversation.answer(p, { ...BATTERY, reason: 'poll' }, noon() + minutes * 60_000))
    expect([poll(panel, 0), poll(panel, 5)]).toEqual([a!.image, b!.image])
    expect(poll(other, 5)).toBe(a!.image)
    const shows = (p: Panel) => ctx.playlistRotation.peek(p.id, list.id, new Map())?.picture
    expect([shows(panel), shows(other)]).toEqual([b!.image, a!.image])

    // Saved in another order, the entries kept by their ids.
    const kept = [d, b, a, c].map((e) => ({ id: e!.id, type: 'image' as const, image: e!.image }))
    ctx.playlists.replace(list.id, { name: 'Shared', entries: kept })
    expect(ctx.playlists.entries(list).map((e) => e.id)).toEqual(kept.map((e) => e.id))
    expect([shows(panel), shows(other)]).toEqual([b!.image, a!.image])
    // Randomized: the same, whatever the order.
    for (let i = 0; i < 5; i++) {
      ctx.playlists.shuffle(list.id)
      expect([shows(panel), shows(other)]).toEqual([b!.image, a!.image])
    }
    ctx.playlists.replace(list.id, { name: 'Shared', entries: kept })
    // The picture of one panel removed: it goes on with the next one (a), the other stays.
    ctx.playlists.removeEntry(list.id, b!.id)
    expect([shows(panel), shows(other)]).toEqual([a!.image, a!.image])
    expect([poll(panel, 10), poll(panel, 15)]).toEqual([a!.image, c!.image])
    // Moved by hand: that panel alone.
    ctx.playlists.step(other.id, list.id, -1)
    expect([shows(panel), shows(other)]).toEqual([c!.image, d!.image])
  })

  it("a panel's pruning leaves the playlists' pictures and the other panel's downloads alone", async () => {
    const other = ctx.panels.add({ name: 'Hall', host: '127.0.0.2', pin: null })
    const list = ctx.playlists.create('Shared')
    ctx.playlists.addEntry(list.id, { type: 'image', upload: 0 }, [{ data: await picture(64, 32), title: 'a' }])
    const [a] = ctx.playlists.entries(list)
    for (const p of [panel, other]) ctx.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: list.id }] })
    // One panel stops showing it, and goes altogether.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [] })
    ctx.panels.remove(panel.id)
    const answer = ctx.conversation.answer(other, BATTERY, noon())
    expect(pictureIn(answer)).toBe(a!.image)
    expect(await ctx.renders.rendered(other.id, answer.file_id)).not.toBeNull()
  })
})
