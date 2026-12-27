import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeXHR, Panel, sleepAnswer, type Answer } from './harness.js'

let panel: Panel

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-21T20:00:00Z").getTime())
})

afterEach(() => {
  vi.useRealTimers()
})

describe("panel-app alarm choreography", () => {
  it("arms a sleep plan before the draw, with a read-back per alarm and the next-day spare", () => {
    const now = Date.now()
    const wake = now + 3 * 3600000
    const backup = wake + 24 * 3600000
    panel = new Panel({ now, screen: { file_id: "old", build: "test-build", orientation: "LANDSCAPE" } })
    panel.answers = [sleepAnswer({ wake_ms: wake, wakes_ms: [] })]
    panel.run()

    // The pre-draw spare: the wake and the change after the next, set before
    // the picture was downloaded.
    const wakeSet = panel.ep.sets.find((s) => s.ms === wake)
    const backupSet = panel.ep.sets.find((s) => s.ms === backup)
    expect(wakeSet).toBeTruthy()
    expect(backupSet).toBeTruthy()
    expect(panel.ep.sets[0]!.ms).toBe(wake)
    expect(FakeXHR.order[0]).toBe("set:" + wake)
    // The download came after the first alarm was set.
    const downloadAt = FakeXHR.order.findIndex((o) => o.startsWith("download:"))
    expect(downloadAt).toBeGreaterThan(0)
    expect(FakeXHR.order[downloadAt]).toBe("download:http://panel.test/panel/images/new-picture.jpg")

    // The read-back is recorded per alarm in the app's tracking, and the
    // alarm report carries it.
    const recorded = panel.alarms()
    const wakeRecord = recorded.find((a) => a.ms === wake)
    expect(wakeRecord).toBeTruthy()
    expect(wakeRecord.set_ms).toBe(wake)
    expect(wakeRecord.id).toBe(wakeSet!.id)
    expect(wakeRecord.again).toBe(false)
    const backupRecord = recorded.find((a) => a.ms === backup)
    expect(backupRecord).toBeTruthy()
    expect(backupRecord.set_ms).toBe(backup)
  })

  it("sets an alarm once more when the panel does not know it, and records the second id", () => {
    const now = Date.now()
    const wake = now + 2 * 3600000
    panel = new Panel({ now, screen: null })
    // The first id the panel is given is one it does not remember (a lost
    // set); the second one it keeps.
    panel.ep.unknown = new Set([1])
    panel.answers = [sleepAnswer({ wake_ms: wake, wakes_ms: [] })]
    panel.run()

    const attempts = panel.ep.sets.filter((s) => s.ms === wake)
    expect(attempts).toHaveLength(2)
    const second = attempts[1]!
    expect(panel.ep.known.get(second.id)).toBe(wake)
    const record = panel.alarms().find((a) => a.ms === wake)
    expect(record).toBeTruthy()
    expect(record.id).toBe(second.id)
    expect(record.again).toBe(true)
    expect(record.set_ms).toBe(wake)
    // The read-back report says the second set held.
    expect(panel.reports().some((r) => r.event === "alarm" && r.readback?.some((x: any) => x.ms === wake && x.held && x.again))).toBe(true)
  })

  it("holds a stay up and parks the panel's refresh twelve hours out", () => {
    const now = Date.now()
    const park = now + 12 * 3600000
    panel = new Panel({ now, screen: { file_id: "same", build: "test-build", orientation: "LANDSCAPE" } })
    // The old refresh is 03:00; the park is 09:00 next day, a different minute.
    panel.ep.refresh = { hour: 3, minute: 0 }
    const hold: Answer = {
      action: "stay",
      file_id: "same",
      image: "http://panel.test/panel/images/same.jpg",
      title: "same",
      wait_s: 10,
      wake_ms: now + 1 * 3600000,
      wakes_ms: [now + 2 * 3600000],
      standby: "ON",
      code: "test-code",
      redraw: false,
      park_ms: park,
      refresh_ms: park,
    }
    panel.answers = [hold, hold, hold]
    panel.run()

    // The refresh was moved to the park, not left at 03:00.
    expect(panel.ep.refreshSets.at(-1)).toEqual({ hour: new Date(park).getHours(), minute: new Date(park).getMinutes() })
    // The plan's alarms were set, including the spare.
    expect(panel.ep.sets.some((s) => s.ms === hold.wake_ms)).toBe(true)
    expect(panel.ep.sets.some((s) => s.ms === hold.wakes_ms[0])).toBe(true)
    // It stayed up and polled: no sleep, and the next answer came after wait_s.
    expect(panel.ep.sleeps).toBe(0)
    vi.advanceTimersByTime(10_000)
    expect(panel.ep.sleeps).toBe(0)
    // Past the old refresh minute and an old alarm minute it still did not
    // sleep: the hold is the server's decision, and the app does not sleep
    // through a stay.
    vi.advanceTimersByTime(2 * 3600000)
    expect(panel.ep.sleeps).toBe(0)
    expect(panel.ep.refreshSets.at(-1)).toEqual({ hour: new Date(park).getHours(), minute: new Date(park).getMinutes() })
  })

  it("keeps the unplug-recovery spares on a stay and adds the next-day spare", () => {
    const now = Date.now()
    panel = new Panel({ now, screen: { file_id: "same", build: "test-build", orientation: "LANDSCAPE" } })
    const stay: Answer = {
      action: "stay",
      file_id: "same",
      image: "http://panel.test/panel/images/same.jpg",
      title: "same",
      wait_s: 10,
      wake_ms: now + 30 * 60000,
      wakes_ms: [now + 1 * 3600000, now + 1 * 3600000 + 30 * 60000],
      standby: "ON",
      code: "test-code",
      redraw: false,
      park_ms: null,
      refresh_ms: null,
    }
    panel.answers = [stay]
    panel.run()
    for (const ms of [stay.wake_ms, ...stay.wakes_ms]) {
      expect(panel.ep.sets.some((s) => s.ms === ms)).toBe(true)
    }
    // The spare for the change after the next, alongside the unplug spares.
    expect(panel.ep.sets.some((s) => s.ms === stay.wake_ms + 24 * 3600000)).toBe(true)
    expect(panel.ep.sleeps).toBe(0)
  })

  it("uses the server's backup_ms for the change after the next when it sends one", () => {
    const now = Date.now()
    const wake = now + 3 * 3600000
    const backup = wake + 2 * 3600000
    panel = new Panel({ now, screen: null })
    panel.answers = [sleepAnswer({ wake_ms: wake, wakes_ms: [], backup_ms: backup })]
    panel.run()
    expect(panel.ep.sets.some((s) => s.ms === backup)).toBe(true)
    // The server's exact change beats the app's next-day fallback.
    expect(panel.ep.sets.some((s) => s.ms === wake + 24 * 3600000)).toBe(false)
    const record = panel.alarms().find((a) => a.ms === backup)
    expect(record).toBeTruthy()
    expect(record.set_ms).toBe(backup)
  })

  it("reads an alarm back on the panel clock and records the page time", () => {
    const now = Date.now()
    const wake = now + 3 * 3600000
    // The panel's clock is five minutes ahead; it has no setter, so the app
    // shifts the alarm it sets and reads the ring time back in panel time.
    const shifted = new Date(now + 5 * 60000)
    panel = new Panel({
      now,
      screen: null,
      timer: {
        getCurrentTime: () => ({
          year: shifted.getFullYear(),
          month: shifted.getMonth() + 1,
          day: shifted.getDate(),
          hour: shifted.getHours(),
          minute: shifted.getMinutes(),
          second: shifted.getSeconds(),
        }),
      },
    })
    panel.answers = [sleepAnswer({ wake_ms: wake, wakes_ms: [] })]
    panel.run()
    // The panel was told the shifted time ...
    expect(panel.ep.sets.some((s) => s.ms === wake + 5 * 60000)).toBe(true)
    // ... and the tracking records the page time, not the panel's.
    const record = panel.alarms().find((a) => a.ms === wake)
    expect(record).toBeTruthy()
    expect(record.set_ms).toBe(wake)
  })
})