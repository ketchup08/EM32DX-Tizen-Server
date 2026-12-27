import type { NextAnswer } from "../src/lib/panel-app/protocol/answer.js";
import type { HelloReason } from "../src/lib/panel-app/protocol/hello.js";
import type { KnownEvent, ReportOf } from "../src/lib/panel-app/protocol/report.js";

// Frame app for the panel (Samsung "Custom" source, docs/WAKE.md E16).
//
// At every start and every wake: ask the server what to show (/panel/next),
// draw it, set the panel's own alarm for the next wake and go to sleep. The
// panel resumes the page after a wake instead of reloading it, so a gap in
// the heartbeat is how a wake is noticed. Alarms cannot be cancelled and the
// launcher sometimes restarts the app as it goes to sleep: nothing is
// planned here, every wake just asks again.
//
// A sleep with the Wi-Fi off ends in a cold boot, and the server starts the
// app only when there is something new (panel_app.py): so before it the app
// sets the alarms for all the checks up to the next change, and a picture
// already on the screen is never drawn again.

// Only types are imported from the server (the protocol): the build
// (panel-app/vite-plugin.ts) turns this file into the one app.js the panel
// loads.

declare global {
  interface Window {
    /** config.js in the package: the server's URL for this panel, and the package's version. */
    FRAME_SERVER: string;
    FRAME_BUILD?: string;
    /** The version of this code, put in front of it by the server. */
    FRAME_CODE?: string;
    FrameApp?: { ask: (reason: HelloReason) => void; version: string };
  }
  interface Screen {
    /** Tizen: takes the package's launch screen away. */
    show?: () => void;
  }
  interface WindowEventMap {
    tizenhwkey: KeyboardEvent;
  }
  interface KeyboardEvent {
    /** Tizen's hardware keys ("tizenhwkey"). */
    keyName?: string;
  }
}

/** A date and time as webapis.timer and webapis.epaper take and give it. */
interface PanelTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

// Samsung's and Tizen's APIs, as far as this app uses them. No published
// typings cover webapis.epaper and webapis.deviced; a module can be missing
// (an older firmware, a privilege not granted), so each one is optional.
interface EpaperApi {
  getNetworkStandby(): string;
  setNetworkStandby(mode: string): void;
  /** Minutes; the setter wants "20MIN" or "OFF". */
  getAutoSleepTime(): number | string;
  setAutoSleepTime(time: string): void;
  getScreenRefreshTime(): { hour: number | string; minute: number | string };
  setScreenRefreshTime(time: { hour: number; minute: number }): void;
  /** Gives the alarm's id. */
  setScheduleWakeupTime(time: PanelTime): number;
  getScheduleWakeupTime(id: number): unknown;
  cancelScheduleWakeupTime(id: number): void;
  isScheduledPlayBootReason(): number | string | boolean;
  goToSleep(): void;
}

interface DevicedApi {
  getBatteryCapacity(): number | string;
  getBatteryPowerSource(): string;
  addBatteryCapacityListener(listener: (...args: unknown[]) => void): unknown;
  addChargingStatusListener(listener: (...args: unknown[]) => void): unknown;
}

interface SystemControlApi {
  getOnScreenMenuOrientation(): string;
  rebootDevice(): void;
}

interface NetworkApi {
  getWiFiSignalStrengthLevel(): number | string;
  getWiFiSsid(): string;
  getIp(): string;
  getWiFiFrequency(): number | string;
  getMac(): string;
}

interface TimerApi {
  getCurrentTime(): Partial<PanelTime>;
  setCurrentTime?(time: PanelTime): void;
}

interface WebApis {
  epaper?: EpaperApi;
  deviced?: DevicedApi;
  systemcontrol?: SystemControlApi;
  network?: NetworkApi;
  timer?: TimerApi;
  productinfo?: object;
  remotepower?: object;
}

interface TizenApplicationInfo {
  id: string;
  packageId: string;
}

interface TizenApplicationApi {
  getCurrentApplication(): {
    appInfo: TizenApplicationInfo;
    contextId: string;
    getRequestedAppControl(): { appControl?: { operation: string }; callerAppId: string } | null;
  };
  getAppInfo(id: string): TizenApplicationInfo;
  getAppsContext(ok: (contexts: { appId: string }[]) => void, fail: (error: unknown) => void): void;
  getAppMetaData(id: string): { key: string; value: string }[];
  getAppCerts(id: string): { type: string }[];
}

interface TizenWifi {
  signalStrength: number;
  ssid: string;
  ipAddress: string;
  status: string;
}

interface TizenSystemInfoApi {
  getTotalMemory(): number;
  getAvailableMemory(): number;
  getPropertyValue(property: "WIFI_NETWORK", ok: (value: TizenWifi) => void, fail: (error?: { message?: string }) => void): void;
  getPropertyValue(property: string, ok: (value: unknown) => void, fail: (error?: { message?: string }) => void): void;
}

interface Tizen {
  application?: TizenApplicationApi;
  alarm?: {
    add(alarm: object, appId: string): void;
    getAll(): { id: string; getNextScheduledDate?: () => Date | null }[];
    removeAll(): void;
  };
  AlarmAbsolute: new (date: Date) => object;
  systeminfo?: TizenSystemInfoApi;
  sensorservice?: { getAvailableSensors(): string[] };
  package: {
    getPackageInfo(id: string): {
      id: string;
      name: string;
      version: string;
      type: string;
      appIds: string[];
      preloaded: boolean;
      removable: boolean;
      totalSize: number;
    };
  };
}

declare const webapis: WebApis;
declare const tizen: Tizen;

