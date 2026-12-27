import { askForKeys, keyPressed } from "./cycle.js";
import { report } from "./server.js";
import { KEY_ASK_MS } from "./timings.js";

// The button on the frame: every key goes to the log at
// first (2026-11-04), to see whether it reaches the page at all.
// The "next" button comes as ArrowRight (E18): the server shows the next
// work, and the app asks for it at once instead of at its next poll.
let keysTold = 0;
export function onKey(e: KeyboardEvent) {
  const next = e.type === "keydown" && (e.key === "ArrowRight" || e.keyCode === 39);
  if (next) {
    keyPressed();
    report("key", { type: e.type, key: e.key, key_code: e.keyCode }, function () {
      setTimeout(askForKeys, KEY_ASK_MS);
    });
    return;
  }
  if (keysTold >= 20) return;
  keysTold++;
  report("key", { type: e.type, key: e.key, key_code: e.keyCode, key_name: e.keyName });
}
