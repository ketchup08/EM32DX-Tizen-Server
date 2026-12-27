import type { HelloReason } from "../../src/lib/panel-app/protocol/hello.js";

declare global {
  interface Window {
    /** config.js in the package: the server's URL for this panel, and the package's version. */
    FRAME_SERVER: string;
    FRAME_BUILD?: string;
    /** The version of this code, put in front of it by the server. */
    FRAME_CODE?: string;
    FrameApp?: { ask: (reason: HelloReason) => void; version: string };
  }
  interface Screen {
    /** Tizen: takes the package's launch screen away. */
    show?: () => void;
  }
  interface WindowEventMap {
    tizenhwkey: KeyboardEvent;
  }
  interface KeyboardEvent {
    /** Tizen's hardware keys ("tizenhwkey"). */
    keyName?: string;
  }
}

