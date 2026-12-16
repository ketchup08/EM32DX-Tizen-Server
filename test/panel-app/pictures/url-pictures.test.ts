import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemClock } from '../../../src/lib/clock.js'
import { type Context } from '../../../src/lib/context.js'
import { DEFAULT_IMAGE_TITLE } from '../../../src/lib/panel-app/pictures/library.js'
import { type Hello, isFreshWake } from '../../../src/lib/panel-app/protocol/hello.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
import type { SchedulerChange } from '../../../src/lib/panel-app/scheduler/editor.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { toIso } from '../../../src/lib/time.js'
import { BATTERY, FILL, nameFor, picture, pictureIn, setup } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
/** How the tests' url entries download their pictures. */
let download: (url: string) => Promise<Uint8Array>
/** The time an edit happens at (it fetches what is due then), as the last ask set it; the timers are the system's. */
let now: number
beforeEach(() => {
  download = () => Promise.reject(new Error('no downloads here'))
  now = at('2026-10-28T12:00')
  ;({ ctx, panel, cleanup } = setup({ download: (url) => download(url), clock: { ...systemClock, now: () => now } }))
})
afterEach(() => cleanup())

describe('url entries', () => {
  const URL_A = 'https://pictures.example/today.jpg'
  const urlEntry = (cron: string, url = URL_A) => ({ type: 'url' as const, cron, url, options: FILL })
  const wifi = (...entries: SchedulerChange['entries']) => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries })
  /** What the panel's app gets when it asks: the due url pictures downloaded first, as the route does. */
  const ask = async (local: string, hello: Hello = BATTERY) => {
    now = at(local)
    await ctx.conversation.fetchDue(panel.id, { now: at(local), fresh: isFreshWake(hello.reason) })
    return ctx.conversation.answer(panel, hello, at(local))
  }
  /** A server giving a different picture at every download. */
  const changing = () => {
    const colours = ['#a00', '#0a0', '#00a', '#aa0', '#0aa']
    const asked: string[] = []
    download = async (url) => {
      asked.push(url)
      return picture(32, 18, colours[asked.length - 1]).then((b) => new Uint8Array(b))
    }
    return asked
  }

  it('downloads its picture anew each time it comes, and the panel draws each one', async () => {
    const asked = changing()
    wifi(urlEntry('0 7 * * *'), urlEntry('0 19 * * *'))
    const first = await ask('2026-10-28T12:00') // never downloaded: for the 07:00 that came
    expect(asked).toEqual([URL_A])
    expect(first).toMatchObject({ action: 'sleep', title: URL_A })
    expect(first.file_id).toBe(nameFor(panel, pictureIn(first), FILL))

    // Woken a little early for 19:00: a new download, a new picture.
    const evening = await ask('2026-10-28T18:59')
    expect(asked).toHaveLength(2)
    expect(pictureIn(evening)).not.toBe(pictureIn(first))
    // Asking again for the same time downloads nothing.
    ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: evening.file_id }))
    expect(pictureIn(await ask('2026-10-28T19:05', { reason: 'poll', charging: true }))).toBe(pictureIn(evening))
    expect(asked).toHaveLength(2)

    // The same URL the next morning: downloaded again.
    const morning = await ask('2026-10-29T07:00')
    expect(asked).toHaveLength(3)
    expect(new Set([first, evening, morning].map(pictureIn)).size).toBe(3)
    // Only the latest picture is kept.
    expect(ctx.pictures.list(panel.id).map((i) => i.fileId)).toEqual([pictureIn(morning)])
    expect(ctx.status.of(panel).urlPictures).toMatchObject([{ url: URL_A, fileId: pictureIn(morning), forAt: toIso(at('2026-10-29T07:00')) }])
  })

  it('is a picture entry like an image entry: it ends the now picture, and the panel wakes for it', async () => {
    changing()
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }, urlEntry('0 19 * * *')] }, [{ data: await picture(16, 9) }])
    const now = await ask('2026-10-28T12:00')
    expect(now).toMatchObject({ action: 'sleep', wake_ms: at('2026-10-28T19:00') })
    expect(ctx.status.of(panel).nextImageAt).not.toBeNull()
    const evening = await ask('2026-10-28T19:00')
    expect(pictureIn(evening)).not.toBe(pictureIn(now))
    expect(ctx.schedulers.get(panel.id).entries.map((e) => e.type)).toEqual(['url'])
  })

  it('keeps the picture before when a download fails, and tries again later', async () => {
    const asked = changing()
    wifi(urlEntry('0 7 * * *'))
    const before = await ask('2026-10-28T12:00')
    download = () => Promise.reject(new Error('HTTP 503'))
    const failed = await ask('2026-10-29T07:00')
    expect(pictureIn(failed)).toBe(pictureIn(before))
    expect(ctx.panelLog.latest(panel.id)[0]).toMatchObject({ event: 'download', data: { url: URL_A, error: 'HTTP 503' } })
    expect(asked).toHaveLength(1)
  })

  it('shows nothing of its own before its first download; a picture that is no PNG or JPEG becomes a PNG', async () => {
    download = () => Promise.reject(new Error('offline'))
    wifi(urlEntry('0 7 * * *'))
    expect(await ask('2026-10-28T12:00')).toMatchObject({ title: DEFAULT_IMAGE_TITLE })
    // The failure is not tried again at once: another URL is.
    download = () => sharp({ create: { width: 8, height: 8, channels: 3, background: '#123' } }).webp().toBuffer().then((b) => new Uint8Array(b))
    wifi(urlEntry('0 7 * * *', 'https://pictures.example/other.webp'))
    await ask('2026-10-28T12:01')
    expect(ctx.pictures.list(panel.id)).toMatchObject([{ mime: 'image/png', title: 'https://pictures.example/other.webp' }])
    // Gone with its entry, once the panel no longer follows it either.
    wifi()
    expect(ctx.status.of(panel).urlPictures).toHaveLength(1)
    await ask('2026-10-28T12:02')
    wifi() // pictures go at the next change, as an image entry's
    expect(ctx.pictures.list(panel.id)).toEqual([])
    expect(ctx.status.of(panel).urlPictures).toEqual([])
  })

  it('has the panel ask again rather than sleep while a download takes long', async () => {
    let finish!: (data: Uint8Array) => void
    download = () => new Promise((resolve) => (finish = resolve))
    wifi(urlEntry('0 7 * * *'))
    // Not waited for here (the route waits FETCH_WAIT at most).
    void ctx.conversation.fetchDue(panel.id, { now: at('2026-10-28T12:00') })
    expect(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))).toMatchObject({ action: 'wait', title: DEFAULT_IMAGE_TITLE })
    finish(new Uint8Array(await picture(16, 9)))
    await ctx.conversation.fetchDue(panel.id, { now: at('2026-10-28T12:00') })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:01'))).toMatchObject({ action: 'sleep', title: URL_A })
  })

  it('needs an http or https URL and a time', () => {
    expect(() => wifi({ type: 'url', cron: '0 7 * * *' })).toThrow(/needs a URL/)
    expect(() => wifi({ type: 'url', cron: '0 7 * * *', url: 'file:///etc/passwd' })).toThrow(/only http and https/)
    expect(() => wifi({ type: 'url', url: URL_A })).toThrow(/needs a time/)
    expect(wifi(urlEntry('0 7 * * *')).entries).toMatchObject([{ type: 'url', url: URL_A, image: null }])
  })
})
