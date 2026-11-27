// The two ways to score a recording: the Python server, or entirely in this browser.
import { judge } from "./judge.js";

const MODES = ["server", "browser"];
/** An error the interface can explain in the learner's language, by its code. */
const coded = (code, message) => Object.assign(new Error(message || code), { code });

const MODEL = "models/model_int8.onnx";

/** True if the worker has saved the model that the scoring data asks for. */
export async function modelSaved() {
  try {
    const { model } = await (await fetch("scoring-data.json")).json();
    const dir = await navigator.storage.getDirectory();
    await dir.getFileHandle(`model-${model.sha256}.checked`); // rejects if there is none
    return true;
  } catch {
    return false;
  }
}

// On the server, or saved on this device for use without it: the model by the worker,
// the other files by offline.js.
const exists = async (url) => {
  const served = await fetch(url, { method: "HEAD" }).then((r) => r.ok).catch(() => false);
  if (served) return true;
  if (url === MODEL) return modelSaved();
  return Boolean(await self.caches?.match(url).catch(() => null));
};

/** Which engines this page can use. */
export const available = Promise.all([
  fetch("api/health").then((r) => (r.ok ? r.json() : null)).then((j) => !!j?.scoring).catch(() => false),
  typeof Worker === "function" && typeof WebAssembly === "object"
    ? Promise.all(["scoring-data.json", "scoring/pkg/engine_web_bg.wasm", "vendor/ort/ort.wasm.min.mjs", MODEL].map(exists)).then((all) => all.every(Boolean))
    : false,
]).then(([server, browser]) => ({ server, browser }));

// ---- mode ----
/** The server if there is one, else the browser. `null` if neither works. */
export const modeFor = (has) => MODES.find((m) => has[m]) ?? null;

export const enginesOf = (mode) => (mode ? [mode] : []);

// ---- server ----
async function serverScore(text, blob) {
  const started = performance.now();
  const res = await fetch("api/score?text=" + encodeURIComponent(text), { method: "POST", headers: { "Content-Type": blob.type || "audio/webm" }, body: blob })
    .catch((e) => Promise.reject(coded("offline", e.message)));
  const report = await res.json().catch(() => ({}));
  if (!res.ok || !report.status) throw coded(res.status === 422 ? "recording" : "server", report.error || res.statusText);
  return { report, seconds: (performance.now() - started) / 1000 };
}

// ---- browser ----
let worker = null;
let nextId = 0;
const pending = new Map();

// The last memory-hungry step reached. If it is still stored at the next visit, the page died there.
const STAGE = "model-stage";
const store = (value) => {
  try {
    if (value) localStorage.setItem(STAGE, value);
    else localStorage.removeItem(STAGE);
  } catch {}
};
let died = false;
try {
  died = !!localStorage.getItem(STAGE);
} catch {}
addEventListener("pagehide", () => store(null)); // leaving on purpose is not dying

/**
 * phase: "idle" (not asked for) | "loading" | "ready" | "failed" | "stopped" (the page died loading it last time).
 * `step` says what loading is doing ({code, percent}), `error` why it failed.
 * `unsaved` is true when the model could not be saved on the device.
 */
let model = { phase: "idle", step: null, error: null, unsaved: false };
const listeners = new Set();
const update = (changes) => {
  model = { ...model, ...changes };
  listeners.forEach((f) => f(model));
};

/** Follow the model's state. Returns a function that stops following. */
export function onModel(listener) {
  listeners.add(listener);
  listener(model);
  return () => listeners.delete(listener);
}

export const isLoaded = () => model.phase === "ready";

const progressed = (step) => {
  if (!step || model.phase !== "loading") return;
  if (step.code === "checking" || step.code === "starting") store(step.code);
  update({ step });
};

function ask(message, transfer) {
  if (!worker) {
    worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") return progressed(data.step);
      const call = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) call?.reject(coded(data.error.code, data.error.message));
      else call?.resolve(data);
    };
    // The script failed to load, or the browser killed the worker (out of memory).
    worker.onerror = (e) => {
      const error = coded("worker", e.message);
      pending.forEach((call) => call.reject(error));
      pending.clear();
      worker.terminate();
      worker = null;
      loading = null;
      update({ phase: "failed", error });
    };
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...message }, transfer);
  });
}

let loading = null;

/** Load the model, once. It stays in memory until the page is closed or reloaded. */
export function load() {
  if (loading) return loading;
  died = false;
  update({ phase: "loading", step: null, error: null });
  loading = ask({}).then(
    ({ unsaved }) => {
      store(null);
      update({ phase: "ready", step: null, unsaved: Boolean(unsaved) });
    },
    (e) => {
      store(null);
      loading = null; // the next call tries again
      update({ phase: "failed", error: e });
      throw e;
    });
  return loading;
}

/** Load the model before it is needed, unless the page died doing so last time. */
export function preload() {
  if (died) update({ phase: "stopped" });
  else load().catch(() => {}); // the state carries the error
}

/** Start loading as the app opens, if scoring will happen in the browser. */
export const start = () => available.then((has) => enginesOf(modeFor(has)).includes("browser") && preload());

// Resolves once the model is in memory. After a page death it waits for the user to ask again.
function ready() {
  if (!died) return load();
  return new Promise((resolve) => {
    const unfollow = onModel(({ phase }) => {
      if (phase !== "ready") return;
      queueMicrotask(() => unfollow());
      resolve();
    });
  });
}

/** The recording as 16 kHz mono samples; the browser decodes and resamples. */
async function samplesOf(blob) {
  const decoder = new OfflineAudioContext(1, 1, 16000);
  const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += channel[i] / buffer.numberOfChannels;
  }
  return out;
}

async function browserScore(text, blob) {
  await ready();
  const started = performance.now();
  const samples = await samplesOf(blob);
  const decoding = (performance.now() - started) / 1000;
  const { report, seconds, threads } = await ask({ text: text.trim(), samples }, [samples.buffer]);
  // Model loading is left out, as the server also has its model loaded already.
  return { report, seconds: decoding + seconds, threads };
}

const run = (engine, text, blob) => (engine === "browser" ? browserScore : serverScore)(text, blob);

// ---- the reference clip, scored once per engine and phrase ----
const references = new Map();

function referenceReport(engine, text, clip) {
  const key = engine + "|" + text;
  if (!references.has(key)) {
    const report = fetch(clip)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("reference audio could not be loaded"))))
      .then((blob) => run(engine, text, blob))
      .then((r) => r.report)
      .catch((e) => {
        console.warn("The reference could not be scored:", e);
        references.delete(key); // try again with the next take
        return null;
      });
    references.set(key, report);
  }
  return references.get(key);
}

/**
 * Score a take, then judge it against the same engine's report on the reference clip.
 * `seconds` covers the take only.
 * @returns {Promise<{report: object, seconds: number, threads?: number}>}
 */
export async function score(engine, text, blob, clip) {
  const take = await run(engine, text, blob);
  if (take.report.status !== "ok") return take;
  const reference = clip ? await referenceReport(engine, text, clip) : null;
  return { ...take, report: judge(take.report, reference) };
}
