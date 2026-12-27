import { apis } from "./apis.js";
import { call } from "./result.js";

// The screen's orientation as the panel's menu has it ("LANDSCAPE",
// "PORTRAIT"), set over MDC (0xC8 81): told to the server, which lays
// pictures out for it. The page follows it (config.xml: auto-rotation);
// turning the picture here as well put it on its side (2026-12-14).
export function orientation(): string {
  const sc = apis.systemcontrol;
  const r = sc ? call(function () { return sc.getOnScreenMenuOrientation(); }) : null;
  return r && r.ok && r.value ? String(r.value) : "";
}
