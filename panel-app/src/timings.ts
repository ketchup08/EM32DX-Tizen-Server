// How long the app waits for what, with the reasons.

export const HEARTBEAT_MS = 15000;
export const ASLEEP_GAP_MS = 45000;
// After a change of the screen the panel prepares ~10 s and redraws ~30 s.
// The app cannot hear the e-paper finish, so it reports "shown" when the
// picture is on the page and "displayed" DISPLAY_MS later, and sleeps only
// after that: a sleep mid-refresh left a half-drawn grey screen and lost
// the alarm (E16). DISPLAY_MS is a guard, not a measurement (a full
// refresh on a weak panel can take longer); the sleep waits for the same
// guard, so the two never disagree.
export const DISPLAY_MS = 90000;
export const SETTLE_MS = 90000;  // was 60 s: the sleep waits for the display guard
// Started by the launcher (a cold start, or a start over MDC), the panel
// first redraws Samsung's install screen and only then the page: the
// picture shown 10 s after the start began to refresh 70 s later, and a
// sleep 60 s after it cut the refresh short (2026-10-30, a purple, half
// drawn picture). Sleep no sooner than this after the page loaded.
export const START_SETTLE_MS = 150000;
// An alarm this close by the time the app may sleep: ask again instead.
// JS runs up to ~130 s after goToSleep() and an alarm due before the
// panel is really down is lost (E16), so keep a margin of 4 minutes.
export const MIN_AHEAD_MS = 4 * 60000;
// A plan older than this when the app may finally sleep (it waited for the
// refresh to settle, up to 150 s after a start): ask once more first. A
// change time added meanwhile was missed (2026-11-06 21:14, 21:30 added a
// minute after the start's answer, the sleep at 21:15 set 12:00).
export const PLAN_FRESH_MS = 30000;

export const ATTEMPTS = 4;
export const ATTEMPT_DELAY_MS = 5000;
// On the charger without the server: ask again after 1, 2, ... minutes, at
// most this many.
export const OFFLINE_RETRIES = 5;
// "wait" answers in a row before giving up on the server for now.
export const MAX_WAITS = 30;
export const RELOAD_EVERY_MS = 10 * 60000;
// The panel's Wi-Fi is weak (60-215 KB/s, E16): a picture may take minutes.
export const DOWNLOAD_TIMEOUT_MS = 5 * 60000;
export const PROGRESS_EVERY_MS = 2000;
// The Wi-Fi is read at every start and wake, and on the charger this often.
export const WIFI_EVERY_MS = 5 * 60000;
export const WIFI_TIMEOUT_MS = 10000;

// A question with no answer this long (a request that never ended): ask
// again instead of waiting for it forever.
export const STUCK_MS = 2 * 60000;
// Still running this long after goToSleep() (JS runs on up to ~130 s while
// the panel goes down, E16): the panel stayed up, or magic packets woke it
// again seconds after it went down, a gap too short to notice (2026-11-01,
// a picture sent right after a status check: silent until the button).
// Ask again instead of waiting for a wake that already happened.
export const STILL_UP_MS = 4 * 60000;
// A picture neither drawn nor failed this long after its download began.
export const DRAW_STUCK_MS = DOWNLOAD_TIMEOUT_MS + 60000;
// Asked this long after the "next" button was reported.
export const KEY_ASK_MS = 3000;
export const REBOOT_WAIT_MS = 5 * 60000;  // still up after this: ask again
