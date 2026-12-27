/*
 * What the panel's app cannot do as asked. The API answers 400 for these
 * (server.ts) unless a subclass says otherwise.
 */
export class PanelAppError extends Error {}

/** The request itself is wrong (a scheduler too long, an entry without its picture, a file that is no picture): 400. */
export class InvalidInput extends PanelAppError {}

/**
 * Not possible yet: the panel or the server lacks something first (the
 * panel's PIN, the signing certificates, the panel's MAC): 400. To the
 * supervisor an outcome, not a failure (panel-device.ts, tryMdc).
 */
export class NotReady extends PanelAppError {}

/** A panel the panel app has no rows for: 404. */
export class NoSuchPanel extends PanelAppError {}

/** An entry id the panel's scheduler does not have: 404. */
export class NoSuchEntry extends PanelAppError {}

/** A picture the panel does not have (another panel's, or one that was deleted): 404. */
export class NoSuchPicture extends PanelAppError {}

/**
 * Not possible right now: a timeline action has nothing to act on (no next or
 * previous work): 409.
 */
export class NothingToDo extends PanelAppError {}
