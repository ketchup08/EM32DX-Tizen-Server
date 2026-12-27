// A time as the panel's APIs take it: in its local time.
export function panelTime(d: Date): PanelTime {
  return {
    year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
    hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds()
  };
}

// "18:00", for the reports.
export function hhmm(ms: number): string {
  return new Date(ms).toTimeString().slice(0, 5);
}
