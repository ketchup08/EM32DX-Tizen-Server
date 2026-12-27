import type { KnownEvent, ReportOf } from "../../src/lib/panel-app/protocol/report.js";
import { BUILD, CODE, SERVER } from "./config.js";
import { DOWNLOAD_TIMEOUT_MS, PROGRESS_EVERY_MS } from "./timings.js";

/** The reports the server only logs or shows; the ones it acts on are the protocol's (KnownEvent). */
export type LogEvent =
  | "alarm" | "auto-sleep" | "battery" | "displayed" | "error" | "key" | "launch" | "probe" | "progress"
  | "standby" | "visibility" | "wifi";

export type ReportData<E extends KnownEvent | LogEvent> = Record<string, unknown> &
  (E extends KnownEvent ? Omit<ReportOf<E>, "event"> : unknown);

export function report<E extends KnownEvent | LogEvent>(event: E, data: ReportData<E>, done?: () => void) {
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

export function getJson<T>(url: string, ok: (data: T) => void, fail: (why: string) => void) {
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

// The whole picture is downloaded before it goes on the page: an <img>
// loading while the e-paper refreshes was 4-10x slower (E16). The server
// hears how far it is, for the progress bar in the iOS app.
export function download(src: string, fileId: string, ok: (blob: Blob) => void, fail: (why: string) => void): XMLHttpRequest {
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
