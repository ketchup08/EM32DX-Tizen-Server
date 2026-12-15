import { strFromU8, unzipSync } from 'fflate'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext, panelApp } from '../../src/lib/context.js'
import { defaultScheduler, nowEntry, sameScheduler, type Scheduler } from '../../src/lib/panel-app/scheduler.js'
import { rotationOf } from '../../src/lib/panel-app/conversation.js'
import { NoSuchEntry } from '../../src/lib/panel-app/errors.js'
import { CODE_VERSION } from '../../src/lib/panel-app/packages.js'
import { DEFAULT_IMAGE_TITLE } from '../../src/lib/panel-app/picture-library.js'
import { MAX_AHEAD_MS } from '../../src/lib/panel-app/scheduler.js'
import type { SchedulerChange } from '../../src/lib/panel-app/scheduler-editor.js'
import { PanelApps } from '../../src/lib/panel-app/service.js'
import { type Hello, type HelloReason, isFreshWake } from '../../src/lib/panel-app/protocol/hello.js'
import { toReport } from '../../src/lib/panel-app/protocol/report.js'
import { TIMINGS } from '../../src/lib/panel-app/timings.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { panels } from '../../src/lib/schema.js'
import { tempDir, testCertificates } from '../helpers/certs.js'
import { toIso } from '../../src/lib/time.js'
import { at } from '../helpers/time.js'
import { type FakePanel, reply, startFakePanel } from '../helpers/fake-panel.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const URL_ = 'http://10.0.0.2:37291'
const BATTERY: Hello = { reason: 'wake', charging: false, battery: 80 }
/** The picture of a rendered file id: its first 16 characters. */
const pictureIn = (answer: { file_id: string }) => answer.file_id.slice(0, 16)
/** A real picture, for rendering. */
const picture = (width: number, height: number, background = '#3a6') =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()

let ctx: Context
let env: NodeJS.ProcessEnv
/** How the tests' url entries download their pictures. */
let download: (url: string) => Promise<Uint8Array>
let cleanup: () => void
let panel: Panel

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  download = () => Promise.reject(new Error('no downloads here'))
  ctx = createContext({
    dataDir: tmp.dir,
    dbPath: ':memory:',
    env: (env = { PUBLIC_URL: URL_ }),
    apps: { mdc: { commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {}, download: (url) => download(url) },
  })
  panel = ctx.panels.add({ name: 'Living room', host: '127.0.0.1', pin: '0000' })
})
afterEach(() => cleanup())

const withCerts = () => ctx.certs.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true })

