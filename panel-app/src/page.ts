// The page: the picture, and a line of text under it.

export let drawnAt = 0;  // the last change of the screen

export function note(text: string) {
  const el = document.getElementById("note");
  if (!el || el.textContent === (text || "")) return;
  el.textContent = text || "";
  drawnAt = Date.now();
  if (text) reveal();
}

// The package's launch screen (config.xml, ready_when "custom") covers the
// page until this: called once the page has something to show, so the
// panel draws the new picture without a launch screen before it (PLAN
// 2.6r). A no-op without a launch screen and in older packages.
let revealed = false;
function reveal() {
  if (revealed) return;
  revealed = true;
  try {
    if (window.screen && window.screen.show) window.screen.show();
  } catch (e) {}
}

// Puts a decoded picture on the page.
export function showPicture(img: HTMLImageElement) {
  // With base_screen_resolution "always" the page is 2560x1440 and
  // the panel's picture is shown pixel for pixel (E16). A package
  // without it has a 1920x1080 page: the picture is scaled to fit.
  const exact = img.naturalWidth === window.innerWidth && img.naturalHeight === window.innerHeight;
  // The decoded image itself replaces the old one: one change of the
  // page, with the whole picture ready, and the panel refreshes once.
  // The opacity nudge (0.99, back to 1 after 300 ms) was for an
  // <img> still loading when the page changed (E16); as a second
  // change moments after the first it can be drawn as a second
  // refresh of the same picture once the first one is over.
  const old = document.getElementById("picture")!;
  img.id = "picture";
  img.alt = "";
  // The page's size, so it stays filled should the screen be turned
  // while the picture is up (the next question brings its new shape).
  img.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;display:block" +
    (exact ? ";image-rendering:pixelated" : "");
  old.parentNode!.replaceChild(img, old);
  reveal();
  drawnAt = Date.now();
  note("");
}
