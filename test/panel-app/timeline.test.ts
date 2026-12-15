import { describe, expect, it } from 'vitest'
import { DEFAULT_PRESENTATION } from '../../src/lib/panel-app/presentation.js'
import { MAX_AHEAD_MS, type Scheduler, type SchedulerEntry, type Standby } from '../../src/lib/panel-app/scheduler.js'
import { type Downloads, dueDownloads, evaluate, type Current, type TimelineInput } from '../../src/lib/panel-app/timeline.js'
import { TIMINGS } from '../../src/lib/panel-app/timings.js'
import { toIso } from '../../src/lib/time.js'
import { at } from '../helpers/time.js'

/*
 * The scheduler evaluated with plain objects: no database, no render names.
 * Early window: 3 min, 15 in deep sleep (TIMINGS.sleep).
 */

const entry = (e: Partial<SchedulerEntry> & Pick<SchedulerEntry, 'type'>): SchedulerEntry =>
  ({ id: 0, cron: null, image: null, url: null, ...DEFAULT_PRESENTATION, setAt: null, takenAt: null, ...e }) as SchedulerEntry

const morning = entry({ id: 1, type: 'image', cron: '0 7 * * *', image: 'morning' })
const evening = entry({ id: 2, type: 'image', cron: '0 19 * * *', image: 'evening' })
const checks = entry({ id: 3, type: 'wake', cron: '0 */4 * * *' })
const scheduler = (standby: Standby, ...entries: SchedulerEntry[]): Scheduler => ({ standby, entries })

/** A name as the screen knows it: the file id here. */
const name = (p: Current) => (p.from === 'default' ? 'default' : p.fileId)
const shows = (input: Partial<TimelineInput> & Pick<TimelineInput, 'scheduler' | 'now'>) =>
  evaluate({ fresh: false, shown: null, nameOf: name, hasPicture: () => true, downloads: new Map(), sleep: TIMINGS.sleep, ...input })