describe('the package', () => {
  it('is not built without certificates', () => {
    expect(ctx.apps.ensurePackage(panel)).toBeNull()
    expect(ctx.apps.ssspConfig(panel.id)).toBeNull()
  })

  it('is built per panel, with the panel’s own server URL, and only rebuilt when its source changes', () => {
    withCerts()
    const first = ctx.apps.ensurePackage(panel)!
    expect(first.version).toBe('2.0.0')
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.0')

    const zip = unzipSync(readFileSync(ctx.apps.packagePath(panel.id)))
    expect(strFromU8(zip['config.js']!)).toContain(`window.FRAME_SERVER = "${URL_}/p/${panel.id}"`)
    expect(strFromU8(zip['config.js']!)).toContain('window.FRAME_BUILD = "2.0.0"')
    expect(strFromU8(zip['config.xml']!)).toContain('version="2.0.0" viewmodes')
    expect(zip['signature1.xml']).toBeDefined()

    expect(ctx.apps.ssspConfig(panel.id)).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<widget>\n<ver>2.0.0</ver>\n<size>${first.size}</size>\n` +
        '<widgetname>EM32DX</widgetname>\n<webtype>tizen</webtype>\n</widget>\n',
    )

    env.PUBLIC_URL = 'http://10.0.0.3:37291'
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.1')
    withCerts()
    expect(ctx.apps.ensurePackage(panel)!.version).toBe('2.0.2')
  })
})

describe('answer', () => {
  it('sleeps on battery until the next entry, with the current picture', () => {
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7,19 * * *' }, { type: 'now', upload: 0 }] }, [{ data: PNG, title: 'Sunset' }])
    const answer = ctx.apps.answer(panel, { ...BATTERY, shown: '' }, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', code: CODE_VERSION, title: 'Sunset', redraw: false, wakes_ms: [] })
    expect(answer.wake_ms).toBe(at('2026-10-28T19:00'))
    expect(answer.file_id).toBe(`${nowEntry(ctx.apps.scheduler(panel.id))!.image}-mat-white-20-2560x1440`)
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${answer.file_id}.jpg`)
    expect(ctx.apps.state(panel.id)).toMatchObject({ active: true, asleep: true, standby: true, wakeAt: toIso(at('2026-10-28T19:00')) })
  })

  it('shows the built-in default until a picture comes, filling the screen', async () => {
    const answer = ctx.apps.answer(panel, { reason: 'start' })
    expect(answer.title).toBe(DEFAULT_IMAGE_TITLE)
    expect(answer.file_id).toMatch(/^[0-9a-f]{16}-fill-2560x1440$/)
    expect(ctx.apps.status(panel).showing).toMatchObject({ from: 'default', presentationType: 'fill', file: answer.file_id, image: { fileId: pictureIn(answer) } })
    const file = ctx.apps.pictureFile(panel.id, `${pictureIn(answer)}.png`)!
    expect(file.mime).toBe('image/png')
    expect(file.data.subarray(0, 8)).toEqual(PNG.subarray(0, 8))
    expect(ctx.apps.pictureFile(panel.id, 'abcdef0123456789.png')).toBeNull()
    const jpeg = (await ctx.apps.rendered(panel.id, answer.file_id))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: 'jpeg', width: 2560, height: 1440 })
    expect(await ctx.apps.rendered(panel.id, 'abcdef0123456789-fill-2560x1440')).toBeNull()
    expect(await ctx.apps.rendered(panel.id, `${pictureIn(answer)}-fill-100x100`)).toBeNull()
  })

  it('stays up on the charger and sleeps on battery', () => {
    const now = at('2026-10-28T12:00')
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: true }, now)).toMatchObject({ action: 'stay', wait_s: 10 })
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: false }, now).action).toBe('sleep')
  })

  it('goes by the last known charger state when the app could not read it', () => {
    const now = at('2026-10-28T12:00')
    ctx.apps.answer(panel, { reason: 'poll', charging: true }, now)
    expect(ctx.apps.answer(panel, { reason: 'poll' }, now).action).toBe('stay')
    ctx.apps.answer(panel, { reason: 'poll', charging: false }, now)
    expect(ctx.apps.answer(panel, { reason: 'poll' }, now).action).toBe('sleep')
  })

  it('counts a reboot for a new package as an alarm, so the supervisor starts the app after it', () => {
    withCerts()
    const now = at('2026-10-28T12:00')
    expect(ctx.apps.answer(panel, { reason: 'poll', build: '1.0.0', charging: true }, now).action).toBe('reboot')
    expect(ctx.apps.state(panel.id)).toMatchObject({ asleep: true, wakes: [toIso(now)] })
  })

  it('has a freshly started page draw the picture again', () => {
    const shown = ctx.apps.answer(panel, { reason: 'poll' }).file_id
    expect(ctx.apps.answer(panel, { reason: 'start', shown }).redraw).toBe(true)
    expect(ctx.apps.answer(panel, { reason: 'wake', shown }).redraw).toBe(false)
  })

  it('leaves the page turning after a start to the app (no second draw)', () => {
    // A started page is 2560x1440 at first and turned to portrait moments later: the
    // app draws on its own when the picture or orientation changes, the same one stays.
    const shown = ctx.apps.answer(panel, { reason: 'poll' }).file_id
    const ask = (screen: string) => ctx.apps.answer(panel, { reason: 'poll', screen, shown }).redraw
    expect(ask('2560x1440@1')).toBe(false)
    expect(ask('1440x2560@1')).toBe(false)
  })

  it('gives a portrait screen the upright default picture, and a turned one the other', () => {
    // One for each shape of the screen.
    const first = ctx.apps.answer(panel, { reason: 'start', screen: '2560x1440@1' })
    const portrait = ctx.apps.answer(panel, { reason: 'poll', screen: '1440x2560@1' })
    expect(portrait.title).toBe(DEFAULT_IMAGE_TITLE)
    expect(portrait.file_id).not.toBe(first.file_id)
    // A rotation read over MDC goes first.
    ctx.db.update(panels).set({ rotation: 0 }).run()
    expect(ctx.apps.answer(ctx.panels.get(panel.id)!, { reason: 'poll', screen: '1440x2560@1' }).file_id).toBe(first.file_id)
  })

  it('takes the screen rotation the app reads', () => {
    const ask = (orientation: string) => ctx.apps.answer(ctx.panels.get(panel.id)!, { reason: 'poll', screen: '2560x1440@1', orientation }).file_id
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
    const version = ctx.apps.ensurePackage(panel)!.version
    const t0 = Date.now()
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t0).action).toBe('reboot')
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t0 + 60_000).action).not.toBe('reboot')
    let t = t0
    for (let i = 1; i < TIMINGS.reboot.tries; i++) {
      t += TIMINGS.reboot.retryMs
      expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t).action).toBe('reboot')
    }
    t += TIMINGS.reboot.retryMs
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t).action).not.toBe('reboot')
    expect(ctx.apps.answer(panel, { reason: 'start', build: version }).action).not.toBe('reboot')
  })
})

