import { ep, tizenApis } from "../panel/apis.js";
import { call } from "../panel/result.js";
import { report } from "../server.js";

// How this start came about, for the test of Tizen's alarms: the app
// control it was started with and the alarms Tizen still holds.
export function launchReport() {
  const t = tizenApis;
  if (!t || !t.application) return;
  const r: Record<string, unknown> = {};
  r.control = call(function () {
    const c = t.application!.getCurrentApplication().getRequestedAppControl();
    return c && c.appControl ? { operation: c.appControl.operation, caller: c.callerAppId } : null;
  });
  r.alarms = t.alarm ? call(function () {
    return t.alarm!.getAll().map(function (a) {
      return a.getNextScheduledDate ? String(a.getNextScheduledDate()) : String(a.id);
    });
  }) : { ok: false, error: "no tizen.alarm" };
  r.boot = ep ? call(function () { return ep!.isScheduledPlayBootReason(); }) : null;
  r.page_ms = Math.round(performance.now());
  report("launch", r);
}
