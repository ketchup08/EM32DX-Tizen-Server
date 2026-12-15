import { describe, expect, it } from 'vitest'
import { HELLO_REASONS, HelloSchema, isFreshWake } from '../../src/lib/panel-app/protocol/hello.js'

describe('the hello', () => {
  it('reads the query string, a missing reason as a start', () => {
    expect(HelloSchema.parse({ reason: 'wake', charging: '0', battery: '80', gap: '7200' })).toEqual({ reason: 'wake', charging: false, battery: 80, gap: 7200 })
    expect(HelloSchema.parse({})).toEqual({ reason: 'start' })
  })

  it('takes an unknown reason (a newer app) as a start, and keeps it for the log', () => {
    expect(HelloSchema.parse({ reason: 'dream' })).toEqual({ reason: 'start', unknownReason: 'dream' })
  })

  it('refuses what is not the app', () => {
    expect(HelloSchema.safeParse({ battery: 'full' }).success).toBe(false)
    expect(HelloSchema.safeParse({ reason: 'x'.repeat(21) }).success).toBe(false)
  })

  it('counts a start and an alarm wake as fresh', () => {
    expect(HELLO_REASONS.filter(isFreshWake)).toEqual(['start', 'wake'])
  })
})
