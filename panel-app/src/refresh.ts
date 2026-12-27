import { report } from "./server.js";
import { DISPLAY_MS } from "./timings.js";

export let displaying = false;  // the e-paper refresh after the last picture is running
export let displayStartedAt = 0;
let displayTimer: ReturnType<typeof setTimeout> | null = null;
let displayToken = 0;

// The e-paper refresh has no completion callback: the app tracks it and
// reports "displayed" after DISPLAY_MS. A new picture replaces the guard;
// a reboot stops it.
export function startDisplay(fileId: string, title: string) {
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

export function stopDisplay() {
  displaying = false;
  displayStartedAt = 0;
  displayToken++;
  if (displayTimer) clearTimeout(displayTimer);
  displayTimer = null;
}
