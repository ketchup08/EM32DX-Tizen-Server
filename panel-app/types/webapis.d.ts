/** A date and time as webapis.timer and webapis.epaper take and give it. */
interface PanelTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

// Samsung's and Tizen's APIs, as far as this app uses them. No published
// typings cover webapis.epaper and webapis.deviced; a module can be missing
// (an older firmware, a privilege not granted), so each one is optional.
interface EpaperApi {
  getNetworkStandby(): string;
  setNetworkStandby(mode: string): void;
  /** Minutes; the setter wants "20MIN" or "OFF". */
  getAutoSleepTime(): number | string;
  setAutoSleepTime(time: string): void;
  /** Starts its countdown again. */
  resetAutoSleepTime(): void;
  getScreenRefreshTime(): { hour: number | string; minute: number | string };
  setScreenRefreshTime(time: { hour: number; minute: number }): void;
  /** Gives the alarm's id. */
  setScheduleWakeupTime(time: PanelTime): number;
  /** When the alarm with the id rings, by the panel's clock; null when it does not know it (a dropped set). */
  getScheduleWakeupTime(id: number): Date | null;
  isScheduledPlayBootReason(): number | string | boolean;
  goToSleep(): void;
}

interface DevicedApi {
  getBatteryCapacity(): number | string;
  getBatteryPowerSource(): string;
  addBatteryCapacityListener(listener: (...args: unknown[]) => void): unknown;
  addChargingStatusListener(listener: (...args: unknown[]) => void): unknown;
}

interface SystemControlApi {
  getOnScreenMenuOrientation(): string;
  rebootDevice(): void;
}

interface NetworkApi {
  getWiFiSignalStrengthLevel(): number | string;
  getWiFiSsid(): string;
  getIp(): string;
  getWiFiFrequency(): number | string;
  getMac(): string;
}

interface TimerApi {
  getCurrentTime(): Partial<PanelTime>;
  setCurrentTime?(time: PanelTime): void;
}

interface WebApis {
  epaper?: EpaperApi;
  deviced?: DevicedApi;
  systemcontrol?: SystemControlApi;
  network?: NetworkApi;
  timer?: TimerApi;
  productinfo?: { getFirmware(): string };
  remotepower?: object;
}

declare const webapis: WebApis;
