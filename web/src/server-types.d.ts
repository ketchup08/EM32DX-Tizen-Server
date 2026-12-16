// web/src/api.ts takes its types from the server (src/lib/api-schemas.ts), and
// Drizzle's column types mention Node's Buffer. Without a Buffer type every
// derived field silently becomes `any`, so declare the type here. This is a
// type only: the browser still has no Buffer value.
interface Buffer extends Uint8Array {}
