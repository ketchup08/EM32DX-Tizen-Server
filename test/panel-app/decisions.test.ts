import { describe, expect, it } from 'vitest'
import { beforeSleep, offlineRetryMs, offlineSleepMs, settleMs } from '../../panel-app/src/decisions.js'
import { DISPLAY_MS, MIN_AHEAD_MS, OFFLINE_RETRIES, PLAN_FRESH_MS, SETTLE_MS, START_SETTLE_MS } from '../../panel-app/src/timings.js'

const MIN = 60_000
const now = 100 * 60 * MIN

describe('settleMs', () => {
  const long = { now, drawnAt: 0, displayStartedAt: 0, loadedAt: 0 }
  it.each([
    ['nothing happened lately', {}, 0],
    ['a screen change', { drawnAt: now }, SETTLE_MS],
    ['a picture’s refresh', { displayStartedAt: now - 1_000 }, DISPLAY_MS - 1_000],
    ['the start', { loadedAt: now }, START_SETTLE_MS],
    ['the last of them counts', { drawnAt: now, displayStartedAt: now, loadedAt: now }, Math.max(SETTLE_MS, DISPLAY_MS, START_SETTLE_MS)],
    ['just over', { displayStartedAt: now - DISPLAY_MS }, 0],
  ])('%s', (_, facts, ms) => expect(settleMs({ ...long, ...facts })).toBe(ms))
})

describe('beforeSleep', () => {
  const later = now + 60 * MIN
  it.each([
    ['a fresh plan: sleep', { answeredAt: now, wakeMs: later }, null],
    ['a plan just fresh enough: sleep', { answeredAt: now - PLAN_FRESH_MS, wakeMs: later }, null],
    ['an old plan', { answeredAt: now - PLAN_FRESH_MS - 1, wakeMs: later }, 'poll'],
    ['the next change is almost here', { answeredAt: now, wakeMs: now + MIN_AHEAD_MS - 1 }, 'late'],
    ['just far enough ahead: sleep', { answeredAt: now, wakeMs: now + MIN_AHEAD_MS }, null],
    ['no wake planned: sleep', { answeredAt: now }, null],
    ['without the server nothing gets old: sleep', { answeredAt: null, wakeMs: later }, null],
  ])('%s', (_, facts, reason) => expect(beforeSleep({ now, ...facts })).toBe(reason))
})

describe('without the server', () => {
  it('sleeps twice as long each time, 6 hours at most', () => {
    expect([1, 2, 3, 4, 5, 6, 50].map((n) => offlineSleepMs(n) / MIN)).toEqual([15, 30, 60, 120, 240, 360, 360])
  })

  it('on the charger waits a minute longer each time, up to a limit', () => {
    expect([1, 2, 1_000].map((n) => offlineRetryMs(n) / MIN)).toEqual([1, 2, OFFLINE_RETRIES])
  })
})
