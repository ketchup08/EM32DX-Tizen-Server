import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { vi } from 'vitest'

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

export type Answer = Record<string, any>

export type EpState = {
  sets: { ms: number; id: number }[]
  known: Map<number, number>
  nextId: number
  unknown: Set<number>
  refresh: { hour: number; minute: number } | null
  refreshSets: { hour: number; minute: number }[]
  sleeps: number
  standbySets: string[]
}

export function makeEp(): EpState {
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

export class FakeXHR {
  static queue: Answer[] = []
  /** When set, /panel/next is answered from here instead of the queue (a live server). */
  static nextHandler: ((url: string) => Answer | null) | null = null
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
      const answer = FakeXHR.nextHandler ? FakeXHR.nextHandler(this.url) : FakeXHR.queue.shift() ?? FakeXHR.fallback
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

export class FakeFileReader {
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  readAsDataURL() {
    this.result = "data:image/png;base64,fake"
    this.onload?.()
  }
}

export class FakeImage {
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

export function element(): any {
  const el: any = { textContent: "", style: {}, id: "", parentNode: null }
  el.parentNode = {
    replaceChild: (child: any) => {
      el.replacedWith = child
    },
  }
  return el
}

export class Panel {
  ep: EpState
  store: Map<string, string>
  answers: Answer[] = []
  wire: ((url: string) => Answer) | null = null
  now: number
  context: any
  window: any

  constructor(options: { screen?: { file_id: string; build: string; orientation: string } | null; now: number; timer?: { getCurrentTime: () => any }; wire?: (url: string) => Answer; ep?: EpState; store?: Map<string, string>; code?: string } ) {
    this.ep = options.ep ?? makeEp()
    this.store = options.store ?? new Map()
    this.wire = options.wire ?? null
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
    this.window.FRAME_CODE = options.code ?? "test-code"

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
    FakeXHR.nextHandler = this.wire
    FakeXHR.queue = [...this.answers]
    FakeXHR.fallback = this.answers.at(-1) ?? null
    FakeXHR.imageDownloads = []
    FakeXHR.order = []
    FakeXHR.reports = []
    vi.useFakeTimers()
    vi.setSystemTime(this.now)
    // The app's clock must be the fake timer's clock, not a Date captured
    // before the timers were installed (it would ignore later setSystemTime).
    ;(this.context as any).Date = Date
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

export const sleepAnswer = (over: Answer = {}): Answer => ({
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
