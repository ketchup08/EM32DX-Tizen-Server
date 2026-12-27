import { saved } from "../storage.js";
import { ep, tizenApis } from "./apis.js";
import { panelShift } from "./clock.js";
import { call, type Result } from "./result.js";

/** An alarm set, or not: `shift_s` when it was set by the panel's own clock. */
export type AlarmResult = Result<number | string> & { shift_s?: number; shifted_error?: string };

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
  return call(function () {
    return ep!.setScheduleWakeupTime({
      year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds()
    });
  });
}

export function arm(ms: number): AlarmResult {
  const now = Date.now();
  const armed = (saved("alarms") || []).filter(function (t) { return t > now; });
  if (armed.indexOf(ms) >= 0) return { ok: true, value: "already set" };
  const shift = panelShift();
  let result = setAlarm(new Date(ms + shift));
  if (shift) {
    result.shift_s = Math.round(shift / 1000);
    // Its clock read wrong: the right time, as before, is worth a try.
    if (!result.ok) {
      const plainTry = setAlarm(new Date(ms));
      plainTry.shift_s = 0;
      plainTry.shifted_error = result.error;
      result = plainTry;
    }
  }
  if (result.ok) {
    armed.push(ms);
    saved("alarms", armed);
  }
  return result;
}

// Gives the ones set now, for the report.
export function spare(times: number[]): (string | undefined)[] {
  const set: (string | undefined)[] = [];
  times.forEach(function (ms) {
    const a = arm(ms);
    if (a.value !== "already set") {
      set.push(a.ok ? new Date(ms).toTimeString().slice(0, 5) + (a.shift_s ? " (panel clock " + a.shift_s + " s)" : "") : a.error);
    }
  });
  return set;
}

// After a cold boot (an alarm from a sleep with the Wi-Fi off, the
// button) the launcher never starts the app, the server does over MDC
// some 80 s later (E19, 2026-11-05). Test (PLAN 2.6j): Tizen's own alarm
// manager starts the app it names when it does not run, so each panel
// alarm of such a sleep gets one, half a minute later (the panel alarm
// rings 20-40 s early, the launcher is up ~45-60 s after it), by the
// panel's clock like the panel alarms (privilege alarm, package with it
// on). Tizen's alarms, unlike the panel's, can be removed: the old ones
// go first.
const LAUNCH_AFTER_MS = 30000;

export function launchAlarms(times: number[]) {
  const t = tizenApis;
  if (!t || !t.alarm || !t.application) return { ok: false, error: "no tizen.alarm" };
  const app = call(function () { return t.application!.getCurrentApplication().appInfo.id; });
  if (!app.ok) return app;
  const cleared = call(function () { return t.alarm!.removeAll(); });
  const shift = panelShift();
  const set = times.map(function (ms) {
    const at = new Date(ms + LAUNCH_AFTER_MS + shift);
    const r = call(function () { return t.alarm!.add(new t.AlarmAbsolute(at), app.value!); });
    return r.ok ? at.toTimeString().slice(0, 8) : r.error;
  });
  return { ok: true, app: app.value, cleared: cleared.ok ? true : cleared.error, set: set, shift_s: Math.round(shift / 1000) };
}