describe('the scheduler', () => {
  type Entry = SchedulerChange['entries'][number]
  // A test picture goes with every scheduler: the entries made by image(cron) show it.
  const TEST_PICTURE = { data: PNG, title: 'test.png' }
  const wifi = (...entries: Entry[]) => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries }, [TEST_PICTURE])
  const deep = (...entries: Entry[]) => ctx.apps.setScheduler(panel.id, { standby: 'deep', entries }, [TEST_PICTURE])
  /** A picture entry: with the test picture, or a stored one by its file id. */
  const image = (cron: string, picture?: string): Entry => (picture ? { type: 'image', cron, image: picture } : { type: 'image', cron, upload: 0 })
  /** An image entry showing the new picture `upload` sent with the scheduler. */
  const fresh = (cron: string, upload: number): Entry => ({ type: 'image', cron, upload })
  /** The picture an entry got. */
  const pictureOf = (n: number) => ctx.apps.schedulerImages(panel.id).find((i) => i.fileId === ctx.apps.scheduler(panel.id).entries[n]!.image)!
  const wake = (cron: string): Entry => ({ type: 'wake', cron })
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1])

  it('starts a new panel in deep sleep, waking at 07:00', () => {
    const answer = ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'OFF' })
    expect(Date.parse(answer.wake_at!)).toBe(at('2026-10-29T07:00'))
    expect(ctx.apps.state(panel.id)).toMatchObject({ standby: false, scheduler: { standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] } })
  })

  it('wakes for the first entry of any type: a wake before the next picture', () => {
    wifi(image('0 7,19 * * *'), wake('0 */4 * * *'))
    const answer = ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', wake_ms: at('2026-10-28T16:00') })
    // The next picture by the scheduler the panel follows (from the real clock: 07:00 or 19:00).
    expect(['05:00', '06:00', '17:00', '18:00']).toContain(new Date(ctx.apps.status(panel).nextImageAt!).toISOString().slice(11, 16))
  })

  it('counts an entry due within moments as this wake: 3 minutes in Wi-Fi sleep, 15 in deep sleep', () => {
    wifi(image('0 7,19 * * *'))
    expect(Date.parse(ctx.apps.answer(panel, BATTERY, at('2026-10-28T18:58')).wake_at!)).toBe(at('2026-10-29T07:00'))
    deep(image('0 21 * * *'))
    expect(Date.parse(ctx.apps.answer(panel, BATTERY, at('2026-10-29T20:49')).wake_at!)).toBe(at('2026-10-30T21:00'))
  })

  it('never sleeps for less than five minutes', () => {
    wifi(wake('0 22 * * *'))
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T21:56'))).toMatchObject({ action: 'wait', wait_s: 60 })
    expect(ctx.apps.state(panel.id).asleep).toBe(false)
  })

  it('sleeps up to a week without entries', () => {
    deep()
    const now = at('2026-10-28T12:00')
    expect(ctx.apps.answer(panel, BATTERY, now).wake_at).toBe(toIso(now + MAX_AHEAD_MS))
  })

  it('keeps spare alarms on the charger: its next wake, and every half hour in Wi-Fi sleep', () => {
    wifi(image('0 7,19 * * *'))
    let answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    // The half hours, and the next entry (19:00).
    expect(answer).toMatchObject({
      action: 'stay',
      wake_ms: at('2026-10-29T10:30'),
      wakes_ms: [at('2026-10-29T11:00'), at('2026-10-29T19:00')],
    })
    // Less than five minutes before one: the next two.
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer.wake_ms).toBe(at('2026-10-29T11:00'))
    // An entry between the half hours is among them: the panel falls asleep on the charger too.
    wifi(image('45 10 * * *'))
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    expect(answer).toMatchObject({ wake_ms: at('2026-10-29T10:30'), wakes_ms: [at('2026-10-29T10:45'), at('2026-10-29T11:00')] })
    // On a half hour: once.
    wifi(image('0 11 * * *'))
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    expect(answer).toMatchObject({ wake_ms: at('2026-10-29T10:30'), wakes_ms: [at('2026-10-29T11:00')] })

    deep(image('0 7,19 * * *'))
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer).toMatchObject({ action: 'stay', wake_ms: at('2026-10-29T19:00'), wakes_ms: [] })
  })

  it('follows the scheduler it was given until its next question', () => {
    wifi(image('0 7 * * *'))
    ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(ctx.apps.status(panel).schedulerPending).toBe(false)
    deep(image('0 9 * * *'))
    // Asleep: the change waits for its next wake.
    expect(ctx.apps.status(panel)).toMatchObject({ schedulerPending: true, scheduler: { standby: 'deep' }, state: { scheduler: { standby: 'wifi' } } })
    ctx.apps.answer(panel, BATTERY, at('2026-10-29T07:00'))
    expect(ctx.apps.status(panel)).toMatchObject({ schedulerPending: false, state: { scheduler: { standby: 'deep' } } })
  })

  it("shows an image entry's own picture from its time on, as its presentation says", () => {
    ctx.apps.setScheduler(
      panel.id,
      { standby: 'wifi', entries: [fresh('0 7 * * *', 0), { ...fresh('0 19 * * *', 1), presentationType: 'fill' }, wake('0 12 * * *')] },
      [
        { data: PNG, title: 'morning.png' },
        { data: JPEG, title: 'evening.jpg' },
      ],
    )
    const [morning, evening] = [pictureOf(0), pictureOf(1)]
    const shown = (local: string) => ctx.apps.answer(panel, BATTERY, at(local))

    expect(shown('2026-10-28T12:00')).toMatchObject({ file_id: `${morning.fileId}-mat-white-20-2560x1440`, title: 'morning.png' })
    expect(shown('2026-10-28T20:00')).toMatchObject({
      file_id: `${evening.fileId}-fill-2560x1440`,
      image: `${URL_}/p/${panel.id}/panel/images/${evening.fileId}-fill-2560x1440.jpg`,
    })
    // Awake on the charger, asking every few seconds: an entry comes at its time, not before.
    const polled = (local: string, shown_ = '') => ctx.apps.answer(panel, { reason: 'poll', charging: true, battery: 100, shown: shown_ }, at(local))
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
      ctx.apps.setScheduler(
        panel.id,
        { standby: 'deep', entries: [fresh('0 7 * * *', 1), fresh('0 19 * * *', 2), ...(now ? [{ type: 'now' as const, upload: 0 }] : [])] },
        [{ data: Buffer.concat([PNG, Buffer.from([1])]), title: 'now' }, { data: JPEG }, { data: PNG }],
        at_,
      )
    const shown = (local: string) => ctx.apps.answer(panel, BATTERY, at(local))
    const nowIn = (s: Scheduler | null) => (s ? nowEntry(s) : null)

    sent(false, at('2026-10-28T10:00'))
    expect(pictureIn(shown('2026-10-28T12:00'))).toBe(pictureOf(0).fileId)
    // Set at 15:00 while the panel is in deep sleep: taken at its 19:00 wake, the 19:00 picture's own.
    sent(true, at('2026-10-28T15:00'))
    const now = nowIn(ctx.apps.scheduler(panel.id))!
    expect(now).toMatchObject({ type: 'now', cron: null, setAt: toIso(at('2026-10-28T15:00')), takenAt: null })
    expect(ctx.apps.status(panel, at('2026-10-28T15:01')).showing.from).toBe('entry') // the panel has not taken it yet
    expect(shown('2026-10-28T18:46')).toMatchObject({ title: 'now', file_id: `${now.image}-mat-white-20-2560x1440` })
    expect(nowIn(ctx.apps.state(panel.id).scheduler)!.takenAt).toBe(toIso(at('2026-10-28T18:46')))
    expect(ctx.apps.status(panel, at('2026-10-28T18:50'))).toMatchObject({ schedulerPending: false, showing: { from: 'now' } })

    // Saved again unchanged (new ids): still the same now picture, taken when it was.
    sent(true, at('2026-10-28T20:00'))
    expect(nowIn(ctx.apps.scheduler(panel.id))!.setAt).toBe(now.setAt)
    expect(shown('2026-10-28T21:00').title).toBe('now')
    expect(nowIn(ctx.apps.state(panel.id).scheduler)!.takenAt).toBe(toIso(at('2026-10-28T18:46')))

    // The next image entry after that wake: the now picture is gone, from the scheduler too.
    expect(pictureIn(shown('2026-10-29T06:50'))).toBe(pictureOf(0).fileId)
    expect(nowIn(ctx.apps.scheduler(panel.id))).toBeNull()
    expect(nowIn(ctx.apps.state(panel.id).scheduler)).toBeNull()
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.title)).not.toContain('now')
  })

  it('keeps the now picture on an awake panel until the next entry is due, and gives a woken one that entry early', () => {
    // Pictures: 0 the entry's at 21:30, 1 the now picture.
    ctx.apps.setScheduler(
      panel.id,
      { standby: 'deep', entries: [fresh('30 21 * * *', 0), { type: 'now', upload: 1 }] },
      [{ data: PNG, title: 'entry' }, { data: Buffer.concat([PNG, Buffer.from([2])]), title: 'now' }],
      at('2026-10-28T20:50'),
    )
    const ask = (local: string, reason: HelloReason, shown = '') => ctx.apps.answer(panel, { reason, charging: true, battery: 100, shown }, at(local))
    const taken = ask('2026-10-28T20:59', 'wake')
    expect(taken.title).toBe('now')
    // Awake (on the charger): within the deep sleep's 15 minutes before the entry, still the now picture...
    expect(ask('2026-10-28T21:20', 'poll', taken.file_id).title).toBe('now')
    expect(nowEntry(ctx.apps.scheduler(panel.id))).not.toBeNull()
    // ...the entry at its time, and the now entry gone.
    expect(ask('2026-10-28T21:30', 'poll', taken.file_id).title).toBe('entry')
    expect(nowEntry(ctx.apps.scheduler(panel.id))).toBeNull()
  })

  it('does not sleep past an entry within the early window that it has not shown yet', () => {
    // Pictures: 0 at 10:00, 1 at 10:16, in deep sleep (15 minutes early window).
    ctx.apps.setScheduler(panel.id, { standby: 'deep', entries: [fresh('0 10 * * *', 0), fresh('16 10 * * *', 1)] }, [{ data: PNG }, { data: JPEG }])
    const ask = (local: string, reason: HelloReason, shown = '') => ctx.apps.answer(panel, { reason, charging: false, battery: 80, shown }, at(local))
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
    ctx.apps.setScheduler(
      panel.id,
      { standby: 'deep', entries: [fresh('30 21 * * *', 0), { type: 'now', upload: 1 }] },
      [{ data: PNG, title: 'entry' }, { data: Buffer.concat([PNG, Buffer.from([2])]), title: 'now' }],
      at('2026-10-28T20:50'),
    )
    const ask = (local: string, reason: HelloReason) => ctx.apps.answer(panel, { reason, charging: false, battery: 80 }, at(local))
    expect(ask('2026-10-28T20:59', 'wake').title).toBe('now')
    // Its alarm for 21:30 rang early, and the cold boot took a while: 21:20.
    expect(ask('2026-10-28T21:20', 'wake').title).toBe('entry')
    expect(nowEntry(ctx.apps.scheduler(panel.id))).toBeNull()
  })

  it('adds, changes and removes single entries; a new now entry takes the place of the old one', () => {
    const iso = (local: string) => toIso(at(local))
    wifi(wake('0 7 * * *'))
    const evening = ctx.apps.addEntry(panel.id, { type: 'image', cron: '0 19 * * *', upload: 0 }, [{ data: PNG, title: 'evening' }])
    expect(evening).toMatchObject({ type: 'image', cron: '0 19 * * *', image: pictureOf(1).fileId })
    expect(ctx.apps.scheduler(panel.id).entries.map((e) => [e.id, e.type])).toEqual([[ctx.apps.scheduler(panel.id).entries[0]!.id, 'wake'], [evening.id, 'image']])

    // Changed in its place, keeping its id; the picture it no longer shows goes.
    const late = ctx.apps.updateEntry(panel.id, evening.id, { type: 'image', cron: '0 20 * * *', upload: 0 }, [{ data: JPEG, title: 'late' }])
    expect(ctx.apps.scheduler(panel.id).entries[1]).toEqual({ ...late, id: evening.id, cron: '0 20 * * *' })
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.title)).toEqual(['late'])

    // At most one now entry: a new one takes the old one's place, set anew with its new picture.
    const first = ctx.apps.addEntry(panel.id, { type: 'now', image: late.image }, [], at('2026-10-28T10:00'))
    expect(first).toMatchObject({ type: 'now', cron: null, setAt: iso('2026-10-28T10:00') })
    const second = ctx.apps.addEntry(panel.id, { type: 'now', upload: 0 }, [{ data: PNG, title: 'now' }], at('2026-10-28T11:00'))
    expect(second).toMatchObject({ id: first.id, setAt: iso('2026-10-28T11:00') })
    // The same picture again: still the one set at 11:00; shown another way, it is set anew.
    expect(ctx.apps.updateEntry(panel.id, first.id, { type: 'now', image: second.image }, [], at('2026-10-28T12:00')).setAt).toBe(iso('2026-10-28T11:00'))
    const filled = ctx.apps.updateEntry(panel.id, first.id, { type: 'now', image: second.image, presentationType: 'fill' }, [], at('2026-10-28T12:30'))
    expect(filled).toMatchObject({ presentationType: 'fill', setAt: iso('2026-10-28T12:30') })
    // Another entry turned into a now entry: the old one goes.
    const wakeId = ctx.apps.scheduler(panel.id).entries[0]!.id
    ctx.apps.updateEntry(panel.id, wakeId, { type: 'now', image: late.image })
    expect(ctx.apps.scheduler(panel.id).entries.map((e) => [e.id, e.type])).toEqual([[wakeId, 'now'], [evening.id, 'image']])
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.title)).toEqual(['late'])

    ctx.apps.removeEntry(panel.id, evening.id)
    expect(ctx.apps.scheduler(panel.id).entries.map((e) => e.id)).toEqual([wakeId])
    expect(() => ctx.apps.removeEntry(panel.id, evening.id)).toThrow(NoSuchEntry)
    expect(() => ctx.apps.updateEntry(panel.id, 999, { type: 'wake', cron: '0 7 * * *' })).toThrow('no scheduler entry 999')
    expect(() => ctx.apps.addEntry(panel.id, { type: 'image', upload: 0 }, [{ data: PNG }])).toThrow('the entry: an image entry needs a time')
    // Another panel's entries are not this one's.
    const other = ctx.panels.add({ name: 'Other', host: '10.0.0.8' })
    expect(() => ctx.apps.removeEntry(other.id, wakeId)).toThrow(NoSuchEntry)
  })

  it("never holds back an entry's picture with the default one", () => {
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))).toMatchObject({ title: DEFAULT_IMAGE_TITLE })
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }])
    const morning = pictureOf(0)
    // The 07:00 entry came before the default was shown, and still replaces it.
    expect(pictureIn(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:01')))).toBe(morning.fileId)
  })

  it('refuses a picture entry without a picture, or with one it does not have', () => {
    expect(() => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'image', cron: '0 7 * * *', image: null }] })).toThrow(
      'entry 1: a picture entry needs a picture',
    )
    expect(() => wifi(image('0 7 * * *', 'nope'))).toThrow('entry 1: no stored picture nope')
    expect(() => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [wake('0 6 * * *'), fresh('0 7 * * *', 0)] })).toThrow(
      'entry 2: no new picture 0 was sent',
    )
    // Nothing is stored when one of the pictures is not one.
    expect(() => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }, { data: Buffer.from('GIF89a') }])).toThrow(
      'PNG and JPEG',
    )
    expect(() => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now' }] })).toThrow('entry 1: a picture entry needs a picture')
    expect(() => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'wake' }] })).toThrow('entry 1: a wake entry needs a time')
    expect(ctx.apps.schedulerImages(panel.id)).toEqual([])
    expect(sameScheduler(ctx.apps.scheduler(panel.id), { ...defaultScheduler(), entries: ctx.apps.scheduler(panel.id).entries })).toBe(true)
    expect(ctx.apps.scheduler(panel.id)).toMatchObject({ standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    // A wake entry carries no picture.
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *', image: 'nope' }] })
    expect(ctx.apps.scheduler(panel.id).entries[0]!.image).toBeNull()
  })

  it('removes pictures no entry uses any more, but not one the sleeping panel still follows', () => {
    // b is sent, but no entry shows it.
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }, { data: JPEG }])
    const a = pictureOf(0)
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.fileId)).toEqual([a.fileId])
    ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00')) // the panel now follows a
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: Buffer.concat([JPEG, Buffer.from([2])]) }])
    const c = pictureOf(0)
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.fileId).sort()).toEqual([a.fileId, c.fileId].sort())
    // Kept as it is: a stored picture by its file id.
    wifi(image('0 7 * * *', c.fileId), image('0 8 * * *', a.fileId))
    expect(pictureOf(1).fileId).toBe(a.fileId)
  })

  // Frame's own cases (server/tests/test_panel_app.py).
  it('sets an alarm of a deep sleep later by what the panel clock gains', () => {
    deep(image('0 21 * * *'))
    const now = at('2026-11-16T21:02')
    const answer = ctx.apps.answer(panel, BATTERY, now)
    expect(answer).toMatchObject({ action: 'sleep', standby: 'OFF' })
    const due = at('2026-11-17T21:00')
    const gained = TIMINGS.clock.gain * (due - now)
    expect(answer.wake_ms).toBe(Math.floor(due - 30_000 + gained))
    expect(gained / 1000).toBeGreaterThan(650)
    expect(gained / 1000).toBeLessThan(660)
    expect(ctx.apps.state(panel.id).wakes.map((w) => Date.parse(w))).toEqual([due]) // the alarm's own time is kept
  })

  it('learns the panel clock rate from the app', () => {
    const first = at('2026-11-15T20:52')
    ctx.apps.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 400, after_s: 0 }), first)
    expect(Date.parse(ctx.apps.state(panel.id).clockSetAt!)).toBe(first)
    expect(ctx.apps.state(panel.id).clockGain).toBeNull() // nothing to count from
    const second = first + 86_400_000
    ctx.apps.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 864, after_s: 0 }), second)
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.01)
    const third = second + 86_400_000
    ctx.apps.report(panel.id, toReport({ event: 'clock', ok: true, value: null, before_s: 432, after_s: 1 }), third)
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.0075)
    // Too short to count, or no rate at all: kept.
    ctx.apps.report(panel.id, toReport({ event: 'clock', ok: true, before_s: 200, after_s: 0 }), third + 3_600_000)
    ctx.apps.report(panel.id, toReport({ event: 'clock', ok: true, before_s: 99999, after_s: 0 }), third + 9 * 3_600_000)
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.0075)
  })
})

