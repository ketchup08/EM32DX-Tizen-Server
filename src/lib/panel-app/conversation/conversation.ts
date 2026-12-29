import type { AppState } from '../../api-schemas.js'
import type { Clock } from '../../clock.js'
import type { Panel, PanelRegistry } from '../../panels/registry.js'
import type { Rotation } from '../../rotation.js'
import { toIso } from '../../time.js'
import { decideNext, withDecision, withHello } from './decide.js'
import type { PanelEvents } from '../events.js'
import { CODE_VERSION, type AppPackages } from '../package/packages.js'
import type { PanelActivity } from '../lifecycle/activity.js'
import type { PanelDevice } from '../device/panel-device.js'
import type { PanelLog } from '../store/panel-log.js'
import type { Transaction } from '../store/transaction.js'
import type { PanelScreen } from '../pictures/panel-screen.js'
import { type AnswerPicture, type NextAnswer, toWire } from '../protocol/answer.js'
import { formatGap, type Hello, isFreshWake } from '../protocol/hello.js'
import { isNextKey, type KnownReport, logChars, type Report, type ReportOf } from '../protocol/report.js'
import { nowEntry, type Scheduler, type SchedulerEntry } from '../scheduler/model.js'
import type { SchedulerRepo } from '../store/scheduler-repo.js'
import type { PlaylistRotation, PlaylistTake } from '../playlist/rotation.js'
import { pickedPlaylist } from '../playlist/model.js'
import type { PanelStateStore } from '../lifecycle/state-store.js'
import { dueDownloads } from '../scheduler/timeline.js'
import type { Timings } from '../timings.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'
import type { UrlPictureFetcher } from '../pictures/url-pictures.js'

/*
 * The panel's app talking to the server (protocol/): its questions
 * (GET …/panel/next), answered by decide.ts from the scheduler evaluated
 * for it, and its reports (POST …/panel/report).
 */

