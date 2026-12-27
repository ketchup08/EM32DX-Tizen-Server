import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { delay, until } from '../../panel-app/src/run.js'

describe('the waits of a run', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('end when it is over', async () => {
    const wait = delay(1_000, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(wait).resolves.toBeUndefined()
  })

  it('end at once when the run is given up, and stop what they started', async () => {
    const run = new AbortController()
    const stop = vi.fn()
    const waits = [delay(1_000, run.signal), until(run.signal, () => stop)]
    const ended = Promise.allSettled(waits)
    run.abort()
    expect((await ended).map((w) => w.status)).toEqual(['rejected', 'rejected'])
    expect(stop).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('do not start for a run given up before', async () => {
    const run = new AbortController()
    run.abort()
    const begin = vi.fn()
    await expect(until(run.signal, begin)).rejects.toThrow('given up')
    expect(begin).not.toHaveBeenCalled()
  })

  it('stop nothing any more once they are over', async () => {
    const run = new AbortController()
    const stop = vi.fn()
    const done = until<number>(run.signal, (end) => {
      setTimeout(() => end(1), 10)
      return stop
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(await done).toBe(1)
    run.abort()
    expect(stop).not.toHaveBeenCalled()
  })
})
