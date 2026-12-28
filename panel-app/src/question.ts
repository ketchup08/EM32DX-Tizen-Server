import type { NextAnswer } from "../../src/lib/panel-app/protocol/answer.js";
import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";
import { BUILD, CODE } from "./config.js";
import { orientation } from "./panel/orientation.js";
import { batteryLevel, charging } from "./panel/power.js";
import { readWifi, wifiAt } from "./panel/wifi.js";
import { shown } from "./picture.js";
import { delay, until } from "./run.js";
import { getJson, questionUrl, report } from "./server.js";
import { ATTEMPT_DELAY_MS, ATTEMPTS, WIFI_EVERY_MS } from "./timings.js";
import { wifiBack } from "./wifi-back.js";

export type Reply = { answer: NextAnswer; why?: undefined } | { answer?: undefined; why: string };

declare global {
  interface Window {
    /** Set by the server in front of the app code (AppPackages.appCode). */
    FRAME_PANEL_NAME?: string
  }
}


// Since when a question is on its way, all its attempts included; 0 for none.
export let askingSince = 0;
let latest = 0;

// Asks the server what to do; `why` when it could not be reached.
export async function question(reason: HelloReason, gapMs: number, signal: AbortSignal): Promise<Reply> {
  const mine = ++latest;
  askingSince = Date.now();
  try {
    const url = hello(reason, gapMs);
    for (let n = 1; ; n++) {
      const reply = await until<Reply>(signal, function (done) {
        const x = getJson<NextAnswer>(url, function (answer) { done({ answer: answer }); }, function (why) { done({ why: why }); });
        return function () { x.abort(); };
      });
      if (reply.answer || n >= ATTEMPTS) return reply;
      await delay(ATTEMPT_DELAY_MS, signal);
    }
  } finally {
    if (mine === latest) askingSince = 0;
  }
}

// A question that never ended: the next one need not wait for it.
export function forgetQuestion() {
  latest++;
  askingSince = 0;
}

function hello(reason: HelloReason, gapMs: number): string {
  const awake = reason === "poll" || reason === "retry";
  if (!awake) wifiBack();
  if (!awake || Date.now() - wifiAt > WIFI_EVERY_MS) {
    readWifi(function (data) { report("wifi", data); });
  }
  return questionUrl({
    reason: reason,
    build: BUILD,
    code: CODE,
    screen: window.innerWidth + "x" + window.innerHeight + "@" + (window.devicePixelRatio || 1),
    orientation: orientation(),
    name: window.FRAME_PANEL_NAME,
    shown: shown || "",
    now: Date.now(),
    gap: reason === "resume" || reason === "wake" ? Math.round(gapMs / 1000) : undefined,
    battery: orUndefined(batteryLevel()),
    charging: orUndefined(charging()),
  });
}

function orUndefined<T>(value: T | null): T | undefined {
  return value === null ? undefined : value;
}
