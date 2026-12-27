import { apis } from "../panel/apis.js";
import { call } from "../panel/result.js";
import { report } from "../server.js";
import { plain } from "./plain.js";

// The battery as it changes, for the log (2026-11-04): whether it reaches the
// page at all.
let batteryTold = 0;
export function watchBattery() {
  const d = apis.deviced;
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
