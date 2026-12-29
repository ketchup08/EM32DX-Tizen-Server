import { type Context as VmContext, createContext, runInContext } from 'node:vm'
import appJs from '../../panel-app/app.ts?script'
import type { Decision } from '../../src/lib/panel-app/conversation/decide.js'
import { toWire, type NextAnswer } from '../../src/lib/panel-app/protocol/answer.js'
import { type Hello, HelloSchema } from '../../src/lib/panel-app/protocol/hello.js'
import { parseReport, type Report } from '../../src/lib/panel-app/protocol/report.js'
import { FakeClock } from './fake-clock.js'

/*
 * The built app.js running on a simulated panel: a page (only what the app
 * uses of one), Samsung's and Tizen's APIs with the state behind them, and a
 * server that answers as the test says. Time is a FakeClock's, so hours pass
 * at once.
 *
 * It behaves as we believe the panel does (the comments in app.ts): it guards
 * against regressions, and does not replace a trial on a real one.
 */

const SERVER = 'http://server/p/1'
/** Noon in the tests' time zone (vitest.config.ts). */
const NOON = new Date(2026, 11, 27, 12).getTime()
/** What the panel takes as its auto sleep time: "2MIN" and "3MIN" were refused. */
const AUTO_SLEEP_TIMES = ['OFF', '5MIN', '10MIN', '20MIN', '30MIN', '60MIN']
/** The reports in `events`; the others are for the log, and only in `reports`. */
const TOLD = ['shown', 'displayed', 'sleep', 'reboot', 'error', 'key', 'clock']

/** What the server decides for a question, and the picture that goes with it. */
export type Answer = Decision & { picture: string; redraw?: boolean }

export interface PanelPageOptions {
  answer?: (hello: Hello) => Answer
  charger?: boolean
  /** What the panel reads as its battery level (80). */
  battery?: unknown
  /** False: a page without webapis and tizen. */
  apis?: boolean
  /** How long a picture takes to download. */
  downloadMs?: number
  /** The panel's clock, shared with the server in choreography.test.ts: it moves as the test says. */
  clock?: FakeClock
  /** The panel itself, to share between loads of the page (the app dies, the panel does not). */
  device?: Device
  /** The app's storage, to share or replace between loads of the page. */
  storage?: Map<string, string>
  /** The code the page runs, when it is the server's (the wire's answers say it). */
  pageCode?: string
  /** Answers /panel/next straight from the server's own conversation (choreography.test.ts), instead of `answer`. */
  wire?: (hello: Hello) => NextAnswer
}

/** A time as webapis.timer and webapis.epaper take it. */
interface PanelTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const toMs = (t: PanelTime) => new Date(t.year, t.month - 1, t.day, t.hour, t.minute, t.second).getTime()
const toPanelTime = (ms: number): PanelTime => {
  const d = new Date(ms)
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() }
}

/** The panel itself: what stays when the page is loaded again. */
class Device {
  battery: unknown = 80
  charger = false
  orientation = 'LANDSCAPE'
  firmware = '1130.7'
  standby = 'ON'
  /** Minutes, 0 for off. */
  autoSleep = 20
  /** When its countdown was started again (ms). */
  autoSleepResets: number[] = []
  screenRefresh = { hour: 3, minute: 0 }
  /** The alarms set and still to come (ms, by the panel's clock). A wake drops them. */
  alarms: number[] = []
  /** The alarms by the id their set gave (ms, by the panel's clock): what a read-back finds. A wake drops them. */
  alarmById = new Map<number, number>()
  /** The ids the panel does not remember, however often they are set (a lost set): the read-back says null. */
  unknownAlarms = new Set<number>()
  /** How many were ever set. */
  alarmsSet = 0
  /** Tizen's alarms, which start the app (ms). */
  launchAlarms: number[] = []
  /** How far the panel's own clock is off (ms). */
  clockOff = 0
  /** The last boot or wake was by an alarm. */
  byAlarm = false
  /** goToSleep() is taken, but the panel stays up. */
  staysUp = false
  /** How long the page runs on after goToSleep() (up to ~130 s on a real one). */
  goingDownMs = 60_000
  /** The API calls that throw, by name. */
  readonly broken = new Set<string>()
}

