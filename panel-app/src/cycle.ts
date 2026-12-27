import type { NextAnswer } from "../../src/lib/panel-app/protocol/answer.js";
import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";
import { BUILD, CODE, SERVER } from "./config.js";
import { probe } from "./diagnostics/probe.js";
import { drawnAt, note } from "./page.js";
import { type AlarmResult, arm, forgetAlarms, launchAlarms, spare } from "./panel/alarms.js";
import { ep } from "./panel/apis.js";
import { setClock } from "./panel/clock.js";
import { orientation } from "./panel/orientation.js";
import {
  autoSleepBack, batteryLevel, charging, goToSleep, plugged, rebootPanel, refreshAt, setStandby, shortAutoSleep,
  standbyBack, wokenByAlarm,
} from "./panel/power.js";
import { readWifi, wifiAt } from "./panel/wifi.js";
import { cancelDraw, draw, drawing, forgetPicture, shown } from "./picture.js";
import { displaying, displayStartedAt, stopDisplay } from "./refresh.js";
import { getJson, report, type ReportData } from "./server.js";
import { saved } from "./storage.js";
import {
  ASLEEP_GAP_MS, ATTEMPT_DELAY_MS, ATTEMPTS, DISPLAY_MS, DRAW_STUCK_MS, MAX_WAITS, MIN_AHEAD_MS, OFFLINE_RETRIES,
  PLAN_FRESH_MS, REBOOT_WAIT_MS, RELOAD_EVERY_MS, SETTLE_MS, START_SETTLE_MS, STILL_UP_MS, STUCK_MS, WIFI_EVERY_MS,
} from "./timings.js";

// What the app does, in turn: ask the server, draw, let the refresh finish,
// sleep (or wait and ask again).

let busy = false;
let rebooting = 0;  // rebootDevice() called (ms): the panel goes down
let busySince = 0;
let gap = 0;  // the last heartbeat gap: how long the panel was down
let waits = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let last = Date.now();
let keysWaiting = 0;  // "next" pressed and not asked about yet
let goingToSleep = false;  // the sleep is reported, goToSleep() comes next
let plannedAt = 0;  // when the answer with the sleep plan came
const loadedAt = Date.now();
let sleptAt = 0;  // goToSleep() called and no question since

// The app's next step, in place of the one waiting: there is only one.
function schedule(fn: () => void, ms: number) {
  clearTimeout(timer);
  timer = setTimeout(function () {
    timer = undefined;
    fn();
  }, ms);
}

function unschedule() {
  clearTimeout(timer);
  timer = undefined;
}

// As a sleep with the Wi-Fi off changed it, back to how it was.
function wifiBack() {
  const standby = standbyBack();
  if (standby) report("standby", { restored: standby });
  const autoSleep = autoSleepBack();
  if (autoSleep) report("auto-sleep", autoSleep);
}

// The panel's clock right, before an alarm is set by it.
function clockRight() {
  const set = setClock();
  if (set) report("clock", set);
}

function batteryQuery(): string {
  const level = batteryLevel(), source = charging();
  return (level !== null ? "&battery=" + level : "") + (source !== null ? "&charging=" + source : "");
}

export function ask(reason: HelloReason) {
  // Going down to install: no question, so no sleep either.
  const left = rebooting ? rebooting + REBOOT_WAIT_MS - Date.now() : 0;
  if (left > 0) {
    schedule(function () { ask("retry"); }, left);
    return;
  }
  rebooting = 0;
  if (sleptAt) forgetAlarms();  // down and up again since: gone
  sleptAt = 0;
  if (busy) return;
  busy = true;
  busySince = Date.now();
  unschedule();
  if (reason !== "poll" && reason !== "retry") wifiBack();
  if ((reason !== "poll" && reason !== "retry") || Date.now() - wifiAt > WIFI_EVERY_MS) {
    readWifi(function (data) { report("wifi", data); });
  }
  const q = "reason=" + reason + "&build=" + encodeURIComponent(BUILD) +
    "&code=" + encodeURIComponent(CODE) +
    "&screen=" + window.innerWidth + "x" + window.innerHeight + "@" + (window.devicePixelRatio || 1) +
    "&orientation=" + encodeURIComponent(orientation()) +
    "&shown=" + encodeURIComponent(shown || "") +
    "&now=" + Date.now() +
    (reason === "resume" || reason === "wake" ? "&gap=" + Math.round(gap / 1000) : "") +
    batteryQuery();
  attempt(q, 1);
}

