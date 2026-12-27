import type { NextAnswer } from "../../src/lib/panel-app/protocol/answer.js";
import { BUILD } from "./config.js";
import { showPicture } from "./page.js";
import { orientation } from "./panel/orientation.js";
import { startDisplay } from "./refresh.js";
import { download, report } from "./server.js";
import { saved } from "./storage.js";

/** A picture on its way to the page. */
export interface Drawing {
  fileId: string;
  /** The screen's orientation it is for. */
  drawFor: string;
  since: number;
  request?: XMLHttpRequest;
  done: (drawn: boolean) => void;
}

// The picture on the screen, kept across starts: after a full sleep the
// app starts from scratch, and drawing the same picture again blinks the
// e-paper for ~40 s for nothing. Only for this package: a new one comes
// with the launcher's install screen.
const screen = saved("screen");
export let shown = screen && screen.build === BUILD ? screen.file_id : null;
// The screen's orientation the picture on it was drawn for: turned since
// (over MDC), it is drawn again.
let shownFor = screen ? screen.orientation || "" : "";

// The picture being downloaded and put on the page; a newer one takes its
// place, and then this one is dropped.
export let drawing: Drawing | null = null;

// The picture on the screen is gone (drawn over): the next one is drawn, even the same.
export function forgetPicture() {
  shown = null;
  saved("screen", null);
}

export function cancelDraw() {
  const old = drawing;
  drawing = null;
  if (old && old.request) old.request.abort();
}

// Calls `done` once the picture is on the page, or cannot be; not when a
// newer draw() took its place, which then goes on instead. Two pictures
// side by side would refresh the e-paper twice at once.
export function draw(answer: NextAnswer, done: (drawn: boolean) => void) {
  const drawFor = orientation();
  if (drawing && drawing.fileId === answer.file_id && drawing.drawFor === drawFor) {
    drawing.done = done;  // on its way already
    return;
  }
  cancelDraw();
  if (!answer.image || (answer.file_id === shown && drawFor === shownFor)) return done(false);
  const started = Date.now();
  const job: Drawing = { fileId: answer.file_id, drawFor: drawFor, since: started, done: done };
  drawing = job;
  const finish = function (drawn: boolean) {
    if (drawing !== job) return;
    drawing = null;
    job.done(drawn);
  };
  const failed = function (why: string) {
    if (drawing !== job) return;
    report("error", { message: why, image: answer.image });
    finish(false);
  };
  job.request = download(answer.image, answer.file_id, function (blob) {
    // blob: URLs do not load from the app's file:// origin (E16): the
    // picture goes on the page as a data URL, decoded first and set once.
    const reader = new FileReader();
    reader.onload = function () {
      const src = reader.result as string;  // readAsDataURL
      const img = new Image();
      const put = function () {
        if (drawing !== job) return;
        const w = window.innerWidth, h = window.innerHeight;
        showPicture(img);
        shown = answer.file_id;
        shownFor = drawFor;
        saved("screen", { file_id: shown, build: BUILD, orientation: drawFor });
        report("shown", {
          file_id: answer.file_id, title: answer.title, width: img.naturalWidth, height: img.naturalHeight,
          orientation: drawFor, page: w + "x" + h,
          bytes: blob.size, download_ms: Date.now() - started
        });
        // The picture is on the page; the e-paper refresh is the next step.
        startDisplay(answer.file_id, answer.title);
      };
      // An exception must not end here: the app's next step hangs on it.
      const tryPut = function () {
        try {
          put();
        } catch (e) {
          failed("image was not drawn: " + String(e));
          return;
        }
        finish(true);
      };
      const undecoded = function () { failed("image did not decode"); };
      img.src = src;
      if (img.decode) {
        img.decode().then(tryPut, undecoded);
      } else {
        img.onload = tryPut;
        img.onerror = undecoded;
      }
    };
    reader.onerror = function () { failed("image could not be read"); };
    reader.readAsDataURL(blob);
  }, function (why) { failed("image did not load: " + why); });
}
