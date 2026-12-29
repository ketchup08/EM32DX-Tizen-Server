import type { NextAnswer } from "../../src/lib/panel-app/protocol/answer.js";
import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";
import { CODE, SERVER } from "./config.js";
import { offlineRetryMs, offlineSleepMs } from "./decisions.js";
import { isDue } from "./diagnostics/once.js";
import { probe } from "./diagnostics/probe.js";
import { note } from "./page.js";
import { cancelTizenAlarms, spare } from "./panel/alarms.js";
import { ep } from "./panel/apis.js";
import { charging, plugged, rebootPanel, refreshAt } from "./panel/power.js";
import { cancelDraw, draw, forgetPicture, shown } from "./picture.js";
import { askingSince, question } from "./question.js";
import { displaying, displayStartedAt, stopDisplay } from "./refresh.js";
import { delay, until } from "./run.js";
import { report } from "./server.js";
import { clockRight, sleep, wokeUp } from "./sleep.js";
import { saved } from "./storage.js";
import { CRASH_RETRY_MS, DISPLAY_MS, MAX_WAITS, REBOOT_WAIT_MS, RELOAD_EVERY_MS } from "./timings.js";

// What the app does, in turn: ask the server, draw, let the refresh finish,
// sleep (or wait and ask again). One run at a time: a new reason to ask (a
// key, a wake) gives up the one under way, wherever it waits (run.ts). Two
// things go on by themselves, as the panel cannot do them twice at once, and
// the next run finds them: the picture on its way (picture.ts) and the
// e-paper's refresh (refresh.ts).

let current: AbortController | null = null;
let rebooting = 0;  // rebootDevice() called (ms): the panel goes down

export function isRunning(): boolean {
  return current !== null;
}

// Starts a run with a question. `gapMs`: how long the panel was down before.
export function ask(reason: HelloReason, gapMs?: number) {
  // Going down to install: no question, so no sleep either. The run that
  // restarts it asks again, should it stay up.
  if (rebooting && Date.now() - rebooting < REBOOT_WAIT_MS) return;
  rebooting = 0;
  wokeUp();
  // Never in place of a question on its way: the server may have acted on it
  // already (a start's picture is drawn again), and its answer would be lost.
  if (askingSince) return;
  if (current) current.abort();
  const mine = current = new AbortController();
  const ended = function () {
    if (current === mine) current = null;
  };
  run(reason, gapMs || 0, mine.signal).then(ended, ended);
}

// Whatever goes wrong in the cycle, it asks again a little later.
async function run(reason: HelloReason, gapMs: number, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      await cycle(reason, gapMs, signal);
      return;
    } catch (e) {
      if (signal.aborted) return;
      report("error", { message: "the cycle failed: " + String(e) });
    }
    reason = "retry";
    await delay(CRASH_RETRY_MS, signal).catch(function () { /* given up */ });
  }
}

// Ends when the panel sleeps, or the page is loaded again.
async function cycle(first: HelloReason, gapMs: number, signal: AbortSignal) {
  let reason: HelloReason | null = first;
  let waits = 0;
  while (reason) {
    const reply = await question(reason, gapMs, signal);
    const answeredAt = Date.now();
    if (!reply.answer) {
      reason = await offline(reply.why, signal);
      continue;
    }
    saved("failures", 0);
    const answer = reply.answer;

    if (reloadFor(answer.code)) return;
    if (answer.action === "reboot") {
      reason = await reboot(signal);
      continue;
    }
    // The e-paper is busy with the last picture: don't start another refresh
    // (or sleep on top of it) until its guard is over. Then ask again: this
    // answer may be out of date by that time, and drawing its picture would
    // keep the right one waiting for another refresh.
    if (displaying) {
      await delay(Math.max(0, displayStartedAt + DISPLAY_MS - Date.now()), signal);
      reason = "poll";
      continue;
    }
    if (answer.action === "stay" || answer.action === "sleep") beforeDraw(answer);
    maybeProbe(answer);
    // Started over MDC by the server: the launcher's install screen drew
    // over the picture this page remembers (2026-11-04, white after an
    // update of the server).
    if (answer.redraw) forgetPicture();
    await until<boolean>(signal, function (done) { draw(answer, done); });

    if (answer.action === "sleep") {
      waits = 0;
      await delay(2000, signal);
      reason = await sleep({ wakeMs: answer.wake_ms, standby: answer.standby, why: "plan", answeredAt: answeredAt }, signal);
      continue;
    }
    waits = answer.action === "wait" ? waits + 1 : 0;
    if (waits > MAX_WAITS) {
      waits = 0;
      reason = await offline("still waiting for a change", signal);
      continue;
    }
    await delay(answer.wait_s * 1000, signal);
    reason = answer.action === "wait" ? "retry" : "poll";
  }
}

