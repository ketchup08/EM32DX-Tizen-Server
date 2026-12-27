import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Context } from '../../../src/lib/context.js'
import { rotationOf } from '../../../src/lib/panel-app/conversation/conversation.js'
import { CODE_VERSION } from '../../../src/lib/panel-app/package/packages.js'
import { DEFAULT_IMAGE_TITLE } from '../../../src/lib/panel-app/pictures/library.js'
import { type HelloReason } from '../../../src/lib/panel-app/protocol/hello.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
import { MAX_AHEAD_MS, nowEntry, type Scheduler } from '../../../src/lib/panel-app/scheduler/model.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { panels } from '../../../src/lib/schema.js'
import { toIso } from '../../../src/lib/time.js'
import { BATTERY, type Entry, FILL, fresh, image, JPEG, nameFor, pictureIn, PNG, setup, TEST_PICTURE, URL_, wake, withCerts as certify } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
/** How the tests' url entries download their pictures. */
let download: (url: string) => Promise<Uint8Array>
beforeEach(() => {
  download = () => Promise.reject(new Error('no downloads here'))
  ;({ ctx, panel, cleanup } = setup({ download: (url) => download(url) }))
})
afterEach(() => cleanup())
const withCerts = () => certify(ctx)

describe('answer', () => {
  it('sleeps on battery until the next entry, with the current picture', () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7,19 * * *' }, { type: 'now', upload: 0 }] }, [{ data: PNG, title: 'Sunset' }])
    const answer = ctx.conversation.answer(panel, { ...BATTERY, shown: '' }, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', code: CODE_VERSION, title: 'Sunset', redraw: false, wakes_ms: [] })
    expect(answer.wake_ms).toBe(at('2026-10-28T19:00'))
    expect(answer.file_id).toBe(nameFor(panel, nowEntry(ctx.schedulers.get(panel.id))!.image!))
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${answer.file_id}.jpg`)
    expect(ctx.states.get(panel.id)).toMatchObject({ active: true, asleep: true, standby: true, wakeAt: toIso(at('2026-10-28T19:00')) })
  })

  it('shows the built-in default until a picture comes, filling the screen', async () => {
    const answer = ctx.conversation.answer(panel, { reason: 'start' })
    expect(answer.title).toBe(DEFAULT_IMAGE_TITLE)
    expect(answer.file_id).toMatch(/^[0-9a-f]{16}-2560x1440-[0-9a-f]{8}$/)
    expect(answer.file_id).toBe(nameFor(panel, pictureIn(answer), FILL))
    expect(ctx.status.of(panel).showing).toMatchObject({ from: 'default', options: FILL, file: answer.file_id, image: { fileId: pictureIn(answer) } })
    const file = ctx.pictures.file(panel.id, `${pictureIn(answer)}.png`)!
    expect(file.mime).toBe('image/png')
    expect(file.data.subarray(0, 8)).toEqual(PNG.subarray(0, 8))
    expect(ctx.pictures.file(panel.id, 'abcdef0123456789.png')).toBeNull()
    const jpeg = (await ctx.renders.rendered(panel.id, answer.file_id))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: 'jpeg', width: 2560, height: 1440 })
    expect(await ctx.renders.rendered(panel.id, nameFor(panel, 'abcdef0123456789', FILL))).toBeNull() // not one of its pictures
    expect(await ctx.renders.rendered(panel.id, nameFor(panel, pictureIn(answer), FILL, { width: 100, height: 100 }))).toBeNull() // not its screen
    expect(await ctx.renders.rendered(panel.id, nameFor(panel, pictureIn(answer)))).toBeNull() // not how it is shown
  })

  it('says which picture is on the screen once the panel reports it, still after its options changed, and none for one not kept', () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0, options: { lift: { roomLux: 40 } } }] }, [{ data: PNG, title: 'Sunset' }])
    const answer = ctx.conversation.answer(panel, { ...BATTERY, shown: '' }, at('2026-10-28T12:00'))
    expect(ctx.status.of(panel).screen).toBeNull() // nothing reported yet
    ctx.conversation.answer(panel, { ...BATTERY, shown: answer.file_id }, at('2026-10-28T12:01'))
    expect(ctx.status.of(panel).screen).toEqual({ fileId: pictureIn(answer), options: { lift: { roomLux: 40 } } })
    ctx.db.update(panels).set({ options: { lift: { roomLux: 10 } } }).run() // its render is no longer given
    expect(ctx.status.of({ ...panel, options: { lift: { roomLux: 10 } } }).screen).toEqual({ fileId: pictureIn(answer), options: { lift: { roomLux: 40 } } })
    ctx.conversation.answer(panel, { ...BATTERY, shown: 'abcdef0123456789-2560x1440-00000000' }, at('2026-10-28T12:02'))
    expect(ctx.status.of(panel).screen).toBeNull()
  })

  it('stays up on the charger and sleeps on battery', () => {
    const now = at('2026-10-28T12:00')
    expect(ctx.conversation.answer(panel, { reason: 'poll', charging: true }, now)).toMatchObject({ action: 'stay', wait_s: 10 })
    expect(ctx.conversation.answer(panel, { reason: 'poll', charging: false }, now).action).toBe('sleep')
  })

  it('goes by the last known charger state when the app could not read it', () => {
    const now = at('2026-10-28T12:00')
    ctx.conversation.answer(panel, { reason: 'poll', charging: true }, now)
    expect(ctx.conversation.answer(panel, { reason: 'poll' }, now).action).toBe('stay')
    ctx.conversation.answer(panel, { reason: 'poll', charging: false }, now)
    expect(ctx.conversation.answer(panel, { reason: 'poll' }, now).action).toBe('sleep')
  })

  it('counts a reboot for a new package as an alarm, so the supervisor starts the app after it', () => {
    withCerts()
    const now = at('2026-10-28T12:00')
    expect(ctx.conversation.answer(panel, { reason: 'poll', build: '1.0.0', charging: true }, now).action).toBe('reboot')
    expect(ctx.states.get(panel.id)).toMatchObject({ asleep: true, wakes: [toIso(now)] })
  })

  it('has a freshly started page draw the picture again', () => {
    const shown = ctx.conversation.answer(panel, { reason: 'poll' }).file_id
    expect(ctx.conversation.answer(panel, { reason: 'start', shown }).redraw).toBe(true)
    expect(ctx.conversation.answer(panel, { reason: 'wake', shown }).redraw).toBe(false)
  })

  it('leaves the page turning after a start to the app (no second draw)', () => {
    // A started page is 2560x1440 at first and turned to portrait moments later: the
    // app draws on its own when the picture or orientation changes, the same one stays.
    const shown = ctx.conversation.answer(panel, { reason: 'poll' }).file_id
    const ask = (screen: string) => ctx.conversation.answer(panel, { reason: 'poll', screen, shown }).redraw
    expect(ask('2560x1440@1')).toBe(false)
    expect(ask('1440x2560@1')).toBe(false)
  })

  it('gives a portrait screen the upright default picture, and a turned one the other', () => {
    // One for each shape of the screen.
    const first = ctx.conversation.answer(panel, { reason: 'start', screen: '2560x1440@1' })
    const portrait = ctx.conversation.answer(panel, { reason: 'poll', screen: '1440x2560@1' })
    expect(portrait.title).toBe(DEFAULT_IMAGE_TITLE)
    expect(portrait.file_id).not.toBe(first.file_id)
    // A rotation read over MDC goes first.
    ctx.db.update(panels).set({ rotation: 0 }).run()
    expect(ctx.conversation.answer(ctx.panels.get(panel.id)!, { reason: 'poll', screen: '1440x2560@1' }).file_id).toBe(first.file_id)
  })

  it('takes the screen rotation the app reads', () => {
    const ask = (orientation: string) => ctx.conversation.answer(ctx.panels.get(panel.id)!, { reason: 'poll', screen: '2560x1440@1', orientation }).file_id
    const landscape = ask('LANDSCAPE')
    expect(ctx.panels.get(panel.id)!.rotation).toBe(0)
    // The default picture for a portrait screen.
    const portrait = ask('PORTRAIT_270')
    expect(portrait).not.toBe(landscape)
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
    expect(ask('something new')).toBe(portrait) // not understood: kept
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
    expect([undefined, 'LANDSCAPE', 'PORTRAIT', 'PORTRAIT_90', 'LANDSCAPE_180', 'x'].map(rotationOf)).toEqual([null, 0, 270, 90, 180, null])
  })

  it('reboots the panel once per newer package, retried a few times', () => {
    withCerts()
    const version = ctx.packages.ensure(panel)!.version
    const t0 = Date.now()
    expect(ctx.conversation.answer(panel, { reason: 'start', build: '1.0.0' }, t0).action).toBe('reboot')
    expect(ctx.conversation.answer(panel, { reason: 'start', build: '1.0.0' }, t0 + 60_000).action).not.toBe('reboot')
    let t = t0
    for (let i = 1; i < TIMINGS.reboot.tries; i++) {
      t += TIMINGS.reboot.retryMs
      expect(ctx.conversation.answer(panel, { reason: 'start', build: '1.0.0' }, t).action).toBe('reboot')
    }
    t += TIMINGS.reboot.retryMs
    expect(ctx.conversation.answer(panel, { reason: 'start', build: '1.0.0' }, t).action).not.toBe('reboot')
    expect(ctx.conversation.answer(panel, { reason: 'start', build: version }).action).not.toBe('reboot')
  })
})


describe('the scheduler, as the panel follows it', () => {
  const wifi = (...entries: Entry[]) => ctx.schedulers.replace(panel.id, { standby: 'wifi', entries }, [TEST_PICTURE])
  const deep = (...entries: Entry[]) => ctx.schedulers.replace(panel.id, { standby: 'deep', entries }, [TEST_PICTURE])
  /** The picture an entry got. */
  const pictureOf = (n: number) => ctx.pictures.list(panel.id).find((i) => i.fileId === ctx.schedulers.get(panel.id).entries[n]!.image)!

  it('starts a new panel in deep sleep, waking at 07:00', () => {
    const answer = ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'OFF' })
    expect(Date.parse(answer.wake_at!)).toBe(at('2026-10-29T07:00'))
    expect(ctx.states.get(panel.id)).toMatchObject({ standby: false, scheduler: { standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] } })
  })

  it('wakes for the first entry of any type: a wake before the next picture', () => {
    wifi(image('0 7,19 * * *'), wake('0 */4 * * *'))
    const answer = ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', wake_ms: at('2026-10-28T16:00') })
    // The next picture by the scheduler the panel follows (from the real clock: 07:00 or 19:00).
    expect(['05:00', '06:00', '17:00', '18:00']).toContain(new Date(ctx.status.of(panel).nextImageAt!).toISOString().slice(11, 16))
  })

  it('counts an entry due within moments as this wake: 3 minutes in Wi-Fi sleep, 15 in deep sleep', () => {
    wifi(image('0 7,19 * * *'))
    expect(Date.parse(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T18:58')).wake_at!)).toBe(at('2026-10-29T07:00'))
    deep(image('0 21 * * *'))
    expect(Date.parse(ctx.conversation.answer(panel, BATTERY, at('2026-10-29T20:49')).wake_at!)).toBe(at('2026-10-30T21:00'))
  })

  it('never sleeps for less than five minutes', () => {
    wifi(wake('0 22 * * *'))
    expect(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T21:56'))).toMatchObject({ action: 'wait', wait_s: 60 })
    expect(ctx.states.get(panel.id).asleep).toBe(false)
  })

  it('sleeps up to a week without entries', () => {
    deep()
    const now = at('2026-10-28T12:00')
    expect(ctx.conversation.answer(panel, BATTERY, now).wake_at).toBe(toIso(now + MAX_AHEAD_MS))
  })

  it('keeps spare alarms on the charger: its next wake, and every half hour in Wi-Fi sleep', () => {
    wifi(image('0 7,19 * * *'))
    let answer = ctx.conversation.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    // The half hours, and the next entry (19:00).
    expect(answer).toMatchObject({
      action: 'stay',
      wake_ms: at('2026-10-29T10:30'),
      wakes_ms: [at('2026-10-29T11:00'), at('2026-10-29T19:00')],
    })
    // Less than five minutes before one: the next two.
    answer = ctx.conversation.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer.wake_ms).toBe(at('2026-10-29T11:00'))
    // An entry between the half hours is among them: the panel falls asleep on the charger too.
    wifi(image('45 10 * * *'))
    answer = ctx.conversation.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    expect(answer).toMatchObject({ wake_ms: at('2026-10-29T10:30'), wakes_ms: [at('2026-10-29T10:45'), at('2026-10-29T11:00')] })
    // On a half hour: once.
    wifi(image('0 11 * * *'))
    answer = ctx.conversation.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    expect(answer).toMatchObject({ wake_ms: at('2026-10-29T10:30'), wakes_ms: [at('2026-10-29T11:00')] })

    deep(image('0 7,19 * * *'))
    answer = ctx.conversation.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer).toMatchObject({ action: 'stay', wake_ms: at('2026-10-29T19:00'), wakes_ms: [] })
  })

  it('follows the scheduler it was given until its next question', () => {
    wifi(image('0 7 * * *'))
    ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(ctx.status.of(panel).schedulerPending).toBe(false)
    deep(image('0 9 * * *'))
    // Asleep: the change waits for its next wake.
    expect(ctx.status.of(panel)).toMatchObject({ schedulerPending: true, scheduler: { standby: 'deep' }, state: { scheduler: { standby: 'wifi' } } })
    ctx.conversation.answer(panel, BATTERY, at('2026-10-29T07:00'))
    expect(ctx.status.of(panel)).toMatchObject({ schedulerPending: false, state: { scheduler: { standby: 'deep' } } })
  })

  it('names the entry whose picture comes next, wakes left out', () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [image('0 19 * * *'), wake('0 13 * * *'), image('0 7 * * *')] }, [TEST_PICTURE])
    const [evening, , morning] = ctx.schedulers.get(panel.id).entries
    expect(ctx.status.of(panel, at('2026-10-28T12:00')).nextEntryId).toBe(evening!.id)
    expect(ctx.status.of(panel, at('2026-10-28T20:00')).nextEntryId).toBe(morning!.id)
  })

  it("says which picture a waiting scheduler change brings, none once taken or when it brings the same", () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }, [{ data: PNG, title: 'Sunset' }])
    const first = ctx.conversation.answer(panel, { ...BATTERY, shown: '' }, at('2026-10-28T12:00'))
    expect(ctx.status.of(panel, at('2026-10-28T12:01')).pendingShowing).toBeNull()
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }, [{ data: JPEG, title: 'Dawn' }])
    const waiting = ctx.status.of(panel, at('2026-10-28T12:02'))
    expect(waiting).toMatchObject({ schedulerPending: true, showing: { file: first.file_id }, pendingShowing: { image: { title: 'Dawn' } } })
    const next = ctx.conversation.answer(panel, { ...BATTERY, shown: first.file_id }, at('2026-10-28T12:03'))
    expect(next.file_id).toBe(waiting.pendingShowing!.file)
    expect(ctx.status.of(panel, at('2026-10-28T12:04')).pendingShowing).toBeNull()
  })

  it("shows an image entry's own picture from its time on, as its presentation says", () => {
    ctx.schedulers.replace(
      panel.id,
      { standby: 'wifi', entries: [fresh('0 7 * * *', 0), { ...fresh('0 19 * * *', 1), options: FILL }, wake('0 12 * * *')] },
      [
        { data: PNG, title: 'morning.png' },
        { data: JPEG, title: 'evening.jpg' },
      ],
    )
    const [morning, evening] = [pictureOf(0), pictureOf(1)]
    const shown = (local: string) => ctx.conversation.answer(panel, BATTERY, at(local))

    expect(shown('2026-10-28T12:00')).toMatchObject({ file_id: nameFor(panel, morning.fileId), title: 'morning.png' })
    expect(shown('2026-10-28T20:00')).toMatchObject({
      file_id: nameFor(panel, evening.fileId, FILL),
      image: `${URL_}/p/${panel.id}/panel/images/${nameFor(panel, evening.fileId, FILL)}.jpg`,
    })
    // Awake on the charger, asking every few seconds: an entry comes at its time, not before.
    const polled = (local: string, shown_ = '') => ctx.conversation.answer(panel, { reason: 'poll', charging: true, battery: 100, shown: shown_ }, at(local))
    expect(pictureIn(polled('2026-10-29T06:58'))).toBe(evening.fileId)
    expect(pictureIn(polled('2026-10-29T07:00'))).toBe(morning.fileId)
    // Woken a little before an entry: it is this wake's, its picture now...
    const early = shown('2026-10-30T06:58')
    expect(pictureIn(early)).toBe(morning.fileId)
    // ...and it stays at the next question, with the picture on the screen.
    expect(pictureIn(polled('2026-10-30T06:58', early.file_id))).toBe(morning.fileId)
  })

  it('shows the now picture from the next wake until the next image entry after it, then drops it', () => {
    // Pictures: 0 the now picture, 1 the morning's, 2 the evening's.
    const sent = (now: boolean, at_: number) =>
      ctx.schedulers.replace(
        panel.id,
        { standby: 'deep', entries: [fresh('0 7 * * *', 1), fresh('0 19 * * *', 2), ...(now ? [{ type: 'now' as const, upload: 0 }] : [])] },
        [{ data: Buffer.concat([PNG, Buffer.from([1])]), title: 'now' }, { data: JPEG }, { data: PNG }],
        at_,
      )
    const shown = (local: string) => ctx.conversation.answer(panel, BATTERY, at(local))
    const nowIn = (s: Scheduler | null) => (s ? nowEntry(s) : null)

    sent(false, at('2026-10-28T10:00'))
    expect(pictureIn(shown('2026-10-28T12:00'))).toBe(pictureOf(0).fileId)
    // Set at 15:00 while the panel is in deep sleep: taken at its 19:00 wake, the 19:00 picture's own.
    sent(true, at('2026-10-28T15:00'))
    const now = nowIn(ctx.schedulers.get(panel.id))!
    expect(now).toMatchObject({ type: 'now', cron: null, setAt: toIso(at('2026-10-28T15:00')), takenAt: null })
    expect(ctx.status.of(panel, at('2026-10-28T15:01')).showing.from).toBe('entry') // the panel has not taken it yet
    expect(shown('2026-10-28T18:46')).toMatchObject({ title: 'now', file_id: nameFor(panel, now.image!) })
    expect(nowIn(ctx.states.get(panel.id).scheduler)!.takenAt).toBe(toIso(at('2026-10-28T18:46')))
    expect(ctx.status.of(panel, at('2026-10-28T18:50'))).toMatchObject({ schedulerPending: false, showing: { from: 'now' } })

    // Saved again unchanged (new ids): still the same now picture, taken when it was.
    sent(true, at('2026-10-28T20:00'))
    expect(nowIn(ctx.schedulers.get(panel.id))!.setAt).toBe(now.setAt)
    expect(shown('2026-10-28T21:00').title).toBe('now')
    expect(nowIn(ctx.states.get(panel.id).scheduler)!.takenAt).toBe(toIso(at('2026-10-28T18:46')))

    // The next image entry after that wake: the now picture is gone, from the scheduler too.
    expect(pictureIn(shown('2026-10-29T06:50'))).toBe(pictureOf(0).fileId)
    expect(nowIn(ctx.schedulers.get(panel.id))).toBeNull()
    expect(nowIn(ctx.states.get(panel.id).scheduler)).toBeNull()
    expect(ctx.pictures.list(panel.id).map((i) => i.title)).not.toContain('now')
  })

  it('keeps the now picture on an awake panel until the next entry is due, and gives a woken one that entry early', () => {
    // Pictures: 0 the entry's at 21:30, 1 the now picture.
    ctx.schedulers.replace(
      panel.id,
      { standby: 'deep', entries: [fresh('30 21 * * *', 0), { type: 'now', upload: 1 }] },
      [{ data: PNG, title: 'entry' }, { data: Buffer.concat([PNG, Buffer.from([2])]), title: 'now' }],
      at('2026-10-28T20:50'),
    )
    const ask = (local: string, reason: HelloReason, shown = '') => ctx.conversation.answer(panel, { reason, charging: true, battery: 100, shown }, at(local))
    const taken = ask('2026-10-28T20:59', 'wake')
    expect(taken.title).toBe('now')
    // Awake (on the charger): within the deep sleep's 15 minutes before the entry, still the now picture...
    expect(ask('2026-10-28T21:20', 'poll', taken.file_id).title).toBe('now')
    expect(nowEntry(ctx.schedulers.get(panel.id))).not.toBeNull()
    // ...the entry at its time, and the now entry gone.
    expect(ask('2026-10-28T21:30', 'poll', taken.file_id).title).toBe('entry')
    expect(nowEntry(ctx.schedulers.get(panel.id))).toBeNull()
  })

  it('does not sleep past an entry within the early window that it has not shown yet', () => {
    // Pictures: 0 at 10:00, 1 at 10:16, in deep sleep (15 minutes early window).
    ctx.schedulers.replace(panel.id, { standby: 'deep', entries: [fresh('0 10 * * *', 0), fresh('16 10 * * *', 1)] }, [{ data: PNG }, { data: JPEG }])
    const ask = (local: string, reason: HelloReason, shown = '') => ctx.conversation.answer(panel, { reason, charging: false, battery: 80, shown }, at(local))
    const woken = ask('2026-10-28T10:00', 'wake')
    expect(pictureIn(woken)).toBe(pictureOf(0).fileId)
    // The app asks again before it sleeps (the refresh settled): it sleeps until 10:16, not tomorrow.
    const again = ask('2026-10-28T10:02:30', 'poll', woken.file_id)
    expect(pictureIn(again)).toBe(pictureOf(0).fileId)
    expect(again).toMatchObject({ action: 'sleep', wake_at: toIso(at('2026-10-28T10:16')) })
    // Asked 2 minutes before it (a long download): it stays up for it...
    expect(ask('2026-10-28T10:14', 'late', woken.file_id)).toMatchObject({ action: 'wait' })
    // ...and draws it at its time.
    expect(pictureIn(ask('2026-10-28T10:16', 'retry', woken.file_id))).toBe(pictureOf(1).fileId)
    // Woken early for it, the picture goes up at once and the panel sleeps until tomorrow's 10:00.
    const early = ask('2026-10-29T10:05', 'wake', woken.file_id)
    expect(pictureIn(early)).toBe(pictureOf(1).fileId)
    expect(early).toMatchObject({ action: 'sleep', wake_at: toIso(at('2026-10-30T10:00')) })
  })

  it('gives a panel woken within the early window the next entry at once, ending the now picture', () => {
    ctx.schedulers.replace(
      panel.id,
      { standby: 'deep', entries: [fresh('30 21 * * *', 0), { type: 'now', upload: 1 }] },
      [{ data: PNG, title: 'entry' }, { data: Buffer.concat([PNG, Buffer.from([2])]), title: 'now' }],
      at('2026-10-28T20:50'),
    )
    const ask = (local: string, reason: HelloReason) => ctx.conversation.answer(panel, { reason, charging: false, battery: 80 }, at(local))
    expect(ask('2026-10-28T20:59', 'wake').title).toBe('now')
    // Its alarm for 21:30 rang early, and the cold boot took a while: 21:20.
    expect(ask('2026-10-28T21:20', 'wake').title).toBe('entry')
    expect(nowEntry(ctx.schedulers.get(panel.id))).toBeNull()
  })

  // Frame's own cases (server/tests/test_panel_app.py).
  it('sets an alarm of a deep sleep later by what the panel clock gains', () => {
    deep(image('0 21 * * *'))
    const now = at('2026-11-16T21:02')
    const answer = ctx.conversation.answer(panel, BATTERY, now)
    expect(answer).toMatchObject({ action: 'sleep', standby: 'OFF' })
    const due = at('2026-11-17T21:00')
    const gained = TIMINGS.clock.gain * (due - now)
    expect(answer.wake_ms).toBe(Math.floor(due - 30_000 + gained))
    expect(gained / 1000).toBeGreaterThan(650)
    expect(gained / 1000).toBeLessThan(660)
    expect(ctx.states.get(panel.id).wakes.map((w) => Date.parse(w))).toEqual([due]) // the alarm's own time is kept
  })

  it('learns the panel clock rate from the app', () => {
    const first = at('2026-11-15T20:52')
    ctx.conversation.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 400, after_s: 0 }), first)
    expect(Date.parse(ctx.states.get(panel.id).clockSetAt!)).toBe(first)
    expect(ctx.states.get(panel.id).clockGain).toBeNull() // nothing to count from
    const second = first + 86_400_000
    ctx.conversation.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 864, after_s: 0 }), second)
    expect(ctx.states.get(panel.id).clockGain).toBeCloseTo(0.01)
    const third = second + 86_400_000
    ctx.conversation.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 432, after_s: 1 }), third)
    expect(ctx.states.get(panel.id).clockGain).toBeCloseTo(0.0075)
    // Too short to count, or no rate at all: kept.
    ctx.conversation.report(panel.id, toReport({ event: 'clock', ok: true, before_s: 200, after_s: 0 }), third + 3_600_000)
    ctx.conversation.report(panel.id, toReport({ event: 'clock', ok: true, before_s: 99999, after_s: 0 }), third + 9 * 3_600_000)
    expect(ctx.states.get(panel.id).clockGain).toBeCloseTo(0.0075)
  })
})

describe('holding past an older plan, through the committed state', () => {
  const TWELVE_HOURS = 12 * 60 * 60 * 1000
  const deep = (...entries: Entry[]) => ctx.schedulers.replace(panel.id, { standby: 'deep', entries }, [TEST_PICTURE])

  it('sleeps, records the wake and refresh it set, and commits that state once', () => {
    const save = vi.spyOn(ctx.states, 'save')
    deep(image('0 19 * * *'))
    const answer = ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer.action).toBe('sleep')
    expect(answer.refresh_ms).toBe(answer.wake_ms) // the refresh rides on the alarm
    // The state the server committed carries the alarms set and the refresh, and reads back from the database.
    const stored = ctx.states.get(panel.id)
    expect(stored.setMs).toEqual([at('2026-10-28T19:00')])
    expect(stored.refreshMs).toBe(answer.wake_ms === undefined ? null : answer.refresh_ms)
    expect(save).toHaveBeenCalledTimes(1) // one answer, one commit (the single-transaction commit)
    save.mockRestore()
  })

  it('holds up past the old plan’s alarm inside the window, parks the refresh, and tracks both alarms', () => {
    deep(image('0 19 * * *'))
    const first = ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00')) // sleeps, set with the 19:00 alarm
    // The plan changes while the panel is up: the old 19:00 alarm is still set on it.
    deep(image('30 19 * * *'))
    // It is up and polling (not a fresh wake): the old alarm is still set and still to ring.
    const held = ctx.conversation.answer(panel, { ...BATTERY, reason: 'poll' }, at('2026-10-28T18:55'))
    expect(held.action).toBe('stay')
    expect(held.park_ms).toBe(at('2026-10-28T18:55') + TWELVE_HOURS)
    expect(held.refresh_ms).toBe(held.park_ms)
    // The old alarm and the new one are both recorded as set, and the refresh parked is not the plan's.
    const stored = ctx.states.get(panel.id)
    expect(stored.setMs).toContain(at('2026-10-28T19:00')) // the old plan's alarm, still set
    expect(stored.setMs).toContain(at('2026-10-28T19:30')) // the new plan's wake
    expect(stored.refreshMs).toBe(first.refresh_ms) // still the last sleep plan's refresh, not the parked one
  })

  it('sleeps once the old-plan alarm is outside the window', () => {
    deep(image('0 19 * * *'))
    ctx.conversation.answer(panel, BATTERY, at('2026-10-28T12:00'))
    deep(image('30 19 * * *'))
    expect(ctx.conversation.answer(panel, BATTERY, at('2026-10-28T18:30')).action).toBe('sleep')
  })
})
