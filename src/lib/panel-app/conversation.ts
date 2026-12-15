import type { AppState } from '../api-schemas.js'
import type { Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import type { Rotation } from '../rotation.js'
import { toIso } from '../time.js'
import type { BatteryLog } from './battery-log.js'
import { decideNext, withDecision, withHello } from './decide.js'
import { CODE_VERSION, type AppPackages } from './packages.js'
import type { PanelDevice } from './panel-device.js'
import type { PanelLog } from './store/panel-log.js'
import type { Transaction } from './store/transaction.js'
import type { PanelScreen } from './panel-screen.js'
import type { PicturePruner } from './picture-pruner.js'
import { type AnswerPicture, type NextAnswer, toWire } from './protocol/answer.js'
import { formatGap, type Hello, isFreshWake } from './protocol/hello.js'
import { type KnownReport, logChars, type Report, type ReportOf } from './protocol/report.js'
import { nowEntry, type Scheduler, type SchedulerEntry } from './scheduler.js'
import type { SchedulerRepo } from './store/scheduler-repo.js'
import type { PanelStateStore } from './state-store.js'
import { dueDownloads } from './timeline.js'
import type { Timings } from './timings.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'
import type { UrlPictureFetcher } from './url-pictures.js'

/*
 * The panel's app talking to the server (protocol/): its questions
 * (GET …/panel/next), answered by decide.ts from the scheduler evaluated
 * for it, and its reports (POST …/panel/report).
 */

export interface ConversationParts {
  transaction: Transaction
  packages: AppPackages
  states: PanelStateStore
  schedulers: SchedulerRepo
  screen: PanelScreen
  urls: UrlPictureFetcher
  downloads: UrlPictureRepo
  device: PanelDevice
  battery: BatteryLog
  panelLog: PanelLog
  pruner: PicturePruner
  clock: Clock
  timings: Timings
  log: (panelId: string, message: string) => void
}

export class AppConversation {
  constructor(private readonly p: ConversationParts) {}

  /**
   * Downloads the url entries' pictures that are due before the question is
   * answered (timeline.ts dueDownloads): a url entry that has come is shown in
   * this answer.
   */
  fetchDue(panelId: string, { now = this.p.clock.now(), fresh = false }: { now?: number; fresh?: boolean } = {}): Promise<void> {
    const { urls, downloads, schedulers, timings } = this.p
    return urls.fetch(panelId, dueDownloads(schedulers.get(panelId), downloads.downloaded(panelId), now, fresh, timings.sleep))
  }

  /** What the app shows and does next; it asked, so it is awake. */
  answer(panel: Panel, hello: Hello, now = this.p.clock.now()): NextAnswer {
    const { packages, states, battery, log, timings } = this.p
    packages.ensure(panel)
    // The app reads the screen's rotation itself: pictures are laid out for it.
    const rotation = rotationOf(hello.orientation)
    if (rotation !== null && rotation !== panel.rotation) {
      this.p.device.storeRotation(panel.id, rotation)
      log(panel.id, `the app says the screen is at ${rotation}° (${hello.orientation})`)
      panel = { ...panel, rotation }
    }
    const before = states.get(panel.id)
    if (!before.active) log(panel.id, `the panel runs the app (${hello.build ?? 'unknown build'})`)
    if (hello.unknownReason !== undefined) log(panel.id, `the app asks for an unknown reason (${hello.unknownReason}): taken as a start`)
    if (hello.gap !== undefined) log(panel.id, `the app asks (${hello.reason}) after ${formatGap(hello.gap)} down`)
    const asked = withHello(before, hello, now)
    // It asked: it runs, whatever was started or reinstalled for it.
    const runtime = states.runtime(panel.id)
    runtime.contacts++
    runtime.heardAt = now
    runtime.unanswered = 0
    runtime.silentKicks = 0
    runtime.reinstallPending = false
    // What the last sleep report said is of that sleep.
    runtime.sleepReportedAt = null
    runtime.selfStart = false
    runtime.refreshFor = null
    // Awake (a wake, after a sleep), and the level it read; on the charger the run on battery ends.
    const onBattery = asked.charging === false
    battery.track(panel.id, now, 'awake', onBattery)
    if (hello.battery !== undefined) battery.note(panel.id, now, hello.battery, onBattery)

    // From this question on the panel follows the configured scheduler: a copy goes into its state.
    // Just woken (or started): an entry due within the early window is this wake's (timeline.ts).
    const followed = follow(asked.scheduler, this.p.schedulers.get(panel.id), now)
    const { timeline, showing } = this.p.screen.evaluate(panel, asked, followed, now, isFreshWake(hello.reason))
    // An image entry came after the now entry: it is gone, here and in the configured scheduler (commit).
    const ended = timeline.nowExpired ? nowEntry(followed) : null
    const scheduler = ended ? { ...followed, entries: followed.entries.filter((e) => e.id !== ended.id) } : followed
    const picture: AnswerPicture = {
      fileId: showing.file,
      title: showing.image.title,
      url: `${packages.serverUrl(panel.id)}/panel/images/${showing.file}.jpg`,
      // Any start is a new, white page: draw the picture again. A turned screen needs nothing
      // here: the app draws by itself when the picture or the orientation changes.
      redraw: hello.reason === 'start' && !!hello.shown,
    }
    const decision = decideNext(
      {
        now,
        build: hello.build,
        offered: packages.info(panel.id)?.version ?? null,
        charging: asked.charging,
        scheduler,
        timeline,
        downloading: this.p.urls.downloading(panel.id),
        reboot: { for: asked.rebootFor, tries: asked.rebootTries, at: asked.rebootAt === null ? null : Date.parse(asked.rebootAt) },
        clock: { gain: asked.clockGain, setAt: asked.clockSetAt === null ? null : Date.parse(asked.clockSetAt) },
      },
      timings,
    )
    this.commit(panel.id, withDecision({ ...asked, scheduler }, decision, now), ended)
    if (decision.action === 'reboot') log(panel.id, `app ${hello.build} reboots the panel to install ${decision.version}`)
    if (decision.action === 'sleep') battery.track(panel.id, now, decision.standby ? 'standby' : 'deep', onBattery)
    return toWire(decision, picture, { code: CODE_VERSION, pollS: timings.answer.pollS })
  }

  /** What the app did: drew a picture, set its alarm, fell asleep, failed. */
  report(panelId: string, report: Report, now = this.p.clock.now()): void {
    const { log } = this.p
    const { event, known } = report
    const text = JSON.stringify(report.data).slice(0, logChars(event))
    this.p.panelLog.add(panelId, event || 'unknown', text)
    if (event === 'error') log(panelId, `app error: ${text.slice(0, 600)}`)
    else if (event !== 'probe') log(panelId, `app ${event}: ${text.slice(0, 600)}`)
    if (report.problem) log(panelId, `app ${event} not understood, ignored: ${report.problem}`)
    const runtime = this.p.states.runtime(panelId)
    if (known?.event === 'sleep' || known?.event === 'reboot') runtime.wentDownAt = now
    else runtime.heardAt = now
    if (known) this.onReport(panelId, known, now)
  }

  /**
   * The state after the app's question, in one write: with `ended`, the now
   * entry that is over (Timeline.nowExpired) goes from the configured
   * scheduler too, and its picture with it.
   */
  private commit(panelId: string, state: AppState, ended: SchedulerEntry | null): void {
    this.p.transaction(() => {
      if (ended) this.p.schedulers.removeNowIf(panelId, ended)
      this.p.states.save(panelId, state)
    })
    if (!ended) return
    this.p.log(panelId, 'the now picture gave way to the next image entry')
    this.p.pruner.prune(panelId)
  }

  /** What a report the server understands changes. */
  private onReport(panelId: string, report: KnownReport, now: number): void {
    const { states } = this.p
    switch (report.event) {
      case 'sleep': {
        // Down within `timings.wake.downAfterReportMs`; with the Wi-Fi off, Tizen's alarm starts the app at its wake.
        const runtime = states.runtime(panelId)
        runtime.sleepReportedAt = now
        runtime.selfStart = report.launch?.ok === true && (report.launch.set?.length ?? 0) > 0
        runtime.refreshFor = report.refreshFor ?? null
        return
      }
      case 'reboot':
        return
      case 'shown':
        states.update(panelId, (s) => (s.shown = report.file_id))
        this.p.battery.drew(panelId)
        return
      case 'clock':
        this.noteClock(panelId, report, now)
        return
      default:
        report satisfies never
    }
  }

  /**
   * The app's "clock" report: the panel's clock was `before_s` off and was
   * set right (`after_s` ~0). Off since the last time it was set: what it
   * gains per second, the next alarms made up for it.
   */
  private noteClock(panelId: string, { ok, before_s: before, after_s: after }: ReportOf<'clock'>, now: number): void {
    const { clock } = this.p.timings
    const state = this.p.states.get(panelId)
    if (state.clockSetAt !== null) {
      const spent = now - Date.parse(state.clockSetAt)
      if (spent >= clock.learnAfterMs) {
        const gain = before / (spent / 1000)
        if (Math.abs(gain) <= clock.gainMax) {
          state.clockGain = state.clockGain === null ? gain : (state.clockGain + gain) / 2
          this.p.log(panelId, `the panel's clock gained ${Math.round(before)} s in ${(spent / 3_600_000).toFixed(1)} h, counted as ${(state.clockGain * 100).toFixed(2)} %`)
        }
      }
    }
    if (ok === true && after !== undefined && Math.abs(after) < clock.setOffMs / 1000) state.clockSetAt = toIso(now)
    this.p.states.save(panelId, state)
  }
}

/**
 * The copy of the configured scheduler the panel follows from this
 * question on: its now entry counts from when the panel first took it.
 */
function follow(previous: Scheduler | null, config: Scheduler, at: number): Scheduler {
  const now = nowEntry(config)
  if (!now) return config
  const before = previous && nowEntry(previous)
  // The same now entry (saving the whole scheduler gives it a new id, not a new picture or set time).
  const same = before && before.image === now.image && before.setAt === now.setAt
  const takenAt = same && before.takenAt ? before.takenAt : toIso(at)
  return { ...config, entries: config.entries.map((e) => (e.id === now.id ? { ...e, takenAt } : e)) }
}

/**
 * A rotation from the panel's menu orientation: "LANDSCAPE" (seen), and the
 * portrait ones by their degrees or, without, as the 270 MDC sets. Null for
 * none or one not understood.
 */
export function rotationOf(orientation: string | undefined): Rotation | null {
  const o = (orientation ?? '').toUpperCase()
  if (/270/.test(o)) return 270
  if (/180/.test(o)) return 180
  if (/90/.test(o)) return 90
  if (/PORTRAIT/.test(o)) return 270
  if (/LANDSCAPE/.test(o)) return 0
  return null
}