// The server's logic changed: loads it. True when the page goes away.
function reloadFor(code: string): boolean {
  if (!code || code === CODE) return false;
  if (Date.now() - (saved("reloaded") || 0) <= RELOAD_EVERY_MS) return false;
  saved("reloaded", Date.now());
  // The new page starts white and the panel redraws it: the picture
  // has to go on it again (2026-11-04, white for 3 minutes after an
  // update of the server).
  saved("screen", null);
  location.reload();
  return true;
}

// The answer's alarms, before the draw. On the charger: spare alarms, so
// that unplugged (it sleeps at once, without the Wi-Fi) the frame wakes by
// itself (panel_app.py). On battery the plan's, while it stays up past an
// old one still to ring. Up past an old alarm: Samsung's refresh out of
// the way first. Its old minute comes round again once spare() sets the
// clock right, and drew the screen once more (2026-12-26 21:08). sleep()
// puts it back. To sleep once the picture is drawn, minutes from now: the
// alarms at once. A wake drops the panel's alarms, and the panel can go
// down before sleep() sets them: started again 6-7 min after it had gone
// to sleep (tvctx-manager, 2026-12-20 21:09 and 2026-12-24 21:10), it
// went down without a word, and on 2026-12-21 nothing rang at 21:00.
// sleep() sets them again by the plan as it is then; two alarms seconds
// apart are one wake. One alarm per change (Frame 9356c43): no spare for
// the change after the next, so the next change is not rung twice; a lost
// wake is recovered by the supervisor (startAfterAlarmMs / missedAfterMs),
// not by a spare. The on-stay unplug spares (answer.wakes_ms) stay.
function beforeDraw(answer: NextAnswer) {
  if (!ep) return;
  if (answer.action === "stay" && answer.park_ms) {
    // Park the panel's own refresh out twelve hours (Frame 98e80a): the
    // screen must not redraw itself after a change while we hold. And cancel
    // Tizen's alarms (Frame c9d6101's launchAlarms([])): the stale one would
    // wake the panel again while we hold; sleep() sets the right one before
    // the panel goes down. Report both with the park.
    const parked = refreshAt(answer.park_ms)
    report("parked", {
      until: new Date(answer.park_ms).toString(),
      refresh: parked,
      tizen: cancelTizenAlarms(),
    });
  }
  if (answer.wake_ms) {
    clockRight();
    const { set, readback } = spare([answer.wake_ms].concat(answer.wakes_ms || []));
    if (set.length) report("alarm", { spare: set, readback: readback });
  }
}

// The probe only on the charger, by what the panel says itself.
function maybeProbe(answer: NextAnswer) {
  if (answer.action === "stay" && charging() && isDue("probed")) setTimeout(probe, 5000);
}

// No server: sleep and try again later, a bit later each time. On the
// charger the app never sleeps: it stays up and asks again in a minute or
// so. A server restarted for an update is away ~50 s, and a sleep then
// left the frame down with no alarm that rang (2026-11-03, 22:56: silent
// until the button). Gives the reason to ask again, null when it sleeps.
async function offline(why: string, signal: AbortSignal): Promise<HelloReason | null> {
  const failures = (saved("failures") || 0) + 1;
  saved("failures", failures);
  if (!shown) note("The panel cannot reach the server " + SERVER);
  if (plugged()) {
    await delay(offlineRetryMs(failures), signal);
    return "retry";
  }
  return sleep({ wakeMs: Date.now() + offlineSleepMs(failures), standby: null, why: "offline: " + why, answeredAt: null }, signal);
}

// A newer package is on the server: the launcher installs it as the panel
// boots (and does not start it; the server does over MDC, E16).
// The panel takes a while to go down after rebootDevice() and the page
// runs on: a question timing out then put it to sleep instead, with no
// alarm, on the charger (2026-11-04 18:59, white until the button).
// Still up after REBOOT_WAIT_MS, it did not go down: ask again.
async function reboot(signal: AbortSignal): Promise<HelloReason> {
  stopDisplay();
  cancelDraw();
  saved("screen", null);  // the boot and the install draw over it
  rebooting = Date.now();
  await until<void>(signal, function (done) { report("reboot", {}, done); });
  const r = rebootPanel();
  if (!r.ok) {
    rebooting = 0;
    report("error", { message: "rebootDevice failed", detail: r.error });
    await delay(60000, signal);
    return "retry";
  }
  await delay(REBOOT_WAIT_MS, signal);
  rebooting = 0;
  return "retry";
}