describe('waking for a change', () => {
  it('sends magic packets until the app asks, only to a panel asleep in Wi-Fi standby', async () => {
    const sent: string[] = []
    const apps = createContext({
      dataDir: ctx.apps.panelDir('x').replace(/panels.x$/, ''),
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
    })
    const added = apps.panels.add({ name: 'P', host: '10.0.0.9' })
    apps.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = apps.panels.get(added.id)!
    // Awake: nothing to wake.
    expect(await apps.apps.wakeForChange(p, 'a test')).toBe(false)
    apps.apps.setScheduler(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    apps.apps.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(apps.apps.state(p.id)).toMatchObject({ asleep: true, standby: true })

    expect(await apps.apps.wakeForChange(p, 'a test')).toBe(true)
    await new Promise((r) => setTimeout(r, 40))
    expect(apps.apps.waking(p.id)).toBe(true)
    const before = sent.length
    expect(before).toBeGreaterThan(2) // a burst, not one packet
    expect(sent[0]).toBe('28:07:08:EF:18:C5@10.0.0.9')
    // The app asks: the burst ends.
    apps.apps.answer(p, { reason: 'resume', charging: false, battery: 80 })
    await new Promise((r) => setTimeout(r, 30))
    expect(apps.apps.waking(p.id)).toBe(false)
    const after = sent.length
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.length).toBe(after)

    // In deep sleep it is out of reach: nothing is sent.
    apps.apps.setScheduler(p.id, { standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    apps.apps.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(await apps.apps.wakeForChange(p, 'a test')).toBe(false)
  })

  it('gives up after the burst', async () => {
    let sent = 0
    const apps = createContext({
      dataDir: ctx.apps.panelDir('x').replace(/panels.x$/, ''),
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async () => void sent++, timings: { wake: { everyMs: 5, burstMs: 40 } } },
    })
    const added = apps.panels.add({ name: 'P', host: '10.0.0.9' })
    apps.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = apps.panels.get(added.id)!
    apps.apps.setScheduler(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    apps.apps.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    await apps.apps.wakeForChange(p, 'a test')
    await new Promise((r) => setTimeout(r, 120))
    expect(apps.apps.waking(p.id)).toBe(false)
    const total = sent
    await new Promise((r) => setTimeout(r, 30))
    expect(sent).toBe(total)
  })
})

describe('waking on request', () => {
  it('sends magic packets until the app asks, whatever the panel was thought to do; needs the MAC', async () => {
    const sent: string[] = []
    const apps = createContext({
      dataDir: ctx.apps.panelDir('x').replace(/panels.x$/, ''),
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
    })
    const added = apps.panels.add({ name: 'P', host: '10.0.0.9' })
    await expect(apps.apps.wakeNow(added)).rejects.toThrow(/MAC/)
    expect(sent).toEqual([])

    apps.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = apps.panels.get(added.id)!
    await apps.apps.wakeNow(p) // not known to be asleep: woken all the same
    await new Promise((r) => setTimeout(r, 40))
    expect(sent.length).toBeGreaterThan(2)
    expect(sent[0]).toBe('28:07:08:EF:18:C5@10.0.0.9')
    apps.apps.answer(p, { reason: 'resume', charging: false, battery: 80 })
    await new Promise((r) => setTimeout(r, 30))
    expect(apps.apps.waking(p.id)).toBe(false)
  })

  it('fails when no magic packet went out', async () => {
    const apps = createContext({
      dataDir: ctx.apps.panelDir('x').replace(/panels.x$/, ''),
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async () => { throw new Error('no network') } },
    })
    const added = apps.panels.add({ name: 'P', host: '10.0.0.9' })
    apps.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
    await expect(apps.apps.wakeNow(apps.panels.get(added.id)!)).rejects.toThrow(/Wake-on-LAN failed/)
  })
})

describe('url entries', () => {
  const URL_A = 'https://pictures.example/today.jpg'
  const urlEntry = (cron: string, url = URL_A) => ({ type: 'url' as const, cron, url, presentationType: 'fill' as const })
  const wifi = (...entries: SchedulerChange['entries']) => ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries })
  /** What the panel's app gets when it asks: the due url pictures downloaded first, as the route does. */
  const ask = async (local: string, hello: Hello = BATTERY) => {
    await ctx.apps.fetchDue(panel.id, { now: at(local), fresh: isFreshWake(hello.reason) })
    return ctx.apps.answer(panel, hello, at(local))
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
    expect(first.file_id).toMatch(/-fill-2560x1440$/)

    // Woken a little early for 19:00: a new download, a new picture.
    const evening = await ask('2026-10-28T18:59')
    expect(asked).toHaveLength(2)
    expect(pictureIn(evening)).not.toBe(pictureIn(first))
    // Asking again for the same time downloads nothing.
    ctx.apps.report(panel.id, toReport({ event: 'shown', file_id: evening.file_id }))
    expect(pictureIn(await ask('2026-10-28T19:05', { reason: 'poll', charging: true }))).toBe(pictureIn(evening))
    expect(asked).toHaveLength(2)

    // The same URL the next morning: downloaded again.
    const morning = await ask('2026-10-29T07:00')
    expect(asked).toHaveLength(3)
    expect(new Set([first, evening, morning].map(pictureIn)).size).toBe(3)
    // Only the latest picture is kept.
    expect(ctx.apps.schedulerImages(panel.id).map((i) => i.fileId)).toEqual([pictureIn(morning)])
    expect(ctx.apps.status(panel).urlPictures).toMatchObject([{ url: URL_A, fileId: pictureIn(morning), forAt: toIso(at('2026-10-29T07:00')) }])
  })

  it('is a picture entry like an image entry: it ends the now picture, and the panel wakes for it', async () => {
    changing()
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }, urlEntry('0 19 * * *')] }, [{ data: await picture(16, 9) }])
    const now = await ask('2026-10-28T12:00')
    expect(now).toMatchObject({ action: 'sleep', wake_ms: at('2026-10-28T19:00') })
    expect(ctx.apps.status(panel).nextImageAt).not.toBeNull()
    const evening = await ask('2026-10-28T19:00')
    expect(pictureIn(evening)).not.toBe(pictureIn(now))
    expect(ctx.apps.scheduler(panel.id).entries.map((e) => e.type)).toEqual(['url'])
  })

  it('keeps the picture before when a download fails, and tries again later', async () => {
    const asked = changing()
    wifi(urlEntry('0 7 * * *'))
    const before = await ask('2026-10-28T12:00')
    download = () => Promise.reject(new Error('HTTP 503'))
    const failed = await ask('2026-10-29T07:00')
    expect(pictureIn(failed)).toBe(pictureIn(before))
    expect(ctx.apps.events(panel.id)[0]).toMatchObject({ event: 'download', data: { url: URL_A, error: 'HTTP 503' } })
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
    expect(ctx.apps.schedulerImages(panel.id)).toMatchObject([{ mime: 'image/png', title: 'https://pictures.example/other.webp' }])
    // Gone with its entry, once the panel no longer follows it either.
    wifi()
    expect(ctx.apps.urlPictures(panel.id)).toHaveLength(1)
    await ask('2026-10-28T12:02')
    wifi() // pictures go at the next change, as an image entry's
    expect(ctx.apps.schedulerImages(panel.id)).toEqual([])
    expect(ctx.apps.urlPictures(panel.id)).toEqual([])
    expect(ctx.apps.urlPictures(panel.id)).toEqual([])
  })

  it('has the panel ask again rather than sleep while a download takes long', async () => {
    let finish!: (data: Uint8Array) => void
    download = () => new Promise((resolve) => (finish = resolve))
    wifi(urlEntry('0 7 * * *'))
    // Not waited for here (the route waits FETCH_WAIT at most).
    void ctx.apps.fetchDue(panel.id, { now: at('2026-10-28T12:00') })
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))).toMatchObject({ action: 'wait', title: DEFAULT_IMAGE_TITLE })
    finish(new Uint8Array(await picture(16, 9)))
    await ctx.apps.fetchDue(panel.id, { now: at('2026-10-28T12:00') })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:01'))).toMatchObject({ action: 'sleep', title: URL_A })
  })

  it('needs an http or https URL and a time', () => {
    expect(() => wifi({ type: 'url', cron: '0 7 * * *' })).toThrow(/needs a URL/)
    expect(() => wifi({ type: 'url', cron: '0 7 * * *', url: 'file:///etc/passwd' })).toThrow(/only http and https/)
    expect(() => wifi({ type: 'url', url: URL_A })).toThrow(/needs a time/)
    expect(wifi(urlEntry('0 7 * * *')).entries).toMatchObject([{ type: 'url', url: URL_A, image: null }])
  })
})

