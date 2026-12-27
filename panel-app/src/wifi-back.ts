import { autoSleepBack, standbyBack } from "./panel/power.js";
import { report } from "./server.js";

// As a sleep with the Wi-Fi off changed it, back to how it was.
export function wifiBack() {
  const standby = standbyBack();
  if (standby) report("standby", { restored: standby });
  const autoSleep = autoSleepBack();
  if (autoSleep) report("auto-sleep", autoSleep);
}
