import type { NextAnswer } from "../../../src/lib/panel-app/protocol/answer.js";
import { type StoredAlarm, saved } from "../storage.js";
import { ep, tizenApis } from "./apis.js";
import { panelShift } from "./clock.js";
import { call, type Result } from "./result.js";
import { hhmm, panelTime } from "./time.js";

/** An alarm set, or not: `shift_s` when it was set by the panel's own clock. */
export type AlarmResult = Result<number | string> & { shift_s?: number; shifted_error?: string; set_ms?: number | null; id?: number | null; again?: boolean; held?: boolean };

// The panel's alarm, in its local time. Alarms add up and cannot be
// cancelled: one already set for that moment is not set again. Only
// within one awake period: a wake drops the panel's alarms (2026-11-02,
// 07:00 kept from before two wakes was "already set", and neither it nor
// 07:04 set just before a wake rang). Forgotten at every start and after
// every sleep, so each sleep sets its own.
export function forgetAlarms() {
  saved("alarms", null);
}

function setAlarm(d: Date): AlarmResult {
  return call(function () { return ep!.setScheduleWakeupTime(panelTime(d)); });
}

// Does the panel know the alarm with this id? The read-back of an alarm
// it was just given (Frame 434062): a panel that drops the set loses it.
function holds(id: number): boolean {
  const read = call(function () { return ep!.getScheduleWakeupTime(id); });
  return !!(read.ok && read.value !== null && read.value !== undefined);
}

// Set one alarm and read the time it will ring back. The read is in the
// panel's clock, so the page's ms is what gets recorded (set_ms). A panel
// that does not know the alarm it just set is set once more (Frame
// 434062); if it still does not know it, the read-back says so and the
// alarm is not counted as read back.
function setAndRead(ms: number, shift: number): AlarmResult {
  let result: AlarmResult = setAlarm(new Date(ms + shift));
  result.shift_s = Math.round(shift / 1000);
  if (!result.ok || result.value === null || result.value === undefined) return result;
  const read = call(function () { return ep!.getScheduleWakeupTime(result.value as number); });
  result.set_ms = read.ok && read.value ? read.value.getTime() - shift : null;
  if (!holds(result.value as number)) {
    result = setAlarm(new Date(ms + shift));
    result.again = true;
    if (result.ok && result.value !== null && result.value !== undefined) {
      const again = call(function () { return ep!.getScheduleWakeupTime(result.value as number); });
      result.set_ms = again.ok && again.value ? again.value.getTime() - shift : null;
      result.held = holds(result.value as number);
    }
  }
  return result;
}

export function arm(ms: number): AlarmResult {
  const now = Date.now();
  const armed = (saved("alarms") || []).filter(function (a) { return a.ms > now; });
  const known = armed.filter(function (a) { return a.ms === ms; })[0];
  if (known) return { ok: true, value: "already set", set_ms: known.set_ms, id: known.id };
  const shift = panelShift();
  let result = setAndRead(ms, shift);
  if (shift) {
    // Its clock read wrong: the right time, as before, is worth a try.
    if (!result.ok) {
      const plainTry = setAndRead(ms, 0);
      plainTry.shift_s = 0;
      plainTry.shifted_error = result.error;
      result = plainTry;
    }
  }
  if (result.ok) {
    armed.push({ ms: ms, set_ms: result.set_ms ?? null, id: (result.value as number) ?? null, again: !!result.again } satisfies StoredAlarm);
    saved("alarms", armed);
  }
  return result;
}

// The spare alarm for the change after the next (Frame 434062): the
// server's backup_ms when it sends one; else a day past the wake, so a
// lost alarm still brings the frame back by itself (2026-12-21). On a
// sleep the plan's alarms are wake + checks, so the backup follows the
// last; on a stay the wakes are unplug spares, so it follows the wake.
// Tizen has no economy mode, so the app keeps its own next-day spare.
const DAY_MS = 24 * 60 * 60 * 1000;

export function backupFor(answer: NextAnswer): number | null {
  if (answer.backup_ms) return answer.backup_ms;
  if (!answer.wake_ms) return null;
  const last = answer.action === "sleep" && answer.wakes_ms && answer.wakes_ms.length
    ? answer.wakes_ms[answer.wakes_ms.length - 1]
    : answer.wake_ms;
  return last + DAY_MS;
}

/** An alarm the read-back could not confirm (Frame 434062), for the report. */
export interface ReadBack {
  ms: number;
  set_ms: number | null;
  id: number | null;
  again: boolean;
  held: boolean;
}

// Gives the ones set now, with the read-back of each, for the report.
export function spare(times: number[]): { set: (string | undefined)[]; readback: ReadBack[] } {
  const set: (string | undefined)[] = [];
  const readback: ReadBack[] = [];
  times.forEach(function (ms) {
    const a = arm(ms);
    if (a.value !== "already set") {
      set.push(a.ok ? hhmm(ms) + (a.shift_s ? " (panel clock " + a.shift_s + " s)" : "") : a.error);
      readback.push({ ms: ms, set_ms: a.set_ms ?? null, id: a.id ?? null, again: !!a.again, held: !!a.held });
    }
  });
  return { set: set, readback: readback };
}

// After a cold boot (an alarm from a sleep with the Wi-Fi off, the
// button) the launcher never starts the app, the server does over MDC
// some 80 s later (E19, 2026-11-05). So Tizen's own alarm
// manager starts the app it names when it does not run, so the panel's
// alarm of such a sleep gets one, half a minute later (the panel alarm
// rings 20-40 s early, the launcher is up ~45-60 s after it), by the
// panel's clock like the panel alarms (privilege alarm, package with it
// on). Tizen's alarms, unlike the panel's, can be removed: the old ones
// go first.
const LAUNCH_AFTER_MS = 30000;

export function launchAlarm(wakeMs: number) {
  const t = tizenApis;
  if (!t || !t.alarm || !t.application) return { ok: false, error: "no tizen.alarm" };
  const app = call(function () { return t.application!.getCurrentApplication().appInfo.id; });
  if (!app.ok) return app;
  const cleared = call(function () { return t.alarm!.removeAll(); });
  const shift = panelShift();
  const at = new Date(wakeMs + LAUNCH_AFTER_MS + shift);
  const r = call(function () { return t.alarm!.add(new t.AlarmAbsolute(at), app.value!); });
  const set = [r.ok ? at.toTimeString().slice(0, 8) : r.error];  // a list: the server counts them
  return { ok: true, app: app.value, cleared: cleared.ok ? true : cleared.error, set: set, shift_s: Math.round(shift / 1000) };
}

// A hold parks the panel's screen refresh and must not leave Tizen's own alarm
// on the list: the stale one (from a sleep before the clock was set back, or
// from a plan the app has moved past) would wake the panel again by itself —
// 2026-12-27 21:10:41, the wake the app was already up for. Frame c9d6101
// calls launchAlarms([]) on a park; Tizen's alarms can be removed, so clear
// them (sleep() sets the right one again before the panel goes down).
export function cancelTizenAlarms(): { ok: boolean; error?: string } {
  const t = tizenApis;
  if (!t || !t.alarm) return { ok: false, error: "no tizen.alarm" };
  const cleared = call(function () { return t.alarm!.removeAll(); });
  return cleared.ok ? { ok: true } : { ok: false, error: cleared.error };
}
