import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { createApp } from '../../src/server.js'
import { tempDir } from '../helpers/certs.js'
import { FakeClock } from '../helpers/fake-clock.js'
import { at, TZ } from '../helpers/time.js'

/*
 * An emulated panel against the real server, over HTTP only, as app.js
 * talks to it: it asks /p/<id>/panel/next (its reason, the picture it
 * shows, whether it charges), downloads the rendered picture an answer
 * names (optional: each is rendered for real), reports "shown" and "sleep",
 * and then does what the answer says: sleeps until wake_at (its alarm may
 * ring early, as real ones do), stays up and polls after wait_s (on the
 * charger), or asks again after wait_s (retry). Between its questions the
 * web UI can change things, the server can restart, and the panel can be
 * rebooted, woken by hand, or be off. The server's clock moves with it.
 *
 * The scheduler of the day (every day), unless a test sets its own:
 *   07:00 image "morning"   09:00 playlist Art      12:00 image "noon"
 *   15:00 playlist Family   18:00 playlist Art      20:30 wake only
 * Art: a1 a2 a3, Family: f1 f2. A playlist moves on once per occurrence of
 * the entry that shows it — never on a boot, poll or wake alone.
 */

const ENV = { PUBLIC_URL: 'http://10.0.0.2:37291' }
let tmp: { dir: string; cleanup: () => void }
let ctx: Context
let app: ReturnType<typeof createApp>
let clock: FakeClock
let panelId: string
/** The URLs the server downloaded, in order (url entries). */
let downloaded: string[]

/** The server, started (again) on the same data folder and database file. */
function boot() {
  ctx = createContext({
    dataDir: tmp.dir,
    dbPath: join(tmp.dir, 'em32dx.db'),
    env: ENV,
    app: {
      log: () => {},
      clock,
      // A url gives a new picture at every download.
      download: async (url) => {
        downloaded.push(url)
        return new Uint8Array(await png(`#${((0x200000 + downloaded.length * 0x13579) & 0xffffff).toString(16).padStart(6, '0')}`))
      },
    },
  })
  app = createApp(ctx)
}

/** The server stops and starts again: everything in memory goes, the database stays. */
function restart() {
  ctx.db.$client.close()
  boot()
}

beforeEach(() => {
  tmp = tempDir()
  downloaded = []
  clock = new FakeClock(at('2026-10-28T06:00'))
  boot()
  panelId = ctx.panels.add({ name: 'Emulated', host: '127.0.0.1', pin: '0000' }).id
})
afterEach(() => {
  ctx.db.$client.close()
  tmp.cleanup()
})

let colour = 0
const png = (background: string) => sharp({ create: { width: 64, height: 36, channels: 3, background } }).png().toBuffer()
async function file(name: string): Promise<File> {
  const data = await png(`#${((colour++ * 0x2468ac + 0x335577) & 0xffffff).toString(16).padStart(6, '0')}`)
  return new File([new Uint8Array(data)], name, { type: 'image/png' })
}