/** What a call of the panel's API gave: its value (null for none), or why it threw. */
type Result<T = unknown> = { ok: true; value: T | null; error?: undefined } | { ok: false; error: string; value?: undefined };

/** An alarm set, or not: `shift_s` when it was set by the panel's own clock. */
type AlarmResult = Result<number | string> & { shift_s?: number; shifted_error?: string };

/** What the app keeps across starts (localStorage, "frame." + key). */
interface Saved {
  screen: { file_id: string; build: string; orientation?: string } | null;
  alarms: number[] | null;
  autoSleep: string | null;
  failures: number;
  reloaded: number;
  plugged: boolean;
  clockSetAt: number;
  probed: string;
  players: string;
}

/** A picture on its way to the page. */
interface Drawing {
  fileId: string;
  /** The screen's orientation it is for. */
  drawFor: string;
  since: number;
  request?: XMLHttpRequest;
  done: (drawn: boolean) => void;
}

/** The reports the server only logs or shows; the ones it acts on are the protocol's (KnownEvent). */
type LogEvent =
  | "alarm" | "auto-sleep" | "battery" | "displayed" | "error" | "key" | "launch" | "probe" | "progress"
  | "standby" | "visibility" | "wifi";

type ReportData<E extends KnownEvent | LogEvent> = Record<string, unknown> &
  (E extends KnownEvent ? Omit<ReportOf<E>, "event"> : unknown);