/** One load of the page; it stops for good when the next one is loaded. */
interface Page {
  alive: boolean
  context: VmContext
  keyListeners: ((e: object) => void)[]
  /** What the app sets FrameApp on (app.ts): its ask, for a question outside the cycle's rhythm. */
  window?: { FrameApp?: { ask: (reason: Hello['reason']) => void } }
}

export class PanelPage {
  readonly clock: FakeClock
  readonly device: Device
  readonly storage: Map<string, string>
  /** What happened, in order: questions, downloads, calls that matter, and the reports in TOLD. */
  readonly events: string[] = []
  /** Every question that was sent, as the server reads it. */
  readonly hellos: Hello[] = []
  /** Every report the server got. */
  readonly reports: Report[] = []

  /** `unreachable`: requests fail at once; `silent`: they time out. */
  server: 'up' | 'unreachable' | 'silent' = 'up'
  answer: PanelPageOptions['answer']
  /** Answers /panel/next from the server's own conversation, instead of `answer`. */
  wire: PanelPageOptions['wire']
  downloadMs: number
  /** The code the server says it has, and the one a load of the page gets. */
  serverCode = 'code-1'
  pageCode = 'code-1'
  build = '2.0.0'
  /** The picture on the page, null before the first. */
  picture: string | null = null
  asleep = false
  /** The listeners the app has on its runs' signals: a run goes on for days. */
  abortListeners = 0
  /** Putting a picture on the page throws. */
  pageBroken = false
  /** Reading the size of the page throws, so that no question can be built. */
  sizeBroken = false
  /** Requests are sent and never end, not even with a timeout. */
  requestsHang = false
  /** How long a report takes. */
  reportMs = 100

  private page!: Page
  /** What came due while the panel slept: it runs at the wake. */
  private held: (() => void)[] = []

  constructor(private readonly options: PanelPageOptions) {
    this.clock = options.clock ?? new FakeClock(NOON)
    this.device = options.device ?? new Device()
    this.storage = options.storage ?? new Map()
    this.answer = options.answer
    this.wire = options.wire
    this.downloadMs = options.downloadMs ?? 5_000
    if (options.pageCode) this.pageCode = options.pageCode
    this.device.charger = options.charger ?? false
    if (options.battery !== undefined) this.device.battery = options.battery
    this.load()
  }

  /** The events since the last call. */
  take(): string[] {
    return this.events.splice(0)
  }

  /** Reports of one kind, without `build`, `code` and `at`. */
  reported(event: string): Record<string, unknown>[] {
    return this.reports.filter((r) => r.event === event).map(({ data: { build: _b, code: _c, at: _a, ...data } }) => data)
  }

  advance(ms: number): Promise<void> {
    return this.clock.advance(ms)
  }

  /** Lets time pass until the panel sleeps. */
  async untilAsleep(withinMs = 10 * 60_000): Promise<void> {
    for (let ms = 0; !this.asleep && ms < withinMs; ms += 1_000) await this.advance(1_000)
    if (!this.asleep) throw new Error(`the panel did not go to sleep: ${this.events.join(', ')}`)
  }

  /** Back from a sleep with the Wi-Fi on: the page goes on where it stood. */
  async wake(by: 'alarm' | 'button'): Promise<void> {
    if (!this.asleep) throw new Error('the panel is not asleep')
    this.up(by === 'alarm')
    for (const run of this.held.splice(0)) {
      run()
      await this.advance(0)
    }
    await this.advance(0)
  }

