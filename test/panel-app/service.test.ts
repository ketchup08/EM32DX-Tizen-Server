import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { defaultScheduler, type SchedulerEntry } from '../../src/lib/panel-app/scheduler.js'
import {
  CLOCK_GAIN,
  CODE_VERSION,
  DEFAULT_IMAGE_TITLE,
  MAX_AHEAD_MS,
  PanelApps,
  REBOOT_RETRY_MS,
  REBOOT_TRIES,
  rotationOf,
  type SchedulerChange,
} from '../../src/lib/panel-app/service.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { panels } from '../../src/lib/schema.js'
import { tempDir, testCertificates } from '../helpers/certs.js'
import { at } from '../helpers/time.js'
import { type FakePanel, reply, startFakePanel } from '../helpers/fake-panel.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const URL_ = 'http://10.0.0.2:37291'
const BATTERY = { reason: 'wake', charging: false, battery: 80 }

let ctx: Context
let env: NodeJS.ProcessEnv
let cleanup: () => void
let panel: Panel

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  ctx = createContext({
    dataDir: tmp.dir,
    dbPath: ':memory:',
    env: (env = { PUBLIC_URL: URL_ }),
    apps: { mdc: { commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} },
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
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7,19 * * *' }] })
    ctx.apps.setImage(panel.id, PNG, 'Sunset')
    const answer = ctx.apps.answer(panel, { ...BATTERY, shown: '' }, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', code: CODE_VERSION, title: 'Sunset', redraw: false, wakes_ms: [] })
    expect(answer.wake_ms).toBe(at('2026-10-28T19:00').getTime())
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${answer.file_id}.png`)
    expect(ctx.apps.state(panel.id)).toMatchObject({ active: true, asleep: true, standby: true, wakeAt: at('2026-10-28T19:00').toISOString().replace('.000', '') })
  })

  it('gives a panel without a picture the default one, stored like an upload', () => {
    expect(ctx.apps.image(panel.id)).toBeNull()
    const answer = ctx.apps.answer(panel, { reason: 'start' })
    const stored = ctx.apps.image(panel.id)!
    expect(stored).toMatchObject({ title: DEFAULT_IMAGE_TITLE, mime: 'image/png' })
    expect(answer).toMatchObject({ file_id: stored.fileId, title: DEFAULT_IMAGE_TITLE })
    expect(answer.image).toBe(`${URL_}/p/${panel.id}/panel/images/${stored.fileName}`)
    const file = ctx.apps.imageFile(panel.id, stored.fileName)!
    expect(file.mime).toBe('image/png')
    expect(file.data.subarray(0, 8)).toEqual(PNG.subarray(0, 8))
    expect(file.data.readUInt32BE(16)).toBe(2560) // the panel's page, pixel for pixel
    expect(file.data.readUInt32BE(20)).toBe(1440)

    const image = ctx.apps.setImage(panel.id, PNG)
    expect(ctx.apps.answer(panel, { reason: 'wake' }).file_id).toBe(image.fileId)
    expect(ctx.apps.imageFile(panel.id, image.fileName)!.data).toEqual(PNG)
    expect(ctx.apps.imageFile(panel.id, stored.fileName)).toBeNull()
  })

  it('stays up on the charger and sleeps on battery', () => {
    const now = at('2026-10-28T12:00')
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: true }, now)).toMatchObject({ action: 'stay', wait_s: 10 })
    expect(ctx.apps.answer(panel, { reason: 'poll', charging: false }, now).action).toBe('sleep')
  })

  it('has a freshly started page draw the picture again', () => {
    const image = ctx.apps.setImage(panel.id, PNG)
    expect(ctx.apps.answer(panel, { reason: 'start', shown: image.fileId }).redraw).toBe(true)
    expect(ctx.apps.answer(panel, { reason: 'wake', shown: image.fileId }).redraw).toBe(false)
  })

  it('has a turned screen draw the picture again', () => {
    const image = ctx.apps.setImage(panel.id, PNG)
    const ask = (screen: string) => ctx.apps.answer(panel, { reason: 'poll', screen, shown: image.fileId }).redraw
    expect(ask('2560x1440@1')).toBe(false)
    expect(ask('2560x1440@1')).toBe(false)
    expect(ask('1440x2560@1')).toBe(true)
    expect(ask('1440x2560@1')).toBe(false)
  })

  it('gives a portrait screen the upright default picture, and a turned one the other', () => {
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
    const portrait = ask('PORTRAIT')
    expect(portrait).not.toBe(landscape)
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
    expect(ask('something new')).toBe(portrait) // not understood: kept
    expect(ctx.panels.get(panel.id)!.rotation).toBe(270)
    expect([undefined, 'LANDSCAPE', 'PORTRAIT', 'PORTRAIT_90', 'LANDSCAPE_180', 'x'].map(rotationOf)).toEqual([null, 0, 270, 90, 180, null])
  })

  it('reboots the panel once per newer package, retried a few times', () => {
    withCerts()
    const version = ctx.apps.ensurePackage(panel)!.version
    const t0 = new Date()
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, t0).action).toBe('reboot')
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t0.getTime() + 60_000)).action).not.toBe('reboot')
    let t = t0.getTime()
    for (let i = 1; i < REBOOT_TRIES; i++) {
      t += REBOOT_RETRY_MS
      expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t)).action).toBe('reboot')
    }
    t += REBOOT_RETRY_MS
    expect(ctx.apps.answer(panel, { reason: 'start', build: '1.0.0' }, new Date(t)).action).not.toBe('reboot')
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
  const wake = (cron: string): SchedulerEntry => ({ type: 'wake', cron, image: null })
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1])

  it('starts a new panel in deep sleep, waking at 07:00', () => {
    const answer = ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'OFF' })
    expect(new Date(answer.wake_at!)).toEqual(at('2026-10-29T07:00'))
    expect(ctx.apps.state(panel.id)).toMatchObject({ standby: false, scheduler: defaultScheduler() })
  })

  it('wakes for the first entry of any type: a wake before the next picture', () => {
    wifi(image('0 7,19 * * *'), wake('0 */4 * * *'))
    const answer = ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))
    expect(answer).toMatchObject({ action: 'sleep', standby: 'ON', wake_ms: at('2026-10-28T16:00').getTime() })
    // The next picture by the scheduler the panel follows (from the real clock: 07:00 or 19:00).
    expect(['05:00', '06:00', '17:00', '18:00']).toContain(new Date(ctx.apps.status(panel).nextImageAt!).toISOString().slice(11, 16))
  })

  it('counts an entry due within moments as this wake: 3 minutes in Wi-Fi sleep, 15 in deep sleep', () => {
    wifi(image('0 7,19 * * *'))
    expect(new Date(ctx.apps.answer(panel, BATTERY, at('2026-10-28T18:58')).wake_at!)).toEqual(at('2026-10-29T07:00'))
    deep(image('0 21 * * *'))
    expect(new Date(ctx.apps.answer(panel, BATTERY, at('2026-10-29T20:49')).wake_at!)).toEqual(at('2026-10-30T21:00'))
  })

  it('never sleeps for less than five minutes', () => {
    wifi(wake('0 22 * * *'))
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T21:56'))).toMatchObject({ action: 'wait', wait_s: 60 })
    expect(ctx.apps.state(panel.id).asleep).toBe(false)
  })

  it('sleeps up to a week without entries', () => {
    deep()
    const now = at('2026-10-28T12:00')
    expect(ctx.apps.answer(panel, BATTERY, now).wake_at).toBe(new Date(now.getTime() + MAX_AHEAD_MS).toISOString().replace('.000', ''))
  })

  it('keeps spare alarms on the charger: every half hour in Wi-Fi sleep, the next wake in deep sleep', () => {
    wifi(image('0 7,19 * * *'))
    let answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:12'))
    expect(answer).toMatchObject({ action: 'stay', wake_ms: at('2026-10-29T10:30').getTime(), wakes_ms: [at('2026-10-29T11:00').getTime()] })
    // Less than five minutes before one: the next two.
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer.wake_ms).toBe(at('2026-10-29T11:00').getTime())

    deep(image('0 7,19 * * *'))
    answer = ctx.apps.answer(panel, { reason: 'poll', charging: true }, at('2026-10-29T10:26'))
    expect(answer).toMatchObject({ action: 'stay', wake_ms: at('2026-10-29T19:00').getTime(), wakes_ms: [] })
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

  it("shows an image entry's own picture from its time on, until a picture is uploaded by hand", () => {
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0), fresh('0 19 * * *', 1), wake('0 12 * * *')] }, [
      { data: PNG, title: 'morning.png' },
      { data: JPEG, title: 'evening.jpg' },
    ])
    const [morning, evening] = [pictureOf(0), pictureOf(1)]
    const shown = (local: string) => ctx.apps.answer(panel, BATTERY, at(local))

    expect(shown('2026-10-28T12:00')).toMatchObject({ file_id: morning.fileId, title: 'morning.png' })
    expect(shown('2026-10-28T20:00')).toMatchObject({ file_id: evening.fileId })
    // Woken a little before an entry: it is this wake's, its picture now.
    expect(shown('2026-10-29T06:58')).toMatchObject({ file_id: morning.fileId })
    expect(ctx.apps.imageFile(panel.id, evening.fileName)!.mime).toBe('image/jpeg')

    // By hand: shown until the next image entry with a picture.
    vi.useFakeTimers({ now: at('2026-10-29T09:00'), toFake: ['Date'] })
    const byHand = ctx.apps.setImage(panel.id, Buffer.concat([PNG, Buffer.from([1])]), 'by hand')
    vi.useRealTimers()
    expect(shown('2026-10-29T10:00')).toMatchObject({ file_id: byHand.fileId })
    expect(shown('2026-10-29T19:00')).toMatchObject({ file_id: evening.fileId })
  })

  it("never holds back an entry's picture with the default one", () => {
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:00'))).toMatchObject({ title: DEFAULT_IMAGE_TITLE })
    ctx.apps.setScheduler(panel.id, { standby: 'wifi', entries: [fresh('0 7 * * *', 0)] }, [{ data: PNG }])
    const morning = pictureOf(0)
    // The 07:00 entry came before the default was stored, and still replaces it.
    expect(ctx.apps.answer(panel, BATTERY, at('2026-10-28T12:01'))).toMatchObject({ file_id: morning.fileId })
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
    expect(ctx.apps.schedulerImages(panel.id)).toEqual([])
    expect(ctx.apps.scheduler(panel.id)).toEqual(defaultScheduler())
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
    const gained = CLOCK_GAIN * (due.getTime() - now.getTime())
    expect(answer.wake_ms).toBe(Math.floor(due.getTime() - 30_000 + gained))
    expect(gained / 1000).toBeGreaterThan(650)
    expect(gained / 1000).toBeLessThan(660)
    expect(ctx.apps.state(panel.id).wakes.map((w) => new Date(w))).toEqual([due]) // the alarm's own time is kept
  })

  it('learns the panel clock rate from the app', () => {
    const first = at('2026-11-15T20:52')
    ctx.apps.report(panel.id, 'clock', { ok: true, value: null, before_s: 400, after_s: 0 }, first)
    expect(new Date(ctx.apps.state(panel.id).clockSetAt!)).toEqual(first)
    expect(ctx.apps.state(panel.id).clockGain).toBeNull() // nothing to count from
    const second = new Date(first.getTime() + 86_400_000)
    ctx.apps.report(panel.id, 'clock', { ok: true, value: null, before_s: 864, after_s: 0 }, second)
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.01)
    const third = new Date(second.getTime() + 86_400_000)
    ctx.apps.report(panel.id, 'clock', { ok: true, value: null, before_s: 432, after_s: 1 }, third)
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.0075)
    // Too short to count, or no rate at all: kept.
    ctx.apps.report(panel.id, 'clock', { ok: true, before_s: 200, after_s: 0 }, new Date(third.getTime() + 3_600_000))
    ctx.apps.report(panel.id, 'clock', { ok: true, before_s: 99999, after_s: 0 }, new Date(third.getTime() + 9 * 3_600_000))
    expect(ctx.apps.state(panel.id).clockGain).toBeCloseTo(0.0075)
  })
})

describe('images', () => {
  it('keeps only the current picture and checks its type', () => {
    const first = ctx.apps.setImage(panel.id, PNG)
    const second = ctx.apps.setImage(panel.id, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    expect(ctx.apps.imagePath(panel.id, first.fileName)).toBeNull()
    expect(ctx.apps.imagePath(panel.id, second.fileName)).not.toBeNull()
    expect(() => ctx.apps.setImage(panel.id, Buffer.from('GIF89a'))).toThrow('PNG and JPEG')
  })
})

describe('install', () => {
  let fake: FakePanel | undefined
  afterEach(async () => {
    await fake?.close()
    fake = undefined
  })

  /** The panel's apps, talking MDC to the fake panel. */
  const apps = () => new PanelApps(ctx.db, ctx.dataDir, ctx.settings, ctx.certs, { mdc: { port: fake!.port, commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {} })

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
