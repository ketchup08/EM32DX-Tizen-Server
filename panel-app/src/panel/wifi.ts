import { WIFI_TIMEOUT_MS } from "../timings.js";
import { apis, tizenApis } from "./apis.js";
import { call } from "./result.js";

export let wifiAt = 0;  // the last reading

// The panel's Wi-Fi for the iOS app (signal, network, address): from
// webapis.network, which needs the privilege network.public (package
// 1.2.0+), else from tizen.systeminfo (signal 0-1, no frequency).
export function readWifi(done: (data: Record<string, unknown>) => void) {
  wifiAt = Date.now();
  const data: Record<string, unknown> = {};
  const n = apis.network;
  if (n) {
    const level = call(function () { return n.getWiFiSignalStrengthLevel(); });
    if (level.ok && level.value !== null) {
      data.via = "webapis";
      data.level = Number(level.value);
      data.ssid = call(function () { return n.getWiFiSsid(); }).value;
      data.ip = call(function () { return n.getIp(); }).value;
      data.frequency = call(function () { return n.getWiFiFrequency(); }).value;
      data.mac = call(function () { return n.getMac(); }).value;
      done(data);
      return;
    }
    data.webapis_error = level.error;
  }
  let sent = false;
  const send = function (more: Record<string, unknown>) {
    if (sent) return;
    sent = true;
    for (const k in more) data[k] = more[k];
    done(data);
  };
  const info = tizenApis ? tizenApis.systeminfo : null;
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
