import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import type { PanelEvents } from '../events.js'
import { DISPLAY_MS } from '../protocol/limits.js'

/*
 * What the panel's app is doing right now, as the web UI shows it: a wake
 * being waited for, the app connecting, a picture downloading (with its
 * progress), the picture on the screen, an install or a reboot, or asleep.
 *
 * It is in memory on purpose: it is "now", not history. The app's reports
 * and the server's own starts change it, and every change is emitted as an
 * `activityChanged` event (see events.ts), which the WebSocket pushes to
 * the web UI. A server restart forgets it; the web UI falls back to the
 * persisted state (asleep/awake/last seen) in that case.
 */

export type ActivityPhase =
  | 'idle' // nothing known (a fresh server, or no app heard yet)
  | 'waking' // magic packets out, waiting for the app to ask
  | 'installing' // an install/start was sent, the app has not asked yet
  | 'rebooting' // the app is rebooting to install a package
  | 'app' // connected, no picture to draw
  | 'downloading' // the app is getting the picture for the screen
  | 'rendering' // the picture is on the page; the e-paper is refreshing it
  | 'displayed' // the e-paper finished the refresh
  | 'sleeping' // the app went to sleep

export type StepKey = 'wake' | 'app' | 'download' | 'render' | 'display'

/** One step of the picture-publishing cycle, in order. */
export interface ActivityStep {
  key: StepKey
  /** When it happened, ISO. */
  at: string
  label: string
}

export interface ActivityImage {
  fileId: string
  /** The picture's title, when the answer knew it. */
  title?: string
  loaded: number
  /** Null when the server does not know the size: the bar is then indeterminate. */
  total: number | null
}

export interface PanelActivityState {
  phase: ActivityPhase
  /** When this phase started, ISO; null for idle. */
  since: string | null
  label: string
  detail: string
  /** The steps of this cycle that happened, in order. */
  steps: ActivityStep[]
  /** The picture being downloaded, while phase is 'downloading'. */
  image?: ActivityImage
  /** When the current sleep ends, when phase is 'sleeping'. */
  wakeAt: string | null
  /** Why (a wake from the web UI, a scheduler change, an install). */
  why?: string
}

const idle = (): PanelActivityState => ({
  phase: 'idle',
  since: null,
  label: 'No activity yet',
  detail: 'The panel has not asked since this server started.',
  steps: [],
  wakeAt: null,
})

/** How long the app gives the e-paper, for the copy. */
const DISPLAY_GUARD_S = DISPLAY_MS / 1000
/** A lost "displayed" must not stick: this long after "shown", rendering reads as displayed. */
const DISPLAY_TIMEOUT_MS = DISPLAY_MS + 30_000

const stepLabel = (key: StepKey, title?: string): string => {
  switch (key) {
    case 'wake':
      return 'Wake'
    case 'app':
      return 'App connected'
    case 'download':
      return title ? `Downloading “${title}”` : 'Downloading the picture'
    case 'render':
      return title ? `Rendering “${title}” on the e-paper` : 'Rendering on the e-paper'
    case 'display':
      return title ? `Picture “${title}” on screen` : 'Picture on screen'
  }
}

export class PanelActivity {
  private readonly current = new Map<string, PanelActivityState>()

  constructor(private readonly clock: Clock, private readonly events: PanelEvents) {}

  /**
   * What the panel is doing now; idle when nothing is known. Only reads: a
   * rendering whose "displayed" never came reads as displayed once it timed
   * out, without storing or announcing it (the next change does: settled).
   */
  get(panelId: string): PanelActivityState {
    const prev = this.currentState(panelId)
    return timedOut(prev, this.clock.now()) ? displayedFrom(prev, prev.image?.title, this.clock.now()) : prev
  }

  /** The state a change starts from: as get(), with a timed-out rendering stored as displayed first. */
  private settled(panelId: string): PanelActivityState {
    const prev = this.currentState(panelId)
    return timedOut(prev, this.clock.now()) ? this.displayed(panelId, prev.image?.fileId ?? '', prev.image?.title) : prev
  }

  /** The stored state, without the "lost displayed" fallback. */
  private currentState(panelId: string): PanelActivityState {
    return this.current.get(panelId) ?? idle()
  }