describe('pictures', () => {
  it('are served as uploaded; one set by hand before the now entry moves over at start', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 2])
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }, [{ data: JPEG, title: 'evening' }])
    const info = ctx.apps.schedulerImages(panel.id)[0]!
    expect(ctx.apps.pictureFile(panel.id, info.fileName)).toEqual({ data: JPEG, mime: 'image/jpeg' })
    expect(ctx.apps.pictureFile(panel.id, 'other.jpg')).toBeNull()

    // As migration 0008 leaves it: the row is there, the file still in images/.
    const dir = ctx.apps.panelDir(panel.id)
    mkdirSync(join(dir, 'images'))
    renameSync(join(dir, 'scheduler-images', info.fileName), join(dir, 'images', info.fileName))
    expect(ctx.apps.pictureFile(panel.id, info.fileName)).toBeNull()
    ctx.apps.moveLegacyPictures()
    expect(ctx.apps.pictureFile(panel.id, info.fileName)).toEqual({ data: JPEG, mime: 'image/jpeg' })
    expect(existsSync(join(dir, 'scheduler-images', info.fileName))).toBe(true)
    expect(existsSync(join(dir, 'images', info.fileName))).toBe(false)
  })

  it('are rendered for the screen when the panel asks, kept, and previewed', async () => {
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0, presentationConfig: { colour: 'black', margin: 30 } }] }, [{ data: await picture(300, 200) }])
    const fileId = nowEntry(ctx.apps.scheduler(panel.id))!.image!
    const file = ctx.apps.answer(panel, BATTERY).file_id
    expect(file).toBe(`${fileId}-mat-black-30-2560x1440`)
    const jpeg = (await ctx.apps.rendered(panel.id, file))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 2560, height: 1440 })
    expect(await ctx.apps.rendered(panel.id, file)).toEqual(jpeg) // kept
    const view = (await ctx.apps.rendered(panel.id, file, { target: 'view' }))!
    expect(view).not.toEqual(jpeg) // the web UI's view: not graded, the board not in inks
    expect(await ctx.apps.rendered(panel.id, file, { target: 'view' })).toEqual(view)
    const preview = (await ctx.apps.preview(panel, fileId, { presentationType: 'fill', presentationConfig: {} }, 320))!
    expect(await sharp(preview).metadata()).toMatchObject({ width: 320, height: 180 })
    const unsaved = (await ctx.apps.preview(panel, await picture(100, 100), { presentationType: 'mat', presentationConfig: { colour: 'white', margin: 20 } }, 160))!
    expect(await sharp(unsaved).metadata()).toMatchObject({ width: 160, height: 90 })
    await expect(ctx.apps.preview(panel, Buffer.from('GIF89a'), { presentationType: 'fill', presentationConfig: {} }, 160)).rejects.toThrow('PNG and JPEG')
    expect(await ctx.apps.preview(panel, '0123456789abcdef', { presentationType: 'fill', presentationConfig: {} }, 160)).toBeNull()

    // Another presentation: the old rendering goes once the panel no longer follows it.
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', image: fileId, presentationType: 'fill' }] })
    ctx.apps.answer(panel, BATTERY)
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', image: fileId, presentationType: 'fill' }] })
    const rendered = readdirSync(join(ctx.apps.panelDir(panel.id), 'rendered'))
    expect(rendered).not.toContain(`${file}.jpg`)
  }, 30_000) // the panel's render of the whole screen

  it('are lifted for a dim room: the light at the panel names a new file, so the panel draws it again', async () => {
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0, presentationType: 'fill' }] }, [{ data: await picture(300, 200) }])
    const plain = ctx.apps.answer(panel, BATTERY).file_id
    panel = ctx.panels.update(panel.id, { name: panel.name, host: panel.host, roomLux: 28 })
    expect(ctx.panels.update(panel.id, { name: panel.name, host: panel.host }).roomLux).toBe(28) // left out: kept
    const lifted = ctx.apps.answer(panel, BATTERY).file_id
    expect(lifted).toBe(`${plain}-lift1.05`)
    const jpeg = (await ctx.apps.rendered(panel.id, lifted))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 2560, height: 1440 })
    expect(jpeg).not.toEqual(await ctx.apps.rendered(panel.id, plain))
    expect(await ctx.apps.rendered(panel.id, `${plain}-lift9`)).toBeNull() // more than any room gets
    panel = ctx.panels.update(panel.id, { name: panel.name, host: panel.host, roomLux: null })
    expect(ctx.apps.answer(panel, BATTERY).file_id).toBe(plain)
  }, 30_000) // two of the panel's renders of the whole screen
})

