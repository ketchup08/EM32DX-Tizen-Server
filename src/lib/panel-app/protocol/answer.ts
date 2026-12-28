import { toIso } from '../../time.js'
import type { Decision } from '../conversation/decide.js'

/*
 * The server's answer to the app's question (the JSON of GET …/panel/next,
 * read by app.js `act`): what it draws and what it does next. Built
 * here only, from what the server decided (decide.ts) and the picture.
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
  /**
   * The server's exact change after the next, should it know one (an economy
   * mode's next wake; Tizen has none, so it never sends it): the app's own
   * next-day spare for that change gives way to it.
   */
  backup_ms?: number | null
  /**
   * `stay`: where the panel's own screen refresh is parked — 12 h out (Frame
   * 98e80a) — so it never redraws after the change. Null on any other answer.
   */
  park_ms?: number | null
  /**
   * Where Samsung's screen refresh is set: `sleep` the alarm it rides on (the
   * last one, snapped to the refresh minute when within a minute of it),
   * `stay` the parked refresh. Null when the answer does not move it.
   */
  refresh_ms?: number | null
  standby: 'ON' | 'OFF'
  /** app.js on the server: a different one is loaded at once. */
  code: string
  /** Draw `image` even when the app remembers it on the screen (a new page after a start). */
  redraw: boolean
}

/** The picture the answer draws. */
export interface AnswerPicture {
  fileId: string
  title: string
  url: string
  redraw: boolean
}

/** The answer as the app reads it. `pollS`: how soon an app that stays (or reboots) asks again. */
export function toWire(next: Decision, picture: AnswerPicture, { code, pollS }: { code: string; pollS: number }): NextAnswer {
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
    park_ms: null,
    refresh_ms: null,
  }
  switch (next.action) {
    case 'stay': {
      const [first, ...more] = next.alarms
      // A hold parks the panel's own refresh 12 h out with the stay (Frame
      // 98e80a); a stay that is not a hold (the charger) moves nothing.
      const park = next.parkMs ?? null
      return first === undefined ? answer : { ...answer, wake_ms: first, wakes_ms: more, park_ms: park, refresh_ms: park }
    }
    case 'wait':
      return { ...answer, wait_s: next.waitS }
    case 'reboot':
      return answer
    case 'sleep':
      // The refresh rides on the last alarm, which is the one snapped onto
      // Samsung's refresh minute when the two are within a minute (98e80a).
      return { ...answer, wait_s: 0, wake_at: toIso(next.wakeAt), wake_ms: next.alarm, standby: next.standby ? 'ON' : 'OFF', refresh_ms: next.alarm }
    default:
      return next satisfies never
  }
}
