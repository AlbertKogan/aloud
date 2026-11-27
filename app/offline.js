// Saves the app and every reference clip on the device, so that it opens without a network.
// The scoring model is saved by scoring/worker.js; here it is only reported.
import * as scoring from "./scoring/client.js";

// The cache names are shared with sw.js.
const FILES = "aloud-files";
const AUDIO = "aloud-audio";

const APP = [
  "./", "index.html", "manifest.json", "icon.svg", "icon.png", "style.css",
  "app.js", "i18n.js", "ui.js", "sound.js", "practice.js", "recorder.js", "waveform.js", "offline.js",
  "locales/en.js", "locales/ru.js",
  "scoring/client.js", "scoring/judge.js",
  "content.json", "word-timings.json",
  "vendor/motion.js",
  "vendor/golos-text-latin-wght-normal.woff2",
  "vendor/golos-text-latin-ext-wght-normal.woff2",
  "vendor/golos-text-cyrillic-wght-normal.woff2",
];
// Needed only to score in the browser. Some are missing until `make browser` has run.
const SCORER = [
  "scoring/worker.js", "scoring/core.js", "scoring-data.json",
  "scoring/pkg/engine_web.js", "scoring/pkg/engine_web_bg.wasm",
  "vendor/ort/ort.wasm.min.mjs", "vendor/ort/ort-wasm-simd-threaded.mjs", "vendor/ort/ort-wasm-simd-threaded.wasm",
];
const PARALLEL = 6;

/**
 * phase: "unsupported" (no service worker: neither HTTPS nor localhost) | "saving" |
 * "ready" | "incomplete" (something could not be saved).
 * `scoring` is true when recordings can also be scored without a network.
 */
let state = { phase: "saving", percent: 0, scoring: false };
const listeners = new Set();
const update = (changes) => {
  state = { ...state, ...changes };
  listeners.forEach((f) => f(state));
};

/** Follow the state. Returns a function that stops following. */
export function onOffline(listener) {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

/** Download `urls` into a cache. Resolves to true if all of them are in it afterwards. */
async function keep(cache, urls, { refresh, onFile }) {
  let next = 0;
  let complete = true;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++];
      const had = await cache.match(url);
      if (refresh || !had) {
        try {
          await cache.add(new Request(url, { cache: "no-cache" }));
        } catch {
          if (!had) complete = false; // else the earlier copy stands
        }
      }
      onFile?.();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return complete;
}

let scorerSaved = false;
const checkScoring = async () => update({ scoring: scorerSaved && (await scoring.modelSaved()) });

async function saveAll() {
  update({ phase: "saving", percent: 0 });
  const files = await caches.open(FILES);
  const audio = await caches.open(AUDIO);
  // The app's files can change under the same name, so they are fetched again on every visit.
  const appSaved = await keep(files, APP, { refresh: true });
  scorerSaved = await keep(files, SCORER, { refresh: true });
  await checkScoring();

  const content = await files.match("content.json");
  if (!content) return update({ phase: "incomplete" });
  const clips = Object.values((await content.json()).audio).map((name) => new URL("audio/" + name, location.href).href);

  // Drop the clips the content no longer uses.
  const wanted = new Set(clips);
  for (const request of await audio.keys()) if (!wanted.has(request.url)) await audio.delete(request);

  let done = 0;
  const audioSaved = await keep(audio, clips, {
    refresh: false,
    onFile: () => {
      const percent = Math.floor((100 * ++done) / clips.length);
      if (percent !== state.percent) update({ percent });
    },
  });
  update({ phase: appSaved && audioSaved ? "ready" : "incomplete" });
}

let running = null;

/** Save whatever is not saved yet. Safe to call again, for example to retry. */
export function save() {
  if (state.phase === "unsupported") return Promise.resolve();
  return (running ||= saveAll()
    .catch((e) => {
      console.warn("The offline copy could not be made:", e);
      update({ phase: "incomplete" });
    })
    .finally(() => (running = null)));
}

/** Make the app available offline. Call once, after the page has loaded its content. */
export async function start() {
  if (!("serviceWorker" in navigator) || !self.caches) return update({ phase: "unsupported" });
  try {
    await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
  } catch (e) {
    console.warn("The service worker could not be registered:", e);
    return update({ phase: "unsupported" });
  }
  // Ask the browser not to evict the copy when space runs low. It may say no.
  navigator.storage?.persist?.().catch(() => {});
  scoring.onModel(({ phase }) => phase === "ready" && checkScoring());
  addEventListener("online", save);
  await save();
}
