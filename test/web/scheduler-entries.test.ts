import { describe, expect, it } from 'vitest'
import type { SchedulerEntry } from '../../web/src/api.js'
import { cronOf, daysText, draftProblem, entryInput, schedulerInput, simpleCron, toDraft, whenOf } from '../../web/src/scheduler-entries.js'

const entry = (e: Partial<SchedulerEntry>): SchedulerEntry =>
  ({ id: 1, type: 'image', cron: '0 7 * * *', image: null, url: null, playlist: null, setAt: null, takenAt: null, options: {}, ...e }) as SchedulerEntry

describe('when an entry comes', () => {
  it('a time on some days, back and forth', () => {
    expect(simpleCron('30 6 * * 1,2,3,4,5')).toEqual({ time: '06:30', days: [1, 2, 3, 4, 5] })
    expect(simpleCron('30 6 * * 1-5')).toEqual({ time: '06:30', days: [1, 2, 3, 4, 5] })
    expect(simpleCron('*/15 * * * *')).toBeNull()
    const draft = toDraft({ type: 'image', cron: '5 18 * * 6,0' })
    expect(draft).toMatchObject({ simple: true, time: '18:05', days: [6, 0] })
    expect(cronOf(draft)).toBe('5 18 * * 0,6')
    expect(cronOf({ ...draft, days: [0, 1, 2, 3, 4, 5, 6] })).toBe('5 18 * * *')
  })

  it('in words for the list', () => {
    expect(daysText([0, 1, 2, 3, 4, 5, 6])).toBe('every day')
    expect(daysText([1, 2, 3, 4, 5])).toBe('weekdays')
    expect(daysText([6, 0])).toBe('weekends')
    expect(daysText([3, 1])).toBe('Mo, We')
    expect(whenOf({ type: 'wake', cron: '0 6 * * *' })).toEqual({ time: '06:00', sub: 'every day' })
    expect(whenOf({ type: 'image', cron: '*/15 8-18 * * *' })).toEqual({ time: 'cron', sub: '*/15 8-18 * * *' })
    expect(whenOf({ type: 'now', cron: null }).time).toBe('Now')
  })
})

describe('a draft to save', () => {
  const stored = (id: string) => id === 'kept'

  it('says what is missing', () => {
    expect(draftProblem(toDraft({ type: 'image', cron: '0 7 * * *' }), stored)).toBe('Choose a picture.')
    expect(draftProblem(toDraft({ type: 'image', cron: '0 7 * * *', image: 'kept' }), stored)).toBeNull()
    expect(draftProblem(toDraft({ type: 'url', cron: '0 7 * * *' }), stored)).toMatch(/URL/)
    expect(draftProblem({ ...toDraft({ type: 'wake', cron: '0 7 * * *' }), days: [] }, stored)).toBe('Pick at least one day.')
  })

  it('sends a kept picture by its id, a new one as an upload, and only what its type has', () => {
    expect(entryInput(toDraft({ type: 'image', cron: '0 7 * * 1', image: 'kept', options: { lift: { roomLux: 9 } } }))).toEqual({
      entry: { type: 'image', cron: '0 7 * * 1', image: 'kept', options: { lift: { roomLux: 9 } } },
    })
    const file = new File([new Uint8Array(1)], 'a.png')
    const now = { ...toDraft({ type: 'now' }), picture: { image: null, file, options: {} } }
    expect(entryInput(now)).toEqual({ entry: { type: 'now', options: {} }, file })
    expect(entryInput(toDraft({ type: 'wake', cron: '0 6 * * *', image: 'kept' }))).toEqual({ entry: { type: 'wake', cron: '0 6 * * *' } })
    expect(entryInput({ ...toDraft({ type: 'url', cron: '0 6 * * *' }), url: ' https://x.org/a.jpg ' }).entry).toMatchObject({ url: 'https://x.org/a.jpg' })
  })

  it('the scheduler again with another sleep: every entry as it is', () => {
    const input = schedulerInput([entry({ image: 'kept' }), entry({ id: 2, type: 'now', cron: null, image: 'n' })], 'deep')
    expect(input).toEqual({
      standby: 'deep',
      entries: [
        { type: 'image', cron: '0 7 * * *', image: 'kept', url: null, playlist: null, options: {} },
        { type: 'now', image: 'n', options: {} },
      ],
    })
  })
})

describe('the order of the list', () => {
  it('the now entry first, then as they come from the moment on, those that never come last', async () => {
    const { inOrder } = await import('../../web/src/scheduler-entries.js')
    const at = new Date(2026, 11, 21, 0, 35).getTime() // a Monday, 00:35 local
    const list = [
      entry({ id: 1, cron: '2 0 * * *' }),
      entry({ id: 2, cron: '50 0 * * *' }),
      entry({ id: 3, cron: '0 7 * * 2' }),
      entry({ id: 4, type: 'now', cron: null }),
      entry({ id: 5, cron: '0 0 31 2 *' }),
      entry({ id: 6, cron: '20 1 * * *' }),
    ]
    expect(inOrder(list, at).map((e) => e.id)).toEqual([4, 2, 6, 1, 3, 5])
  })
})
