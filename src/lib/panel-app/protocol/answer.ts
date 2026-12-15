import { toIso } from '../../time.js'

/*
 * The server's answer to the app's question (the JSON of GET …/panel/next,
 * read by app.js `act`): what it draws and what it does next. Built
 * here only, from what the server decided (Next) and the picture.
 */

/**
 * What the app does next, on the wire. `sleep`: draw `image`, set the alarm
 * to `wake_ms` and sleep with network standby `standby`; `stay`: draw and ask
 * again in `wait_s`; `wait`: ask again in `wait_s`; `reboot`: restart the
 * panel so the launcher installs the package the server now offers.
 */
export interface NextAnswer {
  action: 'sleep' | 'stay' | 'wait' | 'reboot'
  file_id: string
  image: string
  title: string
  wait_s: number
  /** `sleep`: the wake, by the server's clock. */
  wake_at?: string
  /** `sleep`: the alarm, by the panel's clock. `stay`: the first alarm set should the panel sleep by itself. */
  wake_ms?: number
  /** `stay`: the other alarms set should the panel sleep by itself. */
  wakes_ms: number[]
  standby: 'ON' | 'OFF'
  /** app.js on the server: a different one is loaded at once. */
  code: string
  /** Draw `image` even when the app remembers it on the screen (a new page after a start). */
  redraw: boolean
}

/** What the server decided the app does next. */
export type Next =
  /** Stay up and ask again; `alarms` (ms, the panel's clock): set should it go to sleep by itself (on the charger). */
  | { action: 'stay'; alarms: number[] }
  /** Draw what there is and ask again in `waitS`. */
  | { action: 'wait'; waitS: number }
  /** Restart the panel for the package the server offers. */
  | { action: 'reboot' }
  /** Sleep until `wakeAt` (the server's clock); the alarm rings at `alarm` (the panel's clock). */
  | { action: 'sleep'; wakeAt: number; alarm: number; standby: boolean }

/** The picture the answer draws. */
export interface AnswerPicture {
  fileId: string
  title: string
  url: string
  redraw: boolean
}

/** The answer as the app reads it. `pollS`: how soon an app that stays (or reboots) asks again. */
export function toWire(next: Next, picture: AnswerPicture, { code, pollS }: { code: string; pollS: number }): NextAnswer {
  const answer: NextAnswer = {
    action: next.action,
    title: picture.title,
    wait_s: pollS,
    wakes_ms: [],
    standby: 'ON',
    code,
    redraw: picture.redraw,
    file_id: picture.fileId,
    image: picture.url,
  }
  switch (next.action) {
    case 'stay': {
      const [first, ...more] = next.alarms
      return first === undefined ? answer : { ...answer, wake_ms: first, wakes_ms: more }
    }
    case 'wait':
      return { ...answer, wait_s: next.waitS }
    case 'reboot':
      return answer
    case 'sleep':
      return { ...answer, wait_s: 0, wake_at: toIso(next.wakeAt), wake_ms: next.alarm, standby: next.standby ? 'ON' : 'OFF' }
    default:
      return next satisfies never
  }
}
