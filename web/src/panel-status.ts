/*
 * A panel's status as the UI shows it, in one place: which of seven kinds it
 * is in, and the words for it. The sidebar rows, the bottom bar and the home
 * cards all show this; the colours for each kind live in StatusLed.vue.
 */
import { ref } from 'vue'
import type { PanelWithStatus } from './api'

/**
 * - setup: the app never ran on it (not installed, or not heard from yet)
 * - working: something is under way (waking, installing, downloading, rendering)
 * - late: its wake time is well past and it has not asked
 * - pending: asleep with a scheduler change it does not have yet
 * - deep: asleep, Wi-Fi off: only its alarm or the button wake it (the
 *   button is only mentioned when there is something to take: pending)
 * - asleep: asleep in the network: a change wakes it at once
 * - awake: the app is up and has what it needs
 */
export type PanelStatusKind = 'setup' | 'working' | 'late' | 'pending' | 'deep' | 'asleep' | 'awake'

export interface PanelStatus {
  kind: PanelStatusKind
  /** Short, for the badge: 'Deep sleep'. */
  label: string
  /** The sidebar's small line: 'deep sleep · 06:30'. */
  line: string
  /** A sentence, for the card: 'Asleep until 06:30'. */
  detail: string
}

/** A sleep whose end is this long gone counts as a late check-in. */
export const LATE_MS = 5 * 60_000

/** The activity phases that mean "under way", with the sidebar's word for each. */
const WORKING: Partial<Record<PanelWithStatus['status']['activity']['phase'], string>> = {
  waking: 'waking',
  installing: 'installing',
  rebooting: 'restarting',
  downloading: 'downloading',
  rendering: 'rendering',
}

/** The time, ticking every 30 s, so that a panel turns late without a reload. */
const now = ref(Date.now())
if (typeof window !== 'undefined') setInterval(() => (now.value = Date.now()), 30_000)

export function panelStatus({ status }: PanelWithStatus, at: number = now.value): PanelStatus {
  const s = status.state
  const activity = status.activity

  if (!s.active) {
    return {
      kind: 'setup',
      label: 'Not set up',
      line: 'not set up',
      detail: s.installedAt ? 'Installed, not heard from yet' : 'App not installed',
    }
  }

  const doing = activity ? WORKING[activity.phase] : undefined
  if (doing) return { kind: 'working', label: 'Working', line: doing, detail: activity.label }

  if (s.asleep) {
    const wake = s.wakeAt ? when(s.wakeAt, at) : null
    if (s.wakeAt && Date.parse(s.wakeAt) < at - LATE_MS) {
      return { kind: 'late', label: 'Late', line: `late · ${wake}`, detail: `Due at ${wake}, not heard from since` }
    }
    const deep = !s.standby
    if (status.schedulerPending) {
      return {
        kind: 'pending',
        label: 'Pending',
        line: wake ? `pending · ${wake}` : 'pending',
        detail: deep ? `New schedule at ${wake ?? 'next wake'} or on button press` : 'New schedule when it wakes',
      }
    }
    if (deep) {
      return {
        kind: 'deep',
        label: 'Deep sleep',
        line: wake ? `deep sleep · ${wake}` : 'deep sleep',
        detail: wake ? `Asleep until ${wake}` : 'Asleep',
      }
    }
    return {
      kind: 'asleep',
      label: 'Asleep',
      line: wake ? `asleep · ${wake}` : 'asleep',
      detail: wake ? `Asleep until ${wake} · wakes for changes` : 'Asleep · wakes for changes',
    }
  }

  return { kind: 'awake', label: 'Awake', line: 'awake', detail: 'Awake · app connected' }
}

/** '06:30', or '06:30 tomorrow' / '06:30 Mon, 4 Jan' when not today. */
function when(iso: string, at: number): string {
  const day = dayOf(iso, at)
  return day === 'today' ? clock(iso) : `${clock(iso)} ${day}`
}

/** HH:MM in the browser's time. */
export function clock(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'
}

/** 'today', 'tomorrow' or the date: the day part beside a clock(). */
export function dayOf(iso: string, at: number = Date.now()): string {
  const d = new Date(iso)
  const today = new Date(at)
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  if (d.toDateString() === today.toDateString()) return 'today'
  if (d.toDateString() === tomorrow.toDateString()) return 'tomorrow'
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
}

/** '72%', or '—' before the app read it. */
export function batteryShort({ status }: PanelWithStatus): string {
  return status.state.battery === null ? '—' : `${status.state.battery}%`
}

/** '72% · 3.4 days', '72% · charging', or '—'. */
export function batteryLong(p: PanelWithStatus): string {
  const { state, battery } = p.status
  if (state.battery === null) return '—'
  if (state.charging) return `${state.battery}% · charging`
  return battery?.days != null ? `${state.battery}% · ${battery.days} days` : `${state.battery}%`
}