describe('install', () => {
  let fake: FakePanel | undefined
  afterEach(async () => {
    await fake?.close()
    fake = undefined
  })

  /** The panel's apps, talking MDC to the fake panel. */
  const apps = () => new PanelApps(panelApp(ctx.db, ctx.dataDir, ctx.settings, ctx.certs, { mdc: { port: fake!.port, commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} }), ctx.dataDir)

  it('reads the MAC, points the launcher at the panel’s app and selects the Custom source', async () => {
    fake = await startFakePanel({
      handle: ({ command, data }) =>
        command === 0x1b && data[0] === 0x81
          ? reply(command, [0x81, ...Buffer.from('280708ef18c5')])
          : command === 0xc8
            ? reply(command, [0x81, 0x03])
            : reply(command),
    })
    withCerts()
    const status = await apps().install(panel)
    const sent = fake.received.map((c) => [c.command, c.data.toString('latin1')])
    expect(sent).toEqual([
      [0x1b, '\x81'],
      [0xc8, '\x81'],
      [0xc7, `\x82${URL_}/p/${panel.id}/panel/app`],
      [0xc7, '\x81\x01'],
    ])
    expect(ctx.panels.get(panel.id)!.rotation).toBe(90)
    expect(status.package?.version).toBe('2.0.0')
    expect(status.state.installedAt).not.toBeNull()
    expect(ctx.panels.get(panel.id)!.mac).toBe('28:07:08:EF:18:C5')
  })

  it('installs even when the MAC and the rotation cannot be read', async () => {
    fake = await startFakePanel({ handle: ({ command }) => reply(command, [], { ack: command === 0xc7 }) })
    withCerts()
    await apps().install(panel)
    expect(ctx.panels.get(panel.id)!).toMatchObject({ mac: null, rotation: null })
    expect(fake.received.map((c) => c.command)).toEqual([0x1b, 0xc8, 0xc7, 0xc7])
  })

  it('reads and turns the screen over MDC', async () => {
    let code = 0x00
    fake = await startFakePanel({
      handle: ({ command, data }) => {
        if (command !== 0xc8 || data[0] !== 0x81) return reply(command, [], { ack: false })
        if (data.length > 1) code = data[1]!
        return reply(command, [0x81, code])
      },
    })
    expect(await apps().readRotation(panel)).toBe(0)
    expect(await apps().setRotation(panel, 270)).toBe(270)
    expect(fake.received.map((c) => c.data.toString('hex'))).toEqual(['81', '8101', '81'])
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
  })

  it('refuses without certificates', async () => {
    await expect(ctx.apps.install(panel)).rejects.toThrow('no signing certificates')
  })
})