function attempt(q: string, n: number) {
  getJson<NextAnswer>(SERVER + "/panel/next?" + q, function (answer) {
    busy = false;
    plannedAt = Date.now();
    saved("failures", 0);
    act(answer);
  }, function (why) {
    if (n < ATTEMPTS) {
      setTimeout(function () { attempt(q, n + 1); }, ATTEMPT_DELAY_MS);
      return;
    }
    busy = false;
    offline(why);
  });
}

// No server: sleep and try again later, a bit later each time. On the
// charger the app never sleeps: it stays up and asks again in a minute or
// so. A server restarted for an update is away ~50 s, and a sleep then
// left the frame down with no alarm that rang (2026-11-03, 22:56: silent
// until the button, "Na baterii, bez Wi-Fi" on the phone).
function offline(why: string) {
  const failures = (saved("failures") || 0) + 1;
  saved("failures", failures);
  if (!shown) note("The panel cannot reach the server " + SERVER);
  if (plugged()) {
    schedule(function () { ask("retry"); }, Math.min(failures, OFFLINE_RETRIES) * 60000);
    return;
  }
  const minutes = Math.min(15 * Math.pow(2, failures - 1), 360);
  sleep(Date.now() + minutes * 60000, null, "offline: " + why);
}

function act(answer: NextAnswer) {
  if (answer.code && answer.code !== CODE) {
    const reloaded = saved("reloaded") || 0;
    if (Date.now() - reloaded > RELOAD_EVERY_MS) {
      saved("reloaded", Date.now());
      // The new page starts white and the panel redraws it: the picture
      // has to go on it again (2026-11-04, white for 3 minutes after an
      // update of the server).
      saved("screen", null);
      location.reload();  // the server's logic changed
      return;
    }
  }
  if (answer.action === "reboot") return reboot();
  // The e-paper is busy with the last picture: don't start another refresh
  // (or sleep on top of it) until its guard is over. Then ask again: this
  // answer may be out of date by that time, and drawing its picture would
  // keep the right one waiting for another refresh.
  if (displaying) {
    const wait = Math.max(0, displayStartedAt + DISPLAY_MS - Date.now());
    schedule(function () { ask("poll"); }, wait);
    return;
  }
  // On the charger: spare alarms, so that unplugged (it sleeps at once,
  // without the Wi-Fi) the frame wakes by itself (panel_app.py).
  if (answer.action === "stay" && ep && answer.wake_ms) {
    clockRight();
    const set = spare([answer.wake_ms].concat(answer.wakes_ms || []));
    if (set.length) report("alarm", { spare: set });
  }
  // The probe only on the charger: "stay" is also a frame kept awake
  // from the iOS app on battery.
  if (answer.action === "stay" && charging() && saved("probed") !== CODE) setTimeout(probe, 5000);
  // Started over MDC by the server: the launcher's install screen drew
  // over the picture this page remembers (2026-11-04, white after an
  // update of the server).
  if (answer.redraw) forgetPicture();
  draw(answer, function () {
    if (answer.action === "wait" || answer.action === "stay") {
      waits = answer.action === "wait" ? waits + 1 : 0;
      if (waits > MAX_WAITS) {
        waits = 0;
        offline("still waiting for a change");
        return;
      }
      schedule(function () {
        ask(answer.action === "wait" ? "retry" : "poll");
      }, answer.wait_s * 1000);
      return;
    }
    waits = 0;
    schedule(function () {
      sleep(answer.wake_ms, answer.standby, "plan", answer.wakes_ms);
    }, 2000);
  });
}

// A newer package is on the server: the launcher installs it as the panel
// boots (and does not start it; the server does over MDC, E16).
// The panel takes a while to go down after rebootDevice() and the page
// runs on: a question timing out then put it to sleep instead, with no
// alarm, on the charger (2026-11-04 18:59, white until the button).
// Still up after REBOOT_WAIT_MS, it did not go down: ask again.
function reboot() {
  stopDisplay();
  cancelDraw();
  saved("screen", null);  // the boot and the install draw over it
  unschedule();
  rebooting = Date.now();
  report("reboot", {}, function () {
    const r = rebootPanel();
    if (!r.ok) {
      rebooting = 0;
      report("error", { message: "rebootDevice failed", detail: r.error });
      schedule(function () { ask("retry"); }, 60000);
      return;
    }
    schedule(function () { ask("retry"); }, REBOOT_WAIT_MS);
  });
}