  /** Up from a sleep with the Wi-Fi off, or a reboot: the page starts afresh. */
  async boot(by: 'alarm' | 'button' = 'button'): Promise<void> {
    this.up(by === 'alarm')
    this.load()
    await this.advance(0)
  }

  /** The "next" button on the frame. */
  async press(): Promise<void> {
    for (const listener of this.page.keyListeners) listener({ type: 'keydown', key: 'ArrowRight', keyCode: 39 })
    await this.advance(0)
  }

  /** app.js once more in the same page, as when the package's copy comes after the server's. */
  runAgain(): void {
    runInContext(appJs, this.page.context)
  }

  /** The app's own ask (window.FrameApp.ask): a question outside the cycle's rhythm. */
  ask(reason: Hello['reason']): void {
    const frame = this.page.window?.FrameApp
    if (!frame) throw new Error('the page has no FrameApp')
    frame.ask(reason)
  }

  /** The app is gone (a crash, the panel dropped it): its timers never run again. */
  close(): void {
    this.page.alive = false
  }

  private up(byAlarm: boolean): void {
    this.asleep = false
    this.device.byAlarm = byAlarm
    this.device.alarms = []
    this.device.alarmById = new Map()
  }

  /** Runs `fn` in `ms`, for `page`: not once it is gone, and at the wake when the panel sleeps by then. */
  private later(page: Page, fn: () => void, ms: number): () => void {
    let cancelled = false
    const run = () => {
      if (!cancelled && page.alive) fn()
    }
    const cancel = this.clock.setTimeout(() => (this.asleep ? this.held.push(run) : run()), ms)
    return () => {
      cancelled = true
      cancel()
    }
  }

  private every(page: Page, fn: () => void, ms: number): () => void {
    let held = false
    return this.clock.setInterval(() => {
      if (!page.alive || held) return
      if (!this.asleep) return fn()
      held = true
      this.held.push(() => {
        held = false
        if (page.alive) fn()
      })
    }, ms)
  }

  private load(): void {
    if (this.page) this.page.alive = false
    this.held = []
    const { clock, device, storage, events } = this
    const keyListeners: Page['keyListeners'] = []
    const page: Page = { alive: true, keyListeners, context: {} }
    this.page = page

    const turned = device.orientation.startsWith('PORTRAIT')
    const [innerWidth, innerHeight] = turned ? [1440, 2560] : [2560, 1440]

    // The page has a picture and a note; a new picture takes the place of the old one.
    const parentNode = {
      replaceChild: (img: { src: string }) => {
        if (this.pageBroken) throw new Error('the page is broken')
        this.events.push(`draw ${img.src.replace('data:', '')}`)
        this.picture = img.src.replace('data:', '')
        elements.picture = Object.assign(img, { parentNode })
      },
    }
    const elements: Record<string, object> = { picture: { parentNode }, note: { textContent: '' } }

    const broken = () => this.sizeBroken
    const window = {
      FRAME_SERVER: SERVER,
      FRAME_BUILD: this.build,
      FRAME_CODE: this.pageCode,
      get innerWidth() {
        if (broken()) throw new Error('no size')
        return innerWidth
      },
      innerHeight,
      devicePixelRatio: 1,
      addEventListener: () => {},
    }
    page.context = createContext({
      window,
      document: {
        visibilityState: 'visible',
        getElementById: (id: string) => elements[id] ?? null,
        addEventListener: (type: string, listener: (e: object) => void) => {
          if (type === 'keydown') keyListeners.push(listener)
        },
      },
      location: {
        reload: () => {
          events.push('reload')
          page.alive = false
          clock.setTimeout(() => this.load(), 1_000)
        },
      },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
      performance: { now: () => 0 },
      AbortController: this.abortController(),
      Date: class extends Date {
        constructor(...args: unknown[]) {
          super(...((args.length ? args : [clock.now()]) as [number]))
        }
        static override now() {
          return clock.now()
        }
      },
      setTimeout: (fn: () => void, ms: number) => this.later(page, fn, ms),
      setInterval: (fn: () => void, ms: number) => this.every(page, fn, ms),
      clearTimeout: (cancel?: () => void) => cancel?.(),
      XMLHttpRequest: this.requests(page),
      FileReader: this.fileReader(page),
      Image: class {
        style = {}
        naturalWidth = innerWidth
        naturalHeight = innerHeight
        decode = () => Promise.resolve()
      },
      ...(this.options.apis === false ? {} : { webapis: this.webapis(page), tizen: this.tizen() }),
    })
    page.window = window as unknown as Page['window']
    runInContext(appJs, page.context)
  }