  /** A Wake-on-LAN wake (the web UI's button or a scheduler change) is going out. */
  wake(panelId: string, why: string): PanelActivityState {
    const at = toIso(this.clock.now())
    return this.set(panelId, {
      phase: 'waking',
      since: at,
      label: 'Waking the panel',
      detail: 'Magic packets are going out; waiting for its app to ask.',
      why,
      wakeAt: null,
      steps: [{ key: 'wake', at, label: 'Wake' }],
    })
  }

  /** An install or a start was sent to the panel; it has not asked yet. */
  installing(panelId: string, step: 'launching' | 'downloading-package' | 'installing'): PanelActivityState {
    const at = toIso(this.clock.now())
    const detail = {
      launching: 'The panel’s launcher is pointed at this panel’s app.',
      'downloading-package': 'The panel is downloading the app package.',
      installing: 'The panel is installing the app package.',
    }[step]
    return this.patch(panelId, {
      phase: 'installing',
      since: at,
      label: 'Installing the app',
      detail,
      wakeAt: null,
      image: undefined,
    })
  }

  /** The server started the app over MDC (an install, a supervisor restart, a lost app). */
  starting(panelId: string): PanelActivityState {
    const at = toIso(this.clock.now())
    return this.patch(panelId, {
      phase: 'installing',
      since: at,
      label: 'Starting the app',
      detail: 'The server started the app over MDC; waiting for its question.',
      wakeAt: null,
      image: undefined,
    })
  }

  /** The app rebooted to install a newer package. */
  rebooting(panelId: string, version: string | null): PanelActivityState {
    const at = toIso(this.clock.now())
    return this.patch(panelId, {
      phase: 'rebooting',
      since: at,
      label: 'Restarting the panel',
      detail: version ? `To install app ${version}; it boots and starts it.` : 'To install the app; it boots and starts it.',
      wakeAt: null,
      image: undefined,
    })
  }

  /**
   * The app asked. `fresh` is a start/wake/resume (it came back from sleep),
   * and `reason` its reason. A poll while it is already connected changes
   * nothing; a new cycle starts a wake/app pair (or just an app step when
   * the server started it, an install or a reboot brought it up).
   */
  connected(panelId: string, fresh: boolean, reason?: string): PanelActivityState {
    const prev = this.settled(panelId)
    const at = toIso(this.clock.now())
    if (!fresh && (prev.phase === 'app' || prev.phase === 'displayed' || prev.phase === 'downloading')) return prev

    const app: ActivityStep = { key: 'app', at, label: 'App connected' }
    let steps: ActivityStep[]
    if (!fresh) {
      // A poll: it is connected; only add the step if the cycle has no app yet.
      steps = lastKey(prev.steps) === 'app' || lastKey(prev.steps) === 'display' ? prev.steps : [...prev.steps, app]
    } else if (prev.phase === 'idle') {
      steps = [app]
    } else if (prev.phase === 'sleeping' || prev.phase === 'waking' || prev.phase === 'displayed' || prev.phase === 'downloading' || prev.phase === 'rendering') {
      // A new cycle: the panel woke (or was started) and the app came up.
      steps = [{ key: 'wake', at, label: reason === 'wake' ? 'Woken by its alarm' : 'Wake' }, app]
    } else if (prev.phase === 'installing' || prev.phase === 'rebooting') {
      // The server started it over MDC: no wake step of ours.
      steps = [app]
    } else {
      // Fresh after app: the same cycle, no new step.
      steps = prev.steps
    }

    return this.patch(panelId, {
      phase: 'app',
      since: at,
      label: 'The app is running',
      detail: fresh ? 'Connected; it waits for its next check or picture.' : 'Connected, waiting.',
      wakeAt: null,
      image: undefined,
      steps,
    })
  }

  /** The app is downloading the picture `fileId` (its title, when it has one). */
  downloading(panelId: string, fileId: string, title?: string): PanelActivityState {
    const prev = this.settled(panelId)
    if (prev.phase === 'downloading' && prev.image?.fileId === fileId) return prev
    const at = toIso(this.clock.now())
    const steps: ActivityStep[] = prev.steps.at(-1)?.key === 'download'
      ? [...prev.steps.slice(0, -1), { key: 'download', at, label: stepLabel('download', title ?? prev.image?.title) }]
      : [...prev.steps, { key: 'download', at, label: stepLabel('download', title) }]
    return this.patch(panelId, {
      phase: 'downloading',
      since: at,
      label: 'Downloading the picture',
      detail: title ? `The panel is getting “${title}” from the server.` : 'The panel is getting the picture from the server.',
      wakeAt: null,
      image: { fileId, title, loaded: 0, total: null },
      steps,
    })
  }

