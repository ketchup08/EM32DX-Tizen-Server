import { ask, isRunning } from "./cycle.js";
import { keysWaiting } from "./keys.js";
import { keepAwake, wokenByAlarm } from "./panel/power.js";
import { cancelDraw, drawing } from "./picture.js";
import { askingSince, forgetQuestion } from "./question.js";
import { report } from "./server.js";
import { sleptAt } from "./sleep.js";
import { ASLEEP_GAP_MS, AWAKE_EVERY_MS, DRAW_STUCK_MS, STILL_UP_MS, STUCK_MS } from "./timings.js";

let last = Date.now();
let keptAwakeAt = 0;
let awakeTold = "";  // what keepAwake() last gave, reported when it changes

// Every HEARTBEAT_MS: a gap is how a wake is noticed, and what got stuck is
// started again.
export function heartbeat() {
  const now = Date.now();
  const gap = now - Math.max(last, sleptAt);  // how long the panel was down
  last = now;
  let stuck = "", since = now;
  if (askingSince && now - askingSince > STUCK_MS) {
    stuck = "a question never ended";
    since = askingSince;
    forgetQuestion();
  } else if (drawing && now - drawing.since > DRAW_STUCK_MS) {
    stuck = "a picture was never drawn";
    since = drawing.since;
    cancelDraw();
  } else if (!isRunning() && !keysWaiting && !sleptAt) {
    // A run ends only with a sleep or for a key: whatever broke, go on.
    stuck = "nothing was going on";
  }
  if (stuck) report("error", { message: stuck, since: new Date(since).toString() });
  if (gap > ASLEEP_GAP_MS) {
    ask(wokenByAlarm() ? "wake" : "resume", gap);
  } else if (sleptAt && now - sleptAt > STILL_UP_MS) {
    ask("up");
  } else if (stuck) {
    ask("retry");
  }
  // After a wake's question, which ends the sleep (sleptAt).
  if (!sleptAt && now - keptAwakeAt >= AWAKE_EVERY_MS) stayAwake();
}

// Here and not in the cycle: that may wait longer than the auto sleep takes.
// At the start too: the panel may have been up for minutes by then, and went
// down seconds after it (2026-12-27 20:13).
export function stayAwake() {
  keptAwakeAt = Date.now();
  const kept = keepAwake();
  if (!kept) return;
  const told = kept.ok ? "ok" : String(kept.error);
  if (told !== awakeTold) report("auto-sleep", { reset: kept });
  awakeTold = told;
}