describe('PUBLIC_URL', () => {
  it('is required for installing and refused at start when it cannot be right', async () => {
    delete env.PUBLIC_URL
    await expect(ctx.apps.install(panel)).rejects.toThrow('Set PUBLIC_URL')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: 'ftp://10.0.0.2' } })).toThrow('http:// or https://')
    expect(() => createContext({ dbPath: ':memory:', env: { PUBLIC_URL: '10.0.0.2:37291' } })).toThrow('PUBLIC_URL')
  })
})

describe('the battery estimate', () => {
  it('follows the wakes, sleeps and pictures, and learns from the readings on battery', () => {
    expect(ctx.apps.status(panel).battery).toBeNull() // no level read yet
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    const evening = at('2026-10-28T20:00')
    expect(ctx.apps.answer(panel, { ...BATTERY, battery: 80 }, evening).action).toBe('sleep')
    expect(ctx.apps.battery.record(panel.id).activity).toMatchObject({ mode: 'standby' })

    // Asleep in the network: the level goes down by the hours since the reading.
    const night = ctx.apps.status(panel, at('2026-10-29T04:00')).battery!
    expect(night).toMatchObject({ readLevel: 80, readAt: toIso(evening) })
    expect(night.level!).toBeLessThan(80)
    expect(night.days).toBeCloseTo(night.level! / night.perDay, 1)
    expect(night.day.lines[0]!.kind).toBe('standby')

    // The morning's wake: a wake, a picture drawn, a second reading of the run.
    const morning = at('2026-10-29T07:00')
    const answer = ctx.apps.answer(panel, { ...BATTERY, battery: 70 }, morning)
    ctx.apps.report(panel.id, toReport({ event: 'shown', file_id: answer.file_id }), morning)
    const rec = ctx.apps.battery.record(panel.id)
    expect(rec.runs).toHaveLength(1)
    expect(rec.runs[0]!.map((r) => r[1])).toEqual([80, 70])
    expect(rec.activity.totals[0]).toBeCloseTo(11)
    expect(rec.activity.totals.slice(3)).toEqual([1, 1])
    expect(ctx.apps.status(panel, morning).battery).toMatchObject({ readings: 2, level: null, days: expect.any(Number) })

    // On the charger the run ends: days left are not said, a full battery's are.
    ctx.apps.answer(panel, { reason: 'poll', charging: true, battery: 75 }, at('2026-10-29T12:00'))
    expect(ctx.apps.battery.record(panel.id).open).toBe(false)
    expect(ctx.apps.status(panel, at('2026-10-29T12:00')).battery).toMatchObject({ days: null, fullDays: expect.any(Number) })
  })

  it('counts the wakes over the network for a changed scheduler, not the ones for a missed alarm', async () => {
    const apps = createContext({
      dataDir: ctx.apps.panelDir('x').replace(/panels.x$/, ''),
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async () => {}, timings: { wake: { everyMs: 5, burstMs: 20 } } },
    })
    const added = apps.panels.add({ name: 'P', host: '10.0.0.9' })
    apps.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
    const p = apps.panels.get(added.id)!
    apps.apps.setScheduler(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    apps.apps.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(await apps.apps.wakeForChange(p, 'its alarm', { extra: false })).toBe(true)
    expect(apps.apps.battery.record(p.id).activity.sent).toEqual([])
    expect(await apps.apps.wakeForChange(p, 'a test')).toBe(true)
    expect(apps.apps.battery.record(p.id).activity.sent).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 40))
  })
})
