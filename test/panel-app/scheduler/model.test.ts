import { describe, expect, it } from 'vitest'
import { SchedulerInputSchema } from '../../../src/lib/api-schemas.js'
import { CronError, nextRun, parseCron, prevRun } from '../../../src/lib/panel-app/scheduler/cron.js'
import {
  defaultScheduler,
  lastOccurrence,
  nextOccurrence,
  normalizeScheduler,
  nowEntry,
  sameScheduler,
  type Scheduler,
  type SchedulerEntry,
} from '../../../src/lib/panel-app/scheduler/model.js'
import { at } from '../../helpers/time.js'

/** An entry, filled in. */
const entry = (e: Partial<SchedulerEntry> & Pick<SchedulerEntry, 'type'>): SchedulerEntry => ({
  id: 0,
  cron: null,
  image: null,
  url: null,
  playlist: null,
  options: {},
  setAt: null,
  takenAt: null,
  ...e,
}) as SchedulerEntry
const WEEK = (from: number) => from + 7 * 86_400_000
const next = (cron: string, after: number) => nextRun(parseCron(cron), after, WEEK(after))

describe('cron', () => {
  it('runs the next matching minute, strictly after', () => {
    expect(next('0 7 * * *', at('2026-10-24T15:00'))).toEqual(at('2026-10-25T07:00'))
    expect(next('0 7 * * *', at('2026-10-24T06:00'))).toEqual(at('2026-10-24T07:00'))
    expect(next('0 7 * * *', at('2026-10-24T07:00'))).toEqual(at('2026-10-25T07:00'))
    expect(next('30 13 * * *', at('2026-10-24T13:29:59'))).toEqual(at('2026-10-24T13:30'))
  })

  it('takes lists, ranges and steps', () => {
    expect(next('*/15 * * * *', at('2026-10-24T10:07'))).toEqual(at('2026-10-24T10:15'))
    expect(next('0 8-18/4 * * *', at('2026-10-24T12:30'))).toEqual(at('2026-10-24T16:00'))
    expect(next('0 7,19 * * *', at('2026-10-24T08:00'))).toEqual(at('2026-10-24T19:00'))
  })

  it('reads days of the week (0 and 7 Sunday) and days of the month, either one when both are set', () => {
    // 2026-10-24 is a Saturday.
    expect(next('0 9 * * 1-5', at('2026-10-24T10:00'))).toEqual(at('2026-10-26T09:00'))
    expect(next('0 9 * * 7', at('2026-10-24T10:00'))).toEqual(at('2026-10-25T09:00'))
    expect(next('0 9 1 * *', at('2026-10-28T10:00'))).toEqual(at('2026-11-01T09:00'))
    expect(next('0 9 30 * 1', at('2026-10-24T10:00'))).toEqual(at('2026-10-26T09:00'))
  })

  it('goes by the local clock across a change of the clocks (2026-10-25 in Warsaw)', () => {
    expect(new Date(next('0 7 * * *', at('2026-10-24T08:00'))!).toISOString()).toBe('2026-10-25T06:00:00.000Z') // 07:00 CET
    expect(new Date(next('0 7 * * *', at('2026-10-23T08:00'))!).toISOString()).toBe('2026-10-24T05:00:00.000Z') // 07:00 CEST
  })

  it('is null when nothing comes before the end, and refuses nonsense', () => {
    expect(nextRun(parseCron('0 9 31 2 *'), at('2026-10-24T10:00'), WEEK(at('2026-10-24T10:00')))).toBeNull()
    for (const bad of ['0 7 * *', '60 7 * * *', '0 24 * * *', '0 7 * * 8', 'a b c d e', '0 7-5 * * *', '*/0 * * * *']) {
      expect(() => parseCron(bad), bad).toThrow(CronError)
    }
  })
})

describe('cron, backwards', () => {
  it('finds the last matching minute, at or before', () => {
    const since = (d: number) => d - 7 * 86_400_000
    const prev = (cron: string, atOrBefore: number) => prevRun(parseCron(cron), atOrBefore, since(atOrBefore))
    expect(prev('0 7 * * *', at('2026-10-24T15:00'))).toEqual(at('2026-10-24T07:00'))
    expect(prev('0 7 * * *', at('2026-10-24T07:00'))).toEqual(at('2026-10-24T07:00'))
    expect(prev('0 7 * * *', at('2026-10-24T06:59'))).toEqual(at('2026-10-23T07:00'))
    expect(prev('0 9 * * 1-5', at('2026-10-25T10:00'))).toEqual(at('2026-10-23T09:00')) // Sunday: back to Friday
    expect(prev('0 9 31 2 *', at('2026-10-25T10:00'))).toBeNull()
  })
})

