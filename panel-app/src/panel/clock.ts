import type { ReportData } from "../server.js";
import { saved } from "../storage.js";
import { apis } from "./apis.js";
import { call, type Result } from "./result.js";

// How far the panel's own clock (webapis.timer, the one its alarms run
// on) is from the page's. 2026-11-04 (E18): it said 2024-01-01 09:20
// while the page knew the right time, an alarm at the right time failed
// with UnknownError and one at the same distance on its clock was taken.
// Within 2 minutes it counts as right: alarms go as they always did.
const CLOCK_RIGHT_MS = 2 * 60000;

export function panelShift(): number {
  const t = apis.timer;
  if (!t) return 0;
  const now = call(function () { return t.getCurrentTime(); });
  const v = now.ok ? now.value : null;
  if (!v || !v.year || !v.month) return 0;
  const at = new Date(v.year, v.month - 1, v.day || 1, v.hour || 0, v.minute || 0, v.second || 0);
  const shift = at.getTime() - Date.now();
  return isNaN(shift) || Math.abs(shift) < CLOCK_RIGHT_MS ? 0 : shift;
}

// The panel's own clock (webapis.timer) stood at 2024-01-01 while the
// page's was right, and its alarms go by it (E18). It is set to the page's
// time (privilege devicetimer, package 2.0.6 on), at most once an hour;
// the shift in arm() stays for a package without it or a clock that
// does not take the time.
const CLOCK_SET_EVERY_MS = 60 * 60000;

// Gives the report about it, null when nothing was done.
export function setClock(): ReportData<"clock"> | null {
  const t = apis.timer;
  if (!t || !t.setCurrentTime) return null;
  const before = panelShift();
  if (!before || Date.now() - (saved("clockSetAt") || 0) < CLOCK_SET_EVERY_MS) return null;
  saved("clockSetAt", Date.now());
  const d = new Date();
  const r = call(function () {
    return t.setCurrentTime!({
      year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds()
    });
  }) as Result<void> & ReportData<"clock">;
  const after = panelShift();
  r.before_s = Math.round(before / 1000);
  r.after_s = Math.round(after / 1000);
  // Alarms set by the old clock are years back by the new one: they do
  // not ring, and the ones still wanted are set again.
  if (!after) saved("alarms", []);
  return r;
}
