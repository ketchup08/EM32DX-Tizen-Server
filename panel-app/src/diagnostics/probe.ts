import { apis, tizenApis } from "../panel/apis.js";
import { call } from "../panel/result.js";
import { report } from "../server.js";
import { isDue, markRun } from "./once.js";
import { plain } from "./plain.js";

// The names of what each webapis module offers: undocumented getters
// (webapis.deviced is in no Samsung reference) show up here.
function methods(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name in apis) {
    let module: any;
    try { module = apis[name as keyof WebApis]; } catch (e) { continue; }
    if (!module || typeof module !== "object") continue;
    const list: string[] = [];
    for (const k in module) {
      try { if (typeof module[k] === "function") list.push(k); } catch (e) { /* skip */ }
    }
    out[name] = list.join(" ");
  }
  return out;
}

// Once per firmware (once.ts), on the charger only: what else the
// panel can tell (docs/WAKE.md, "Sonda odczytów"). Read only, every call
// on its own, async ones with a time limit; each part a report of its
// own, so a part that fails does not take the others with it.
export function probe() {
  if (!isDue("probed")) return;
  markRun("probed");
  const w = apis;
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
  const t = tizenApis;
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
