import { saved } from "../storage.js";
import { apis, ep } from "./apis.js";
import { call, type Result } from "./result.js";

// Woken by an alarm with nothing new, the panel is left alone and goes
// back to sleep after this much idleness (20 minutes as set by hand).
// 5 minutes until 2026-11-05: an empty check cost ~1% of the battery
// ("a check without a new picture costs quite a lot now"). Not
// shorter: at a wake that needs it the app starts up to ~90 s after the
// panel (Tizen's alarm, 22:20 that evening), and has to beat this. A
// panel refusing it keeps the old value. Samsung documents only OFF, 3MIN,
// 5MIN, 10MIN, 20MIN, 30MIN, 60MIN: "2MIN" threw TypeMismatchError
// (2026-11-05 23:02), and this panel (firmware 1130.7) refused "3MIN" too
// with UnknownError (23:48). Tried again twice per sleep (from
// 2026-11-06, maybe a passing fault): not passing, both panels refused it
// at every sleep (40 of 40, 2026-12-18 to 12-20), so 5 minutes it is.
const AUTO_SLEEP = "5MIN";
const AUTO_SLEEP_TRIES = 2;
const AUTO_SLEEP_FALLBACK = "10MIN";
// Restored when the panel refuses its own old value: one read 65 minutes,
// and "65MIN" threw TypeMismatchError at every wake (2026-12-27).
const AUTO_SLEEP_USUAL = "20MIN";

// The battery from webapis.deviced (tizen.systeminfo fails on the panel,
// and after a wake may never call back); without it the server reads MDC.
export function batteryLevel(): number | null {
  const d = apis.deviced;
  const level = d ? call(function () { return d.getBatteryCapacity(); }) : null;
  // A whole number, or the server refuses the question.
  const percent = level && level.ok && level.value !== null ? Math.round(Number(level.value)) : NaN;
  return isNaN(percent) ? null : percent;
}

// The charger is in; null when the panel does not say.
export function charging(): boolean | null {
  const d = apis.deviced;
  const source = d ? call(function () { return d.getBatteryPowerSource(); }) : null;
  return source && source.ok && source.value ? source.value !== "NO_CHARGER" : null;
}

// On the charger, else the last reading: a failed one (the panel going
// down for a reboot, 2026-11-04 19:00) is no reason to sleep there. Null
// when it was never known.
export function plugged(): boolean | null {
  const now = charging();
  if (now !== null) {
    saved("plugged", now);
    return now;
  }
  const last = saved("plugged");
  return typeof last === "boolean" ? last : null;
}

// Up again after a sleep with the Wi-Fi off: back on in standby, so that
// Wake-on-LAN reaches the panel should it fall asleep on its own (E16).
// Null when it is on.
export function standbyBack(): Result<void> | null {
  if (!ep) return null;
  const now = call(function () { return ep!.getNetworkStandby(); });
  return now.ok && now.value === "OFF" ? call(function () { return ep!.setNetworkStandby("ON"); }) : null;
}

// ...and the auto sleep back to what it was. Null when it was not changed.
export function autoSleepBack(): { restored: string; result: Result<void>; refused?: string } | null {
  const before = ep ? saved("autoSleep") : null;
  if (!before) return null;
  let restored = before;
  let result = call(function () { return ep!.setAutoSleepTime(before); });
  if (!result.ok) {
    restored = AUTO_SLEEP_USUAL;
    result = call(function () { return ep!.setAutoSleepTime(AUTO_SLEEP_USUAL); });
  }
  if (result.ok) saved("autoSleep", null);
  return restored === before ? { restored: restored, result: result } : { restored: restored, result: result, refused: before };
}

// Up on the charger: the countdown of the auto sleep starts again, or it takes
// the panel down under the running app, the Wi-Fi off, until the next spare
// alarm (2026-12-27: 5 minutes after every wake). The setting stays as it is:
// unplugged, or without the app, the panel still goes to sleep by itself. Null
// when it is not on the charger, or does not say.
export function keepAwake(): Result<void> | null {
  if (!ep || !charging()) return null;
  return call(function () { return ep!.resetAutoSleepTime(); });
}

// The network standby for a sleep; null when it is that already.
export function setStandby(mode: string): Result<void> | null {
  const now = call(function () { return ep!.getNetworkStandby(); });
  return now.ok && now.value === mode ? null : call(function () { return ep!.setNetworkStandby(mode); });
}

// getAutoSleepTime() says minutes (20), the setter wants "20MIN" or "OFF".
export function shortAutoSleep() {
  const now = call(function () { return ep!.getAutoSleepTime(); });
  if (!now.ok || now.value === null) return now;
  const minutes = Number(now.value);
  if (!saved("autoSleep")) saved("autoSleep", minutes > 0 ? minutes + "MIN" : "OFF");
  let set: Result<void> | undefined, read: Result<number | string> | undefined, errors: unknown[] = [];
  for (let i = 0; i < AUTO_SLEEP_TRIES; i++) {
    set = call(function () { return ep!.setAutoSleepTime(AUTO_SLEEP); });
    read = call(function () { return ep!.getAutoSleepTime(); });
    if (set.ok && read.ok && Number(read.value) === parseInt(AUTO_SLEEP, 10)) {
      return { ok: true, value: AUTO_SLEEP, tries: i + 1, errors: errors };
    }
    errors.push(set.ok ? "read " + (read.ok ? read.value : read.error) : set.error);
  }
  const back = call(function () { return ep!.setAutoSleepTime(AUTO_SLEEP_FALLBACK); });
  return { ok: back.ok, value: AUTO_SLEEP_FALLBACK, refused: AUTO_SLEEP, errors: errors, read: read, error: back.error };
}

// Samsung's daily screen refresh (03:00 out of the box) wakes the panel
// on its own, also from a sleep with the Wi-Fi off (2026-10-31: up for
// 5 minutes at 03:00 before a 07:00 alarm). Moved to the time of a wake
// that happens anyway, the alarm of the sleep, where the app runs and waits
// for the refresh: a sleep in the middle of it left the screen a flat yellow
// (2026-11-05 21:00).
export function refreshAt(ms: number): Result<void> | null {
  const d = new Date(ms);
  const now = call(function () { return ep!.getScreenRefreshTime(); });
  if (now.ok && now.value && Number(now.value.hour) === d.getHours() &&
      Number(now.value.minute) === d.getMinutes()) return null;
  return call(function () {
    return ep!.setScreenRefreshTime({ hour: d.getHours(), minute: d.getMinutes() });
  });
}

export function goToSleep(): Result<void> {
  return call(function () { return ep!.goToSleep(); });
}

// The last boot or wake was by an alarm of the panel.
export function wokenByAlarm(): boolean {
  const alarm = ep ? call(function () { return ep!.isScheduledPlayBootReason(); }) : null;
  return !!(alarm && alarm.ok && Number(alarm.value) === 1);
}

export function rebootPanel(): Result<void> {
  const sc = apis.systemcontrol;
  return sc ? call(function () { return sc.rebootDevice(); }) : { ok: false, error: "no systemcontrol" };
}