async function apiRequest(base: string, method: string, path: string, body?: unknown, field?: string, pictures: File[] = []) {
  let init: RequestInit = { method }
  if (field) {
    const form = new FormData()
    form.set(field, JSON.stringify(body))
    for (const p of pictures) form.append('pictures', p)
    init = { method, body: form }
  } else if (body !== undefined) {
    init = { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  }
  const res = await app.request(`${base}${path}`, init)
  expect(res.status, `${method} ${path}: ${await res.clone().text()}`).toBeLessThan(300)
  return res.status === 204 ? null : ((await res.json()) as any)
}

/** A request for this panel's own endpoints (the panel is in the path). */
async function api(method: string, path: string, body?: unknown, field?: string, pictures: File[] = []) {
  return apiRequest(`/api/panels/${panelId}`, method, path, body, field, pictures)
}

/** A request for the global endpoints (playlists have no panel in the path; their views take `?panelId=`). */
async function apiGlobal(method: string, path: string, body?: unknown, field?: string, pictures: File[] = []) {
  return apiRequest(`/api`, method, path, body, field, pictures)
}

/** A playlist made through the API: its pictures uploaded with it (a title per picture), or url entries. */
async function playlist(name: string, titles: string[], urls: string[] = []): Promise<number> {
  const { id } = await apiGlobal('POST', '/playlists', { name })
  await setPlaylist(id, name, titles, urls)
  return id
}

async function setPlaylist(id: number, name: string, titles: string[], urls: string[] = []) {
  const entries = [...titles.map((_, upload) => ({ type: 'image', upload })), ...urls.map((url) => ({ type: 'url', url }))]
  await apiGlobal('PUT', `/playlists/${id}`, { name, entries }, 'playlist', await Promise.all(titles.map(file)))
}

type Entry = Record<string, unknown>
async function scheduler(standby: 'wifi' | 'deep', entries: Entry[], pictures: string[]) {
  await api('PUT', '/scheduler', { standby, entries }, 'scheduler', await Promise.all(pictures.map(file)))
}

/** The scheduler of the day (see the top); its playlists' ids. */
async function theDay(standby: 'wifi' | 'deep' = 'wifi') {
  const art = await playlist('Art', ['a1', 'a2', 'a3'])
  const family = await playlist('Family', ['f1', 'f2'])
  await scheduler(standby, dayEntries(art, family), ['morning', 'noon'])
  return { art, family }
}

const dayEntries = (art: number | null, family: number | null): Entry[] => [
  { type: 'image', cron: '0 7 * * *', upload: 0 },
  { type: 'playlist', cron: '0 9 * * *', playlist: art },
  { type: 'image', cron: '0 12 * * *', upload: 1 },
  { type: 'playlist', cron: '0 15 * * *', playlist: family },
  { type: 'playlist', cron: '0 18 * * *', playlist: art },
  { type: 'wake', cron: '30 20 * * *' },
]

const cursorOf = async (id: number) =>
  ((await apiGlobal('GET', `/playlists?panelId=${panelId}`)) as { playlists: { id: number; cursor: number; lastTakenAt: string | null }[] }).playlists.find((p) => p.id === id)!

interface Answer {
  action: 'sleep' | 'stay' | 'wait' | 'reboot'
  title: string
  file_id: string
  image: string
  wait_s: number
  wake_at?: string
}

type Reason = 'start' | 'wake' | 'resume' | 'poll' | 'retry' | 'late' | 'up'

/** Something that happens at `at`: the panel asks (`reason`), and/or something else is done first (the web UI, a restart). */
interface Happening {
  at: number
  reason?: Reason
  do?: () => unknown
}

const local = (t: number, seconds = false) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
  })
    .format(t)
    .replace(',', '')

/** The panel: what it shows, and what it saw at each question ("Wed 09:00 wake a2"). */
class EmulatedPanel {
  shown = ''
  charging = false
  /** What the panel's menu says (app.js reads it and sends it with every question). */
  orientation = 'LANDSCAPE'
  portraitSeen: boolean | null = null
  readonly seen: string[] = []
  readonly answers: Answer[] = []

  /** `draw`: download every new picture as the app does (each is rendered for real, which takes a while). `seconds`: in the log. */
  constructor(private readonly opts: { draw?: boolean; seconds?: boolean } = {}) {}

