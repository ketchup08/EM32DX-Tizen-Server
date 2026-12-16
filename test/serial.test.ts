import { describe, expect, it } from 'vitest'
import { Serial } from '../src/lib/serial.js'

/** A promise to settle by hand. */
function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (err: Error) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

describe('Serial', () => {
  it('runs one at a time per key, in order, and keys side by side', async () => {
    const serial = new Serial<string>()
    const log: string[] = []
    const first = deferred()
    const a1 = serial.run('a', async () => (log.push('a1 start'), await first.promise, log.push('a1 end'), 1))
    const a2 = serial.run('a', async () => (log.push('a2'), 2))
    const b = serial.run('b', async () => (log.push('b'), 3))
    await settle()
    expect(log).toEqual(['a1 start', 'b'])
    expect(serial.busy('a')).toBe(true)
    first.resolve()
    expect(await Promise.all([a1, a2, b])).toEqual([1, 2, 3])
    expect(log).toEqual(['a1 start', 'b', 'a1 end', 'a2'])
  })

  it('goes on after a run that failed, which fails only its own caller', async () => {
    const serial = new Serial<string>()
    const failing = serial.run('a', () => Promise.reject(new Error('no answer')))
    const next = serial.run('a', async () => 'next')
    await expect(failing).rejects.toThrow('no answer')
    expect(await next).toBe('next')
  })

  it('forgets a key once its runs have ended', async () => {
    const serial = new Serial<string>()
    await serial.run('a', async () => {})
    await settle()
    expect(serial.busy('a')).toBe(false)
  })
})