describe('scheduler', () => {
  const scheduler: Scheduler = {
    standby: 'deep',
    entries: [
      entry({ id: 1, type: 'image', cron: '0 7,19 * * *', image: 'abc' }),
      entry({ id: 2, type: 'wake', cron: '0 */4 * * *' }),
    ],
  }
  const now = entry({ id: 3, type: 'now', image: 'def', setAt: '2026-10-28T10:00:00Z' })

  it('finds the first entry due, of any type or of one', () => {
    const after = at('2026-10-28T12:00')
    expect(nextOccurrence(scheduler, after, WEEK(after))).toEqual({ at: at('2026-10-28T16:00'), entry: scheduler.entries[1] })
    expect(nextOccurrence(scheduler, after, WEEK(after), ['image'])).toEqual({ at: at('2026-10-28T19:00'), entry: scheduler.entries[0] })
    expect(nextOccurrence({ standby: 'deep', entries: [] }, after, WEEK(after))).toBeNull()
    // A now entry has no time: it never comes.
    expect(nextOccurrence({ standby: 'deep', entries: [now] }, after, WEEK(after))).toBeNull()
    expect(lastOccurrence({ standby: 'deep', entries: [now] }, after, 0)).toBeNull()
    const since = after - 86_400_000
    expect(lastOccurrence(scheduler, after, since)).toEqual({ at: at('2026-10-28T12:00'), entry: scheduler.entries[1] })
    expect(lastOccurrence(scheduler, after, since, ['image'])).toEqual({ at: at('2026-10-28T07:00'), entry: scheduler.entries[0] })
  })

  it('starts in deep sleep, waking every morning', () => {
    expect(defaultScheduler()).toEqual({ standby: 'deep', entries: [entry({ type: 'wake', cron: '0 7 * * *' })] })
    expect(sameScheduler(defaultScheduler(), defaultScheduler())).toBe(true)
    expect(sameScheduler(defaultScheduler(), { ...defaultScheduler(), standby: 'wifi' })).toBe(false)
  })

  it('counts the same now entry as the same, whenever the panel took it', () => {
    const withNow = (e: SchedulerEntry): Scheduler => ({ ...scheduler, entries: [...scheduler.entries, e] })
    expect(sameScheduler(withNow(now), withNow({ ...now, takenAt: '2026-10-28T11:00:00Z' }))).toBe(true)
    expect(sameScheduler(withNow(now), withNow({ ...now, image: 'ghi' }))).toBe(false)
    expect(nowEntry(withNow(now))).toBe(now)
    expect(nowEntry(scheduler)).toBeNull()
  })

  it('compares the options key by key, whatever order they were written in', () => {
    const shownAs = (options: SchedulerEntry['options']): Scheduler => ({ ...scheduler, entries: [entry({ type: 'image', cron: '0 7 * * *', image: 'abc', options })] })
    const one = shownAs({ layout: { type: 'mat', mat: { colour: 'cream', margin: 30 } } })
    const other = shownAs({ layout: { mat: { margin: 30, colour: 'cream' }, type: 'mat' } })
    expect(sameScheduler(one, other)).toBe(true)
    expect(sameScheduler(one, shownAs({ layout: { type: 'mat', mat: { colour: 'cream', margin: 31 } } }))).toBe(false)
  })

  it('fills in what an older stored copy lacks', () => {
    const old = { standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', image: 'abc' }] } as unknown as Scheduler
    expect(normalizeScheduler(old)).toEqual({ standby: 'deep', entries: [entry({ type: 'image', cron: '0 7 * * *', image: 'abc' })] })
  })

  it('takes input with tidied cron expressions, and refuses impossible ones', () => {
    const input = SchedulerInputSchema.parse({ standby: 'wifi', entries: [{ type: 'wake', cron: ' 0  */2 * * * ' }] })
    expect(input.entries[0]!.cron).toBe('0 */2 * * *')
    expect(SchedulerInputSchema.safeParse({ standby: 'wifi', entries: [{ type: 'wake', cron: '0 25 * * *' }] }).success).toBe(false)
    expect(SchedulerInputSchema.safeParse({ standby: 'nap', entries: [] }).success).toBe(false)
    expect(SchedulerInputSchema.safeParse({ standby: 'deep', entries: [{ type: 'url', cron: '0 7 * * *' }] }).success).toBe(false)
  })

  it('refuses a picture entry without a picture', () => {
    const entry = (e: object) => SchedulerInputSchema.safeParse({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', ...e }] }).success
    expect(entry({})).toBe(false)
    expect(entry({ image: null, upload: null })).toBe(false)
    expect(entry({ image: 'abc' })).toBe(true)
    expect(entry({ upload: 0 })).toBe(true)
  })

  it('takes a now entry with a picture and without a time, at most one', () => {
    const parse = (...entries: object[]) => SchedulerInputSchema.safeParse({ standby: 'deep', entries }).success
    expect(parse({ type: 'now', image: 'abc' })).toBe(true)
    expect(parse({ type: 'now' })).toBe(false)
    expect(parse({ type: 'now', image: 'abc', cron: '0 7 * * *' })).toBe(false)
    expect(parse({ type: 'now', image: 'abc' }, { type: 'now', upload: 0 })).toBe(false)
    expect(parse({ type: 'wake' })).toBe(false) // an image or wake entry needs a time
  })

  it('takes a url entry with an http or https URL and a time, and no picture', () => {
    const parse = (e: object) => SchedulerInputSchema.safeParse({ standby: 'deep', entries: [{ type: 'url', ...e }] })
    expect(parse({ cron: '0 7 * * *', url: ' https://example.com/a.jpg ' }).data?.entries[0]!.url).toBe('https://example.com/a.jpg')
    expect(parse({ cron: '0 7 * * *', url: 'http://10.0.0.5/today' }).success).toBe(true)
    expect(parse({ cron: '0 7 * * *', url: 'ftp://example.com/a.jpg' }).success).toBe(false)
    expect(parse({ cron: '0 7 * * *', url: 'not a url' }).success).toBe(false)
    expect(parse({ url: 'https://example.com/a.jpg' }).success).toBe(false)
  })
})
