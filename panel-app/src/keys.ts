import { askingSince } from "./question.js";
import { report } from "./server.js";
import { KEY_ASK_MS } from "./timings.js";

// "next" pressed and not asked about yet: the panel stays up until then.
export let keysWaiting = 0;
let keysTold = 0;

// The button on the frame: every key goes to the log at
// first (2026-11-04), to see whether it reaches the page at all.
// The "next" button comes as ArrowRight (E18): the server shows the next
// work, and the app asks for it at once (`ask`) instead of at its next poll.
export function keyListener(ask: () => void) {
  // Asked once for presses in a row, and after a question already on its
  // way, whose answer may be from before the press.
  const askForKeys = function () {
    if (askingSince) {
      setTimeout(askForKeys, 1000);
      return;
    }
    if (--keysWaiting === 0) ask();
  };
  return function (e: KeyboardEvent) {
    const next = e.type === "keydown" && (e.key === "ArrowRight" || e.keyCode === 39);
    if (next) {
      keysWaiting++;
      report("key", { type: e.type, key: e.key, key_code: e.keyCode }, function () {
        setTimeout(askForKeys, KEY_ASK_MS);
      });
      return;
    }
    if (keysTold >= 20) return;
    keysTold++;
    report("key", { type: e.type, key: e.key, key_code: e.keyCode, key_name: e.keyName });
  };
}
