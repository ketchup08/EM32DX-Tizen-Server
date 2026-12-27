import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT_MS, MIN_AHEAD_MS } from '../../../src/lib/panel-app/protocol/limits.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'

it('the server never sends the panel to sleep for less than the app accepts', () => {
  expect(TIMINGS.sleep.minMs).toBeGreaterThan(MIN_AHEAD_MS)
})

it('the server answers before the app gives up, also when it waits for a picture', () => {
  expect(TIMINGS.fetch.waitMs).toBeLessThan(ANSWER_TIMEOUT_MS)
})