export interface ConversationParts {
  panels: PanelRegistry
  transaction: Transaction
  packages: AppPackages
  states: PanelStateStore
  schedulers: SchedulerRepo
  /** The playlists: while a playlist entry is current, the panel takes the next picture of the one it picks when that entry comes around (playlist/rotation.ts). */
  playlists: PlaylistRotation
  screen: PanelScreen
  urls: UrlPictureFetcher
  downloads: UrlPictureRepo
  device: PanelDevice
  events: PanelEvents
  panelLog: PanelLog
  clock: Clock
  timings: Timings
  /** What the panel is doing now, for the web UI. */
  activity: PanelActivity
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
    const { urls, downloads, schedulers, timings, playlists } = this.p
    const downloaded = downloads.downloaded(panelId)
    // The scheduler's url entries' pictures (timeline.ts), and the next one of each playlist a playlist entry shows, when it is a url entry whose picture is due (PlaylistRotation.due).
    const scheduler = schedulers.get(panelId)
    const due = new Map(dueDownloads(scheduler, downloaded, now, fresh, timings.sleep).map((d) => [d.url, d]))
    const all = playlists.list()
    const shown = new Set(scheduler.entries.flatMap((e) => (e.type === 'playlist' ? [pickedPlaylist(all, e.playlist)] : [])))
    for (const id of shown) if (id !== null) for (const d of playlists.due(panelId, id, downloaded, now)) due.set(d.url, d)
    return urls.fetch(panelId, [...due.values()])
  }

  /** What the app shows and does next; it asked, so it is awake. */
  answer(panel: Panel, hello: Hello, now = this.p.clock.now()): NextAnswer {
    const { packages, states, events, log, timings } = this.p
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
    // It asked: it runs, whatever was started or reinstalled for it (PanelRuntime.asked).
    states.runtime(panel.id).asked(now)
    // Awake (a wake, after a sleep), and the level it read; on the charger the run on battery ends.
    const onBattery = asked.charging === false
    events.emit({ type: 'panelModeChanged', panelId: panel.id, at: now, mode: 'awake', onBattery })
    if (hello.battery !== undefined) events.emit({ type: 'levelRead', panelId: panel.id, at: now, level: hello.battery, onBattery })

    // From this question on the panel follows the configured scheduler: a copy goes into its state.
    // Just woken (or started): an entry due within the early window is this wake's (timeline.ts).
    const followed = follow(asked.scheduler, this.p.schedulers.get(panel.id), now)
    const freshWake = isFreshWake(hello.reason)
    const { timeline, showing, take } = this.p.screen.evaluate(panel, asked, followed, now, freshWake)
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
        // What the panel has set (and Samsung's refresh), from the committed state: the next answer holds past an alarm from an older plan.
        setMs: asked.setMs,
        refreshMs: asked.refreshMs,
        lastWakeAt: asked.wakeAt === null ? null : Date.parse(asked.wakeAt),
        woken: isFreshWake(hello.reason),
      },
      timings,
    )
    this.commit(panel.id, withDecision({ ...asked, scheduler }, decision, now, timings, asked.wakeAt === null ? null : Date.parse(asked.wakeAt), isFreshWake(hello.reason)), ended, take)
    if (decision.action === 'reboot') log(panel.id, `app ${hello.build} reboots the panel to install ${decision.version}`)
    if (decision.action === 'sleep') events.emit({ type: 'panelModeChanged', panelId: panel.id, at: now, mode: decision.standby ? 'standby' : 'deep', onBattery })
    // What the web UI shows: wake → app → download → shown, or install/reboot/sleep.
    const fresh = hello.reason === 'start' || hello.reason === 'wake' || hello.reason === 'resume'
    const draw = picture.fileId !== (hello.shown ?? '') || picture.redraw
    if (decision.action === 'reboot') this.p.activity.rebooting(panel.id, decision.version)
    else {
      this.p.activity.connected(panel.id, fresh, hello.reason)
      if (draw) this.p.activity.downloading(panel.id, picture.fileId, picture.title)
      else if (decision.action === 'sleep') this.p.activity.sleeping(panel.id, toIso(decision.wakeAt))
    }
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
    if (known?.event === 'sleep' || known?.event === 'reboot') runtime.wentDown(now)
    else runtime.heard(now)
    if (known) this.onReport(panelId, known, now)
  }

  /**
   * The state after the app's question, in one write: with `ended`, the now
   * entry that is over (Timeline.nowExpired) goes from the configured
   * scheduler too, and its picture with it.
   */
  /**
   * What the answer changes, in one step: the panel's state, a now entry
   * that ended, and the playlist take that keeps the picture it shows (a
   * playlist entry's new occurrence, PanelScreen.evaluate).
   */
  private commit(panelId: string, state: AppState, ended: SchedulerEntry | null, take: PlaylistTake | null): void {
    this.p.transaction(() => {
      if (ended) this.p.schedulers.removeNowIf(panelId, ended)
      if (take) this.p.playlists.store(take)
      this.p.states.save(panelId, state)
    })
    if (!ended) return
    this.p.log(panelId, 'the now picture gave way to the next image entry')
    this.p.events.emit({ type: 'nowEntryExpired', panelId })
  }

  /** What a report the server understands changes. */
  private onReport(panelId: string, report: KnownReport, now: number): void {
    const { states, activity } = this.p
    switch (report.event) {
      case 'sleep': {
        // Down within `timings.wake.downAfterReportMs`; with the Wi-Fi off, Tizen's alarm starts the app at its wake.
        states.runtime(panelId).sleepReported(now, {
          selfStart: report.launch?.ok === true && (report.launch.set?.length ?? 0) > 0,
          refreshFor: report.refreshFor ?? null,
        })
        // A lost "displayed" (or an older app) still slept after the refresh:
        // don't leave the card on "rendering" when the panel goes down.
        const { phase, image } = activity.get(panelId)
        if (phase === 'rendering') activity.displayed(panelId, image?.fileId ?? '', image?.title)
        activity.sleeping(panelId, states.get(panelId).wakeAt)
        return
      }
      case 'reboot':
        activity.rebooting(panelId, null)
        return
      case 'progress':
        // The web UI shows it as a progress bar.
        activity.progress(panelId, report.file_id, report.loaded, report.total)
        return
      case 'shown':
        states.update(panelId, (s) => (s.shown = report.file_id))
        this.p.events.emit({ type: 'pictureDrawn', panelId, fileId: report.file_id })
        activity.rendering(panelId, report.file_id, report.title)
        return
      case 'displayed':
        activity.displayed(panelId, report.file_id, report.title)
        return
      case 'clock':
        this.learnClockDrift(panelId, report, now)
        return
      case 'key':
        if (isNextKey(report)) this.nextPicture(panelId, now)
        return
      default:
        report satisfies never
    }
  }

  /**
   * The "next" button on the frame: while the panel shows a playlist, that
   * goes on to its next picture, which the app gets with the question it asks
   * after the report. Any other picture stays.
   */
  private nextPicture(panelId: string, now: number): void {
    const { panels, states, screen, playlists, downloads, events, log } = this.p
    const panel = panels.get(panelId)
    const state = states.get(panelId)
    if (!panel || !state.scheduler) return
    const { current } = screen.evaluate(panel, state, state.scheduler, now).timeline
    const list = playlists.list()
    const id = current.from === 'entry' && current.entry.type === 'playlist' ? pickedPlaylist(list, current.entry.playlist) : null
    if (current.from !== 'entry' || id === null) return log(panelId, 'the next button: the panel shows no playlist, its picture stays')
    if (!playlists.forward(panelId, id, downloads.downloaded(panelId), current.at, now)) return
    events.emit({ type: 'playlistStepped', panelId, what: `the playlist ${list.find((p) => p.id === id)!.name} forward (the next button)` })
  }

  /**
   * The app's "clock" report: the panel's clock was `before_s` off and was
   * set right (`after_s` ~0). Off since the last time it was set: what it
   * gains per second, the next alarms made up for it.
   */
  private learnClockDrift(panelId: string, { ok, before_s: before, after_s: after }: ReportOf<'clock'>, now: number): void {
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
