/*
 * The times the app and the server both go by. No imports here: the app
 * takes these values into its script (panel-app/src/timings.ts), and
 * whatever this file imports would come along.
 *
 * test/panel-app/protocol/limits.test.ts holds the server's own timings to them.
 */

/**
 * After a change of the screen the panel prepares ~10 s and redraws ~30 s.
 * The app cannot hear the e-paper finish, so it reports "shown" when the
 * picture is on the page and "displayed" this much later, and sleeps only
 * after that: a sleep mid-refresh left a half-drawn grey screen and lost the
 * alarm (E16). A guard, not a measurement (a full refresh on a weak panel can
 * take longer); the sleep waits for the same guard, so the two never disagree.
 */
export const DISPLAY_MS = 90_000

/**
 * An alarm this close by the time the app may sleep: it asks again ("late")
 * instead. JS runs up to ~130 s after goToSleep() and an alarm due before the
 * panel is really down is lost (E16), so keep a margin of 4 minutes. The server
 * must not send a panel to sleep for less (`sleep.minMs`), or it asks "late"
 * over and over.
 */
export const MIN_AHEAD_MS = 4 * 60_000

/** The app gives up on an answer after this: the server has to answer sooner (`fetch.waitMs`). */
export const ANSWER_TIMEOUT_MS = 15_000
