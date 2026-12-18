import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../../src/lib/context.js'
import { NoSuchEntry } from '../../../src/lib/panel-app/errors.js'
import { playlistNext, type PlaylistEntry } from '../../../src/lib/panel-app/playlist/model.js'
import { toIso } from '../../../src/lib/time.js'
import { type Panel } from '../../../src/lib/panels/registry.js'
import { BATTERY, JPEG, pictureIn, PNG, setup } from '../../helpers/panel-app.js'
import { FakeClock } from '../../helpers/fake-clock.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
// One fixed clock, so the playlist's stamps are exact.
const noon = () => at('2026-10-28T12:00')
beforeEach(() => ({ ctx, panel, cleanup } = setup({ clock: new FakeClock(noon()) })))
afterEach(() => cleanup())

describe('the playlist', () => {
  it('takes the next entry, wrapping around (playlistNext)', () => {
    const entries: PlaylistEntry[] = [0, 1, 2].map((i) => ({ id: i + 1, type: 'image', image: `f${i}`, url: null, options: {} }))
    expect(playlistNext([], 0)).toBeNull()
    expect(playlistNext(entries, 2)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    // A cursor before the first and past the last wrap too.
    expect(playlistNext(entries, -1)).toMatchObject({ entry: { id: 3 }, cursor: 0 })
    expect(playlistNext(entries, 4)).toMatchObject({ entry: { id: 2 }, cursor: 2 })
  })

  it('replaces, adds, changes and removes entries', () => {
    ctx.playlists.replace(panel.id, { entries: [{ type: 'image', upload: 0 }, { type: 'url', url: 'http://example.com/b.jpg' }] }, [{ data: PNG, title: 'a' }])
    const stored = ctx.pictures.list(panel.id)[0]!
    const [first, second] = ctx.playlists.get(panel.id)
    expect(first).toMatchObject({ type: 'image', image: stored.fileId, url: null })
    expect(second).toMatchObject({ type: 'url', url: 'http://example.com/b.jpg', image: null })

    // Added at the end, with its new picture; changed in its place; removed.
    const added = ctx.playlists.add(panel.id, { type: 'image', upload: 0 }, [{ data: JPEG, title: 'c' }])
    expect(ctx.playlists.get(panel.id).map((e) => e.id)).toEqual([first.id, second.id, added.id])
    ctx.playlists.change(panel.id, added.id, { type: 'url', url: 'https://example.com/c.png' })
    expect(ctx.playlists.get(panel.id)[2]).toMatchObject({ id: added.id, type: 'url', url: 'https://example.com/c.png', image: null })
    ctx.playlists.remove(panel.id, added.id)
    expect(ctx.playlists.get(panel.id).map((e) => e.id)).toEqual([first.id, second.id])
    expect(() => ctx.playlists.remove(panel.id, added.id)).toThrow(NoSuchEntry)
    expect(() => ctx.playlists.change(panel.id, 999, { type: 'url', url: 'http://example.com/x' })).toThrow('no playlist entry 999')
  })

  it('refuses entries without a picture or a URL, and too many', () => {
    expect(() => ctx.playlists.replace(panel.id, { entries: [{ type: 'image', image: null }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.playlists.add(panel.id, { type: 'url', url: 'ftp://example.com/x' })).toThrow('the entry: only http and https URLs')
    expect(() => ctx.playlists.add(panel.id, { type: 'url', url: null })).toThrow('a url entry needs a URL')
    const many = Array.from({ length: 25 }, () => ({ type: 'url' as const, url: 'http://example.com/x' }))
    expect(() => ctx.playlists.replace(panel.id, { entries: many })).toThrow('at most 24 entries')
    expect(ctx.playlists.get(panel.id)).toEqual([])
  })

  it('takes the next picture at a fresh wake, moving the cursor on', () => {
    // An empty playlist takes nothing.
    expect(ctx.playlistRotation.take(panel.id, new Map())).toBeNull()

    ctx.playlists.replace(panel.id, { entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: PNG, title: 'a' },
      { data: JPEG, title: 'b' },
    ])
    const [first, second] = ctx.playlists.get(panel.id)

    // Nothing taken yet: the peek shows the first picture, with its options.
    expect(ctx.playlistRotation.peek(panel.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The first take: the first picture, the cursor moves on, the take is stamped.
    const taken = ctx.playlistRotation.take(panel.id, new Map(), noon())
    expect(taken).toMatchObject({ picture: first.image, entry: { id: first.id } })
    expect(ctx.playlistRotation.state(panel.id)).toMatchObject({ cursor: 1, lastTakenAt: toIso(noon()) })
    // The peek keeps showing the picture taken last.
    expect(ctx.playlistRotation.peek(panel.id, new Map())).toEqual({ picture: first.image, options: first.options })

    // The next take wraps the second picture; the cursor wraps to 0.
    expect(ctx.playlistRotation.take(panel.id, new Map(), noon() + 3_600_000)).toMatchObject({
      picture: second.image,
      entry: { id: second.id },
    })
    expect(ctx.playlistRotation.state(panel.id)).toMatchObject({ cursor: 0, lastTakenAt: toIso(noon() + 3_600_000) })
    expect(ctx.playlistRotation.peek(panel.id, new Map())).toEqual({ picture: second.image, options: second.options })
  })

  it('lists the url picture the next take needs, and downloads it anew each time around', () => {
    ctx.playlists.replace(panel.id, { entries: [{ type: 'url', url: 'http://example.com/a.jpg' }] })
    // Not downloaded yet: due.
    expect(ctx.playlistRotation.due(panel.id, new Map(), noon())).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() }])
    // Downloaded after the playlist last took: not due.
    const fresh = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() + 1 }]])
    expect(ctx.playlistRotation.due(panel.id, fresh, noon())).toEqual([])
    // Downloaded before the last take: due anew when it comes around again.
    const stale = new Map([['http://example.com/a.jpg', { fileId: 'f1', forAt: noon() - 1 }]])
    ctx.playlistRotation.take(panel.id, stale, noon())
    expect(ctx.playlistRotation.due(panel.id, stale, noon() + 1)).toEqual([{ url: 'http://example.com/a.jpg', forAt: noon() + 1 }])
  })

  it('the panel shows the playlist picture while a playlist entry is current', () => {
    ctx.playlists.replace(panel.id, { entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 0 }] }, [
      { data: PNG, title: 'a' },
      { data: JPEG, title: 'b' },
    ])
    const [first, second] = ctx.playlists.get(panel.id)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '* * * * *' }] })

    // The panel's fresh wake: it is told the playlist's first picture.
    const answer = ctx.conversation.answer(panel, BATTERY, noon())
    expect(pictureIn(answer)).toBe(first.image)
    // The cursor moved on; no now entry was made for the take.
    expect(ctx.playlistRotation.state(panel.id)).toMatchObject({ cursor: 1 })
    expect(ctx.schedulers.get(panel.id).entries.some((e) => e.type === 'now')).toBe(false)

    // A poll keeps the picture showing: the same one, the cursor stays.
    const poll = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, noon() + 60_000)
    expect(pictureIn(poll)).toBe(first.image)
    expect(ctx.playlistRotation.state(panel.id)).toMatchObject({ cursor: 1 })

    // The next fresh wake takes the second picture.
    const next = ctx.conversation.answer(panel, BATTERY, noon() + 120_000)
    expect(pictureIn(next)).toBe(second.image)
    expect(ctx.playlistRotation.state(panel.id)).toMatchObject({ cursor: 0 })
  })

  it('keeps the pictures the playlist uses, and prunes them once they go', () => {
    ctx.playlists.replace(panel.id, { entries: [{ type: 'image', upload: 0 }] }, [{ data: PNG, title: 'a' }])
    // The scheduler shows its default; the playlist's picture stays.
    expect(ctx.pictures.list(panel.id).map((i) => i.title)).toEqual(['a'])
    // Removed from the playlist: pruned at once.
    ctx.playlists.remove(panel.id, ctx.playlists.get(panel.id)[0]!.id)
    expect(ctx.pictures.list(panel.id)).toEqual([])
  })
})