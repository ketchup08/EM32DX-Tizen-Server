/** What the panel's app cannot do as asked: the API answers 400 (server.ts). */
export class PanelAppError extends Error {}
/** An entry id the panel's scheduler does not have: 404. */
export class NoSuchEntry extends PanelAppError {}
