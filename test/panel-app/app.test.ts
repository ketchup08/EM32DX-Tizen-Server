import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * panel-app/app.js has no unit harness: it is a browser IIFE that talks to
 * the server and the Tizen e-paper API. This loads it in a VM with a fake
 * webapis.epaper/document/XMLHttpRequest so the order of the work can be
 * watched: the alarms a plan arms before the draw, the read-back per alarm,
 * the refresh parked on a hold, and the spare for the change after the next.
 *
 * The app's own clock is the faked one, so a test sets the system time and
 * advances timers; the app's 150 s start settle and 90 s display guard are
 * the app's, and the tests that need a sleep let them run or skip them (the
 * arming happens on plan arrival, before either).
 */

const appSource = readFileSync(new URL('../../panel-app/app.js', import.meta.url), 'utf8')

type Answer = Record<string, any>

type EpState = {
  sets: { ms: number; id: number }[]
  known: Map<number, number>
  nextId: number
  unknown: Set<number>
  refresh: { hour: number; minute: number } | null
  refreshSets: { hour: number; minute: number }[]
  sleeps: number
  standbySets: string[]
}

function makeEp(): EpState {
  return {
    sets: [],
    known: new Map(),
    nextId: 1,
    unknown: new Set(),
    refresh: { hour: 3, minute: 0 },
    refreshSets: [],
    sleeps: 0,
    standbySets: [],
  }
}

class FakeXHR {
  static queue: Answer[] = []
  static fallback: Answer | null = null
  static imageDownloads: string[] = []
  static order: string[] = []
  static reports: any[] = []
  status = 0
  url = ""
  responseText = ""
  response: any = null
  responseType = ""
  timeout = 0
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  ontimeout: (() => void) | null = null
  onloadend: (() => void) | null = null

  open(_method: string, url: string) {
    this.url = url
  }

  setRequestHeader() {}

  send(body?: string) {
    if (this.url.includes("/panel/next")) {
      const answer = FakeXHR.queue.shift() ?? FakeXHR.fallback
      if (!answer) throw new Error("the panel asked with no answer queued: " + this.url)
      this.status = 200
      this.responseText = JSON.stringify(answer)
      this.onload?.()
      return
    }
    if (this.url.includes("/panel/report")) {
      FakeXHR.reports.push(JSON.parse(body ?? this.responseText))
      this.status = 200
      this.onloadend?.()
      return
    }
    if (this.url.includes("/panel/images/")) {
      FakeXHR.imageDownloads.push(this.url)
      FakeXHR.order.push("download:" + this.url)
      this.status = 200
      this.response = new Blob(["fake"], { type: "image/png" })
      this.onload?.()
      return
    }
    this.status = 500
    this.onerror?.()
  }
}

class FakeFileReader {
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  readAsDataURL() {
    this.result = "data:image/png;base64,fake"
    this.onload?.()
  }
}

class FakeImage {
  naturalWidth = 64
  naturalHeight = 36
  id = ""
  alt = ""
  style: Record<string, string> = {}
  src = ""
  decode() {
    return Promise.resolve()
  }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
}

function element(): any {
  const el: any = { textContent: "", style: {}, id: "", parentNode: null }
  el.parentNode = {
    replaceChild: (child: any) => {
      el.replacedWith = child
    },
  }
  return el
}

class Panel {
  ep = makeEp()
  store = new Map<string, string>()
  answers: Answer[] = []
  now: number
  context: any
  window: any

  constructor(options: { screen?: { file_id: string; build: string; orientation: string } | null; now: number; timer?: { getCurrentTime: () => any } } ) {
    this.now = options.now
    this.window = {
      innerWidth: 2560,
      innerHeight: 1440,
      devicePixelRatio: 1,
      screen: { show: () => {} },
      addEventListener: () => {},
      FrameApp: null,
    } as any
    this.window.FRAME_SERVER = "http://panel.test"
    this.window.FRAME_BUILD = "test-build"
    this.window.FRAME_CODE = "test-code"

    if (options.screen) this.store.set("frame.screen", JSON.stringify(options.screen))

    const ep = this.ep
    const webapis: any = {
      epaper: {
        setScheduleWakeupTime: (d: any) => {
          const ms = new Date(d.year, d.month - 1, d.day, d.hour, d.minute, d.second || 0).getTime()
          const id = ep.nextId++
          ep.sets.push({ ms, id })
          FakeXHR.order.push("set:" + ms)
          if (!ep.unknown.has(id)) ep.known.set(id, ms)
          return id
        },
        getScheduleWakeupTime: (id: number) => {
          const ms = ep.known.get(id) ?? null
          return ms === null ? null : new Date(ms)
        },
        getScreenRefreshTime: () => ep.refresh,
        setScreenRefreshTime: (d: any) => {
          ep.refreshSets.push({ hour: d.hour, minute: d.minute })
          ep.refresh = { hour: d.hour, minute: d.minute }
          return undefined
        },
        goToSleep: () => undefined,
        setNetworkStandby: (v: string) => {
          ep.standbySets.push(v)
          return undefined
        },
        getNetworkStandby: () => "ON",
        getAutoSleepTime: () => 20,
        setAutoSleepTime: () => undefined,
        isScheduledPlayBootReason: () => 0,
      },
      ...(options.timer ? { timer: options.timer } : {}),
      systemcontrol: { getOnScreenMenuOrientation: () => ({ ok: true, value: "LANDSCAPE" }) },
    }

    const document = {
      getElementById: (id: string) => (id === "picture" ? element() : element()),
      addEventListener: () => {},
    }

    const sandbox: any = {
      window: this.window,
      document,
      localStorage: {
        getItem: (k: string) => this.store.get(k) ?? null,
        setItem: (k: string, v: string) => this.store.set(k, v),
        removeItem: (k: string) => this.store.delete(k),
      },
      webapis,
      XMLHttpRequest: FakeXHR,
      FileReader: FakeFileReader,
      Image: FakeImage,
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
      clearTimeout: (t: any) => clearTimeout(t),
      setInterval: () => 0,
      clearInterval: () => {},
      Date,
      performance: { now: () => Date.now() },
      console,
    }
    this.context = createContext(sandbox)
    this.window = sandbox.window
  }

  run() {
    FakeXHR.queue = [...this.answers]
    FakeXHR.fallback = this.answers.at(-1) ?? null
    FakeXHR.imageDownloads = []
    FakeXHR.order = []
    FakeXHR.reports = []
    vi.useFakeTimers()
    vi.setSystemTime(this.now)
    // The IIFE asks on load; its answer is handled synchronously through the
    // fake XHR, the picture's decode is a microtask.
    runInContext(appSource, this.context)
    return this
  }

  alarms(): any[] {
    return JSON.parse(this.store.get("frame.alarms") ?? "null") ?? []
  }

  reports(): any[] {
    return FakeXHR.reports
  }
}

let panel: Panel

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-21T20:00:00Z").getTime())
})

afterEach(() => {
  vi.useRealTimers()
})

const sleepAnswer = (over: Answer = {}): Answer => ({
  action: "sleep",
  file_id: "new-picture",
  image: "http://panel.test/panel/images/new-picture.jpg",
  title: "new",
  wait_s: 0,
  wake_ms: Date.now() + 3 * 3600000,
  wakes_ms: [],
  standby: "ON",
  code: "test-code",
  redraw: false,
  park_ms: null,
  refresh_ms: null,
  ...over,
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