import { apis } from "../panel/apis.js";
import { call } from "../panel/result.js";
import { saved } from "../storage.js";

// Raise this when a probe changes: every panel then runs them once more. A new
// version of the app alone is no reason to (until 2026-12 it was, so every
// release filled the log again); a new firmware is.
const PROBES = 1;

type Probe = "probed" | "players";

const ran: { [K in Probe]?: boolean } = {};  // in this page, should the storage fail
let firmware: string | null | undefined;

function readFirmware(): string | null {
  if (firmware === undefined) {
    const p = apis.productinfo;
    const r = p ? call(function () { return p.getFirmware(); }) : null;
    firmware = r && r.ok && r.value ? String(r.value) : null;
  }
  return firmware;
}

// Not run yet with these probes on this firmware. A firmware that cannot be
// read counts as the same one.
export function isDue(probe: Probe): boolean {
  if (ran[probe]) return false;
  const done = saved(probe);
  const now = readFirmware();
  if (now === null) return !done || done.split(" ")[0] !== String(PROBES);
  return done !== PROBES + " " + now;
}

export function markRun(probe: Probe) {
  ran[probe] = true;
  saved(probe, PROBES + " " + (readFirmware() || ""));
}