  /** Progress of that download: the app reports it every couple of seconds. */
  progress(panelId: string, fileId: string, loaded: number, total: number | null): PanelActivityState {
    const prev = this.settled(panelId)
    if (prev.phase === 'downloading' && prev.image?.fileId === fileId) {
      return this.patch(panelId, { phase: 'downloading', image: { ...prev.image, loaded, total } })
    }
    // The first progress report arrived without the answer that started it.
    const at = toIso(this.clock.now())
    const steps: ActivityStep[] = prev.steps.at(-1)?.key === 'download'
      ? [...prev.steps.slice(0, -1), { key: 'download', at, label: 'Downloading the picture' }]
      : [...prev.steps, { key: 'download', at, label: 'Downloading the picture' }]
    return this.patch(panelId, {
      phase: 'downloading',
      since: at,
      label: 'Downloading the picture',
      detail: 'The panel is getting the picture from the server.',
      wakeAt: null,
      image: { fileId, loaded, total },
      steps,
    })
  }

  /** The app has the picture on the page; the e-paper is refreshing it. */
  rendering(panelId: string, fileId: string, title?: string): PanelActivityState {
    const prev = this.currentState(panelId)
    if (prev.phase === 'rendering' && prev.image?.fileId === fileId) return prev
    const at = toIso(this.clock.now())
    const steps: ActivityStep[] = prev.steps.at(-1)?.key === 'render'
      ? prev.steps
      : [...prev.steps, { key: 'render', at, label: stepLabel('render', title) }]
    return this.patch(panelId, {
      phase: 'rendering',
      since: at,
      label: 'Rendering the picture',
      detail: title
        ? `The e-paper is refreshing “${title}” (up to about ${DISPLAY_GUARD_S} s).`
        : `The e-paper is refreshing the picture (up to about ${DISPLAY_GUARD_S} s).`,
      wakeAt: null,
      image: prev.image ?? { fileId, title, loaded: 0, total: null },
      steps,
    })
  }

  /** The e-paper finished the refresh: the picture is really on the screen. */
  displayed(panelId: string, fileId: string, title?: string): PanelActivityState {
    return this.set(panelId, displayedFrom(this.currentState(panelId), title, this.clock.now()))
  }

  /** The app went to sleep; `wakeAt` is the next alarm (ISO), when known. */
  sleeping(panelId: string, wakeAt: string | null): PanelActivityState {
    const prev = this.settled(panelId)
    if (prev.phase === 'sleeping' && prev.wakeAt === wakeAt) return prev
    return this.patch(panelId, {
      phase: 'sleeping',
      since: toIso(this.clock.now()),
      label: 'Asleep',
      detail: wakeAt ? 'It wakes at its next alarm.' : 'It is asleep.',
      wakeAt,
      image: undefined,
    })
  }

  private set(panelId: string, activity: PanelActivityState): PanelActivityState {
    this.current.set(panelId, activity)
    this.events.emit({ type: 'activityChanged', panelId, activity })
    return activity
  }

  private patch(panelId: string, change: Partial<PanelActivityState> & { phase: ActivityPhase }): PanelActivityState {
    return this.set(panelId, { ...this.currentState(panelId), ...change })
  }
}

/** The last step's key, or null for no steps. */
function lastKey(steps: ActivityStep[]): StepKey | null {
  return steps.length ? steps[steps.length - 1]!.key : null
}

/** A rendering whose "displayed" report is overdue (lost, or an older app). */
function timedOut(state: PanelActivityState, now: number): boolean {
  return state.phase === 'rendering' && state.since !== null && now - Date.parse(state.since) >= DISPLAY_TIMEOUT_MS
}

/** `prev` with the picture on the screen: the display step added (once), at `now`. */
function displayedFrom(prev: PanelActivityState, title: string | undefined, now: number): PanelActivityState {
  const at = toIso(now)
  const used = title ?? prev.image?.title
  const steps: ActivityStep[] = prev.steps.at(-1)?.key === 'display' ? prev.steps : [...prev.steps, { key: 'display', at, label: stepLabel('display', used) }]
  return {
    ...prev,
    phase: 'displayed',
    since: at,
    label: stepLabel('display', used),
    detail: used ? `The panel drew “${used}”.` : 'The panel drew the picture.',
    wakeAt: null,
    image: undefined,
    steps,
  }
}