  async ask(reason: Reason): Promise<Answer> {
    const query = new URLSearchParams({ reason, charging: String(this.charging), battery: '80', shown: this.shown, screen: '2560x1440@1', orientation: this.orientation })
    const res = await app.request(`/p/${panelId}/panel/next?${query}`)
    expect(res.status).toBe(200)
    const answer = (await res.json()) as Answer
    this.answers.push(answer)
    if (answer.file_id !== this.shown) {
      if (this.opts.draw) {
        // The rendered picture must be there for the name the answer gave.
        const jpeg = await app.request(new URL(answer.image).pathname)
        expect(jpeg.status, `the picture ${answer.file_id}`).toBe(200)
        expect(jpeg.headers.get('content-type')).toBe('image/jpeg')
        const { width = 0, height = 0 } = await sharp(Buffer.from(await jpeg.arrayBuffer())).metadata()
        this.portraitSeen = height > width
      }
      await this.report({ event: 'shown', file_id: answer.file_id, title: answer.title })
      this.shown = answer.file_id
    }
    if (answer.action === 'sleep') await this.report({ event: 'sleep' })
    this.seen.push(`${local(clock.now(), this.opts.seconds)} ${reason} ${answer.title}`)
    return answer
  }

  private async report(body: object) {
    const res = await app.request(`/p/${panelId}/panel/report`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) })
    expect(res.status).toBe(200)
  }

  /**
   * Lives until `until`, starting with `first` (a cold start): asks, and
   * does what the answer says — sleeps until wake_at (the alarm ringing
   * `early` ms before it; lost while the panel is `off`, which ends in a
   * start), polls after wait_s on the charger, asks again after wait_s
   * (retry). `happenings` come in between, at their times.
   */
  async run(until: number, { early = 0, happenings = [] as Happening[], off = null as [number, number] | null, first = 'start' as Reason } = {}) {
    const pending = [...happenings].sort((a, b) => a.at - b.at)
    let reason: Reason | null = first
    let next = { at: clock.now(), reason: first }
    for (;;) {
      if (reason) {
        const answer = await this.ask(reason)
        const now = clock.now()
        if (answer.action === 'sleep') next = { at: Date.parse(answer.wake_at!) - early, reason: 'wake' }
        else if (answer.action === 'stay') next = { at: now + answer.wait_s * 1000, reason: 'poll' }
        else if (answer.action === 'wait') next = { at: now + answer.wait_s * 1000, reason: 'retry' }
        else throw new Error(`unexpected ${JSON.stringify(answer)}`)
        if (off && next.at >= off[0] && next.at < off[1]) next = { at: off[1], reason: 'start' }
        expect(next.at, `${local(now)}: ${JSON.stringify(answer)}`).toBeGreaterThan(now)
      }
      const happening = pending[0]
      if (happening && happening.at <= next.at && happening.at <= until) {
        pending.shift()
        clock.set(happening.at)
        await happening.do?.()
        reason = happening.reason ?? null
        continue
      }
      if (next.at > until) return
      clock.set(next.at)
      reason = next.reason
    }
  }

  /** The log with only the questions whose picture differs from the one before (on the charger it polls every 10 s). */
  changes(): string[] {
    let last = ''
    return this.seen.filter((row) => {
      const title = row.split(' ').at(-1)!
      const changed = title !== last
      last = title
      return changed
    })
  }
}

/** Two days of the scheduler of the day: what the panel shows at each wake. */
const TWO_DAYS = [
  // Wednesday 06:00: the first start. The last picture entry was yesterday's 18:00 Art: its first picture.
  'Wed 06:00 start a1',
  'Wed 07:00 wake morning',
  'Wed 09:00 wake a2',
  'Wed 12:00 wake noon',
  'Wed 15:00 wake f1',
  'Wed 18:00 wake a3',
  // The wake entry: the picture stays.
  'Wed 20:30 wake a3',
  'Thu 07:00 wake morning',
  'Thu 09:00 wake a1',
  'Thu 12:00 wake noon',
  'Thu 15:00 wake f2',
  'Thu 18:00 wake a2',
  'Thu 20:30 wake a2',
]
const END = at('2026-10-29T23:00')

