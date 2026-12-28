import type { NextAnswer } from "../../src/lib/panel-app/protocol/answer.js";
import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";
import { beforeSleep, settleMs } from "./decisions.js";
import { keysWaiting } from "./keys.js";
import { drawnAt } from "./page.js";
import { type AlarmResult, arm, forgetAlarms, launchAlarm } from "./panel/alarms.js";
import { ep } from "./panel/apis.js";
import { setClock } from "./panel/clock.js";
import { goToSleep, refreshAt, setStandby, shortAutoSleep } from "./panel/power.js";
import { displayStartedAt } from "./refresh.js";
import { delay } from "./run.js";
import { report, type ReportData } from "./server.js";
import { wifiBack } from "./wifi-back.js";

const loadedAt = Date.now();
export let sleptAt = 0;  // goToSleep() called and no question since

/** A sleep to go to, and why: "plan", as the server answered at `answeredAt`, or without it. */
export interface Sleep {
  wakeMs?: number;
  standby: NextAnswer["standby"] | null;
  why: string;
  answeredAt: number | null;
  /** The spare for the change after the next (alarms.ts backupFor): armed again here, usually "already set" (the pre-draw arming set it). */
  backupMs?: number | null;
}

// Let the refresh finish, set the alarm, sleep: in this order. Gives the
// reason to ask again instead; null when the panel goes down, or somebody
// pressed "next" (keys.ts asks then).
export async function sleep(plan: Sleep, signal: AbortSignal): Promise<HelloReason | null> {
  for (;;) {
    if (keysWaiting) return null;
    const settle = settleMs({ now: Date.now(), drawnAt: drawnAt, displayStartedAt: displayStartedAt, loadedAt: loadedAt });
    if (!settle) break;
    await delay(settle, signal);
  }
  const again = beforeSleep({ now: Date.now(), answeredAt: plan.answeredAt, wakeMs: plan.wakeMs });
  if (again) return again;

  const prepared = prepare(plan);
  // Not until(): given up here, there is something to undo first.
  await new Promise<void>(function (resolve) { report("sleep", prepared, resolve); });
  // "next" was pressed while the report was on its way (up to 10 s): stay up
  // for it, with the Wi-Fi and the auto sleep as they were.
  if (signal.aborted || keysWaiting) {
    wifiBack();
    return null;
  }
  sleptAt = Date.now();
  if (!ep) return null;
  const s = goToSleep();
  if (!s.ok) report("error", { message: "goToSleep failed", detail: s.error });
  return null;
}

// The alarm and all that goes with a sleep; gives the report about it.
function prepare(plan: Sleep): ReportData<"sleep"> {
  const wakeMs = plan.wakeMs, standby = plan.standby;
  const r: ReportData<"sleep"> & { alarm?: AlarmResult; backup?: AlarmResult } = { why: plan.why, wake: wakeMs ? new Date(wakeMs).toString() : null };
  if (!ep) return r;
  if (standby) {
    const set = setStandby(standby);
    if (set) r.standby = set;
  }
  if (wakeMs) {
    clockRight();
    r.alarm = arm(wakeMs);
    r.refresh = refreshAt(wakeMs);
    // The server tells a wake for the refresh from one by the alarm.
    r.refreshFor = wakeMs;
  }
  // One more for the change after: the frame comes back by itself the
  // next day should this sleep's alarm be lost (2026-12-21). The
  // server's backup_ms, when it sends one, is the exact change; else
  // backupFor() gave the next day. The pre-draw arming set it already,
  // so this is usually "already set".
  if (plan.backupMs) r.backup = arm(plan.backupMs);
  // An alarm boots the panel cold. Should the app not start then, it goes
  // back to sleep by itself, sooner than after its usual 20 minutes.
  if (standby === "OFF") r.autoSleep = shortAutoSleep();
  if (standby === "OFF" && wakeMs) r.launch = launchAlarm(wakeMs);
  return r;
}

// The panel's clock right, before an alarm is set by it.
export function clockRight() {
  const set = setClock();
  if (set) report("clock", set);
}

// Asking again: up after a sleep, whose alarms are gone.
export function wokeUp() {
  if (sleptAt) forgetAlarms();
  sleptAt = 0;
}
