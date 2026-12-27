import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";
import {
  DISPLAY_MS, MIN_AHEAD_MS, OFFLINE_RETRIES, PLAN_FRESH_MS, SETTLE_MS, START_SETTLE_MS,
} from "./timings.js";

// The app's own decisions, from plain values: no panel, no page, no clock.
// (What to show and how long to sleep, the server decides.)

// How long until the panel may sleep: not before the e-paper refresh is over
// that the last picture started, or the last screen change, or the start
// (the sleep must not cut a refresh, E16).
export function settleMs(f: { now: number; drawnAt: number; displayStartedAt: number; loadedAt: number }): number {
  return Math.max(0, Math.max(f.drawnAt + SETTLE_MS, f.displayStartedAt + DISPLAY_MS, f.loadedAt + START_SETTLE_MS) - f.now);
}

// Why to ask again instead of sleeping, null to sleep. `answeredAt`: when the
// server said so, null for a sleep of the app's own (no server).
export function beforeSleep(f: { now: number; answeredAt: number | null; wakeMs?: number }): HelloReason | null {
  // The plan may have changed while the refresh settled.
  if (f.answeredAt !== null && f.now - f.answeredAt > PLAN_FRESH_MS) return "poll";
  // A long download: the next change is (almost) here.
  if (f.wakeMs && f.wakeMs - f.now < MIN_AHEAD_MS) return "late";
  return null;
}

// Without the server, after that many failures in a row: how long to sleep on
// battery (15 minutes, doubling, 6 hours at most)...
export function offlineSleepMs(failures: number): number {
  return Math.min(15 * Math.pow(2, failures - 1), 360) * 60000;
}

// ...and how long until the next question on the charger.
export function offlineRetryMs(failures: number): number {
  return Math.min(failures, OFFLINE_RETRIES) * 60000;
}