/** The table with the times as the early alarm rang. */
const ringing = (rows: string[], minutesEarly: number) =>
  rows.map((row, i) => {
    if (i === 0) return row
    const [day, time, ...rest] = row.split(' ')
    const [h, m] = time!.split(':').map(Number)
    const t = h! * 60 + m! - minutesEarly
    return [day, `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, ...rest].join(' ')
  })

// The first scenario renders every picture for real (2560x1440): it takes a few seconds.
describe('an emulated panel, on battery', { timeout: 120_000 }, () => {
  it('follows the scheduler, each playlist entry its own playlist, one picture on per occurrence', async () => {
    await theDay()
    const panel = new EmulatedPanel({ draw: true })
    await panel.run(END)
    expect(panel.seen).toEqual(TWO_DAYS)
    expect(panel.portraitSeen).toBe(false)
  })

  it('does not move a playlist on for a reboot, a wake by hand or a poll', async () => {
    await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, {
      happenings: [
        { at: at('2026-10-28T09:20'), reason: 'start' },
        { at: at('2026-10-28T09:40'), reason: 'resume' },
        { at: at('2026-10-28T09:41'), reason: 'poll' },
        { at: at('2026-10-28T15:10'), reason: 'start' },
        { at: at('2026-10-28T15:11'), reason: 'start' },
        { at: at('2026-10-28T21:00'), reason: 'start' },
        { at: at('2026-10-29T03:00'), reason: 'resume' },
      ],
    })
    expect(panel.seen).toEqual([
      'Wed 06:00 start a1',
      'Wed 07:00 wake morning',
      'Wed 09:00 wake a2',
      'Wed 09:20 start a2',
      'Wed 09:40 resume a2',
      'Wed 09:41 poll a2',
      'Wed 12:00 wake noon',
      'Wed 15:00 wake f1',
      'Wed 15:10 start f1',
      'Wed 15:11 start f1',
      'Wed 18:00 wake a3',
      'Wed 20:30 wake a3',
      'Wed 21:00 start a3',
      'Thu 03:00 resume a3',
      'Thu 07:00 wake morning',
      'Thu 09:00 wake a1',
      'Thu 12:00 wake noon',
      'Thu 15:00 wake f2',
      'Thu 18:00 wake a2',
      'Thu 20:30 wake a2',
    ])
  })

  it("does not move a playlist on for the app's other reasons (retry, late, up)", async () => {
    const { art } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-28T11:00'), {
      happenings: [
        { at: at('2026-10-28T09:10'), reason: 'retry' },
        { at: at('2026-10-28T09:11'), reason: 'late' },
        { at: at('2026-10-28T09:12'), reason: 'up' },
      ],
    })
    expect(panel.seen).toEqual(['Wed 06:00 start a1', 'Wed 07:00 wake morning', 'Wed 09:00 wake a2', 'Wed 09:10 retry a2', 'Wed 09:11 late a2', 'Wed 09:12 up a2'])
    expect((await cursorOf(art)).cursor).toBe(2)
  })

  it('moves the playlist on when the alarm rings a little early (Wi-Fi standby, 2 minutes)', async () => {
    await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, { early: 2 * 60_000 })
    expect(panel.seen).toEqual(ringing(TWO_DAYS, 2))
  })

  it('takes an early wake as the occurrence: a reboot or poll right after the cron time does not move on again', async () => {
    await theDay()
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-28T13:00'), {
      early: 2 * 60_000,
      happenings: [
        { at: at('2026-10-28T09:00') + 30_000, reason: 'start' },
        { at: at('2026-10-28T09:05'), reason: 'poll' },
      ],
    })
    expect(panel.seen).toEqual(['Wed 06:00 start a1', 'Wed 06:58 wake morning', 'Wed 08:58 wake a2', 'Wed 09:00 start a2', 'Wed 09:05 poll a2', 'Wed 11:58 wake noon'])
  })

  it('moves the playlist on when the alarm rings early from a deep sleep (10 minutes)', async () => {
    await theDay('deep')
    const panel = new EmulatedPanel()
    await panel.run(END, { early: 10 * 60_000 })
    expect(panel.seen).toEqual(ringing(TWO_DAYS, 10))
  })

  it('takes one picture for missed occurrences, not one each: a panel off for a day and a half', async () => {
    const { art, family } = await theDay()
    const panel = new EmulatedPanel()
    // Off from Wednesday 08:00 to Thursday 16:00: Art came three times, Family once, unseen.
    await panel.run(END, { off: [at('2026-10-28T08:00'), at('2026-10-29T16:00')] })
    expect(panel.seen).toEqual([
      'Wed 06:00 start a1',
      'Wed 07:00 wake morning',
      // Back on: Family's 15:00 is the latest: its first picture; Art stays where it was.
      'Thu 16:00 start f1',
      'Thu 18:00 wake a2',
      'Thu 20:30 wake a2',
    ])
    expect((await cursorOf(art)).cursor).toBe(2)
    expect((await cursorOf(family)).cursor).toBe(1)
  })

  it('goes on unchanged across a server restart (the rotation is in the database)', async () => {
    await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, {
      happenings: [
        { at: at('2026-10-28T09:30'), do: restart },
        // Restarted right after a take, and the panel asks again.
        { at: at('2026-10-28T15:00') + 10_000, do: restart, reason: 'start' },
        { at: at('2026-10-29T08:00'), do: restart },
      ],
    })
    expect(panel.seen).toEqual([...TWO_DAYS.slice(0, 5), 'Wed 15:00 start f1', ...TWO_DAYS.slice(5)])
  })

  it('answers two questions at once (a retried request) with one take', async () => {
    const { art } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-28T08:00'))
    clock.set(at('2026-10-28T09:00'))
    const [one, two] = await Promise.all([panel.ask('wake'), panel.ask('wake')])
    expect([one.title, two.title]).toEqual(['a2', 'a2'])
    expect((await cursorOf(art)).cursor).toBe(2)
  })

  it('a playlist entry 4 minutes after a picture entry: the panel stays up (wait, retry) and moves on at the playlist time', async () => {
    const art = await playlist('Art', ['a1', 'a2', 'a3'])
    await scheduler('wifi', [{ type: 'image', cron: '0 9 * * *', upload: 0 }, { type: 'playlist', cron: '4 9 * * *', playlist: art }], ['morning'])
    clock.set(at('2026-10-28T08:00'))
    const panel = new EmulatedPanel({ seconds: true })
    await panel.run(at('2026-10-28T12:00'))
    expect(panel.changes()).toEqual(['Wed 08:00:00 start a1', 'Wed 09:00:00 wake morning', 'Wed 09:04:00 retry a2'])
    expect((await cursorOf(art)).cursor).toBe(2)
  })

  it('an hourly playlist: one picture an hour, early alarms or not', async () => {
    const art = await playlist('Art', ['a1', 'a2', 'a3'])
    await scheduler('wifi', [{ type: 'playlist', cron: '0 * * * *', playlist: art }], [])
    clock.set(at('2026-10-28T08:30'))
    for (const early of [0, 2 * 60_000]) {
      const panel = new EmulatedPanel()
      await panel.run(clock.now() + 4 * 3_600_000 - 1, { early })
      // The start takes 08:00's (nothing taken yet), then one an hour.
      const hour = (h: number) => `${String(h - (early ? 1 : 0)).padStart(2, '0')}:${early ? '58' : '00'}`
      expect(panel.seen).toEqual([`Wed 08:30 start a1`, `Wed ${hour(9)} wake a2`, `Wed ${hour(10)} wake a3`, `Wed ${hour(11)} wake a1`, `Wed ${hour(12)} wake a2`])
      clock.set(at('2026-10-28T08:30'))
      // Again from a fresh rotation, for the second round.
      await setPlaylist(art, 'Art', ['a1', 'a2', 'a3'])
    }
  })

  it('a deep-sleeping panel follows a week of the scheduler, alarms 5 minutes early', async () => {
    const { art, family } = await theDay('deep')
    const panel = new EmulatedPanel()
    await panel.run(at('2026-11-03T23:00'), { early: 5 * 60_000 })
    // Each day: morning, Art, noon, Family, Art, and the wake keeps Art's. Art goes on from a1 (the start's), Family from f1.
    const arts = ['a2', 'a3', 'a1']
    const day = (d: number) => ['morning', arts[(2 * d) % 3]!, 'noon', ['f1', 'f2'][d % 2]!, arts[(2 * d + 1) % 3]!, arts[(2 * d + 1) % 3]!]
    expect(panel.seen.map((r) => r.split(' ').at(-1))).toEqual(['a1', ...[0, 1, 2, 3, 4, 5, 6].flatMap(day)])
    expect(new Set(panel.seen.slice(1).map((r) => r.split(' ')[1]))).toEqual(new Set(['06:55', '08:55', '11:55', '14:55', '17:55', '20:25']))
    expect((await cursorOf(art)).cursor).toBe((1 + 14) % 3)
    expect((await cursorOf(family)).cursor).toBe(7 % 2)
  })
})

describe('an emulated panel on the charger', { timeout: 120_000 }, () => {
  it('polls every 10 s and moves on once, at the first poll the entry has come for', async () => {
    const { art } = await theDay()
    const panel = new EmulatedPanel({ seconds: true })
    panel.charging = true
    clock.set(at('2026-10-28T08:50'))
    await panel.run(at('2026-10-28T09:15'))
    expect(panel.answers.every((a) => a.action === 'stay')).toBe(true)
    // 08:50 shows morning (07:00); at 09:00:00 the poll takes Art's next, and the polls after keep it.
    expect(panel.changes()).toEqual(['Wed 08:50:00 start morning', 'Wed 09:00:00 poll a1'])
    expect((await cursorOf(art)).cursor).toBe(1)
    expect(panel.seen.length).toBeGreaterThan(100)
  })

  it('an hourly playlist on the charger changes on the hour, not before', async () => {
    const art = await playlist('Art', ['a1', 'a2', 'a3'])
    await scheduler('wifi', [{ type: 'playlist', cron: '0 * * * *', playlist: art }], [])
    clock.set(at('2026-10-28T08:50'))
    const panel = new EmulatedPanel({ seconds: true })
    panel.charging = true
    await panel.run(at('2026-10-28T10:05'))
    expect(panel.changes()).toEqual(['Wed 08:50:00 start a1', 'Wed 09:00:00 poll a2', 'Wed 10:00:00 poll a3'])
  })

  it('plugged in and out: on battery it sleeps, on the charger it polls, the rotation is the same', async () => {
    const { art } = await theDay()
    const panel = new EmulatedPanel({ seconds: true })
    const plug = (on: boolean) => () => {
      panel.charging = on
    }
    await panel.run(at('2026-10-28T19:00'), {
      happenings: [
        { at: at('2026-10-28T08:55'), do: plug(true), reason: 'resume' },
        { at: at('2026-10-28T09:20'), do: plug(false), reason: 'poll' },
        { at: at('2026-10-28T17:59'), do: plug(true), reason: 'resume' },
        { at: at('2026-10-28T18:10'), do: plug(false), reason: 'poll' },
      ],
    })
    expect(panel.changes()).toEqual([
      'Wed 06:00:00 start a1',
      'Wed 07:00:00 wake morning',
      'Wed 09:00:00 poll a2',
      'Wed 12:00:00 wake noon',
      'Wed 15:00:00 wake f1',
      'Wed 18:00:00 poll a3',
    ])
    expect((await cursorOf(art)).cursor).toBe(0)
  })
})

describe('an emulated panel while the web UI changes things', { timeout: 120_000 }, () => {
  it('a scheduler entry that picks no playlist shows the panel\'s first; an empty playlist does not count', async () => {
    const art = await playlist('Art', ['a1', 'a2'])
    const empty = await playlist('Empty', [])
    await scheduler(
      'wifi',
      [
        { type: 'image', cron: '0 7 * * *', upload: 0 },
        { type: 'playlist', cron: '0 9 * * *' },
        { type: 'playlist', cron: '0 12 * * *', playlist: empty },
      ],
      ['morning'],
    )
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-28T13:00'))
    expect(panel.seen).toEqual(['Wed 06:00 start a1', 'Wed 07:00 wake morning', 'Wed 09:00 wake a2', 'Wed 12:00 wake a2'])
    expect((await cursorOf(art)).cursor).toBe(0)
  })

  it('a scheduler changed while the panel sleeps: taken at its next wake; an occurrence it never saw is not taken', async () => {
    const { art, family } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-28T16:00'), {
      happenings: [
        // At 10:00 a Family entry at 11:00 is added; the panel sleeps until 12:00 (no MAC: no wake for the change),
        // so 11:00's occurrence is never shown, and Family's first picture comes at 15:00.
        { at: at('2026-10-28T10:00'), do: () => scheduler('wifi', [...dayEntries(art, family), { type: 'playlist', cron: '0 11 * * *', playlist: family }], ['morning', 'noon']) },
      ],
    })
    expect(panel.seen).toEqual(['Wed 06:00 start a1', 'Wed 07:00 wake morning', 'Wed 09:00 wake a2', 'Wed 12:00 wake noon', 'Wed 15:00 wake f1'])
  })

  it('a now entry from the web UI shows from the next wake until the next picture entry; the playlist goes on after it', async () => {
    const { art, family } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, {
      happenings: [{ at: at('2026-10-28T13:00'), do: async () => api('POST', '/scheduler/entries', { type: 'now', upload: 0 }, 'entry', [await file('now')]) }],
    })
    expect(panel.seen.slice(0, 7)).toEqual([
      'Wed 06:00 start a1',
      'Wed 07:00 wake morning',
      'Wed 09:00 wake a2',
      'Wed 12:00 wake noon',
      // The now entry is taken at the 15:00 wake: Family's 15:00 is that wake's, the now picture shows.
      'Wed 15:00 wake now',
      // 18:00 Art ends it.
      'Wed 18:00 wake a3',
      'Wed 20:30 wake a3',
    ])
    expect((await cursorOf(family)).cursor).toBe(1)
    expect((await cursorOf(art)).cursor).toBe(2)
  })

  it('a playlist saved anew starts over; a removed entry keeps the next one next; a removed playlist gives way to the first', async () => {
    const { art, family } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, {
      happenings: [
        // Art saved anew (b1 b2 b3) at 10:00: its rotation starts over.
        { at: at('2026-10-28T10:00'), do: () => setPlaylist(art, 'Art', ['b1', 'b2', 'b3']) },
        // Family removed at 16:00: its 15:00 entry shows the panel's first playlist (Art) from then on.
        { at: at('2026-10-28T16:00'), do: () => apiGlobal('DELETE', `/playlists/${family}`) },
      ],
    })
    expect(panel.seen).toEqual([
      'Wed 06:00 start a1',
      'Wed 07:00 wake morning',
      'Wed 09:00 wake a2',
      'Wed 12:00 wake noon',
      'Wed 15:00 wake f1',
      // Saved anew: the 18:00 entry takes its first picture.
      'Wed 18:00 wake b1',
      'Wed 20:30 wake b1',
      'Thu 07:00 wake morning',
      'Thu 09:00 wake b2',
      'Thu 12:00 wake noon',
      'Thu 15:00 wake b3',
      'Thu 18:00 wake b1',
      'Thu 20:30 wake b1',
    ])
  })

  it('removing the entry before the cursor does not skip a picture', async () => {
    const { art } = await theDay()
    const panel = new EmulatedPanel()
    await panel.run(END, {
      happenings: [
        {
          at: at('2026-10-28T10:00'),
          do: async () => {
            const a1 = ((await apiGlobal('GET', `/playlists?panelId=${panelId}`)) as { playlists: { id: number; entries: { id: number }[] }[] }).playlists.find((p) => p.id === art)!.entries[0]!
            await apiGlobal('DELETE', `/playlists/${art}/entries/${a1.id}`)
          },
        },
      ],
    })
    // a1 gone after a2 was taken: a3 is still next, then a2.
    expect(panel.seen.filter((r) => /a\d$/.test(r))).toEqual(['Wed 06:00 start a1', 'Wed 09:00 wake a2', 'Wed 18:00 wake a3', 'Wed 20:30 wake a3', 'Thu 09:00 wake a2', 'Thu 18:00 wake a3', 'Thu 20:30 wake a3'])
  })

  it('a url picture in a playlist is downloaded anew each time it comes around, before the answer', async () => {
    const art = await playlist('Art', ['a1'], ['http://pictures.example/today.jpg'])
    await scheduler('wifi', [{ type: 'image', cron: '0 7 * * *', upload: 0 }, { type: 'playlist', cron: '0 9 * * *', playlist: art }], ['morning'])
    const panel = new EmulatedPanel()
    await panel.run(at('2026-10-31T10:00'))
    const titles = panel.seen.map((r) => r.split(' ').slice(0, 2).join(' ') + ' ' + (r.split(' ').at(-1) === 'a1' || r.split(' ').at(-1) === 'morning' ? r.split(' ').at(-1) : 'url'))
    // The start takes a1 (for yesterday's 09:00); then the url's picture and a1 by turns, every morning.
    expect(titles).toEqual(['Wed 06:00 a1', 'Wed 07:00 morning', 'Wed 09:00 url', 'Thu 07:00 morning', 'Thu 09:00 a1', 'Fri 07:00 morning', 'Fri 09:00 url', 'Sat 07:00 morning', 'Sat 09:00 a1'])
    // Each time around a new download, a new picture; no download on the other questions.
    const urlAnswers = panel.answers.filter((_, i) => titles[i]!.endsWith('url'))
    expect(new Set(urlAnswers.map((a) => a.file_id)).size).toBe(2)
    expect(downloaded).toHaveLength(2)
  })

  it('a screen turned in the menu gets its pictures in portrait, drawn anew', async () => {
    await theDay()
    const panel = new EmulatedPanel({ draw: true })
    await panel.run(at('2026-10-28T07:30'))
    expect(panel.portraitSeen).toBe(false)
    // Turned to portrait while asleep: the next wake says so, and gets the picture laid out for it.
    const landscape = panel.shown
    panel.orientation = 'PORTRAIT'
    clock.set(at('2026-10-28T07:30'))
    await panel.run(at('2026-10-28T09:30'), { first: 'resume' })
    expect(panel.shown).not.toBe(landscape)
    expect(panel.portraitSeen).toBe(true)
    expect(panel.seen.slice(-2)).toEqual(['Wed 07:30 resume morning', 'Wed 09:00 wake a2'])
  })
})

describe('an emulated panel across the clock changes (Europe/Warsaw)', { timeout: 120_000 }, () => {
  for (const [name, start] of [
    ['summer time begins (29 March)', '2026-03-27T06:00'],
    ['summer time ends (25 October)', '2026-10-23T06:00'],
  ] as const) {
    it(`keeps local times when ${name}`, async () => {
      clock.set(at(start))
      await theDay('deep')
      const panel = new EmulatedPanel()
      await panel.run(at(start) + 4 * 86_400_000, { early: 3 * 60_000 })
      const times = panel.seen.slice(1).map((r) => r.split(' ')[1])
      expect(new Set(times)).toEqual(new Set(['06:57', '08:57', '11:57', '14:57', '17:57', '20:27']))
      expect(panel.seen.slice(1).map((r) => r.split(' ')[2]).every((r) => r === 'wake')).toBe(true)
      // Every playlist occurrence took exactly one picture.
      const art = panel.seen.filter((r) => / (08:57|17:57) /.test(r)).map((r) => r.split(' ').at(-1))
      const expected = art.map((_, i) => ['a2', 'a3', 'a1'][i % 3])
      expect(art).toEqual(expected)
    })
  }
})