// Show, let the refresh finish, set the alarm, sleep: in this order.
function sleep(wakeMs: number | undefined, standby: NextAnswer["standby"] | null, why: string, more?: number[]) {
  if (busy || keysWaiting) return;  // a question is on its way: its answer decides
  // Wait for the e-paper refresh this picture started, not just the last
  // screen change: the sleep must not cut the refresh (E16).
  const settle = Math.max(drawnAt + SETTLE_MS, displayStartedAt + DISPLAY_MS, loadedAt + START_SETTLE_MS) - Date.now();
  if (settle > 0) {
    schedule(function () { sleep(wakeMs, standby, why, more); }, settle);
    return;
  }
  if (why === "plan" && Date.now() - plannedAt > PLAN_FRESH_MS) {
    ask("poll");  // the plan may have changed while the refresh settled
    return;
  }
  if (wakeMs && wakeMs - Date.now() < MIN_AHEAD_MS) {
    ask("late");  // a long download: the next change is (almost) here
    return;
  }
  const r: ReportData<"sleep"> & { alarm?: AlarmResult } = { why: why, wake: wakeMs ? new Date(wakeMs).toString() : null };
  if (ep) {
    if (standby) {
      const set = setStandby(standby);
      if (set) r.standby = set;
    }
    if (wakeMs) {
      clockRight();
      r.alarm = arm(wakeMs);
      const refreshFor = more && more.length ? more[more.length - 1] : wakeMs;
      r.refresh = refreshAt(refreshFor);
      // The server puts an empty check to sleep over MDC only when it
      // knows no refresh rides on it.
      r.refreshFor = refreshFor;
    }
    if (more && more.length) {
      r.more = more.map(function (ms) {
        const a = arm(ms);
        return a.ok ? new Date(ms).toTimeString().slice(0, 5) : a.error;
      });
      r.shift_s = r.alarm && r.alarm.shift_s;
    }
    // An alarm the server does not start the app for (a check with
    // nothing new, one set before a rest) boots the panel cold: it goes
    // back to sleep by itself, sooner than after its usual 20 minutes.
    if (standby === "OFF") r.autoSleep = shortAutoSleep();
    // Tizen's alarm starts the app only at the last one, which the server
    // would start it for anyway: at a check with nothing new the panel has
    // to go back to sleep untouched, a start there draws a white page over
    // the picture (2026-11-05, white all night).
    if (standby === "OFF" && wakeMs) r.launch = launchAlarms([more && more.length ? more[more.length - 1] : wakeMs]);
  }
  goingToSleep = true;
  report("sleep", r, function () {
    goingToSleep = false;
    // "next" was pressed while the report was on its way (up to 10 s): stay
    // up for it, with the Wi-Fi and the auto sleep as they were.
    if (busy || keysWaiting) return wifiBack();
    last = Date.now();
    sleptAt = Date.now();
    if (!ep) return;
    const s = goToSleep();
    if (!s.ok) report("error", { message: "goToSleep failed", detail: s.error });
  });
}

export function heartbeat() {
  const now = Date.now();
  gap = now - last;
  last = now;
  let stuck = "", since = last;
  if (busy && now - busySince > STUCK_MS) {
    stuck = "a question never ended";
    since = busySince;
    busy = false;
  } else if (drawing && now - drawing.since > DRAW_STUCK_MS) {
    stuck = "a picture was never drawn";
    since = drawing.since;
    cancelDraw();
  } else if (!busy && !drawing && !timer && !keysWaiting && !goingToSleep && !rebooting && !sleptAt) {
    // Every step has to lead to the next one: whatever broke, go on.
    stuck = "nothing was going on";
  }
  if (stuck) report("error", { message: stuck, since: new Date(since).toString() });
  if (gap > ASLEEP_GAP_MS) {
    ask(wokenByAlarm() ? "wake" : "resume");
  } else if (sleptAt && now - sleptAt > STILL_UP_MS) {
    ask("up");
  } else if (stuck) {
    ask("retry");
  }
}

// The "next" button was pressed: until askForKeys() the panel stays up.
export function keyPressed() {
  keysWaiting++;
}

// Asked once for presses in a row, and after a question already on its
// way, whose answer may be from before the press.
export function askForKeys() {
  if (busy) {
    setTimeout(askForKeys, 1000);
    return;
  }
  if (--keysWaiting === 0) ask("poll");
}
