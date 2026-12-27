import { CODE } from "./src/config.js";
import { ask } from "./src/cycle.js";
import { watchBattery } from "./src/diagnostics/battery-events.js";
import { launchReport } from "./src/diagnostics/launch.js";
import { probePlayers } from "./src/diagnostics/players.js";
import { heartbeat, stayAwake } from "./src/heartbeat.js";
import { keyListener } from "./src/keys.js";
import { forgetAlarms } from "./src/panel/alarms.js";
import { report } from "./src/server.js";
import { HEARTBEAT_MS } from "./src/timings.js";

// Frame app for the panel (Samsung "Custom" source).
//
// At every start and every wake: ask the server what to show (/panel/next),
// draw it, set the panel's own alarm for the next wake and go to sleep. The
// panel resumes the page after a wake instead of reloading it, so a gap in
// the heartbeat is how a wake is noticed. Alarms cannot be cancelled and the
// launcher sometimes restarts the app as it goes to sleep: nothing is
// planned here, every wake just asks again.
//
// A sleep with the Wi-Fi off ends in a cold boot. The launcher does not start
// the app then: an alarm of Tizen's does, or the server over MDC. A picture
// already on the screen is not drawn again.
//
// E16, E18 and the like in the comments are experiments on the panels made for
// Frame, the project this app comes from. Their notes are not in this
// repository; what they found is said where it matters.

// The build (panel-app/vite-plugin.ts) turns this file and what it imports
// into the one app.js the panel loads. From the server's code take only types
// (and protocol/limits.ts, which imports nothing), or its libraries end up in it.
//
// The page may run app.js twice (the server's and the package's copy), and
// only the first may do anything: so the modules do nothing when they are
// imported (no listeners, timers or writes), and everything starts here.

function start() {
  window.onerror = function (msg, src, line) {
    report("error", { message: String(msg), src: src, line: line });
  };
  // An exception in a promise's callback does not reach onerror.
  window.addEventListener("unhandledrejection", function (e) {
    report("error", { message: "unhandled rejection: " + String(e.reason) });
  });

  // How the launcher shows and hides the page (2026-10-30: a panel up
  // whose app never asked again): in the server's log.
  document.addEventListener("visibilitychange", function () {
    report("visibility", { state: document.visibilityState });
  });
  const onKey = keyListener(function () { ask("poll"); });
  document.addEventListener("keydown", onKey);
  window.addEventListener("tizenhwkey", onKey);

  forgetAlarms();  // those of the last awake period
  window.FrameApp = { ask: ask, version: CODE };
  stayAwake();
  setInterval(heartbeat, HEARTBEAT_MS);
  ask("start");
  setTimeout(probePlayers, 20000);
  watchBattery();
  launchReport();
}

if (!window.FrameApp) start();