describe('the timeline', () => {
  it('shows the latest picture entry that came, else the default picture', () => {
    const s = scheduler('wifi', morning, evening, checks)
    expect(shows({ scheduler: s, now: at('2026-10-28T12:00') }).current).toEqual({ from: 'entry', entry: morning, fileId: 'morning', at: at('2026-10-28T07:00') })
    expect(shows({ scheduler: s, now: at('2026-10-28T20:00') }).current).toMatchObject({ fileId: 'evening' })
    expect(shows({ scheduler: scheduler('wifi', checks), now: at('2026-10-28T12:00') }).current).toEqual({ from: 'default' })
    // Its picture gone: the default, not an older entry.
    expect(shows({ scheduler: s, now: at('2026-10-28T20:00'), hasPicture: (id) => id !== 'evening' }).current).toEqual({ from: 'default' })
  })

  it('counts a url entry by its last download, and not before the first', () => {
    const url = entry({ id: 4, type: 'url', cron: '0 12 * * *', url: 'https://pictures.example/a.jpg' })
    const s = scheduler('wifi', morning, url)
    const now = at('2026-10-28T13:00')
    expect(shows({ scheduler: s, now }).current).toMatchObject({ fileId: 'morning' })
    const downloads: Downloads = new Map([[url.url!, { fileId: 'fetched', forAt: at('2026-10-28T12:00') }]])
    expect(shows({ scheduler: s, now, downloads }).current).toMatchObject({ from: 'entry', fileId: 'fetched', entry: { id: 4, image: 'fetched' } })
  })

  describe('the early window', () => {
    const s = scheduler('wifi', morning, evening, checks)
    const before = at('2026-10-28T18:58') // evening within 3 min

    it('counts an entry within it as come for a panel just woken, and its next wake skips it', () => {
      const woken = shows({ scheduler: s, now: before, fresh: true })
      expect(woken.current).toMatchObject({ fileId: 'evening' })
      expect(woken.nextWake).toBe(at('2026-10-28T20:00')) // the next check, not 19:00 again
    })

    it('does not for any other question: the panel waits or wakes for it', () => {
      const asked = shows({ scheduler: s, now: before })
      expect(asked.current).toMatchObject({ fileId: 'morning' })
      expect(asked.nextWake).toBe(at('2026-10-28T19:00'))
    })

    it('keeps an early picture already on the screen (sticky)', () => {
      const again = shows({ scheduler: s, now: before, shown: 'evening' })
      expect(again.current).toMatchObject({ fileId: 'evening' })
      expect(again.nextWake).toBe(at('2026-10-28T20:00'))
    })

    it('skips the entry within it when it shows the same picture anyway', () => {
      const same = entry({ id: 5, type: 'image', cron: '0 19 * * *', image: 'morning' })
      expect(shows({ scheduler: scheduler('wifi', morning, same, checks), now: before }).nextWake).toBe(at('2026-10-28T20:00'))
    })

    it('is longer in deep sleep, where the clock gains most', () => {
      const deep = scheduler('deep', morning, evening)
      expect(shows({ scheduler: deep, now: at('2026-10-28T18:50'), fresh: true }).current).toMatchObject({ fileId: 'evening' })
      expect(shows({ scheduler: scheduler('wifi', morning, evening), now: at('2026-10-28T18:50'), fresh: true }).current).toMatchObject({ fileId: 'morning' })
      expect(shows({ scheduler: deep, now: at('2026-10-28T18:50') }).earlyMs).toBe(TIMINGS.sleep.earlyDeepMs)
    })
  })

  describe('the now entry', () => {
    const taken = (local: string) => entry({ id: 9, type: 'now', image: 'now', setAt: toIso(at('2026-10-28T09:00')), takenAt: toIso(at(local)) })

    it('shows until a picture entry comes after it was taken', () => {
      const s = scheduler('wifi', morning, evening, taken('2026-10-28T10:00'))
      const noon = shows({ scheduler: s, now: at('2026-10-28T12:00') })
      expect(noon).toMatchObject({ current: { from: 'now', fileId: 'now' }, nowExpired: false })
      const night = shows({ scheduler: s, now: at('2026-10-28T19:30') })
      expect(night).toMatchObject({ current: { fileId: 'evening' }, nowExpired: true })
    })

    it("does not end with an entry within the early window of the wake that took it: that wake's", () => {
      const s = scheduler('wifi', morning, evening, taken('2026-10-28T18:58'))
      expect(shows({ scheduler: s, now: at('2026-10-28T19:30') })).toMatchObject({ current: { from: 'now' }, nowExpired: false })
    })

    it('ends for a panel woken within the early window of the next entry', () => {
      const s = scheduler('wifi', morning, evening, taken('2026-10-28T10:00'))
      expect(shows({ scheduler: s, now: at('2026-10-28T18:58'), fresh: true })).toMatchObject({ current: { fileId: 'evening' }, nowExpired: true })
      // The sticky rule keeps the picture, but ends nothing.
      expect(shows({ scheduler: s, now: at('2026-10-28T18:58'), shown: 'evening' })).toMatchObject({ current: { fileId: 'evening' }, nowExpired: false })
    })

    it('without its picture shows the entries', () => {
      const s = scheduler('wifi', morning, taken('2026-10-28T10:00'))
      expect(shows({ scheduler: s, now: at('2026-10-28T12:00'), hasPicture: (id) => id !== 'now' }).current).toMatchObject({ fileId: 'morning' })
    })
  })

  it('wakes for any entry, at most MAX_AHEAD_MS ahead; the next picture is of image and url entries only', () => {
    const s = scheduler('wifi', morning, evening, checks)
    expect(shows({ scheduler: s, now: at('2026-10-28T12:00') })).toMatchObject({ nextWake: at('2026-10-28T16:00'), nextPictureAt: at('2026-10-28T19:00') })
    const now = at('2026-10-28T12:00')
    expect(shows({ scheduler: scheduler('wifi'), now })).toMatchObject({ nextWake: now + MAX_AHEAD_MS, nextPictureAt: null })
  })
})

describe('due downloads', () => {
  const url = 'https://pictures.example/a.jpg'
  const daily = entry({ id: 4, type: 'url', cron: '0 12 * * *', url })
  const s = scheduler('wifi', morning, daily)
  const due = (now: number, downloads: Downloads = new Map(), fresh = false) => dueDownloads(s, downloads, now, fresh, TIMINGS.sleep)

  it('downloads a url never downloaded, for the last time it came', () => {
    expect(due(at('2026-10-28T13:00'))).toEqual([{ url, forAt: at('2026-10-28T12:00') }])
    expect(due(at('2026-10-28T11:00'))).toEqual([{ url, forAt: at('2026-10-27T12:00') }])
  })

  it('downloads it anew when its entry comes, once for that time', () => {
    const yesterday: Downloads = new Map([[url, { fileId: 'old', forAt: at('2026-10-27T12:00') }]])
    expect(due(at('2026-10-28T12:01'), yesterday)).toEqual([{ url, forAt: at('2026-10-28T12:00') }])
    expect(due(at('2026-10-28T11:00'), yesterday)).toEqual([])
    const today: Downloads = new Map([[url, { fileId: 'new', forAt: at('2026-10-28T12:00') }]])
    expect(due(at('2026-10-28T12:01'), today)).toEqual([])
    // Not when a later image entry came after it.
    expect(due(at('2026-10-29T07:30'), yesterday)).toEqual([])
  })

  it('counts the early window for a panel just woken', () => {
    const yesterday: Downloads = new Map([[url, { fileId: 'old', forAt: at('2026-10-27T12:00') }]])
    expect(due(at('2026-10-28T11:58'), yesterday)).toEqual([])
    expect(due(at('2026-10-28T11:58'), yesterday, true)).toEqual([{ url, forAt: at('2026-10-28T12:00') }])
  })
})