(function () {
  if (window.FrameApp) return;

  const SERVER = window.FRAME_SERVER;
  const BUILD = window.FRAME_BUILD || "";
  const CODE = window.FRAME_CODE || "local";
  const HEARTBEAT_MS = 15000;
  const ASLEEP_GAP_MS = 45000;
  // After a change of the screen the panel prepares ~10 s and redraws ~30 s.
  // The app cannot hear the e-paper finish, so it reports "shown" when the
  // picture is on the page and "displayed" DISPLAY_MS later, and sleeps only
  // after that: a sleep mid-refresh left a half-drawn grey screen and lost
  // the alarm (E16). DISPLAY_MS is a guard, not a measurement (a full
  // refresh on a weak panel can take longer); the sleep waits for the same
  // guard, so the two never disagree.
  const DISPLAY_MS = 90000;
  const SETTLE_MS = 90000;  // was 60 s: the sleep waits for the display guard
  // Started by the launcher (a cold start, or a start over MDC), the panel
  // first redraws Samsung's install screen and only then the page: the
  // picture shown 10 s after the start began to refresh 70 s later, and a
  // sleep 60 s after it cut the refresh short (2026-10-30, a purple, half
  // drawn picture). Sleep no sooner than this after the page loaded.
  const START_SETTLE_MS = 150000;
  // An alarm this close by the time the app may sleep: ask again instead.
  // JS runs up to ~130 s after goToSleep() and an alarm due before the
  // panel is really down is lost (E16), so keep a margin of 4 minutes.
  const MIN_AHEAD_MS = 4 * 60000;
  // A plan older than this when the app may finally sleep (it waited for the
  // refresh to settle, up to 150 s after a start): ask once more first. A
  // change time added meanwhile was missed (2026-11-06 21:14, 21:30 added a
  // minute after the start's answer, the sleep at 21:15 set 12:00).
  const PLAN_FRESH_MS = 30000;
  // Woken by an alarm with nothing new, the panel is left alone and goes
  // back to sleep after this much idleness (20 minutes as set by hand).
  // 5 minutes until 2026-11-05: an empty check cost ~1% of the battery
  // (Mateusz: "sprawdzenie bez zmiany obrazu teraz sporo kosztuje"). Not
  // shorter: at a wake that needs it the app starts up to ~90 s after the
  // panel (Tizen's alarm, 22:20 that evening), and has to beat this. A
  // panel refusing it keeps the old value. Samsung documents only OFF, 3MIN,
  // 5MIN, 10MIN, 20MIN, 30MIN, 60MIN: "2MIN" threw TypeMismatchError
  // (2026-11-05 23:02), and this panel (firmware 1130.7) refused "3MIN" too
  // with UnknownError (23:48). Tried again twice per sleep (Mateusz
  // 2026-11-06: maybe a passing fault): not passing, both panels refused it
  // at every sleep (40 of 40, 2026-12-18 to 12-20), so 5 minutes it is.
  const AUTO_SLEEP = "5MIN";
  const AUTO_SLEEP_TRIES = 2;
  const AUTO_SLEEP_FALLBACK = "10MIN";
  const ATTEMPTS = 4;
  const ATTEMPT_DELAY_MS = 5000;
  // On the charger without the server: ask again after 1, 2, ... minutes, at
  // most this many.
  const OFFLINE_RETRIES = 5;
  // "wait" answers in a row before giving up on the server for now.
  const MAX_WAITS = 30;
  const RELOAD_EVERY_MS = 10 * 60000;
  // The panel's Wi-Fi is weak (60-215 KB/s, E16): a picture may take minutes.
  const DOWNLOAD_TIMEOUT_MS = 5 * 60000;
  const PROGRESS_EVERY_MS = 2000;
  // The Wi-Fi is read at every start and wake, and on the charger this often.
  const WIFI_EVERY_MS = 5 * 60000;
  const WIFI_TIMEOUT_MS = 10000;

  // A question with no answer this long (a request that never ended): ask
  // again instead of waiting for it forever.
  const STUCK_MS = 2 * 60000;
  // Still running this long after goToSleep() (JS runs on up to ~130 s while
  // the panel goes down, E16): the panel stayed up, or magic packets woke it
  // again seconds after it went down, a gap too short to notice (2026-11-01,
  // a picture sent right after a status check: silent until the button).
  // Ask again instead of waiting for a wake that already happened.
  const STILL_UP_MS = 4 * 60000;
  // A picture neither drawn nor failed this long after its download began.
  const DRAW_STUCK_MS = DOWNLOAD_TIMEOUT_MS + 60000;
  // Asked this long after the "next" button was reported.
  const KEY_ASK_MS = 3000;

  const ep = (typeof webapis !== "undefined" && webapis.epaper) ? webapis.epaper : null;
  let busy = false;
  let rebooting = 0;  // rebootDevice() called (ms): the panel goes down
  const REBOOT_WAIT_MS = 5 * 60000;  // still up after this: ask again
  let busySince = 0;
  let gap = 0;  // the last heartbeat gap: how long the panel was down
  let waits = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Date.now();
  let drawnAt = 0;  // the last change of the screen
  let displaying = false;  // the e-paper refresh after the last picture is running
  let displayStartedAt = 0;
  let displayTimer: ReturnType<typeof setTimeout> | null = null;
  let displayToken = 0;
  // The picture being downloaded and put on the page; a newer one takes its
  // place, and then this one is dropped.
  let drawing: Drawing | null = null;
  let keysWaiting = 0;  // "next" pressed and not asked about yet
  let goingToSleep = false;  // the sleep is reported, goToSleep() comes next
  let plannedAt = 0;  // when the answer with the sleep plan came
  const loadedAt = Date.now();
  let wifiAt = 0;
  let sleptAt = 0;  // goToSleep() called and no question since

  function saved<K extends keyof Saved>(key: K, value?: Saved[K]): Saved[K] | null {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem("frame." + key)!);
      localStorage.setItem("frame." + key, JSON.stringify(value));
    } catch (e) {
      return null;
    }
    return value;
  }

  // The picture on the screen, kept across starts: after a full sleep the
  // app starts from scratch, and drawing the same picture again blinks the
  // e-paper for ~40 s for nothing. Only for this package: a new one comes
  // with the launcher's install screen.
  const screen = saved("screen");
  let shown = screen && screen.build === BUILD ? screen.file_id : null;
  // The screen's orientation the picture on it was drawn for: turned since
  // (over MDC), it is drawn again.
  let shownFor = screen ? screen.orientation || "" : "";

  // The screen's orientation as the panel's menu has it ("LANDSCAPE",
  // "PORTRAIT"), set over MDC (0xC8 81): told to the server, which lays
  // pictures out for it. The page follows it (config.xml: auto-rotation);
  // turning the picture here as well put it on its side (2026-12-14).
  function orientation(): string {
    const sc = (typeof webapis !== "undefined" && webapis.systemcontrol) ? webapis.systemcontrol : null;
    const r = sc ? call(function () { return sc.getOnScreenMenuOrientation(); }) : null;
    return r && r.ok && r.value ? String(r.value) : "";
  }

  function call<T>(fn: () => T): Result<T> {
    try {
      const value = fn();
      return { ok: true, value: value === undefined ? null : value };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  function note(text: string) {
    const el = document.getElementById("note");
    if (!el || el.textContent === (text || "")) return;
    el.textContent = text || "";
    drawnAt = Date.now();
    if (text) reveal();
  }

  // The package's launch screen (config.xml, ready_when "custom") covers the
  // page until this: called once the page has something to show, so the
  // panel draws the new picture without a launch screen before it (PLAN
  // 2.6r). A no-op without a launch screen and in older packages.
  let revealed = false;
  function reveal() {
    if (revealed) return;
    revealed = true;
    try {
      if (window.screen && window.screen.show) window.screen.show();
    } catch (e) {}
  }

  function report<E extends KnownEvent | LogEvent>(event: E, data: ReportData<E>, done?: () => void) {
    const body: Record<string, unknown> = { event: event, build: BUILD, code: CODE, at: new Date().toString() };
    for (const k in data) body[k] = data[k];
    try {
      const x = new XMLHttpRequest();
      x.open("POST", SERVER + "/panel/report", true);
      x.setRequestHeader("Content-Type", "text/plain");
      x.timeout = 10000;
      x.onloadend = function () { if (done) done(); };
      x.send(JSON.stringify(body));
    } catch (e) {
      if (done) done();
    }
  }

  window.onerror = function (msg, src, line) {
    report("error", { message: String(msg), src: src, line: line });
  };
  // An exception in a promise's callback does not reach onerror.
  window.addEventListener("unhandledrejection", function (e) {
    report("error", { message: "unhandled rejection: " + String(e.reason) });
  });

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

  function getJson<T>(url: string, ok: (data: T) => void, fail: (why: string) => void) {
    const x = new XMLHttpRequest();
    x.timeout = 15000;
    x.onload = function () {
      if (x.status !== 200) return fail("HTTP " + x.status);
      let data: T;
      try { data = JSON.parse(x.responseText); } catch (e) { return fail(String(e)); }
      ok(data);
    };
    x.onerror = function () { fail("network"); };
    x.ontimeout = function () { fail("timeout"); };
    try {
      x.open("GET", url, true);
      x.send();
    } catch (e) {
      setTimeout(function () { fail(String(e)); }, 0);
    }
  }

  // The battery from webapis.deviced (tizen.systeminfo fails on the panel,
  // and after a wake may never call back); without it the server reads MDC.
  function battery(): string {
    const d = (typeof webapis !== "undefined" && webapis.deviced) ? webapis.deviced : null;
    if (!d) return "";
    const level = call(function () { return d.getBatteryCapacity(); });
    const source = call(function () { return d.getBatteryPowerSource(); });
    let q = "";
    if (level.ok && level.value !== null) q += "&battery=" + Number(level.value);
    if (source.ok && source.value) q += "&charging=" + (source.value !== "NO_CHARGER");
    return q;
  }

  function onCharger(): boolean {
    const d = (typeof webapis !== "undefined" && webapis.deviced) ? webapis.deviced : null;
    const source = d ? call(function () { return d.getBatteryPowerSource(); }) : null;
    return !!(source && source.ok && source.value && source.value !== "NO_CHARGER");
  }

  // Up again after a sleep with the Wi-Fi off: back on in standby, so that
  // Wake-on-LAN reaches the panel should it fall asleep on its own (E16),
  // and the auto sleep back to what it was.
  function wifiBack() {
    if (!ep) return;
    const now = call(function () { return ep.getNetworkStandby(); });
    if (now.ok && now.value === "OFF") {
      const r = call(function () { return ep.setNetworkStandby("ON"); });
      report("standby", { restored: r });
    }
    const before = saved("autoSleep");
    if (before) {
      const a = call(function () { return ep.setAutoSleepTime(before); });
      if (a.ok) saved("autoSleep", null);
      report("auto-sleep", { restored: before, result: a });
    }
  }

  // getAutoSleepTime() says minutes (20), the setter wants "20MIN" or "OFF".
  function shortAutoSleep() {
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
  // that happens anyway: the last alarm of the sleep, where the app runs.
  // Not a check with nothing new before it: that one is meant to go back to
  // sleep untouched, and a sleep mid-refresh left the screen a flat yellow
  // (2026-11-05 21:00, the refresh moved to an empty check).
  function refreshAt(ms: number): Result<void> | null {
    const d = new Date(ms);
    const now = call(function () { return ep!.getScreenRefreshTime(); });
    if (now.ok && now.value && Number(now.value.hour) === d.getHours() &&
        Number(now.value.minute) === d.getMinutes()) return null;
    return call(function () {
      return ep!.setScreenRefreshTime({ hour: d.getHours(), minute: d.getMinutes() });
    });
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

  function launchAlarms(times: number[]) {
    const t = typeof tizen !== "undefined" ? tizen : null;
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

  // How this start came about, for the test of Tizen's alarms: the app
  // control it was started with and the alarms Tizen still holds.
  function launchReport() {
    const t = typeof tizen !== "undefined" ? tizen : null;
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
    r.boot = ep ? call(function () { return ep.isScheduledPlayBootReason(); }) : null;
    r.page_ms = Math.round(performance.now());
    report("launch", r);
  }

  // The panel's Wi-Fi for the iOS app (signal, network, address): from
  // webapis.network, which needs the privilege network.public (package
  // 1.2.0+), else from tizen.systeminfo (signal 0-1, no frequency).
  function wifi() {
    wifiAt = Date.now();
    const data: Record<string, unknown> = {};
    const n = (typeof webapis !== "undefined" && webapis.network) ? webapis.network : null;
    if (n) {
      const level = call(function () { return n.getWiFiSignalStrengthLevel(); });
      if (level.ok && level.value !== null) {
        data.via = "webapis";
        data.level = Number(level.value);
        data.ssid = call(function () { return n.getWiFiSsid(); }).value;
        data.ip = call(function () { return n.getIp(); }).value;
        data.frequency = call(function () { return n.getWiFiFrequency(); }).value;
        data.mac = call(function () { return n.getMac(); }).value;
        report("wifi", data);
        return;
      }
      data.webapis_error = level.error;
    }
    let sent = false;
    const send = function (more: Record<string, unknown>) {
      if (sent) return;
      sent = true;
      for (const k in more) data[k] = more[k];
      report("wifi", data);
    };
    const info = (typeof tizen !== "undefined" && tizen.systeminfo) ? tizen.systeminfo : null;
    if (!info) return send({});
    const r = call(function () {
      info.getPropertyValue("WIFI_NETWORK", function (w) {
        send({ via: "systeminfo", signal: w.signalStrength, ssid: w.ssid, ip: w.ipAddress, status: w.status });
      }, function (e) {
        send({ error: String(e && e.message ? e.message : e) });
      });
    });
    if (!r.ok) return send({ error: r.error });
    // After a wake systeminfo may never call back (E16).
    setTimeout(function () { send({ error: "no answer" }); }, WIFI_TIMEOUT_MS);
  }

  function ask(reason: HelloReason) {
    // Going down to install: no question, so no sleep either.
    const left = rebooting ? rebooting + REBOOT_WAIT_MS - Date.now() : 0;
    if (left > 0) {
      schedule(function () { ask("retry"); }, left);
      return;
    }
    rebooting = 0;
    if (sleptAt) saved("alarms", null);  // down and up again since: gone
    sleptAt = 0;
    if (busy) return;
    busy = true;
    busySince = Date.now();
    unschedule();
    if (reason !== "poll" && reason !== "retry") wifiBack();
    if ((reason !== "poll" && reason !== "retry") || Date.now() - wifiAt > WIFI_EVERY_MS) wifi();
    const q = "reason=" + reason + "&build=" + encodeURIComponent(BUILD) +
      "&code=" + encodeURIComponent(CODE) +
      "&screen=" + window.innerWidth + "x" + window.innerHeight + "@" + (window.devicePixelRatio || 1) +
      "&orientation=" + encodeURIComponent(orientation()) +
      "&shown=" + encodeURIComponent(shown || "") +
      "&now=" + Date.now() +
      (reason === "resume" || reason === "wake" ? "&gap=" + Math.round(gap / 1000) : "") +
      battery();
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

  // The charger is in (getBatteryPowerSource); null when unknown.
  // On the charger, else the last reading: a failed one (the panel going
  // down for a reboot, 2026-11-04 19:00) is no reason to sleep there.
  function plugged(): boolean | null {
    const d = (typeof webapis !== "undefined" && webapis.deviced) ? webapis.deviced : null;
    const source = d ? call(function () { return d.getBatteryPowerSource(); }) : null;
    if (source && source.ok && source.value) {
      const now = source.value !== "NO_CHARGER";
      saved("plugged", now);
      return now;
    }
    const last = saved("plugged");
    return typeof last === "boolean" ? last : null;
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
    if (answer.action === "stay" && ep && answer.wake_ms) spare([answer.wake_ms].concat(answer.wakes_ms || []));
    // The probe only on the charger: "stay" is also a frame kept awake
    // from the iOS app on battery.
    if (answer.action === "stay" && onCharger() && saved("probed") !== CODE) setTimeout(probe, 5000);
    // Started over MDC by the server: the launcher's install screen drew
    // over the picture this page remembers (2026-11-04, white after an
    // update of the server).
    if (answer.redraw) {
      shown = null;
      saved("screen", null);
    }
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

  // The whole picture is downloaded before it goes on the page: an <img>
  // loading while the e-paper refreshes was 4-10x slower (E16). The server
  // hears how far it is, for the progress bar in the iOS app.
  function download(src: string, fileId: string, ok: (blob: Blob) => void, fail: (why: string) => void): XMLHttpRequest {
    const x = new XMLHttpRequest();
    let told = 0;
    x.open("GET", src, true);
    x.responseType = "blob";
    x.timeout = DOWNLOAD_TIMEOUT_MS;
    x.onprogress = function (e) {
      const now = Date.now();
      if (!e.lengthComputable || now - told < PROGRESS_EVERY_MS) return;
      told = now;
      report("progress", { file_id: fileId, loaded: e.loaded, total: e.total });
    };
    x.onload = function () {
      if (x.status !== 200) return fail("HTTP " + x.status);
      ok(x.response);
    };
    x.onerror = function () { fail("network"); };
    x.ontimeout = function () { fail("timeout"); };
    x.send();
    return x;
  }

  // The e-paper refresh has no completion callback: the app tracks it and
  // reports "displayed" after DISPLAY_MS. A new picture replaces the guard;
  // a reboot stops it.
  function startDisplay(fileId: string, title: string) {
    if (displayTimer) clearTimeout(displayTimer);
    displaying = true;
    displayStartedAt = Date.now();
    const token = ++displayToken;
    displayTimer = setTimeout(function () {
      displayTimer = null;
      if (token !== displayToken) return;
      displaying = false;
      report("displayed", {
        file_id: fileId, title: title,
        display_ms: Date.now() - displayStartedAt,
      });
    }, DISPLAY_MS);
  }

  function stopDisplay() {
    displaying = false;
    displayStartedAt = 0;
    displayToken++;
    if (displayTimer) clearTimeout(displayTimer);
    displayTimer = null;
  }

  function cancelDraw() {
    const old = drawing;
    drawing = null;
    if (old && old.request) old.request.abort();
  }

  // Calls `done` once the picture is on the page, or cannot be; not when a
  // newer draw() took its place, which then goes on instead. Two pictures
  // side by side would refresh the e-paper twice at once.
  function draw(answer: NextAnswer, done: (drawn: boolean) => void) {
    const drawFor = orientation();
    if (drawing && drawing.fileId === answer.file_id && drawing.drawFor === drawFor) {
      drawing.done = done;  // on its way already
      return;
    }
    cancelDraw();
    if (!answer.image || (answer.file_id === shown && drawFor === shownFor)) return done(false);
    const started = Date.now();
    const job: Drawing = { fileId: answer.file_id, drawFor: drawFor, since: started, done: done };
    drawing = job;
    const finish = function (drawn: boolean) {
      if (drawing !== job) return;
      drawing = null;
      job.done(drawn);
    };
    const failed = function (why: string) {
      if (drawing !== job) return;
      report("error", { message: why, image: answer.image });
      finish(false);
    };
    job.request = download(answer.image, answer.file_id, function (blob) {
      // blob: URLs do not load from the app's file:// origin (E16): the
      // picture goes on the page as a data URL, decoded first and set once.
      const reader = new FileReader();
      reader.onload = function () {
        const src = reader.result as string;  // readAsDataURL
        const img = new Image();
        const put = function () {
          if (drawing !== job) return;
          // With base_screen_resolution "always" the page is 2560x1440 and
          // the panel's picture is shown pixel for pixel (E16). A package
          // without it has a 1920x1080 page: the picture is scaled to fit.
          const w = window.innerWidth, h = window.innerHeight;
          const exact = img.naturalWidth === w && img.naturalHeight === h;
          // The decoded image itself replaces the old one: one change of the
          // page, with the whole picture ready, and the panel refreshes once.
          // The opacity nudge (0.99, back to 1 after 300 ms) was for an
          // <img> still loading when the page changed (E16); as a second
          // change moments after the first it can be drawn as a second
          // refresh of the same picture once the first one is over.
          const old = document.getElementById("picture")!;
          img.id = "picture";
          img.alt = "";
          // The page's size, so it stays filled should the screen be turned
          // while the picture is up (the next question brings its new shape).
          img.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;display:block" +
            (exact ? ";image-rendering:pixelated" : "");
          old.parentNode!.replaceChild(img, old);
          reveal();
          drawnAt = Date.now();
          note("");
          shown = answer.file_id;
          shownFor = drawFor;
          saved("screen", { file_id: shown, build: BUILD, orientation: drawFor });
          report("shown", {
            file_id: answer.file_id, title: answer.title, width: img.naturalWidth, height: img.naturalHeight,
            orientation: drawFor, page: w + "x" + h,
            bytes: blob.size, download_ms: Date.now() - started
          });
          // The picture is on the page; the e-paper refresh is the next step.
          startDisplay(answer.file_id, answer.title);
        };
        // An exception must not end here: the app's next step hangs on it.
        const tryPut = function () {
          try {
            put();
          } catch (e) {
            failed("image was not drawn: " + String(e));
            return;
          }
          finish(true);
        };
        const undecoded = function () { failed("image did not decode"); };
        img.src = src;
        if (img.decode) {
          img.decode().then(tryPut, undecoded);
        } else {
          img.onload = tryPut;
          img.onerror = undecoded;
        }
      };
      reader.onerror = function () { failed("image could not be read"); };
      reader.readAsDataURL(blob);
    }, function (why) { failed("image did not load: " + why); });
  }

  // The panel's alarm, in its local time. Alarms add up and cannot be
  // cancelled: one already set for that moment is not set again. Only
  // within one awake period: a wake drops the panel's alarms (2026-11-02,
  // 07:00 kept from before two wakes was "already set", and neither it nor
  // 07:04 set just before a wake rang). Forgotten at every start and after
  // every sleep, so each sleep sets its own.
  saved("alarms", null);

  // How far the panel's own clock (webapis.timer, the one its alarms run
  // on) is from the page's. 2026-11-04 (E18): it said 2024-01-01 09:20
  // while the page knew the right time, an alarm at the right time failed
  // with UnknownError and one at the same distance on its clock was taken.
  // Within 2 minutes it counts as right: alarms go as they always did.
  const CLOCK_RIGHT_MS = 2 * 60000;

  function panelShift(): number {
    const t = (typeof webapis !== "undefined" && webapis.timer) ? webapis.timer : null;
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

  function setClock() {
    const t = (typeof webapis !== "undefined" && webapis.timer) ? webapis.timer : null;
    if (!t || !t.setCurrentTime) return;
    const before = panelShift();
    if (!before || Date.now() - (saved("clockSetAt") || 0) < CLOCK_SET_EVERY_MS) return;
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
    report("clock", r);
  }

  function setAlarm(d: Date): AlarmResult {
    return call(function () {
      return ep!.setScheduleWakeupTime({
        year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
        hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds()
      });
    });
  }

  function arm(ms: number): AlarmResult {
    const now = Date.now();
    setClock();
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

  function spare(times: number[]) {
    const set: (string | undefined)[] = [];
    times.forEach(function (ms) {
      const a = arm(ms);
      if (a.value !== "already set") {
        set.push(a.ok ? new Date(ms).toTimeString().slice(0, 5) + (a.shift_s ? " (panel clock " + a.shift_s + " s)" : "") : a.error);
      }
    });
    if (set.length) report("alarm", { spare: set });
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
    const sc = (typeof webapis !== "undefined" && webapis.systemcontrol) ? webapis.systemcontrol : null;
    saved("screen", null);  // the boot and the install draw over it
    unschedule();
    rebooting = Date.now();
    report("reboot", {}, function () {
      const r = sc ? call(function () { return sc.rebootDevice(); }) : { ok: false, error: "no systemcontrol" };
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
        const now = call(function () { return ep.getNetworkStandby(); });
        if (!now.ok || now.value !== standby) {
          r.standby = call(function () { return ep.setNetworkStandby(standby); });
        }
      }
      if (wakeMs) {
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
      const s = call(function () { return ep.goToSleep(); });
      if (!s.ok) report("error", { message: "goToSleep failed", detail: s.error });
    });
  }

  function heartbeat() {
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
      const alarm = ep ? call(function () { return ep.isScheduledPlayBootReason(); }) : null;
      ask(alarm && alarm.ok && Number(alarm.value) === 1 ? "wake" : "resume");
    } else if (sleptAt && now - sleptAt > STILL_UP_MS) {
      ask("up");
    } else if (stuck) {
      ask("retry");
    }
  }

  // How the launcher shows and hides the page (2026-10-30: a panel up
  // whose app never asked again): in the server's log.
  document.addEventListener("visibilitychange", function () {
    report("visibility", { state: document.visibilityState });
  });

  // A Tizen object as plain data: its values sit on getters of the
  // prototype, which JSON.stringify does not see.
  function plain(value: any, depth?: number): any {
    if (value === null || value === undefined) return null;
    const kind = typeof value;
    if (kind === "function") return undefined;
    if (kind !== "object") return value;
    if ((depth || 0) > 2) return String(value);
    if (Array.isArray(value)) {
      return value.map(function (v) { return plain(v, (depth || 0) + 1); });
    }
    let keys: string[] = [];
    for (const k in value) keys.push(k);
    try {
      for (let o: any = value; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
        keys = keys.concat(Object.getOwnPropertyNames(o));
      }
    } catch (e) { /* the keys for-in found */ }
    const out: Record<string, unknown> = {};
    keys.forEach(function (key) {
      if (key === "constructor" || key in out) return;
      let v;
      try { v = value[key]; } catch (e) { v = String(e); }
      if (typeof v !== "function") out[key] = plain(v, (depth || 0) + 1);
    });
    return out;
  }

  // The names of what each webapis module offers: undocumented getters
  // (webapis.deviced is in no Samsung reference) show up here.
  function methods(): Record<string, string> {
    const out: Record<string, string> = {};
    if (typeof webapis === "undefined") return out;
    for (const name in webapis) {
      let module: any;
      try { module = webapis[name as keyof WebApis]; } catch (e) { continue; }
      if (!module || typeof module !== "object") continue;
      const list: string[] = [];
      for (const k in module) {
        try { if (typeof module[k] === "function") list.push(k); } catch (e) { /* skip */ }
      }
      out[name] = list.join(" ");
    }
    return out;
  }

  // Which clock the panel's alarms run on (2026-11-04): webapis.timer
  // says 2024-01-01 09:20 while the page's clock is right, and every spare
  // alarm on the charger fails with UnknownError. One alarm 2 h ahead on
  // each clock, read back and cancelled at once (cancelling works within
  // the same awake period, E16); on the charger, so a stray one is harmless.
  function alarmTest(w: WebApis) {
    if (!ep) return;
    const out: Record<string, unknown> = {};
    const tv = w.timer ? call(function () { return w.timer!.getCurrentTime(); }) : null;
    out.tv_now = tv;
    const tryAt = function (d: Date) {
      const r: Record<string, unknown> & { set?: Result<number> } = { at: d.toString() };
      r.set = call(function () {
        return ep.setScheduleWakeupTime({
          year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
          hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds()
        });
      });
      if (r.set.ok && r.set.value !== null) {
        r.read = call(function () { return plain(ep.getScheduleWakeupTime(r.set!.value!)); });
        r.cancel = call(function () { return ep.cancelScheduleWakeupTime(r.set!.value!); });
      }
      return r;
    };
    out.real_clock = tryAt(new Date(Date.now() + 2 * 3600000));
    if (tv && tv.ok && tv.value && tv.value.year) {
      const t = tv.value as PanelTime;
      const base = new Date(t.year, t.month - 1, t.day, t.hour, t.minute, t.second || 0);
      out.tv_clock = tryAt(new Date(base.getTime() + 2 * 3600000));
    }
    report("probe", { part: "alarm", alarm: out });
  }

  // Once per version of this code, on the charger only: what else the
  // panel can tell (docs/WAKE.md, "Sonda odczytów"). Read only, every call
  // on its own, async ones with a time limit; each part a report of its
  // own, so a part that fails does not take the others with it.
  function probe() {
    if (saved("probed") === CODE) return;
    saved("probed", CODE);
    const w: WebApis = typeof webapis !== "undefined" ? webapis : {};
    const get = function (module: any, names: string[]) {
      const out: Record<string, unknown> = {};
      if (!module) return { missing: true };
      names.forEach(function (n) {
        out[n] = call(function () { return plain(module[n]()); });
      });
      return out;
    };
    const now = new Date();
    report("probe", { part: "time", date: now.toString(), utc_ms: now.getTime(),
      offset_min: now.getTimezoneOffset(),
      timer: get(w.timer, ["getCurrentTime", "getNTP", "getDST", "getSystemTimeSyncTimeout"]) });
    report("probe", { part: "epaper", epaper: get(w.epaper, ["getVersion", "getAutoSleepTime",
      "getScreenRefreshTime", "getBatteryWarningIconDisplay", "getNetworkStandby", "isScheduledPlayBootReason"]) });
    report("probe", { part: "system",
      systemcontrol: get(w.systemcontrol, ["getVersion", "getButtonLock", "getOnScreenMenuOrientation",
        "getCustomAppInfo", "isCustomAppDownloaded", "getMessageDisplay", "getAutoPowerOn"]),
      productinfo: get(w.productinfo, ["getFirmware", "getRealModel", "getModelCode", "getLocalSet",
        "isDisplayRotatorSupported"]) });
    report("probe", { part: "network", network: get(w.network, ["getVersion", "getActiveConnectionType",
      "isConnectedToGateway", "getIpMode", "getIp", "getSubnetMask", "getGateway", "getDns",
      "getSecondaryDns", "getMac", "getTVName", "getWiFiSsid", "getWiFiSignalStrengthLevel",
      "getWiFiFrequency", "getWiFiSecurityMode", "getWiFiEncryptionType"]) });
    // In pieces: the server's log keeps 4000 characters of a line.
    let all = methods(), piece: Record<string, string> = {}, size = 0, n = 0;
    Object.keys(all).forEach(function (name) {
      if (size + all[name].length > 2500 && size > 0) {
        report("probe", { part: "methods", n: ++n, methods: piece });
        piece = {};
        size = 0;
      }
      piece[name] = all[name];
      size += all[name].length + name.length;
    });
    if (size) report("probe", { part: "methods", n: ++n, methods: piece });
    report("probe", { part: "power", remotepower: get(w.remotepower, ["getVersion", "getPowerState",
      "getVirtualStandbyMode", "getVirtualStandbyRebootTime", "getRemoteConfiguration"]),
      timer: get(w.timer, ["getVersion"]) });
    alarmTest(w);
    const t = typeof tizen !== "undefined" ? tizen : null;
    if (!t) return;
    const info = t.systeminfo;
    const system: Record<string, unknown> = {
      memory_total: info ? call(function () { return info.getTotalMemory(); }) : null,
      memory_free: info ? call(function () { return info.getAvailableMemory(); }) : null,
      sensors: t.sensorservice ? call(function () { return t.sensorservice!.getAvailableSensors(); }) : { missing: true }
    };
    const props = ["STORAGE", "MEMORY", "CPU", "DEVICE_ORIENTATION", "DISPLAY", "BUILD", "LOCALE"];
    let left = props.length;
    let sent = false;
    const send = function () {
      if (sent) return;
      sent = true;
      report("probe", { part: "systeminfo", systeminfo: system });
    };
    props.forEach(function (p) {
      const done = function (value: unknown) {
        if (system[p] !== undefined) return;
        system[p] = value;
        if (--left === 0) send();
      };
      const r = info ? call(function () {
        info.getPropertyValue(p, function (v) { done(plain(v)); },
          function (e) { done({ error: String(e && e.message ? e.message : e) }); });
      }) : { ok: false, error: "no systeminfo" };
      if (!r.ok) done({ error: r.error });
    });
    // After a wake systeminfo may never call back (E16).
    setTimeout(send, 15000);
    const a = t.application;
    if (!a) return;
    const vxt = "PbHvnmrROv.VXPlayer";
    const apps: Record<string, unknown> = {
      visibility: document.visibilityState,
      self: call(function () { const c = a.getCurrentApplication(); return { info: plain(c.appInfo), context: c.contextId }; }),
      vxt: call(function () { return plain(a.getAppInfo(vxt)); })
    };
    let told = false;
    const tell = function (running: unknown) {
      if (told) return;
      told = true;
      apps.running = running;
      report("probe", { part: "apps", apps: apps });
    };
    const r = call(function () {
      a.getAppsContext(function (list) {
        tell(list.map(function (c) { return c.appId; }));
      }, function (e) { tell({ error: String(e) }); });
    });
    if (!r.ok) tell(r);
    setTimeout(function () { tell({ error: "no answer" }); }, 5000);
  }

  // Samsung's own players on the frame draw a picture without the navy
  // launch screen our app gets at every start (E2 against E20b): what they
  // declare, to copy (PLAN 2.6r). Read-only, once per code and package, on
  // any start.
  const PLAYERS = ["PbHvnmrROv.VXPlayer", "com.samsung.ep.epd-cms-client"];
  function probePlayers() {
    if (saved("players") === CODE + BUILD) return;
    saved("players", CODE + BUILD);
    const t = typeof tizen !== "undefined" ? tizen : null;
    if (!t || !t.application) return report("probe", { part: "players", error: "no tizen.application" });
    const a = t.application;
    const own = call(function () { return a.getCurrentApplication().appInfo.id; });
    [own.ok ? own.value! : "FrmFrame01.Frame"].concat(PLAYERS).forEach(function (id) {
      const info = call(function () { return plain(a.getAppInfo(id)); });
      const meta = call(function () {
        return a.getAppMetaData(id).map(function (m) { return [m.key, m.value]; });
      });
      const pkg = call(function () {
        const p = t.package.getPackageInfo(info.ok && info.value ? info.value.packageId : id.split(".")[0]);
        return { id: p.id, name: p.name, version: p.version, type: p.type, appIds: p.appIds,
          preloaded: p.preloaded, removable: p.removable, totalSize: p.totalSize };
      });
      const cert = call(function () {
        return a.getAppCerts(id).map(function (c) { return c.type; });
      });
      report("probe", { part: "players", app: id, info: info, meta: meta, package: pkg, certs: cert });
    });
  }

  // The button on the frame and the battery as they change: for the log
  // first (2026-11-04), to see whether they reach the page at all.
  // The "next" button comes as ArrowRight (E18): the server shows the next
  // work, and the app asks for it at once instead of at its next poll.
  // Asked once for presses in a row, and after a question already on its
  // way, whose answer may be from before the press.
  function askForKeys() {
    if (busy) {
      setTimeout(askForKeys, 1000);
      return;
    }
    if (--keysWaiting === 0) ask("poll");
  }

  let keysTold = 0;
  function onKey(e: KeyboardEvent) {
    const next = e.type === "keydown" && (e.key === "ArrowRight" || e.keyCode === 39);
    if (next) {
      keysWaiting++;
      report("key", { type: e.type, key: e.key, key_code: e.keyCode }, function () {
        setTimeout(askForKeys, KEY_ASK_MS);
      });
      return;
    }
    if (keysTold >= 20) return;
    keysTold++;
    report("key", { type: e.type, key: e.key, key_code: e.keyCode, key_name: e.keyName });
  }
  document.addEventListener("keydown", onKey);
  window.addEventListener("tizenhwkey", onKey);

  let batteryTold = 0;
  function watchBattery() {
    const d = (typeof webapis !== "undefined" && webapis.deviced) ? webapis.deviced : null;
    if (!d) return;
    const tell = function (what: string) {
      return function () {
        if (batteryTold >= 60) return;
        batteryTold++;
        const args: unknown[] = [];
        for (let i = 0; i < arguments.length; i++) args.push(plain(arguments[i]));
        report("battery", {
          what: what, args: args,
          level: call(function () { return d.getBatteryCapacity(); }).value,
          source: call(function () { return d.getBatteryPowerSource(); }).value
        });
      };
    };
    const a = call(function () { return d.addBatteryCapacityListener(tell("capacity")); });
    const b = call(function () { return d.addChargingStatusListener(tell("charging")); });
    if (!a.ok || !b.ok) report("battery", { what: "listen", capacity: a, charging: b });
  }

  window.FrameApp = { ask: ask, version: CODE };
  setInterval(heartbeat, HEARTBEAT_MS);
  ask("start");
  setTimeout(probePlayers, 20000);
  watchBattery();
  launchReport();
})();
