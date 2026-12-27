// Tizen's own APIs, as far as this app uses them.
interface TizenApplicationInfo {
  id: string;
  packageId: string;
}

interface TizenApplicationApi {
  getCurrentApplication(): {
    appInfo: TizenApplicationInfo;
    contextId: string;
    getRequestedAppControl(): { appControl?: { operation: string }; callerAppId: string } | null;
  };
  getAppInfo(id: string): TizenApplicationInfo;
  getAppsContext(ok: (contexts: { appId: string }[]) => void, fail: (error: unknown) => void): void;
  getAppMetaData(id: string): { key: string; value: string }[];
  getAppCerts(id: string): { type: string }[];
}

interface TizenWifi {
  signalStrength: number;
  ssid: string;
  ipAddress: string;
  status: string;
}

interface TizenSystemInfoApi {
  getTotalMemory(): number;
  getAvailableMemory(): number;
  getPropertyValue(property: "WIFI_NETWORK", ok: (value: TizenWifi) => void, fail: (error?: { message?: string }) => void): void;
  getPropertyValue(property: string, ok: (value: unknown) => void, fail: (error?: { message?: string }) => void): void;
}

interface Tizen {
  application?: TizenApplicationApi;
  alarm?: {
    add(alarm: object, appId: string): void;
    getAll(): { id: string; getNextScheduledDate?: () => Date | null }[];
    removeAll(): void;
  };
  AlarmAbsolute: new (date: Date) => object;
  systeminfo?: TizenSystemInfoApi;
  sensorservice?: { getAvailableSensors(): string[] };
  package: {
    getPackageInfo(id: string): {
      id: string;
      name: string;
      version: string;
      type: string;
      appIds: string[];
      preloaded: boolean;
      removable: boolean;
      totalSize: number;
    };
  };
}

declare const tizen: Tizen;
