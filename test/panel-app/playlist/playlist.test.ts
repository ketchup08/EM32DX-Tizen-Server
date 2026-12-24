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

/** A playlist with one image entry per color (real pictures), as the web would save it. */
const makePlaylist = async (name: string, colors: string[], titles?: string[]) => {
  const created = ctx.playlists.create(name)
  const data = await Promise.all(colors.map((c) => picture(64, 32, c)))
  const playlist = ctx.playlists.replace(
    created.id,
    { name, entries: colors.map((_, i) => ({ type: 'image' as const, upload: i })) },
    data.map((d, i) => ({ data: d, title: titles?.[i] ?? `p${i}` })),
  )
  return playlist
}

describe('the playlists', () => {
  it('takes the next entry, wrapping around (playlistNext)', () => {
    const entries: PlaylistEntry[] = [0, 1, 2].map((i) => ({ id: i + 1, type: 'image', image: `f${i}`, url: null, options: {} }))
    expect(playlistNext([], 0)).toBeNull()
    expect(playlistNext(entries, 2)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    // A cursor before the first and past the last wrap too.
    expect(playlistNext(entries, -1)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    expect(playlistNext(entries, 4)).toMatchObject({ entry: { id: 2 }, cursor: 2 })
  })

  it('creates, renames (with a save) and removes playlists, names unique globally', () => {
    const one = ctx.playlists.create('One')
    const two = ctx.playlists.create('Two')
    expect(one).toEqual({ id: one.id, name: 'One' })
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['One', 'Two'])

    const renamed = ctx.playlists.replace(two.id, { name: 'Kitchen', entries: [] })
    expect(renamed).toEqual({ id: two.id, name: 'Kitchen' })
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['One', 'Kitchen'])

    // The name is unique over every panel's playlists.
    expect(() => ctx.playlists.create('one')).toThrow('a playlist named one already exists')

    ctx.playlists.remove(one.id)
    expect(ctx.playlists.list().map((p) => p.name)).toEqual(['Kitchen'])
    expect(() => ctx.playlists.remove(one.id)).toThrow(NoSuchEntry)
  })

  it('replaces, adds, changes and removes entries', async () => {
    const one = await makePlaylist('One', ['#3a6'], ['a'])
    // Replace it with an image and a url (new entries).

    ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', upload: 0 }, { type: 'url', url: 'http://example.com/b.jpg' }] }, [
      { data: await picture(64, 32, '#123'), title: 'c' },
    ])
    const [replaced, second] = ctx.playlists.entries(one.id)
    expect(replaced).toMatchObject({ type: 'image', image: replaced.image, url: null })
    expect(second).toMatchObject({ type: 'url', url: 'http://example.com/b.jpg', image: null })

    // Added at the end, with its new picture; changed in its place; removed.
    const added = ctx.playlists.addEntry(one.id, { type: 'image', upload: 0 }, [{ data: JPEG, title: 'd' }])
    expect(ctx.playlists.entries(one.id).map((e) => e.id)).toEqual([replaced.id, second.id, added.id])
    ctx.playlists.changeEntry(one.id, added.id, { type: 'url', url: 'https://example.com/c.png' })
    expect(ctx.playlists.entries(one.id)[2]).toMatchObject({ id: added.id, type: 'url', url: 'https://example.com/c.png', image: null })
    ctx.playlists.removeEntry(one.id, added.id)
    expect(ctx.playlists.entries(one.id).map((e) => e.id)).toEqual([replaced.id, second.id])
    expect(() => ctx.playlists.removeEntry(one.id, added.id)).toThrow(NoSuchEntry)
    expect(() => ctx.playlists.changeEntry(one.id, 999, { type: 'url', url: 'http://example.com/x' })).toThrow('no playlist entry 999')
  })

  it('refuses entries without a picture or a URL, and takes any number of them', () => {
    const one = ctx.playlists.create('One')
    expect(() => ctx.playlists.replace(one.id, { name: 'One', entries: [{ type: 'image', image: null }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.playlists.addEntry(one.id, { type: 'url', url: 'ftp://example.com/x' })).toThrow('the entry: only http and https URLs')
    expect(() => ctx.playlists.addEntry(one.id, { type: 'url', url: null })).toThrow('a url entry needs a URL')
    const many = Array.from({ length: 25 }, () => ({ type: 'url' as const, url: 'http://example.com/x' }))
    expect(ctx.playlists.entries(one.id)).toEqual([])
    ctx.playlists.replace(one.id, { name: 'One', entries: many })
    expect(ctx.playlists.entries(one.id)).toHaveLength(25)
  })

  it('refuses blank, taken and too-long names, but not too many playlists (the cap is global)', () => {
    ctx.playlists.create('One')
    expect(() => ctx.playlists.create('  ')).toThrow('a playlist needs a name')
    expect(() => ctx.playlists.create('x'.repeat(41))).toThrow('a playlist name of at most 40 characters')
    for (let i = 0; i < 19; i++) ctx.playlists.create(`P${i}`)
    expect(ctx.playlists.list()).toHaveLength(20)
    expect(() => ctx.playlists.create('Too many')).toThrow('at most 20 playlists')
  })

  it('each panel rotates the same playlist on its own', async () => {
    const shared = await makePlaylist('Shared', ['#3a6', '#a36'], ['a', 'b'])
    const other = ctx.panels.add({ name: 'Bedroom', host: '127.0.0.1', pin: '0000' })
    const [a, b] = ctx.playlists.entries(shared.id)
    expect(ctx.playlists.getRotation(panel.id, shared.id)).toEqual({ cursor: 0, lastTakenAt: null })
    expect(ctx.playlists.getRotation(other.id, shared.id)).toEqual({ cursor: 0, lastTakenAt: null })

    // The living room takes the first; its rotation moves, the bedroom's does not.
    expect(ctx.playlistRotation.take(panel.id, shared.id, new Map(), noon())).toMatchObject({ picture: a.image, entry: { id: a.id } })
    expect(ctx.playlists.getRotation(panel.id, shared.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })
    expect(ctx.playlists.getRotation(other.id, shared.id)).toEqual({ cursor: 0, lastTakenAt: null })

    // Each panel's view starts at its own place: the living room shows what it took, the bedroom the first.
    expect(ctx.playlistRotation.peek(panel.id, shared.id, new Map())).toEqual({ picture: a.image, options: a.options })
    expect(ctx.playlistRotation.peek(other.id, shared.id, new Map())).toEqual({ picture: a.image, options: a.options })

    // Moving one forward (the living room) moves only it.
    ctx.playlists.step(panel.id, shared.id, 1)
    expect(ctx.playlists.getRotation(panel.id, shared.id)).toMatchObject({ cursor: 1, lastTakenAt: null })
    expect(ctx.playlists.getRotation(other.id, shared.id)).toMatchObject({ cursor: 0, lastTakenAt: null })
    expect(ctx.playlistRotation.peek(panel.id, shared.id, new Map())!.picture).toBe(b.image)
    expect(ctx.playlistRotation.peek(other.id, shared.id, new Map())!.picture).toBe(a.image)
  })

  it('evaluate only reads: it names the take that keeps the new picture, and storing it twice changes nothing', async () => {
    const one = await makePlaylist('One', ['#3a6', '#a36'], ['a', 'b'])
    const [first, second] = ctx.playlists.entries(one.id)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: one.id }] })
    const scheduler = ctx.schedulers.get(panel.id)
    const state = ctx.states.get(panel.id)

    // Nothing taken: noon's occurrence brings the first picture, and the take for it.
    const atNoon = ctx.screen.evaluate(panel, state, scheduler, noon())
    expect(atNoon.showing.image.fileId).toBe(first.image)
    expect(atNoon.take).toEqual({ panelId: panel.id, playlistId: one.id, at: noon(), cursor: 1 })
    // Evaluating again changes nothing: it only reads.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon()).take).toEqual(atNoon.take)
    expect(ctx.playlists.getRotation(panel.id, one.id)).toEqual({ cursor: 0, lastTakenAt: null })

    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(true)
    expect(ctx.playlistRotation.store(atNoon.take!)).toBe(false)
    expect(ctx.playlists.getRotation(panel.id, one.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })

    // Taken: the same picture, no take, until 13:00's occurrence brings the second.
    expect(ctx.screen.evaluate(panel, state, scheduler, noon() + 30 * 60_000)).toMatchObject({ take: null, showing: { image: { fileId: first.image } } })
    const at13 = ctx.screen.evaluate(panel, state, scheduler, noon() + 60 * 60_000)
    expect(at13.showing.image.fileId).toBe(second.image)
    expect(at13.take).toEqual({ panelId: panel.id, playlistId: one.id, at: noon() + 60 * 60_000, cursor: 0 })
  })

  it('removing an entry before the cursor keeps the next picture the next one', async () => {
    const one = await makePlaylist('One', ['#3a6', '#a36', '#36a'], ['a', 'b', 'c'])
    const [a, b, c] = ctx.playlists.entries(one.id)
    ctx.playlistRotation.take(panel.id, one.id, new Map(), noon())
    ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 1)
    expect(ctx.playlists.getRotation(panel.id, one.id)).toMatchObject({ cursor: 2 })

    // a goes: c is still next (the cursor moves back with it).
    ctx.playlists.removeEntry(one.id, a!.id)
    expect(ctx.playlists.getRotation(panel.id, one.id)).toMatchObject({ cursor: 1 })
    expect(ctx.playlistRotation.take(panel.id, one.id, new Map(), noon() + 2)).toMatchObject({ picture: c!.image })
    // An entry at or after the cursor leaves it where it is.
    ctx.playlists.removeEntry(one.id, c!.id)
    expect(ctx.playlists.getRotation(panel.id, one.id)).toMatchObject({ cursor: 0 })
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
    const one = await makePlaylist('One', ['#3a6', '#a36'], ['a1', 'b1'])
    const two = await makePlaylist('Two', ['#63a', '#36a'], ['a2', 'b2'])
    const [firstTwo, secondTwo] = ctx.playlists.entries(two.id)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *', playlist: two.id }] })
    // The scheduler made the rotation row (first picture, nothing taken).
    expect(ctx.playlists.getRotation(panel.id, two.id)).toEqual({ cursor: 0, lastTakenAt: null })

    // A fresh wake takes the picked playlist's first picture (nothing taken yet).
    const firstAnswer = ctx.conversation.answer(panel, BATTERY, noon())
    expect(pictureIn(firstAnswer)).toBe(firstTwo.image)
    expect(ctx.playlists.getRotation(panel.id, two.id)).toMatchObject({ cursor: 1 })
    // The other playlist stays where it is.
    expect(ctx.playlists.getRotation(panel.id, one.id)).toEqual({ cursor: 0, lastTakenAt: null })

    // A poll before the entry comes again: no take, the picture stays.
    const sameMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 30_000)
    expect(pictureIn(sameMinute)).toBe(firstTwo.image)
    expect(ctx.playlists.getRotation(panel.id, two.id)).toMatchObject({ cursor: 1 })

    // A poll after the entry came again (every 5 minutes, wider than the early window a wake takes): the picked playlist's next picture, on a poll (not a wake).
    const nextMinute = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 5 * 60_000)
    expect(pictureIn(nextMinute)).toBe(secondTwo.image)
    expect(ctx.playlists.getRotation(panel.id, two.id)).toMatchObject({ cursor: 0 })
  })

  it('a scheduler playlist entry picks any global playlist, and a missing one is refused', () => {
    const one = ctx.playlists.create('One')
    expect(() => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: 999 }] })).toThrow('entry 1: no playlist 999')
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *', playlist: one.id }] })
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: one.id })
    // Removed with the playlist: the entry picks none again (the oldest global).
    ctx.playlists.remove(one.id)
    expect(ctx.schedulers.get(panel.id).entries[0]).toMatchObject({ type: 'playlist', playlist: null })
  })

  it('keeps the playlists pictures, and prunes them once a playlist goes', async () => {
    const one = await makePlaylist('One', ['#3a6'], ['a'])
    const two = await makePlaylist('Two', ['#a36'], ['b'])
    // A panel's own list has no playlist pictures; the playlists' own lists have them.
    expect(ctx.pictures.list(panel.id)).toHaveLength(0)
    expect(ctx.pictures.listPlaylist(one.id).map((i) => i.title)).toEqual(['a'])
    // The scheduler shows its default; both playlists' pictures stay.
    expect(ctx.pictures.listPlaylist(two.id).map((i) => i.title)).toEqual(['b'])
    // The playlist removed: its picture is pruned at once, the other playlist's stays.
    ctx.playlists.remove(one.id)
    expect(ctx.pictures.listPlaylist(one.id)).toHaveLength(0)
    expect(ctx.pictures.listPlaylist(two.id).map((i) => i.title)).toEqual(['b'])
  })
})