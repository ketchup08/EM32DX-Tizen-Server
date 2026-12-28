import { describe, expect, it } from 'vitest'
import { toWire } from '../../../src/lib/panel-app/protocol/answer.js'
import { HELLO_REASONS, HelloSchema, isFreshWake } from '../../../src/lib/panel-app/protocol/hello.js'
import { parseReport, toReport } from '../../../src/lib/panel-app/protocol/report.js'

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

describe('a report', () => {
  it('reads the events the server acts on, the body without the event as logged', () => {
    const sleep = parseReport(JSON.stringify({ event: 'sleep', build: '1.0.3', launch: { ok: true, set: ['07:04'] }, refreshFor: 1_765_000_000_000 }))
    expect(sleep).toEqual({
      event: 'sleep',
      data: { build: '1.0.3', launch: { ok: true, set: ['07:04'] }, refreshFor: 1_765_000_000_000 },
      known: { event: 'sleep', launch: { ok: true, set: ['07:04'] }, refreshFor: 1_765_000_000_000 },
      problem: null,
    })
    expect(toReport({ event: 'clock', ok: true, value: null, before_s: 400, after_s: 0 }).known).toEqual({ event: 'clock', ok: true, before_s: 400, after_s: 0 })
  })

  it('never refuses a sleep: what it does not understand there is left out', () => {
    expect(toReport({ event: 'sleep', launch: 'no alarm API', refreshFor: 'soon' })).toMatchObject({ known: { event: 'sleep' }, problem: null })
  })

  it('reads how far a picture is; a total or a title it cannot read is left out', () => {
    expect(toReport({ event: 'progress', file_id: 'a', loaded: 5, total: 10 }).known).toEqual({ event: 'progress', file_id: 'a', loaded: 5, total: 10 })
    for (const total of [undefined, 0, 'big']) expect(toReport({ event: 'progress', file_id: 'a', loaded: 5, total }).known).toMatchObject({ total: null })
    expect(toReport({ event: 'shown', file_id: 'a', title: 'Sunset' }).known).toEqual({ event: 'shown', file_id: 'a', title: 'Sunset' })
    expect(toReport({ event: 'displayed', file_id: 'a', title: 7 })).toMatchObject({ known: { event: 'displayed', file_id: 'a' }, problem: null })
  })

  it('logs other events only, and a known one in a shape not understood with the reason', () => {
    expect(toReport({ event: 'wifi', ssid: 'x' })).toEqual({ event: 'wifi', data: { ssid: 'x' }, known: null, problem: null })
    expect(toReport({ event: 'shown', file_id: '' })).toMatchObject({ known: null, problem: expect.stringContaining('file_id') })
    expect(toReport({ event: 'clock', before_s: '400' })).toMatchObject({ known: null, problem: expect.stringContaining('before_s') })
  })

  it('logs a body that is not a JSON object as it came', () => {
    expect(parseReport('not json')).toEqual({ event: '', data: { body: 'not json' }, known: null, problem: null })
    expect(parseReport('[1]')).toEqual({ event: '', data: { body: [1] }, known: null, problem: null })
  })
})

describe('the answer', () => {
  const picture = { fileId: 'abc-fill-2560x1440', title: 'morning', url: 'https://server/p/1/panel/images/abc-fill-2560x1440.jpg', redraw: false }
  const wire = { code: 'c0de', pollS: 10 }
  const base = { file_id: picture.fileId, image: picture.url, title: 'morning', code: 'c0de', redraw: false, standby: 'ON', wakes_ms: [], park_ms: null, refresh_ms: null }

  it('sleeps: the wake by the server clock, the alarm by the panel clock, the standby', () => {
    const wakeAt = Date.parse('2026-12-16T06:00:00Z')
    expect(toWire({ action: 'sleep', wakeAt, alarm: wakeAt - 30_000, standby: false }, picture, wire)).toEqual({
      ...base,
      action: 'sleep',
      wait_s: 0,
      wake_at: '2026-12-16T06:00:00Z',
      wake_ms: wakeAt - 30_000,
      standby: 'OFF',
      refresh_ms: wakeAt - 30_000, // the refresh rides on the alarm
    })
  })

  it('stays with the alarms for a sleep of its own, waits, reboots', () => {
    expect(toWire({ action: 'stay', alarms: [1, 2, 3] }, picture, wire)).toEqual({ ...base, action: 'stay', wait_s: 10, wake_ms: 1, wakes_ms: [2, 3] })
    expect(toWire({ action: 'stay', alarms: [] }, picture, wire)).toEqual({ ...base, action: 'stay', wait_s: 10 })
    expect(toWire({ action: 'wait', waitS: 15, why: 'download' }, { ...picture, redraw: true }, wire)).toEqual({ ...base, action: 'wait', wait_s: 15, redraw: true })
    expect(toWire({ action: 'reboot', version: '1.0.4', tries: 1 }, picture, wire)).toEqual({ ...base, action: 'reboot', wait_s: 10 })
  })
})