  /** An AbortController that counts the listeners left on its signal. */
  private abortController() {
    const panel = this
    return class extends AbortController {
      constructor() {
        super()
        const { signal } = this
        const add = signal.addEventListener.bind(signal) as (...args: unknown[]) => void
        const remove = signal.removeEventListener.bind(signal) as (...args: unknown[]) => void
        signal.addEventListener = (...args: unknown[]) => {
          panel.abortListeners++
          add(...args)
        }
        signal.removeEventListener = (...args: unknown[]) => {
          panel.abortListeners--
          remove(...args)
        }
      }
    }
  }

  private fileReader(page: Page) {
    const later = (fn: () => void) => this.later(page, fn, 1)
    return class {
      result = ''
      onload?: () => void
      readAsDataURL(blob: { file: string }) {
        later(() => {
          this.result = `data:${blob.file}`
          this.onload?.()
        })
      }
    }
  }

  private requests(page: Page) {
    const panel = this
    return class {
      timeout = 0
      status = 200
      responseText = ''
      response: unknown
      onload?: () => void
      onerror?: () => void
      ontimeout?: () => void
      onloadend?: () => void
      onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void
      private url!: URL
      private ends: (() => void)[] = []

      open(_method: string, url: string) {
        this.url = new URL(url, `${SERVER}/`)
      }

      setRequestHeader() {}

      abort() {
        for (const cancel of this.ends) cancel()
      }

      send(body?: string) {
        const end = (how: 'onload' | 'onerror' | 'ontimeout', ms: number) => {
          if (panel.requestsHang) return
          const cancel = panel.later(
            page,
            () => {
              this[how]?.()
              this.onloadend?.()
            },
            ms,
          )
          this.ends.push(cancel)
        }
        const path = this.url.pathname
        const asks = path.endsWith('/panel/next')
        if (asks) {
          const hello = HelloSchema.parse(Object.fromEntries(this.url.searchParams))
          panel.hellos.push(hello)
          panel.events.push(`ask ${hello.unknownReason ?? hello.reason}`)
        }
        if (panel.server === 'unreachable') return end('onerror', 100)
        if (panel.server === 'silent') return end('ontimeout', this.timeout)

        if (asks) {
          const hello = panel.hellos.at(-1)!
          if (panel.wire) {
            this.responseText = JSON.stringify(panel.wire(hello))
            return end('onload', 100)
          }
          const { picture, redraw = false, ...decision } = panel.answer!(hello)
          const answer = toWire(decision, { fileId: picture, title: picture, url: `/images/${picture}.jpg`, redraw }, { code: panel.serverCode, pollS: 10 })
          this.responseText = JSON.stringify(answer)
          return end('onload', 100)
        }
        if (path.endsWith('/panel/report')) {
          const report = parseReport(body ?? '')
          // An event the server acts on, in a shape it does not understand: the two have drifted apart.
          if (report.problem) throw new Error(`report ${report.event}: ${report.problem}`)
          panel.reports.push(report)
          const detail = report.data.file_id ?? report.data.message
          if (TOLD.includes(report.event)) panel.events.push(detail ? `${report.event} ${String(detail)}` : report.event)
          return end('onload', panel.reportMs)
        }
        const file = /\/images\/(.+)\.jpg$/.exec(path)?.[1]
        if (!file) throw new Error(`an unexpected request: ${path}`)
        panel.events.push(`download ${file}`)
        this.ends.push(panel.later(page, () => this.onprogress?.({ lengthComputable: true, loaded: 500, total: 1000 }), panel.downloadMs / 2))
        this.response = { file, size: 1000 }
        return end('onload', panel.downloadMs)
      }
    }
  }

