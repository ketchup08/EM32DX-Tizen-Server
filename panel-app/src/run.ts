// What a run (cycle.ts) waits with. Every wait ends at once, with an
// exception, when the run is given up for a newer one: so nothing of it goes
// on behind the new one's back.

// Waits until `begin` calls done. `begin` gives a function that stops what it
// started, for a run given up meanwhile.
export function until<T>(signal: AbortSignal, begin: (done: (value: T) => void) => (() => void) | void): Promise<T> {
  return new Promise(function (resolve, reject) {
    if (signal.aborted) return reject(new Error("given up"));
    let stop: (() => void) | void;
    const givenUp = function () {
      if (stop) stop();
      reject(new Error("given up"));
    };
    signal.addEventListener("abort", givenUp);
    stop = begin(function (value) {
      // On the charger one run goes on for days: leave nothing behind.
      signal.removeEventListener("abort", givenUp);
      resolve(value);
    });
  });
}

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return until<void>(signal, function (done) {
    const timer = setTimeout(done, ms);
    return function () { clearTimeout(timer); };
  });
}
