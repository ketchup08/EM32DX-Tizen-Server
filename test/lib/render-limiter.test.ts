import { describe, expect, it } from 'vitest'
import { PreviewLimiter } from '../../src/lib/panel-app/pictures/render-limiter.js'

describe('PreviewLimiter', () => {
  it('runs at most `concurrency` at once, queues the rest, and refuses past the queue', async () => {
    const limiter = new PreviewLimiter({ concurrency: 2, queue: 2 })
    let active = 0
    let peak = 0
    const results: boolean[] = []

    const hold = async (id: number) => {
      const ok = await limiter.acquire()
      results[id] = ok
      if (!ok) return
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      active -= 1
      limiter.release()
    }

    await Promise.all([0, 1, 2, 3, 4].map(hold))

    expect(peak).toBe(2)
    expect(results.slice(0, 4)).toEqual([true, true, true, true])
    expect(results[4]).toBe(false)
    expect(limiter.active).toBe(0)
    expect(limiter.queued).toBe(0)
    expect(limiter.peak).toBe(2)
  })

  it('with no queue, refuses as soon as every slot is taken', async () => {
    const limiter = new PreviewLimiter({ concurrency: 1, queue: 0 })
    expect(await limiter.acquire()).toBe(true)
    expect(await limiter.acquire()).toBe(false)
    limiter.release()
    expect(await limiter.acquire()).toBe(true)
    limiter.release()
    expect(limiter.active).toBe(0)
  })

  it('hands the slot to the next waiter, keeping the count at the limit', async () => {
    const limiter = new PreviewLimiter({ concurrency: 1, queue: 1 })
    const order: string[] = []
    const first = limiter.acquire().then((ok) => {
      expect(ok).toBe(true)
      order.push('first')
    })
    const second = limiter.acquire().then((ok) => {
      expect(ok).toBe(true)
      order.push('second')
    })
    expect(await limiter.acquire()).toBe(false)
    limiter.release() // to the waiter, not free
    await first
    await second
    expect(order).toEqual(['first', 'second'])
    expect(limiter.active).toBe(1) // the second still holds it
    limiter.release()
    expect(limiter.active).toBe(0)
  })
})