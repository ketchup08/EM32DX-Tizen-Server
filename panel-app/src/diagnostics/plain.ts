// A Tizen object as plain data: its values sit on getters of the
// prototype, which JSON.stringify does not see.
export function plain(value: any, depth?: number): any {
  if (value === null || value === undefined) return null;
  const kind = typeof value;
  if (kind === "function") return undefined;
  if (kind !== "object") return value;
  if ((depth || 0) > 2) return String(value);
  if (Array.isArray(value)) {
    return value.map(function (v) { return plain(v, (depth || 0) + 1); });
  }
  let keys: string[] = [];
  for (const k in value) keys.push(k);
  try {
    for (let o: any = value; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      keys = keys.concat(Object.getOwnPropertyNames(o));
    }
  } catch (e) { /* the keys for-in found */ }
  const out: Record<string, unknown> = {};
  keys.forEach(function (key) {
    if (key === "constructor" || key in out) return;
    let v;
    try { v = value[key]; } catch (e) { v = String(e); }
    if (typeof v !== "function") out[key] = plain(v, (depth || 0) + 1);
  });
  return out;
}
