/** What the app keeps across starts (localStorage, "frame." + key). */
export interface Saved {
  screen: { file_id: string; build: string; orientation?: string } | null;
  alarms: number[] | null;
  autoSleep: string | null;
  failures: number;
  reloaded: number;
  plugged: boolean;
  clockSetAt: number;
  /** The probes that ran: their version and the firmware (diagnostics/once.ts). */
  probed: string;
  players: string;
}

export function saved<K extends keyof Saved>(key: K, value?: Saved[K]): Saved[K] | null {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem("frame." + key)!);
    localStorage.setItem("frame." + key, JSON.stringify(value));
  } catch (e) {
    return null;
  }
  return value;
}