  /** The functions as an API that throws for the ones in `device.broken`. */
  private api<T extends Record<string, (...args: never[]) => unknown>>(functions: T): T {
    const wrapped = Object.entries(functions).map(([name, fn]) => [
      name,
      (...args: never[]) => {
        if (this.device.broken.has(name)) throw new Error(`UnknownError: ${name}`)
        return fn(...args)
      },
    ])
    return Object.fromEntries(wrapped) as T
  }

  private webapis(page: Page) {
    const { clock, device, events } = this
    return {
      epaper: this.api({
        getNetworkStandby: () => device.standby,
        setNetworkStandby: (mode: string) => void (device.standby = mode),
        getAutoSleepTime: () => device.autoSleep,
        setAutoSleepTime: (time: string) => {
          if (!AUTO_SLEEP_TIMES.includes(time)) throw new Error('TypeMismatchError')
          device.autoSleep = parseInt(time, 10) || 0
        },
        resetAutoSleepTime: () => void device.autoSleepResets.push(clock.now()),
        getScreenRefreshTime: () => ({ ...device.screenRefresh }),
        setScreenRefreshTime: ({ hour, minute }: { hour: number; minute: number }) => void (device.screenRefresh = { hour, minute }),
        setScheduleWakeupTime: (time: PanelTime) => {
          const at = toMs(time)
          if (at <= clock.now() + device.clockOff) throw new Error('UnknownError')
          const id = ++device.alarmsSet
          device.alarms.push(at)
          if (!device.unknownAlarms.has(id)) device.alarmById.set(id, at)
          return id
        },
        getScheduleWakeupTime: (id: number) => {
          const at = device.alarmById.get(id)
          return at === undefined ? null : new Date(at)
        },
        isScheduledPlayBootReason: () => (device.byAlarm ? 1 : 0),
        goToSleep: () => {
          events.push('goToSleep')
          if (!device.staysUp) this.later(page, () => (this.asleep = true), device.goingDownMs)
        },
      }),
      deviced: this.api({
        getBatteryCapacity: () => device.battery,
        getBatteryPowerSource: () => (device.charger ? 'AC' : 'NO_CHARGER'),
        addBatteryCapacityListener: () => {},
        addChargingStatusListener: () => {},
      }),
      systemcontrol: this.api({
        getOnScreenMenuOrientation: () => device.orientation,
        rebootDevice: () => void events.push('rebootDevice'),
      }),
      productinfo: this.api({ getFirmware: () => device.firmware }),
      timer: this.api({
        getCurrentTime: () => toPanelTime(clock.now() + device.clockOff),
        setCurrentTime: (time: PanelTime) => void (device.clockOff = Math.round((toMs(time) - clock.now()) / 1000) * 1000 + 0),
      }),
    }
  }

  private tizen() {
    const { device } = this
    return {
      application: this.api({
        getCurrentApplication: () => ({ appInfo: { id: 'Em32dxApp1.Panel', packageId: 'Em32dxApp1' }, contextId: '1', getRequestedAppControl: () => null }),
      }),
      alarm: this.api({
        add: (alarm: { at: number }) => void device.launchAlarms.push(alarm.at),
        getAll: () => [],
        removeAll: () => void (device.launchAlarms = []),
      }),
      AlarmAbsolute: class {
        readonly at: number
        constructor(date: Date) {
          this.at = date.getTime()
        }
      },
    }
  }
}
